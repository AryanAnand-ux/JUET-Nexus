/**
 * portalClient.ts
 *
 * Browser-side CampusLynx fetch client communicating through /api/proxy/*.
 * Handles:
 *  - AES-128-CBC body encryption & LocalName nonce header
 *  - Anonymous login endpoints (getCaptcha, preTokenCheck, generateWebToken)
 *  - Authenticated endpoints (postEncrypted, getEncrypted, getBuffer)
 *  - Transparent 401/403 recovery safeguards:
 *      * cancelRefresh() aborts in-flight recovery on logout / explicit login
 *      * cross-tab token-changed detection reuses tokens refreshed by sibling tabs
 *      * session status emitter ("recovering" | "authenticated" | "expired")
 */

"use client";

import {
  encryptBody,
  makeLocalName,
  jwtExpiry,
} from "./portalCrypto";
import {
  loadSession,
  saveSession,
  clearSession,
  loadCredentials,
  clearCredentials,
  type JuetSession,
} from "./session";
import { solveCampusLynxCaptcha } from "@/utils/captchaSolver";
import {
  PortalError,
  SessionExpiredError,
  NetworkError,
  RequestTimeoutError,
  isPortalAuthStatus,
  canAttemptSessionRecovery,
  dispatchNetworkResponseResult,
  classifyTokenRefreshFailure,
  classifyTokenRefreshResponse,
  retryTransientRequest,
  shouldUseSilentRelogin,
  type TokenRefreshClassification,
  toPortalError,
} from "./errors";

const PROXY_BASE = "/api/proxy";
const DEFAULT_TIMEOUT_MS = 45_000;
const STUDENT_MODULE = "STUDENTMODULE";

function notifyNetworkInterruption(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event("juet:network-interrupted"));
}

function notifyNetworkRecovered(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("juet:network-recovered"));
  }
}

function notifyNetworkResponseResult(
  status: number,
  body: unknown,
  contentType?: string | null
): boolean {
  if (typeof window === "undefined") return false;
  return dispatchNetworkResponseResult(window, status, body, contentType);
}

export type SessionStatus = "recovering" | "authenticated" | "expired";
let transientRetryController = new AbortController();
const statusListeners = new Set<(status: SessionStatus) => void>();
let currentStatus: SessionStatus | null = null;

function cancelTransientRetryBackoffs(): void {
  transientRetryController.abort(new DOMException("Session changed.", "AbortError"));
  transientRetryController = new AbortController();
}

function setSessionStatus(status: SessionStatus) {
  if (currentStatus === status) return;
  currentStatus = status;
  for (const cb of statusListeners) {
    try {
      cb(status);
    } catch {
      /* observers must not break transport */
    }
  }
}

export function subscribeSessionStatus(
  cb: (status: SessionStatus) => void
): () => void {
  statusListeners.add(cb);
  return () => {
    statusListeners.delete(cb);
  };
}

export interface PortalCaptcha {
  captcha: string;
  hidden: string;
  image: string;
}

export interface PortalPreToken {
  random: string;
  otppwd: string;
  rejectedData?: string;
  username?: string;
}

function normalizeEndpoint(endpoint: string): string {
  const clean = endpoint.replace(/^\/+/, "");
  return `${PROXY_BASE}/${clean}`;
}

function parseJsonText(text: string): unknown {
  const trimmed = text?.trim() ?? "";
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return trimmed;
  }
}

async function anonymousHeaders(now = new Date()): Promise<Record<string, string>> {
  const { encrypted } = await makeLocalName({ now });
  return {
    "Content-Type": "application/json",
    Accept: "application/json, text/plain, */*",
    LocalName: encrypted,
  };
}

const responseCleanups = new WeakMap<Response, () => void>();

