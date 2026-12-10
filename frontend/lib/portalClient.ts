/**
 * portalClient.ts
 *
 * Browser-side CampusLynx fetch client communicating through /api/proxy/*.
 * Handles:
 *  - Plain JSON request bodies + Authorization: Bearer headers
 *  - Anonymous login endpoints (getCaptcha, preTokenCheck, generateWebToken)
 *  - Authenticated endpoints (postEncrypted, getEncrypted, getBuffer)
 *  - Transparent 401/expired recovery safeguards:
 *      * cancelRefresh() aborts in-flight recovery on logout / explicit login
 *      * cross-tab token-changed detection reuses tokens refreshed by sibling tabs
 *      * session status emitter ("recovering" | "authenticated" | "expired")
 */

"use client";

import {
  jwtExpiry,
} from "./portalCrypto.ts";
import {
  loadSession,
  saveSession,
  loadCredentials,
  clearCredentials,
  type JuetSession,
} from "./session.ts";
import { solveCampusLynxCaptcha } from "../utils/captchaSolver.ts";
import {
  PortalError,
  SessionExpiredError,
  NetworkError,
  RequestTimeoutError,
  toPortalError,
} from "./errors.ts";

const PROXY_BASE = "/api/proxy";
const DEFAULT_TIMEOUT_MS = 45_000;
const STUDENT_MODULE = "STUDENTMODULE";

export type SessionStatus = "recovering" | "authenticated" | "expired";
const statusListeners = new Set<(status: SessionStatus) => void>();
let currentStatus: SessionStatus | null = null;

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

function anonymousHeaders(): Record<string, string> {
  return {
    "Content-Type": "application/json",
    Accept: "application/json, text/plain, */*",
    Authorization: "Bearer ",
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
    responseCleanups.set(res, cleanup);

    const origText = res.text.bind(res);
    res.text = async () => {
      try {
        return await origText();
      } catch (err: unknown) {
        if (controller.signal.aborted) {
          if (controller.signal.reason instanceof PortalError) {
            throw controller.signal.reason;
          }
          throw err;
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
            throw controller.signal.reason;
          }
          throw err;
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
        throw controller.signal.reason;
      }
      throw err;
    }
    if (err instanceof PortalError) throw err;
    throw new NetworkError(
      typeof navigator !== "undefined" && navigator.onLine === false
        ? "You are offline."
        : "JUET's portal is unreachable."
    );
  }
}

// ── Auth endpoints ───────────────────────────────────────────────────────────

function assertUpstreamAvailable(res: Response): void {
  if (res.status === 429) throw new NetworkError("Too many portal requests. Please retry in a minute.");
  if (res.status >= 500) {
    throw new PortalError(
      `CampusLynx is currently unavailable (HTTP ${res.status}). Please try again later.`,
      { code: "PORTAL_UNAVAILABLE", httpStatus: res.status }
    );
  }
}

let inFlightCaptcha: Promise<PortalCaptcha> | null = null;

