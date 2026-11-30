import test from "node:test";
import assert from "node:assert/strict";
import { shouldShowConnectionBanner } from "../lib/networkStatus.ts";
import {
  isAuthenticationFailure,
  canOfferSignIn,
  isPortalAuthStatus,
  canAttemptSessionRecovery,
  isPortalFailureEnvelope,
  isValidatedNetworkResponse,
  dispatchNetworkResponseResult,
  classifyTokenRefreshFailure,
  isTransientPortalFailure,
  NetworkError,
  PortalError,
  RequestTimeoutError,
  SessionExpiredError,
  classifyTokenRefreshResponse,
  retryTransientRequest,
  shouldUseSilentRelogin,
  toPortalError,
} from "../lib/errors.ts";

test("only HTTP 401 and 403 responses are classified as authentication failures", () => {
  assert.equal(isPortalAuthStatus(401), true);
  assert.equal(isPortalAuthStatus(403), true);
  assert.equal(isPortalAuthStatus(502), false);
  assert.equal(isPortalAuthStatus(504), false);
  assert.ok(isAuthenticationFailure(toPortalError(null, 401)));
  assert.ok(isAuthenticationFailure(toPortalError(null, 403)));
  assert.ok(isAuthenticationFailure(new SessionExpiredError(401)));
  assert.equal(isAuthenticationFailure(new SessionExpiredError(500)), false);

  const gatewayError = toPortalError({ message: "Session expired: upstream unreachable" }, 502);
  const serverError = toPortalError(
    { code: "SESSION_EXPIRED", message: "Unauthorized" },
    500
  );

  assert.ok(gatewayError instanceof NetworkError);
  assert.equal(isAuthenticationFailure(gatewayError), false);
  assert.equal(isAuthenticationFailure(serverError), false);
  assert.equal(serverError.code, "PORTAL_ERROR");
  const missingSession = new PortalError("No active session", { code: "NO_SESSION" });
  assert.equal(isAuthenticationFailure(missingSession), false);
  assert.equal(canOfferSignIn(missingSession.code), true);
  assert.equal(canOfferSignIn("PORTAL_ERROR"), false);
  assert.equal(isAuthenticationFailure(toPortalError({ code: "SESSION_EXPIRED" }, 200)), false);
});

test("login endpoint 401 errors do not become session recovery failures", () => {
  const invalidPassword = new PortalError("Invalid password", {
    code: "INVALID_PASSWORD",
    httpStatus: 401,
  });
  const invalidCaptcha = new PortalError("Invalid captcha", {
    code: "INVALID_CAPTCHA",
    httpStatus: 403,
  });
  const loginHttpError = toPortalError(
    { code: "SESSION_EXPIRED", message: "Invalid credentials" },
    401,
    { treatAuthStatusAsSession: false }
  );

  assert.equal(isAuthenticationFailure(invalidPassword), false);
  assert.equal(isAuthenticationFailure(invalidCaptcha), false);
  assert.equal(isAuthenticationFailure(loginHttpError), false);
});

test("transient failures get two bounded retry batches before stopping", async () => {
  let attempts = 0;
  let retries = 0;
  let exhausted = 0;
  let resumed = 0;
  await assert.rejects(
    retryTransientRequest(
      async () => {
        attempts++;
        throw new RequestTimeoutError();
      },
      {
        delays: [0, 0, 0],
        resumeDelayMs: 0,
        onRetry: () => retries++,
        onExhausted: () => exhausted++,
        onResume: () => resumed++,
      }
    ),
    RequestTimeoutError
  );
  assert.equal(attempts, 8);
  assert.equal(retries, 6);
  assert.equal(exhausted, 1);
  assert.equal(resumed, 1);
});

test("a transient failure retries and resolves after a successful request", async () => {
  let attempts = 0;
  const value = await retryTransientRequest(
    async () => {
      attempts++;
      if (attempts < 3) throw new NetworkError();
      return "recovered";
    },
    { delays: [0, 0, 0], resumeDelayMs: 0 }
  );
  assert.equal(value, "recovered");
  assert.equal(attempts, 3);
});

test("non-authentication failures are not retried", async () => {
  let attempts = 0;
  const error = new PortalError("Bad request", { httpStatus: 400 });
  await assert.rejects(
    retryTransientRequest(async () => {
      attempts++;
      throw error;
    }, { delays: [0] }),
    error
  );
  assert.equal(attempts, 1);
});