function cleanupResponse(res: Response): void {
  const fn = responseCleanups.get(res);
  if (fn) {
    responseCleanups.delete(res);
    fn();
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const externalSignal = init.signal;

  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal?.aborted) {
    controller.abort(externalSignal.reason);
  } else if (externalSignal) {
    externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }

  const timer = setTimeout(() => {
    controller.abort(new RequestTimeoutError());
  }, timeoutMs);

  const cleanup = () => {
    clearTimeout(timer);
    externalSignal?.removeEventListener("abort", onExternalAbort);
  };

  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (res.status >= 500) {
      notifyNetworkInterruption();
    }
    responseCleanups.set(res, cleanup);

    const origText = res.text.bind(res);
    res.text = async () => {
      try {
        return await origText();
      } catch (err: unknown) {
        if (controller.signal.aborted) {
          if (controller.signal.reason instanceof PortalError) {
            if (
              controller.signal.reason instanceof NetworkError ||
              controller.signal.reason instanceof RequestTimeoutError
            ) {
              notifyNetworkInterruption();
            }
            throw controller.signal.reason;
          }
          throw err;
        }
        if (err instanceof TypeError) {
          notifyNetworkInterruption();
          throw new NetworkError();
        }
        throw err;
      } finally {
        cleanupResponse(res);
      }
    };

    const origArrayBuffer = res.arrayBuffer.bind(res);
    res.arrayBuffer = async () => {
      try {
        return await origArrayBuffer();
      } catch (err: unknown) {
        if (controller.signal.aborted) {
          if (controller.signal.reason instanceof PortalError) {
            if (
              controller.signal.reason instanceof NetworkError ||
              controller.signal.reason instanceof RequestTimeoutError
            ) {
              notifyNetworkInterruption();
            }
            throw controller.signal.reason;
          }
          throw err;
        }
        if (err instanceof TypeError) {
          notifyNetworkInterruption();
          throw new NetworkError();
        }
        throw err;
      } finally {
        cleanupResponse(res);
      }
    };

    return res;
  } catch (err: unknown) {
    cleanup();
    if (controller.signal.aborted) {
      if (controller.signal.reason instanceof PortalError) {
        if (
          controller.signal.reason instanceof NetworkError ||
          controller.signal.reason instanceof RequestTimeoutError
        ) {
          notifyNetworkInterruption();
        }
        throw controller.signal.reason;
      }
      throw err;
    }
    if (err instanceof PortalError) {
      if (err instanceof NetworkError || err instanceof RequestTimeoutError) {
        notifyNetworkInterruption();
      }
      throw err;
    }
    notifyNetworkInterruption();
    throw new NetworkError(
      typeof navigator !== "undefined" && navigator.onLine === false
        ? "You are offline."
        : "JUET's portal is unreachable."
    );
  }
}

// ── Auth endpoints ───────────────────────────────────────────────────────────

let inFlightCaptcha: Promise<PortalCaptcha> | null = null;

export async function getCaptcha(signal?: AbortSignal): Promise<PortalCaptcha> {
  if (!signal && inFlightCaptcha) {
    return inFlightCaptcha;
  }

  const run = async (): Promise<PortalCaptcha> => {
    const res = await fetchWithTimeout(normalizeEndpoint("token/getcaptcha"), {
      method: "GET",
      headers: await anonymousHeaders(new Date()),
      signal,
    });

    const text = await res.text();
    const parsed = parseJsonText(text) as {
      response?: { captcha?: PortalCaptcha };
    };
    if (!res.ok) {
      throw toPortalError(
        parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : null,
        res.status,
        { treatAuthStatusAsSession: false }
      );
    }
    const captcha = parsed?.response?.captcha;
    if (!captcha?.hidden || !captcha?.image) {
      throw new PortalError("CampusLynx captcha service returned no image.", {
        httpStatus: 502,
      });
    }
    notifyNetworkRecovered();
    return captcha;
  };

  if (signal) {
    return run();
  }

  inFlightCaptcha = run().finally(() => {
    inFlightCaptcha = null;
  });
  return inFlightCaptcha;
}

