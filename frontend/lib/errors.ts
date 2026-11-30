/**
 * errors.ts
 *
 * Shared error types for the portal client.
 */

export class PortalError extends Error {
  code: string;
  httpStatus?: number;
  status?: number;
  data?: unknown;

  constructor(
    message: string,
    optsOrStatus: { code?: string; httpStatus?: number } | number = {},
    data?: unknown
  ) {
    super(message);
    this.name = "PortalError";
    if (typeof optsOrStatus === "number") {
      this.httpStatus = optsOrStatus;
      this.status = optsOrStatus;
      this.code = optsOrStatus === 401 || optsOrStatus === 403 ? "SESSION_EXPIRED" : "PORTAL_ERROR";
      this.data = data;
    } else {
      this.code = optsOrStatus.code ?? "PORTAL_ERROR";
      this.httpStatus = optsOrStatus.httpStatus;
      this.status = optsOrStatus.httpStatus;
    }
  }
}

export class SessionExpiredError extends PortalError {
  constructor(httpStatus: number, message = "Your session has expired. Please sign in again.") {
    super(message, { code: "SESSION_EXPIRED", httpStatus });
    this.name = "SessionExpiredError";
  }
}

export class NetworkError extends PortalError {
  constructor(message = "Network error. Please check your connection.", httpStatus?: number) {
    super(message, { code: "NETWORK_ERROR", httpStatus });
    this.name = "NetworkError";
  }
}

export class RequestTimeoutError extends PortalError {
  constructor(message = "JUET's portal took too long to respond. Please retry.") {
    super(message, { code: "REQUEST_TIMEOUT" });
    this.name = "RequestTimeoutError";
  }
}

export function isPortalAuthStatus(status: number): boolean {
  return status === 401 || status === 403;
}

export function canAttemptSessionRecovery(
  skipRefresh: boolean,
  authTriggered: boolean,
  didRecover: boolean,
  preemptiveFailed: boolean,
  authAttempted: boolean
): boolean {
  if (skipRefresh) return false;
  return authTriggered
    ? !authAttempted && (!didRecover || preemptiveFailed)
    : !didRecover;
}

export function isAuthenticationFailure(error: unknown): boolean {
  return (
    error instanceof PortalError &&
      error.code === "SESSION_EXPIRED" &&
      error.httpStatus !== undefined &&
      isPortalAuthStatus(error.httpStatus)
  );
}

export function canOfferSignIn(errorCode?: string): boolean {
  return (
    errorCode === "NO_SESSION" ||
    errorCode === "SESSION_EXPIRED" ||
    errorCode === "SESSION_RENEWING"
  );
}

export function isTransientPortalFailure(error: unknown): boolean {
  return (
    error instanceof NetworkError ||
    error instanceof RequestTimeoutError ||
    (error instanceof PortalError &&
      error.httpStatus !== undefined &&
      [502, 503, 504].includes(error.httpStatus))
  );
}

export function isPortalFailureEnvelope(body: unknown): boolean {
  if (!body || typeof body !== "object") return false;
  const payload = body as {
    error?: unknown;
    success?: unknown;
    status?: { responseStatus?: unknown; errors?: unknown };
  };
  const rawResponseStatus = String(payload.status?.responseStatus ?? "").trim();
  const responseStatus = rawResponseStatus.toLowerCase();
  const errors = payload.status?.errors;
  const hasErrors = Array.isArray(errors) ? errors.length > 0 : Boolean(errors);
  return (
    payload.success === false ||
    Boolean(payload.error) ||
    hasErrors ||
    (Boolean(rawResponseStatus) && responseStatus !== "success")
  );
}

export function isValidatedNetworkResponse(
  status: number,
  body: unknown,
  contentType?: string | null
): boolean {
  if (status === 204) return true;
  if (status < 200 || status >= 500 || body == null) return false;
  if (typeof body === "string" && !body.trim()) return false;
  if (
    contentType?.toLowerCase().includes("json") &&
    (typeof body !== "object" || body === null)
  ) {
    return false;
  }
  if (body && typeof body === "object" && "status" in body) {
    const portalStatus = (body as { status?: { responseStatus?: unknown } }).status;
    if (portalStatus && typeof portalStatus === "object") {
      return String(portalStatus.responseStatus ?? "").toLowerCase() === "success";
    }
  }
  return !isPortalFailureEnvelope(body);
}

export function dispatchNetworkResponseResult(
  target: EventTarget,
  status: number,
  body: unknown,
  contentType?: string | null
): boolean {
  const recovered = isValidatedNetworkResponse(status, body, contentType);
  if (recovered) target.dispatchEvent(new Event("juet:network-recovered"));
  return recovered;
}

function abortError(signals: AbortSignal[]): Error {
  const signal = signals.find((item) => item.aborted);
  if (signal?.reason instanceof Error) return signal.reason;
  return new DOMException("The request was cancelled.", "AbortError");
}