test("HTTP 502/503/504 failures exhaust recovery instead of succeeding", async () => {
  for (const status of [502, 503, 504]) {
    let exhausted = 0;
    const error = toPortalError({ message: "Upstream failure" }, status);
    await assert.rejects(
      retryTransientRequest(async () => { throw error; }, {
        delays: [],
        maxCycles: 1,
        resumeDelayMs: 0,
        onExhausted: () => exhausted++,
      }),
      error
    );
    assert.equal(exhausted, 1);
  }
});

test("unrelated 5xx responses do not retry", async () => {
  for (const status of [500, 501, 505]) {
    let attempts = 0;
    let exhausted = 0;
    const error = toPortalError({ message: "Upstream failure" }, status);
    assert.equal(isTransientPortalFailure(error), false);
    await assert.rejects(retryTransientRequest(async () => {
      attempts++;
      throw error;
    }, { delays: [0], onExhausted: () => exhausted++ }), error);
    assert.equal(attempts, 1);
    assert.equal(exhausted, 0);
  }
});

test("connection interruption banner stays hidden during refresh while final outage stays visible", () => {
  assert.equal(shouldShowConnectionBanner("reconnecting", true), false);
  assert.equal(shouldShowConnectionBanner("reconnecting", false), true);
  assert.equal(shouldShowConnectionBanner("unavailable", true), true);
  assert.equal(shouldShowConnectionBanner("offline", true), true);
  assert.equal(shouldShowConnectionBanner("online", false), false);
});

test("retry backoff can be cancelled by logout or session change", async () => {
  const controller = new AbortController();
  let attempts = 0;
  const pending = retryTransientRequest(async () => {
    attempts++;
    throw new NetworkError();
  }, {
    delays: [],
    resumeDelayMs: 60_000,
    signals: [controller.signal],
  });
  await new Promise((resolve) => setImmediate(resolve));
  controller.abort(new DOMException("Logged out", "AbortError"));
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(attempts, 1);
});

test("a request resumes after its first bounded retry batch and reports recovery", async () => {
  let attempts = 0;
  let resumed = 0;
  const result = await retryTransientRequest(async () => {
    attempts++;
    if (attempts <= 2) throw new RequestTimeoutError();
    return "online";
  }, { delays: [0], resumeDelayMs: 0, onResume: () => resumed++ });
  assert.equal(result, "online");
  assert.equal(attempts, 3);
  assert.equal(resumed, 1);
});