export async function preTokenCheck(
  payload: {
    username: string;
    usertype?: "S" | "P";
    captcha: PortalCaptcha;
  },
  signal?: AbortSignal
): Promise<PortalPreToken> {
  const now = new Date();
  const body = await encryptBody(
    {
      username: payload.username,
      usertype: payload.usertype ?? "S",
      captcha: payload.captcha,
    },
    { now }
  );

  const res = await fetchWithTimeout(normalizeEndpoint("token/pretoken-check"), {
    method: "POST",
    headers: await anonymousHeaders(now),
    body,
    signal,
  });

  const text = await res.text();
  if (!res.ok) {
    const parsedError = parseJsonText(text);
    throw toPortalError(
      parsedError && typeof parsedError === "object"
        ? parsedError as Record<string, unknown>
        : null,
      res.status,
      { treatAuthStatusAsSession: false }
    );
  }
  if (!text.trim()) {
    throw new PortalError(
      "The portal rejected the captcha. Please refresh and try again.",
      { code: "INVALID_CAPTCHA", httpStatus: 401 }
    );
  }

  const parsed = parseJsonText(text) as {
    status?: { responseStatus?: string; errors?: unknown };
    response?: PortalPreToken;
  };
  if (parsed?.status?.responseStatus !== "Success" || !parsed.response?.random) {
    throw new PortalError(
      parsed?.status?.errors
        ? String(parsed.status.errors)
        : "Invalid enrollment number or captcha.",
      { code: "INVALID_CAPTCHA", httpStatus: 401 }
    );
  }
  notifyNetworkRecovered();
  return parsed.response;
}

async function authenticateWebToken(
  payload: {
    otppwd: string;
    username: string;
    passwordotpvalue: string;
    random: string;
  },
  signal?: AbortSignal,
  opts?: { skipCancelRefresh?: boolean }
): Promise<JuetSession> {
  const now = new Date();
  const body = await encryptBody(
    {
      otppwd: payload.otppwd,
      username: payload.username,
      passwordotpvalue: payload.passwordotpvalue,
      Modulename: STUDENT_MODULE,
      random: payload.random,
    },
    { now }
  );

  const res = await fetchWithTimeout(
    normalizeEndpoint("token/generatewebtoken"),
    {
      method: "POST",
      headers: await anonymousHeaders(now),
      body,
      signal,
    }
  );

  const text = await res.text();
  if (!res.ok) {
    const parsedError = parseJsonText(text);
    throw toPortalError(
      parsedError && typeof parsedError === "object"
        ? parsedError as Record<string, unknown>
        : null,
      res.status,
      { treatAuthStatusAsSession: false }
    );
  }
  if (!text.trim()) {
    throw new PortalError(
      "Invalid password or login rejected by portal.",
      { code: "INVALID_PASSWORD", httpStatus: 401 }
    );
  }

  const parsed = parseJsonText(text) as {
    status?: { responseStatus?: string; errors?: unknown };
    response?: { regdata?: Record<string, unknown> };
  };

  const regdata = parsed?.response?.regdata;
  if (
    parsed?.status?.responseStatus !== "Success" ||
    !regdata ||
    typeof regdata.token !== "string" ||
    !regdata.token
  ) {
    throw new PortalError(
      parsed?.status?.errors
        ? String(parsed.status.errors)
        : "Authentication failed.",
      { code: "INVALID_PASSWORD", httpStatus: 401 }
    );
  }

  const instituteList = Array.isArray(regdata.institutelist)
    ? (regdata.institutelist as Array<Record<string, unknown>>)
    : [];
  const firstInstitute = instituteList[0] ?? {};
  const instituteid = String(firstInstitute.value || regdata.instituteid || "");
  const token = regdata.token;
  const tokendate =
    String(
      regdata.tokendate ||
        regdata.TokenDate ||
        regdata.tokenDate ||
        regdata.token_date ||
        regdata.issuedate ||
        regdata.issuedAt ||
        ""
    ) || undefined;

  const session: JuetSession = {
    enrollment: String(regdata.enrollmentno || payload.username).toUpperCase(),
    token,
    tokenExpiry: jwtExpiry(token),
    name: String(regdata.name || ""),
    branch: "",
    semester: "",
    clientid: String(regdata.clientid || ""),
    instituteid,
    companyid: String(regdata.companyid || ""),
    memberid: String(regdata.memberid || ""),
    membertype: String(regdata.membertype || "S"),
    userid: regdata.userid ? String(regdata.userid) : undefined,
    username: payload.username,
    otppwd: payload.otppwd,
    institutename: regdata.institutename
      ? String(regdata.institutename)
      : undefined,
    bypass: regdata.bypass ? String(regdata.bypass) : undefined,
    tokendate,
    issuedAt: Date.now(),
  };

  if (!opts?.skipCancelRefresh) {
    // Explicit login supersedes any background recovery or failed-token state.
    cancelRefresh();
  } else {
    cancelTransientRetryBackoffs();
  }
  saveSession(session);
  setSessionStatus("authenticated");
  notifyNetworkRecovered();
  return session;
}