function waitBeforeRetry(delayMs: number, signals: AbortSignal[]): Promise<void> {
  if (signals.some((signal) => signal.aborted)) {
    return Promise.reject(abortError(signals));
  }
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      signals.forEach((signal) => signal.removeEventListener("abort", onAbort));
    };
    const onAbort = () => {
      cleanup();
      reject(abortError(signals));
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, delayMs);
    signals.forEach((signal) => signal.addEventListener("abort", onAbort, { once: true }));
    if (signals.some((signal) => signal.aborted)) onAbort();
  });
}

const TRANSIENT_RETRY_DELAYS_MS = [1_000, 2_500, 5_000];

export async function retryTransientRequest<T>(
  request: () => Promise<T>,
  options: {
    delays?: number[];
    resumeDelayMs?: number;
    maxCycles?: number;
    signals?: AbortSignal[];
    onRetry?: () => void;
    onExhausted?: () => void;
    onResume?: () => void;
  } = {}
): Promise<T> {
  const delays = options.delays ?? TRANSIENT_RETRY_DELAYS_MS;
  const maxCycles = options.maxCycles ?? 2;
  const signals = options.signals ?? [];
  for (let cycle = 0; cycle < maxCycles; cycle++) {
    for (let attempt = 0; ; attempt++) {
      if (signals.some((signal) => signal.aborted)) throw abortError(signals);
      try {
        const result = await request();
        return result;
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") throw error;
        const retryable = isTransientPortalFailure(error);
        if (!retryable || attempt >= delays.length) {
          const batchExhausted = retryable && attempt >= delays.length;
          const retryPolicyExhausted = batchExhausted && cycle === maxCycles - 1;
          if (retryPolicyExhausted && typeof window !== "undefined") {
            window.dispatchEvent(new Event("juet:network-recovery-failed"));
          }
          if (retryPolicyExhausted) options.onExhausted?.();
          if (!retryable || cycle === maxCycles - 1) throw error;

          await waitBeforeRetry(options.resumeDelayMs ?? 30_000, signals);
          if (typeof window !== "undefined") {
            window.dispatchEvent(new Event("juet:network-interrupted"));
          }
          options.onResume?.();
          break;
        }
        options.onRetry?.();
        await waitBeforeRetry(delays[attempt], signals);
      }
    }
  }
  throw new Error("Network retry cycles ended unexpectedly.");
}

export type TokenRefreshClassification =
  | "success"
  | "rejected"
  | "network-error"
  | "timeout"
  | "upstream-error"
  | "invalid-response"
  | "unavailable";

export function classifyTokenRefreshResponse(
  httpStatus: number,
  body: unknown
): TokenRefreshClassification {
  if (isPortalAuthStatus(httpStatus)) return "rejected";
  if (httpStatus >= 500) return "upstream-error";
  if (httpStatus < 200 || httpStatus >= 300) return "unavailable";
  if (!body || typeof body !== "object") return "invalid-response";
  const response = (body as { response?: { msg?: unknown } }).response;
  return response?.msg === "Success" ? "success" : "invalid-response";
}

export function classifyTokenRefreshFailure(error: unknown): TokenRefreshClassification {
  if (error instanceof PortalError && error.httpStatus !== undefined && error.httpStatus >= 500) {
    return "upstream-error";
  }
  if (error instanceof RequestTimeoutError) return "timeout";
  if (error instanceof NetworkError || error instanceof TypeError) return "network-error";
  return "unavailable";
}

export function shouldUseSilentRelogin(
  refreshOutcome: TokenRefreshClassification,
  initiatedByAuthResponse: boolean
): boolean {
  return initiatedByAuthResponse && refreshOutcome === "rejected";
}

/** Map a raw portal response body + HTTP status to a typed PortalError. */
export function toPortalError(
  body: Record<string, unknown> | null,
  httpStatus: number,
  options: { treatAuthStatusAsSession?: boolean } = {}
): PortalError {
  const msg =
    (body?.message as string) ||
    (body?.error as string) ||
    (body?.status as Record<string, string>)?.message ||
    `Portal error (HTTP ${httpStatus})`;

  const rawCode =
    (body?.code as string) ||
    (body?.status as Record<string, string>)?.responseStatus;

  if (isPortalAuthStatus(httpStatus) && options.treatAuthStatusAsSession !== false) {
    return new SessionExpiredError(httpStatus);
  }

  if (httpStatus === 502 || httpStatus === 503 || httpStatus === 504) {
    return new NetworkError(msg, httpStatus);
  }

  const code =
    rawCode === "SESSION_EXPIRED" ||
    (options.treatAuthStatusAsSession === false && isPortalAuthStatus(httpStatus))
      ? "PORTAL_ERROR"
      : rawCode;
  return new PortalError(msg, { code: code ?? "PORTAL_ERROR", httpStatus });
}