export async function getCaptcha(signal?: AbortSignal): Promise<PortalCaptcha> {
  if (!signal && inFlightCaptcha) {
    return inFlightCaptcha;
  }

  const run = async (): Promise<PortalCaptcha> => {
    const res = await fetchWithTimeout(normalizeEndpoint("token/getcaptcha"), {
      method: "GET",
      headers: anonymousHeaders(),
      signal,
    });

    const text = await res.text();
    assertUpstreamAvailable(res);
    const parsed = parseJsonText(text) as {
      response?: { captcha?: PortalCaptcha };
    };
    const captcha = parsed?.response?.captcha;
    if (!captcha?.hidden || !captcha?.image) {
      throw new PortalError("CampusLynx captcha service returned no image.", {
        httpStatus: 502,
      });
    }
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
  const body = JSON.stringify({
    username: payload.username,
    usertype: payload.usertype ?? "S",
    captcha: {
      captcha: payload.captcha.captcha,
      hidden: payload.captcha.hidden,
    },
  });

  const res = await fetchWithTimeout(normalizeEndpoint("token/pretoken-check"), {
    method: "POST",
    headers: anonymousHeaders(),
    body,
    signal,
  });

  const text = await res.text();
  assertUpstreamAvailable(res);
  if (!text.trim()) {
    throw new PortalError(
      "Captcha was rejected or CampusLynx is temporarily rejecting logins. Please retry — if it keeps failing, CampusLynx may be down.",
      { code: "INVALID_CAPTCHA", httpStatus: 401 }
    );
  }

  const parsed = parseJsonText(text) as {
    status?: { responseStatus?: string; errors?: unknown };
    response?: PortalPreToken;
  };
  if (parsed?.status?.responseStatus !== "Success" || !parsed.response?.random) {
    const rawErrors = parsed?.status?.errors;
    const errorMsg = Array.isArray(rawErrors)
      ? rawErrors.filter(Boolean).join(", ")
      : rawErrors
        ? String(rawErrors)
        : "";
    throw new PortalError(
      errorMsg || "Invalid enrollment number or captcha.",
      { code: "INVALID_CAPTCHA", httpStatus: 401 }
    );
  }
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
  opts?: { expectedSession: JuetSession }
): Promise<JuetSession> {
  const body = JSON.stringify({
    otppwd: payload.otppwd,
    username: payload.username,
    passwordotpvalue: payload.passwordotpvalue,
    Modulename: STUDENT_MODULE,
    random: payload.random,
  });

  const res = await fetchWithTimeout(
    normalizeEndpoint("token/generatewebtoken"),
    {
      method: "POST",
      headers: anonymousHeaders(),
      body,
      signal,
    }
  );

  const text = await res.text();
  assertUpstreamAvailable(res);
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
    const rawErrors = parsed?.status?.errors;
    const errorMsg = Array.isArray(rawErrors)
      ? rawErrors.filter(Boolean).join(", ")
      : rawErrors
        ? String(rawErrors)
        : "";
    const isInvalidCreds =
      !errorMsg ||
      /invalid.*(password|credential|user|login)|wrong.*password|incorrect.*password|password.*incorrect|mismatch/i.test(
        errorMsg
      );
    throw new PortalError(errorMsg || "Authentication failed.", {
      code: isInvalidCreds ? "INVALID_PASSWORD" : "PORTAL_ERROR",
      httpStatus: 401,
    });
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

  if (signal?.aborted) throw signal.reason;
  if (opts?.expectedSession && loadSession()?.token !== opts.expectedSession.token) {
    throw new SessionExpiredError();
  }
  if (!opts?.expectedSession) {
    // Explicit login supersedes any background recovery or failed-token state.
    cancelRefresh();
  }
  saveSession(session);
  setSessionStatus("authenticated");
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
let recoveryController: AbortController | null = null;
let refreshGeneration = 0;
let sessionGeneration = 0;
let lastRefreshAt = 0;
let failedAuthorization: { token: string; failedAt: number } | null = null;

// Sync cross-tab session renewals and logouts so sibling tabs stay consistent
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === "juet.session") {
      if (event.newValue) {
        failedAuthorization = null;
        lastRefreshAt = Date.now();
        setSessionStatus("authenticated");
      } else {
        cancelRefresh();
        setSessionStatus("expired");
      }
    }
  });
}

/** Cancel any in-flight background recovery (called on logout or explicit login). */
export function cancelRefresh(): void {
  sessionGeneration++;
  refreshGeneration++;
  if (recoveryController) {
    recoveryController.abort();
    recoveryController = null;
  }
  inFlightRecovery = null;
  failedAuthorization = null;
  currentStatus = null;
}

/**
 * Tier 1: Lightweight token refresh (plain JSON, no captcha).
 */
export async function refreshPortalToken(signal?: AbortSignal): Promise<{
  ok: boolean;
  networkError?: boolean;
}> {
  const session = loadSession();
  if (!session) return { ok: false };

  const now = new Date();
  try {
    const res = await fetchWithTimeout(
      normalizeEndpoint("token/refreshTokenRequest"),
      {
        method: "POST",
        headers: anonymousHeaders(),
        body: JSON.stringify({
          username: session.username || session.enrollment,
          tokendate: session.tokendate ?? now.toString(),
        }),
        signal,
      },
      25_000
    );

    const text = await res.text();
    if (res.status === 429 || res.status >= 500) return { ok: false, networkError: true };
    if (!res.ok || !text.trim()) return { ok: false };

    const parsed = parseJsonText(text) as {
      response?: Record<string, unknown>;
    };
    const r = parsed?.response;
    if (!r || r.msg !== "Success") return { ok: false };

    const rotatedToken = ["token", "Token", "newToken", "accessToken", "jwt", "jwttoken"]
      .map((k) => r[k])
      .find((v): v is string => typeof v === "string" && v.length > 0);

    if (!rotatedToken) {
      return { ok: false };
    }

    const latest = loadSession();
    if (!latest || latest.enrollment !== session.enrollment || latest.token !== session.token) {
      return { ok: false };
    }
    saveSession({
      ...latest,
      token: rotatedToken,
      tokenExpiry: jwtExpiry(rotatedToken),
      tokendate:
        typeof r.tokendate === "string" && r.tokendate
          ? r.tokendate
          : latest.tokendate,
      issuedAt: Date.now(),
    });
    lastRefreshAt = Date.now();
    return { ok: true };
  } catch (err) {
    if (err instanceof NetworkError || err instanceof RequestTimeoutError) {
      return { ok: false, networkError: true };
    }
    return { ok: false };
  }
}