export async function generateWebToken(
  payload: {
    otppwd: string;
    username: string;
    passwordotpvalue: string;
    random: string;
  },
  signal?: AbortSignal
): Promise<JuetSession> {
  return authenticateWebToken(payload, signal);
}

// ── Session refresh & silent recovery ────────────────────────────────────────

const MAX_CAPTCHA_ATTEMPTS = 8;
const FAILURE_COOLDOWN_MS = 15_000;

let inFlightRecovery: Promise<boolean> | null = null;
let inFlightRecoveryAllowsSilent = false;
let recoveryController: AbortController | null = null;
let refreshGeneration = 0;
let lastRefreshAt = 0;
let failedAuthorization: { token: string; failedAt: number } | null = null;

// Sync cross-tab session renewals and logouts so sibling tabs stay consistent
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === "juet.session") {
      cancelTransientRetryBackoffs();
      if (event.newValue) {
        try {
          const sharedSession = JSON.parse(event.newValue) as JuetSession;
          const hasUsableToken =
            typeof sharedSession?.token === "string" &&
            sharedSession.token.length > 0 &&
            (!sharedSession.tokenExpiry || Date.now() < sharedSession.tokenExpiry * 1000);
          if (hasUsableToken) {
            failedAuthorization = null;
            lastRefreshAt = Date.now();
            setSessionStatus("authenticated");
          }
        } catch {
          // Ignore malformed cross-tab session data.
        }
      } else {
        cancelRefresh();
        setSessionStatus("expired");
      }
    }
  });
}

/** Cancel any in-flight background recovery (called on logout or explicit login). */
export function cancelRefresh(): void {
  cancelTransientRetryBackoffs();
  refreshGeneration++;
  if (recoveryController) {
    recoveryController.abort();
    recoveryController = null;
  }
  inFlightRecovery = null;
  inFlightRecoveryAllowsSilent = false;
  failedAuthorization = null;
  currentStatus = null;
}

/**
 * Tier 1: Lightweight token refresh (plain JSON, no captcha).
 */