test("new-user initial fetch stays loading through transient retries without an unavailable banner", async () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const eventTarget = new EventTarget();
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: eventTarget,
  });

  let attempts = 0;
  let unavailableEvents = 0;
  eventTarget.addEventListener("juet:network-recovery-failed", () => unavailableEvents++);

  try {
    const data = await retryTransientRequest(async () => {
      attempts++;
      if (attempts === 1) throw new RequestTimeoutError();
      return { dashboard: "initial data" };
    }, { delays: [0], maxCycles: 2, resumeDelayMs: 0 });

    assert.deepEqual(data, { dashboard: "initial data" });
    assert.equal(attempts, 2);
    assert.equal(unavailableEvents, 0);
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("unavailable is signalled once after the final retry cycle fails", async () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const eventTarget = new EventTarget();
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: eventTarget,
  });

  let attempts = 0;
  let unavailableEvents = 0;
  eventTarget.addEventListener("juet:network-recovery-failed", () => unavailableEvents++);

  try {
    await assert.rejects(retryTransientRequest(async () => {
      attempts++;
      throw toPortalError(null, 503);
    }, { delays: [], maxCycles: 2, resumeDelayMs: 0 }));

    assert.equal(attempts, 2);
    assert.equal(unavailableEvents, 1);
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("refresh rejection, network failure, and HTTP 200 failure stay distinct", () => {
  assert.equal(
    classifyTokenRefreshResponse(200, { response: { msg: "Success" } }),
    "success"
  );
  assert.equal(
    classifyTokenRefreshResponse(401, { response: { msg: "Unauthorized" } }),
    "rejected"
  );
  assert.equal(
    classifyTokenRefreshResponse(403, { response: { msg: "Forbidden" } }),
    "rejected"
  );
  assert.equal(
    classifyTokenRefreshResponse(200, { status: { responseStatus: "Failure" } }),
    "invalid-response"
  );
  assert.equal(classifyTokenRefreshResponse(503, { response: { msg: "Success" } }), "upstream-error");
  assert.equal(classifyTokenRefreshFailure(new NetworkError()), "network-error");
  assert.equal(classifyTokenRefreshFailure(new RequestTimeoutError()), "timeout");
  assert.equal(classifyTokenRefreshFailure(toPortalError(null, 504)), "upstream-error");
  assert.equal(isTransientPortalFailure(new NetworkError()), true);
  assert.equal(isTransientPortalFailure(new RequestTimeoutError()), true);
});

test("Tier-2 silent login requires an auth-triggered recovery and ERP rejection", () => {
  assert.equal(shouldUseSilentRelogin("rejected", true), true);
  assert.equal(shouldUseSilentRelogin("rejected", false), false);
  assert.equal(shouldUseSilentRelogin("unavailable", true), false);
  assert.equal(shouldUseSilentRelogin("network-error", true), false);
  assert.equal(shouldUseSilentRelogin("timeout", true), false);
  assert.equal(shouldUseSilentRelogin("upstream-error", true), false);
  assert.equal(shouldUseSilentRelogin("invalid-response", true), false);
  assert.equal(shouldUseSilentRelogin("success", true), false);
});

test("failed preemptive recovery still permits one fallback after genuine ERP 401/403", () => {
  for (const status of [401, 403]) {
    let didRecover = false;
    let preemptiveFailed = false;
    let authAttempted = false;

    assert.equal(canAttemptSessionRecovery(false, false, didRecover, preemptiveFailed, authAttempted), true);
    didRecover = true;
    preemptiveFailed = true; // The preemptive token refresh failed.

    assert.equal(
      canAttemptSessionRecovery(false, isPortalAuthStatus(status), didRecover, preemptiveFailed, authAttempted),
      true
    );
    authAttempted = true;
    assert.equal(canAttemptSessionRecovery(false, true, didRecover, preemptiveFailed, authAttempted), false);
  }

  assert.equal(canAttemptSessionRecovery(false, true, true, false, false), false);
  assert.equal(canAttemptSessionRecovery(true, true, true, true, false), false);
});

test("recovery is signalled only for validated response bodies and statuses", () => {
  assert.equal(isPortalFailureEnvelope({ status: { responseStatus: "Failure" } }), true);
  assert.equal(isPortalFailureEnvelope({ error: "refresh rejected" }), true);
  assert.equal(isValidatedNetworkResponse(200, { status: { responseStatus: "Success" } }), true);
  assert.equal(isValidatedNetworkResponse(200, { status: { responseStatus: "Failure" } }), false);
  assert.equal(isValidatedNetworkResponse(200, { status: {} }), false);
  assert.equal(isValidatedNetworkResponse(200, { result: "ok" }), true);
  assert.equal(isValidatedNetworkResponse(200, { error: "invalid token" }), false);
  assert.equal(isValidatedNetworkResponse(200, undefined), false);
  assert.equal(isValidatedNetworkResponse(200, ""), false);
  assert.equal(isValidatedNetworkResponse(200, "not-json", "application/json"), false);
  for (const status of [500, 502, 503, 504]) {
    assert.equal(isValidatedNetworkResponse(status, { status: { responseStatus: "Success" } }), false);
  }
  assert.equal(isValidatedNetworkResponse(204, null), true);

  const target = new EventTarget();
  let recovered = 0;
  let failed = 0;
  target.addEventListener("juet:network-recovered", () => recovered++);
  target.addEventListener("juet:network-recovery-failed", () => failed++);
  for (const status of [500, 502, 503, 504]) {
    assert.equal(
      dispatchNetworkResponseResult(target, status, { status: { responseStatus: "Success" } }),
      false
    );
  }
  assert.equal(
    dispatchNetworkResponseResult(target, 200, { status: { responseStatus: "Failure" } }),
    false
  );
  assert.equal(
    dispatchNetworkResponseResult(target, 200, { status: { responseStatus: "Success" } }),
    true
  );
  assert.equal(recovered, 1);
  assert.equal(failed, 0);
});

test("all gateway and service timeout statuses are retryable but never auth failures", () => {
  for (const status of [502, 503, 504]) {
    const error = toPortalError({ code: "SESSION_EXPIRED" }, status);
    assert.equal(isAuthenticationFailure(error), false);
    assert.equal(error.code, "NETWORK_ERROR");
  }
});