/**
 * Tier 2: Silent full re-login using locally encrypted password + in-browser captcha solver.
 * Used automatically when Tier 1 (refreshTokenRequest) is rejected after >15m expiry.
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
        if (attempt < MAX_CAPTCHA_ATTEMPTS) {
          await new Promise((r) => setTimeout(r, 200));
        }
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
        { expectedSession: liveSession }
      );

      lastRefreshAt = Date.now();
      return { ok: true };
    } catch (err) {
      if (signal?.aborted) return { ok: false };

      if (err instanceof NetworkError || err instanceof RequestTimeoutError) {
        return { ok: false, networkError: true };
      }

      if (loadSession()?.token !== liveSession.token) return { ok: false };
      if (err instanceof PortalError && err.code === "INVALID_PASSWORD") {
        // Password changed on official portal — wipe stale password immediately
        // so we never lock the student's account with repeated bad logins.
        clearCredentials();
        return { ok: false, invalidPassword: true };
      }

      // Wrong captcha guess (`INVALID_CAPTCHA`) or transient upstream glitch — retry with fresh captcha
      if (attempt < MAX_CAPTCHA_ATTEMPTS) {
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
  usedToken?: string
): Promise<boolean> {
  const liveSession = loadSession();
  if (!liveSession?.token) return Promise.resolve(false);

  // Another tab or concurrent request already installed a newer token
  if (usedToken && liveSession.token !== usedToken) {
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
  if (inFlightRecovery) return inFlightRecovery;

  const gen = ++refreshGeneration;
  const controller = new AbortController();
  recoveryController = controller;
  const tokenAtStart = liveSession.token;
  setSessionStatus("recovering");

  inFlightRecovery = (async () => {
    // Tier 1: Fast JWT slide (no captcha)
    const tier1 = await refreshPortalToken(controller.signal);
    if (controller.signal.aborted || gen !== refreshGeneration) return false;
    if (tier1.ok) {
      failedAuthorization = null;
      setSessionStatus("authenticated");
      return true;
    }
    if (tier1.networkError) {
      setSessionStatus("expired");
      return false;
    }

    // Check if a sibling tab/login installed a fresh token meanwhile
    const mid = loadSession();
    if (mid?.token && mid.token !== tokenAtStart) {
      failedAuthorization = null;
      setSessionStatus("authenticated");
      return true;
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
      setSessionStatus("expired");
      return false;
    }

    const after = loadSession();
    if (after?.token && after.token !== tokenAtStart) {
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
    }
  });

  return inFlightRecovery;
}

// ── Authenticated transport ──────────────────────────────────────────────────

function authenticatedHeaders(token: string): Record<string, string> {
  return {
    "Content-Type": "application/json",
    Accept: "application/json, text/plain, */*",
    Authorization: `Bearer ${token}`,
  };
}