export async function refreshPortalToken(signal?: AbortSignal): Promise<{
  outcome: TokenRefreshClassification;
}> {
  const session = loadSession();
  if (!session) return { outcome: "unavailable" };

  const now = new Date();
  let lastUpstreamFailureStatus: number | null = null;
  try {
    const retrySignals = [transientRetryController.signal];
    if (signal) retrySignals.push(signal);
    const res = await retryTransientRequest(async () => {
      lastUpstreamFailureStatus = null;
      const response = await fetchWithTimeout(
        normalizeEndpoint("token/refreshTokenRequest"),
        {
          method: "POST",
          headers: await anonymousHeaders(now),
          body: JSON.stringify({
            username: session.username || session.enrollment,
            tokendate: session.tokendate ?? now.toString(),
          }),
          signal,
        },
        25_000
      );
      if (response.status >= 500 && response.status <= 599) {
        const responseText = await response.text();
        const body = parseJsonText(responseText);
        lastUpstreamFailureStatus = response.status;
        throw toPortalError(
          body && typeof body === "object" ? body as Record<string, unknown> : null,
          response.status
        );
      }
      return response;
    }, { signals: retrySignals });

    const text = await res.text();
    const parsed = parseJsonText(text);
    const outcome = classifyTokenRefreshResponse(res.status, parsed);
    if (outcome === "rejected") {
      notifyNetworkRecovered();
      return { outcome };
    }
    if (outcome !== "success") {
      return { outcome };
    }

    const body = parsed as { response: Record<string, unknown> };
    const r = body.response;

    const rotatedToken = ["token", "Token", "newToken", "accessToken", "jwt", "jwttoken"]
      .map((k) => r[k])
      .find((v): v is string => typeof v === "string" && v.length > 0);

    if (rotatedToken) {
      const latest = loadSession();
      if (!latest || latest.enrollment !== session.enrollment) {
        return { outcome: "unavailable" };
      }
      if (latest.token !== rotatedToken) cancelTransientRetryBackoffs();
      saveSession({
        ...latest,
        token: rotatedToken,
        tokenExpiry: jwtExpiry(rotatedToken),
        issuedAt: Date.now(),
      });
    }
    lastRefreshAt = Date.now();
    notifyNetworkRecovered();
    return { outcome: "success" };
  } catch (err) {
    if (lastUpstreamFailureStatus !== null) return { outcome: "upstream-error" };
    return { outcome: classifyTokenRefreshFailure(err) };
  }
}

/**
 * Tier 2: Silent full re-login using locally encrypted password + in-browser captcha solver.
 * Used automatically when Tier 1 returns an ERP authentication failure.
 */
async function silentReLogin(signal?: AbortSignal): Promise<{
  ok: boolean;
  networkError?: boolean;
  invalidPassword?: boolean;
}> {
  const liveSession = loadSession();
  if (!liveSession?.enrollment) return { ok: false };

  const creds = await loadCredentials(liveSession.enrollment);
  if (!creds?.password) return { ok: false };

  for (let attempt = 1; attempt <= MAX_CAPTCHA_ATTEMPTS; attempt++) {
    if (signal?.aborted) return { ok: false };

    try {
      const captcha = await getCaptcha(signal);
      if (signal?.aborted) return { ok: false };

      const solved = await solveCampusLynxCaptcha(captcha.image);
      if (!solved || solved.length !== 5) {
        continue;
      }

      const pre = await preTokenCheck(
        {
          username: creds.enrollment,
          usertype: "S",
          captcha: { ...captcha, captcha: solved },
        },
        signal
      );

      if (pre.otppwd !== "PWD") {
        // OTP-only accounts cannot be auto-authenticated silently
        return { ok: false };
      }

      await authenticateWebToken(
        {
          otppwd: pre.otppwd,
          username: creds.enrollment,
          passwordotpvalue: creds.password,
          random: pre.random,
        },
        signal,
        { skipCancelRefresh: true }
      );

      lastRefreshAt = Date.now();
      return { ok: true };
    } catch (err) {
      if (signal?.aborted) return { ok: false };

      if (err instanceof NetworkError || err instanceof RequestTimeoutError) {
        return { ok: false, networkError: true };
      }
      if (err instanceof TypeError) {
        return { ok: false, networkError: true };
      }

      if (err instanceof PortalError && err.code === "INVALID_PASSWORD") {
        // Password changed on official portal — wipe stale password immediately
        // so we never lock the student's account with repeated bad logins.
        clearCredentials();
        return { ok: false, invalidPassword: true };
      }

      if (
        err instanceof PortalError &&
        err.httpStatus !== undefined &&
        !isPortalAuthStatus(err.httpStatus)
      ) {
        return { ok: false, networkError: true };
      }

      // Wrong captcha guess (`INVALID_CAPTCHA`) or transient upstream glitch — retry with fresh captcha
      if (!(err instanceof PortalError && err.code === "INVALID_CAPTCHA") && attempt < MAX_CAPTCHA_ATTEMPTS) {
        await new Promise((r) => setTimeout(r, 200));
      }
    }
  }

  return { ok: false };
}

/**
 * Unified Two-Tier session recovery (Tier 1 refresh + Tier 2 silent auto-login).
 * Deduplicated across concurrent callers and cross-tab aware.
 */
export function recoverPortalSession(
  force = false,
  usedToken?: string,
  allowSilentRelogin = false,
  usedEnrollment?: string
): Promise<boolean> {
  const liveSession = loadSession();
  if (!liveSession?.token) return Promise.resolve(false);

  // Another tab or concurrent request already installed a newer token
  if (usedToken && liveSession.token !== usedToken) {
    if (
      usedEnrollment &&
      liveSession.enrollment.trim().toUpperCase() !== usedEnrollment.trim().toUpperCase()
    ) {
      return Promise.resolve(false);
    }
    if (
      liveSession.tokenExpiry > 0 &&
      Date.now() >= liveSession.tokenExpiry * 1000
    ) {
      return Promise.resolve(false);
    }
    failedAuthorization = null;
    setSessionStatus("authenticated");
    return Promise.resolve(true);
  }

  if (failedAuthorization && failedAuthorization.token !== liveSession.token) {
    failedAuthorization = null;
  }
  if (
    !force &&
    failedAuthorization?.token === liveSession.token &&
    Date.now() - failedAuthorization.failedAt < FAILURE_COOLDOWN_MS
  ) {
    return Promise.resolve(false);
  }

  const isExpiringSoon =
    liveSession.tokenExpiry > 0 &&
    liveSession.tokenExpiry * 1000 - Date.now() < 120_000;

  if (!force && !isExpiringSoon && Date.now() - lastRefreshAt < 120_000) {
    return Promise.resolve(true);
  }
  if (
    !force &&
    !isExpiringSoon &&
    liveSession.issuedAt &&
    Date.now() - liveSession.issuedAt < 180_000
  ) {
    return Promise.resolve(true);
  }
  if (inFlightRecovery) {
    const activeRecovery = inFlightRecovery;
    if (allowSilentRelogin && !inFlightRecoveryAllowsSilent) {
      return activeRecovery.then((recovered) =>
        recovered
          ? true
          : recoverPortalSession(force, usedToken, true, usedEnrollment)
      );
    }
    return activeRecovery;
  }

  const gen = ++refreshGeneration;
  const controller = new AbortController();
  recoveryController = controller;
  const tokenAtStart = liveSession.token;
  inFlightRecoveryAllowsSilent = allowSilentRelogin;
  setSessionStatus("recovering");

  inFlightRecovery = (async () => {
    // Tier 1: Fast JWT slide (no captcha)
    const tier1 = await refreshPortalToken(controller.signal);
    if (controller.signal.aborted || gen !== refreshGeneration) return false;
    if (tier1.outcome === "success") {
      failedAuthorization = null;
      setSessionStatus("authenticated");
      return true;
    }
    if (tier1.outcome !== "rejected") {
      setSessionStatus("recovering");
      return false;
    }

    // Check if a sibling tab/login installed a fresh token meanwhile
    const mid = loadSession();
    if (
      mid?.token &&
      mid.token !== tokenAtStart &&
      mid.enrollment.trim().toUpperCase() === liveSession.enrollment.trim().toUpperCase() &&
      (!mid.tokenExpiry || Date.now() < mid.tokenExpiry * 1000)
    ) {
      failedAuthorization = null;
      setSessionStatus("authenticated");
      return true;
    }

    if (!shouldUseSilentRelogin(tier1.outcome, allowSilentRelogin)) {
      setSessionStatus("recovering");
      return false;
    }

    // Tier 2: Token is past CampusLynx refresh window — silently re-login with auto-captcha
    const tier2 = await silentReLogin(controller.signal);
    if (controller.signal.aborted || gen !== refreshGeneration) return false;
    if (tier2.ok) {
      failedAuthorization = null;
      setSessionStatus("authenticated");
      return true;
    }
    if (tier2.networkError) {
      setSessionStatus("recovering");
      return false;
    }

    const after = loadSession();
    if (
      after?.token &&
      after.token !== tokenAtStart &&
      after.enrollment.trim().toUpperCase() === liveSession.enrollment.trim().toUpperCase() &&
      (!after.tokenExpiry || Date.now() < after.tokenExpiry * 1000)
    ) {
      failedAuthorization = null;
      setSessionStatus("authenticated");
      return true;
    }

    failedAuthorization = { token: tokenAtStart, failedAt: Date.now() };
    setSessionStatus("expired");
    return false;
  })().finally(() => {
    if (recoveryController === controller) {
      recoveryController = null;
      inFlightRecovery = null;
      inFlightRecoveryAllowsSilent = false;
    }
  });

  return inFlightRecovery;
}