async function executeAuthenticated<T>(
  run: (token: string) => Promise<Response>,
  opts: { isBuffer?: boolean; skipRefresh?: boolean } = {}
): Promise<T> {
  const session = loadSession();
  if (!session?.token) {
    throw new SessionExpiredError();
  }

  let activeToken = session.token;
  let didRecover = Boolean(opts.skipRefresh);

  const tryRecover = async (force = true): Promise<string | null> => {
    if (didRecover) return null;
    didRecover = true;
    if (loadSession()?.enrollment !== session.enrollment) throw new SessionExpiredError();
    const ok = await recoverPortalSession(force, activeToken);
    if (!ok) return null;
    const current = loadSession();
    if (current?.enrollment !== session.enrollment) throw new SessionExpiredError();
    const updated = current.token;
    if (updated) activeToken = updated;
    return updated;
  };

  // Pre-emptively recover if the local JWT is already expired (avoids a doomed 401 round-trip)
  if (
    !didRecover &&
    session.tokenExpiry > 0 &&
    Date.now() >= (session.tokenExpiry - 15) * 1000
  ) {
    await tryRecover(false);
  }

  let res = await run(activeToken);

  if (res.status === 401) {
    cleanupResponse(res);
    const recoveredToken = await tryRecover(true);
    if (recoveredToken) {
      res = await run(recoveredToken);
    }
  }

  // HTTP 204 No Content is a valid empty response (e.g. getstudentexamevents with no events),
  // not an expired token. Never trigger session recovery on 204.
  if (res.status === 204) {
    cleanupResponse(res);
    return (opts.isBuffer ? new Uint8Array() : {}) as unknown as T;
  }

  if (opts.isBuffer && res.ok) {
    let buf = await res.arrayBuffer();
    if (buf.byteLength === 0) {
      const recoveredToken = await tryRecover(true);
      if (recoveredToken) {
        res = await run(recoveredToken);
        if (res.status === 401) {
          cleanupResponse(res);
          throw new SessionExpiredError();
        }
        if (!res.ok) {
          cleanupResponse(res);
          throw toPortalError(null, res.status);
        }
        buf = await res.arrayBuffer();
      }
      if (buf.byteLength === 0) {
        throw new SessionExpiredError();
      }
    }
    return new Uint8Array(buf) as unknown as T;
  }

  let text = await res.text();
  if (res.status >= 500 && !text.trim()) {
    assertUpstreamAvailable(res);
  }

  // CampusLynx returns 200 with empty body when token expired
  if (res.ok && (!text || !text.trim())) {
    const recoveredToken = await tryRecover(true);
    if (recoveredToken) {
      res = await run(recoveredToken);
      text = await res.text();
    }
  }

  if (res.status === 401 || !text?.trim()) {
    throw new SessionExpiredError();
  }

  const parsed = parseJsonText(text);
  if (parsed && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>;
    const status = obj.status as Record<string, unknown> | undefined;
    if (status?.responseStatus === "Failure") {
      const err = toPortalError(obj, res.status);
      if (err instanceof SessionExpiredError) {
        const recoveredToken = await tryRecover(true);
        if (recoveredToken) {
          if (loadSession()?.enrollment !== session.enrollment) throw new SessionExpiredError();
          return executeAuthenticated<T>(run, { ...opts, skipRefresh: true });
        }
        throw err;
      }
    }
  }

  if (!res.ok) {
    throw toPortalError(
      parsed && typeof parsed === "object"
        ? (parsed as Record<string, unknown>)
        : null,
      res.status
    );
  }

  return parsed as T;
}

export async function postPortal<T = unknown>(
  endpoint: string,
  payload: Record<string, unknown>,
  opts?: { timeout?: number; signal?: AbortSignal }
): Promise<T> {
  return executeAuthenticated<T>(async (token) => {
    return fetchWithTimeout(
      normalizeEndpoint(endpoint),
      {
        method: "POST",
        headers: authenticatedHeaders(token),
        body: JSON.stringify(payload),
        signal: opts?.signal,
      },
      opts?.timeout ?? DEFAULT_TIMEOUT_MS
    );
  });
}

export async function getPortal<T = unknown>(
  endpoint: string,
  opts?: { timeout?: number; signal?: AbortSignal }
): Promise<T> {
  return executeAuthenticated<T>(async (token) => {
    return fetchWithTimeout(
      normalizeEndpoint(endpoint),
      {
        method: "GET",
        headers: authenticatedHeaders(token),
        signal: opts?.signal,
      },
      opts?.timeout ?? DEFAULT_TIMEOUT_MS
    );
  });
}

/** @deprecated Use `postPortal`. */
export const postEncrypted = postPortal;

/** @deprecated Use `getPortal`. */
export const getEncrypted = getPortal;

export async function getBuffer(
  endpoint: string,
  opts?: { timeout?: number; signal?: AbortSignal }
): Promise<Uint8Array> {
  return executeAuthenticated<Uint8Array>(
    async (token) => {
      const headers = authenticatedHeaders(token);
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
    { isBuffer: true }
  );
}

/** Keep every stage of a multi-request ERP operation bound to the starting login. */
export function portalTransportFor(enrollment: string, signal?: AbortSignal) {
  const generation = sessionGeneration;
  const isCurrent = () =>
    generation === sessionGeneration && loadSession()?.enrollment === enrollment;
  async function scoped<T>(request: () => Promise<T>, activeSignal = signal): Promise<T> {
    activeSignal?.throwIfAborted();
    if (!isCurrent()) throw new SessionExpiredError();
    const result = await request();
    activeSignal?.throwIfAborted();
    if (!isCurrent()) throw new SessionExpiredError();
    return result;
  }
  return {
    isCurrent,
    postEncrypted: (path: string, payload: Record<string, unknown>, opts?: { timeout?: number; signal?: AbortSignal }) =>
      scoped(() => postPortal(path, payload, { ...opts, signal: opts?.signal ?? signal }), opts?.signal),
    getEncrypted: (path: string) => scoped(() => getPortal(path, { signal })),
    getBuffer: (path: string) => scoped(() => getBuffer(path, { signal })),
  };
}