// ── Authenticated transport ──────────────────────────────────────────────────

async function authenticatedHeaders(
  token: string,
  now = new Date()
): Promise<Record<string, string>> {
  const { encrypted } = await makeLocalName({ now });
  return {
    "Content-Type": "application/json",
    Accept: "application/json, text/plain, */*",
    Authorization: `Bearer ${token}`,
    LocalName: encrypted,
  };
}

async function executeAuthenticated<T>(
  run: (token: string) => Promise<Response>,
  opts: { isBuffer?: boolean; skipRefresh?: boolean; signal?: AbortSignal } = {}
): Promise<T> {
  const session = loadSession();
  if (!session?.token) {
    throw new PortalError("No active portal session is available.", { code: "NO_SESSION" });
  }

  let activeToken = session.token;
  let didRecover = Boolean(opts.skipRefresh);
  let preemptiveRecoveryFailed = false;
  let didAuthRecovery = false;

  const tryRecover = async (
    force = true,
    allowSilentRelogin = false
  ): Promise<string | null> => {
    if (!canAttemptSessionRecovery(
      Boolean(opts.skipRefresh),
      allowSilentRelogin,
      didRecover,
      preemptiveRecoveryFailed,
      didAuthRecovery
    )) return null;
    didRecover = true;
    if (allowSilentRelogin) didAuthRecovery = true;
    const ok = await recoverPortalSession(
      force,
      activeToken,
      allowSilentRelogin,
      session.enrollment
    );
    if (!ok) {
      if (!allowSilentRelogin) preemptiveRecoveryFailed = true;
      return null;
    }
    const updated = loadSession()?.token ?? null;
    if (updated) activeToken = updated;
    return updated;
  };

  // Pre-emptively recover if the local JWT is already expired (avoids a doomed 401 round-trip)
  if (
    !opts.skipRefresh &&
    session.tokenExpiry > 0 &&
    Date.now() >= (session.tokenExpiry - 15) * 1000
  ) {
    await tryRecover(false);
  }

  const runWithRetry = (token: string) =>
    {
      const retrySignals = [transientRetryController.signal];
      if (opts.signal) retrySignals.push(opts.signal);
      return retryTransientRequest(async () => {
        const response = await run(token);
        if (response.status >= 500 && response.status <= 599) {
          const text = await response.text();
          const parsed = parseJsonText(text);
          throw toPortalError(
            parsed && typeof parsed === "object"
              ? (parsed as Record<string, unknown>)
              : null,
            response.status
          );
        }
        return response;
      }, { signals: retrySignals });
    };

  let res = await runWithRetry(activeToken);

  if (isPortalAuthStatus(res.status)) {
    cleanupResponse(res);
    const recoveredToken = await tryRecover(true, true);
    if (recoveredToken) {
      res = await runWithRetry(recoveredToken);
    }
  }

  // HTTP 204 No Content is a valid empty response (e.g. getstudentexamevents with no events),
  // not an expired token. Never trigger session recovery on 204.
  if (res.status === 204) {
    cleanupResponse(res);
    notifyNetworkRecovered();
    return (opts.isBuffer ? new Uint8Array() : {}) as unknown as T;
  }

  if (opts.isBuffer && res.ok) {
    const buf = await res.arrayBuffer();
    const contentType = res.headers.get("content-type")?.toLowerCase() ?? "";
    const parsedBuffer = parseJsonText(new TextDecoder().decode(buf));
    const isJson =
      contentType.includes("json") ||
      Boolean(parsedBuffer && typeof parsedBuffer === "object");
    if (buf.byteLength) {
      if (isJson) {
        notifyNetworkResponseResult(res.status, parsedBuffer, contentType);
      } else {
        notifyNetworkRecovered();
      }
    }
    return new Uint8Array(buf) as unknown as T;
  }

  let text = await res.text();

  if (isPortalAuthStatus(res.status)) {
    notifyNetworkRecovered();
    throw new SessionExpiredError(res.status);
  }

  const parsed = parseJsonText(text);

  if (!res.ok) {
    notifyNetworkResponseResult(res.status, parsed, res.headers.get("content-type"));
    throw toPortalError(
      parsed && typeof parsed === "object"
        ? (parsed as Record<string, unknown>)
        : null,
      res.status
    );
  }

  notifyNetworkResponseResult(res.status, parsed, res.headers.get("content-type"));
  return parsed as T;
}

export async function postEncrypted<T = unknown>(
  endpoint: string,
  payload: Record<string, unknown>,
  opts?: { timeout?: number; signal?: AbortSignal }
): Promise<T> {
  return executeAuthenticated<T>(async (token) => {
    const now = new Date();
    const [headers, body] = await Promise.all([
      authenticatedHeaders(token, now),
      encryptBody(payload, { now }),
    ]);
    return fetchWithTimeout(
      normalizeEndpoint(endpoint),
      {
        method: "POST",
        headers,
        body,
        signal: opts?.signal,
      },
      opts?.timeout ?? DEFAULT_TIMEOUT_MS
    );
  }, { signal: opts?.signal });
}

export async function getEncrypted<T = unknown>(
  endpoint: string,
  opts?: { timeout?: number; signal?: AbortSignal }
): Promise<T> {
  return executeAuthenticated<T>(async (token) => {
    const headers = await authenticatedHeaders(token, new Date());
    return fetchWithTimeout(
      normalizeEndpoint(endpoint),
      {
        method: "GET",
        headers,
        signal: opts?.signal,
      },
      opts?.timeout ?? DEFAULT_TIMEOUT_MS
    );
  }, { signal: opts?.signal });
}

export async function getBuffer(
  endpoint: string,
  opts?: { timeout?: number; signal?: AbortSignal }
): Promise<Uint8Array> {
  return executeAuthenticated<Uint8Array>(
    async (token) => {
      const headers = await authenticatedHeaders(token, new Date());
      headers.Accept = "application/pdf, application/json, text/plain, */*";
      return fetchWithTimeout(
        normalizeEndpoint(endpoint),
        {
          method: "GET",
          headers,
          signal: opts?.signal,
        },
        opts?.timeout ?? DEFAULT_TIMEOUT_MS
      );
    },
    { isBuffer: true, signal: opts?.signal }
  );
}

/** Helper to sign out cleanly and abort any in-flight recovery. */
export function logoutClient(): void {
  cancelRefresh();
  clearSession();
}
