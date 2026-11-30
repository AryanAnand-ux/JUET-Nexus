import { createHash } from "node:crypto";
import { isIP } from "node:net";

interface RateLimitPolicy {
  limit: number;
  windowMs: number;
}

interface EndpointRule {
  methods: readonly ("GET" | "POST")[];
  requiresAuthorization: boolean;
  rateLimit?: RateLimitPolicy;
  pdf?: boolean;
}

export interface ResolvedProxyEndpoint {
  path: string;
  rule: EndpointRule;
}

const TEN_MINUTES = 10 * 60 * 1000;

const ENDPOINTS: Readonly<Record<string, EndpointRule>> = {
  "token/getcaptcha": {
    methods: ["GET"],
    requiresAuthorization: false,
    rateLimit: { limit: 60, windowMs: TEN_MINUTES },
  },
  "token/pretoken-check": {
    methods: ["POST"],
    requiresAuthorization: false,
    rateLimit: { limit: 30, windowMs: TEN_MINUTES },
  },
  "token/generatewebtoken": {
    methods: ["POST"],
    requiresAuthorization: false,
    rateLimit: { limit: 30, windowMs: TEN_MINUTES },
  },
  "token/refreshTokenRequest": {
    methods: ["POST"],
    requiresAuthorization: false,
    rateLimit: { limit: 120, windowMs: TEN_MINUTES },
  },
  "token/marqeelist": { methods: ["GET"], requiresAuthorization: true },
  "studentsgpacgpa/loadData": { methods: ["POST"], requiresAuthorization: true },
  "studentsgpacgpa/checkIfstudentmasterexist": { methods: ["POST"], requiresAuthorization: true },
  "studentsgpacgpa/getallsemesterdata": { methods: ["POST"], requiresAuthorization: true },
  "studentsexamview/getstudent-exammarks": { methods: ["POST"], requiresAuthorization: true },
  "studentcommonsontroller/getstudentexamevents": { methods: ["POST"], requiresAuthorization: true },
  "studentcommonsontroller/getsemestercode-withstudentexamevents": { methods: ["POST"], requiresAuthorization: true },
  "studentcommonsontroller/getsemestercode-exammarks": { methods: ["POST"], requiresAuthorization: true },
  "studentsttattview/getstudent-examschedule": { methods: ["POST"], requiresAuthorization: true },
  "studentgradecard/getstudentinfo": { methods: ["POST"], requiresAuthorization: true },
  "studentgradecard/getstudentgradecard": { methods: ["POST"], requiresAuthorization: true },
  "StudentClassAttendance/getstudentattendancedetail": { methods: ["POST"], requiresAuthorization: true },
  "StudentClassAttendance/getstudentsubjectpersentage": { methods: ["POST"], requiresAuthorization: true },
  "studentsexamview/printstudent-exammarks/{institute}/{registration}/{code}": {
    methods: ["GET"],
    requiresAuthorization: true,
    pdf: true,
  },
};

const AUTHORIZATION_EXEMPT_ENDPOINTS = new Set([
  "token/getcaptcha",
  "token/pretoken-check",
  "token/generatewebtoken",
  "token/refreshTokenRequest",
]);

const RATE_LIMIT_SCRIPT = [
  "local count = redis.call('INCR', KEYS[1])",
  "if count == 1 then redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[1])) end",
  "return { count, redis.call('PTTL', KEYS[1]) }",
].join("\n");

const MAX_LOCAL_RATE_LIMIT_KEYS = 5000;

export function resolveProxyEndpoint(segments: readonly string[]): ResolvedProxyEndpoint | null {
  if (!segments.length) return null;

  const path = segments.join("/");
  const exactRule = ENDPOINTS[path];
  if (exactRule) return { path, rule: exactRule };

  if (
    segments.length === 5 &&
    segments[0] === "studentsexamview" &&
    segments[1] === "printstudent-exammarks" &&
    segments.slice(2).every((segment) => /^[A-Za-z0-9._~-]+$/.test(segment) && segment !== "." && segment !== "..")
  ) {
    const dynamicPath = "studentsexamview/printstudent-exammarks/{institute}/{registration}/{code}";
    const rule = ENDPOINTS[dynamicPath];
    return { path: dynamicPath, rule };
  }

  return null;
}

export function isAllowedProxyMethod(endpoint: ResolvedProxyEndpoint, method: string): boolean {
  return endpoint.rule.methods.includes(method as "GET" | "POST");
}

export function isJsonContentType(value: string | null): boolean {
  return value?.split(";", 1)[0].trim().toLowerCase() === "application/json";
}

export function getTrustedClientIp(
  headers: Headers,
  deployment: { isVercel: boolean; isProduction: boolean }
): string | null {
  if (deployment.isVercel) {
    const vercelIp = headers.get("x-vercel-forwarded-for")?.trim() ?? "";
    if (vercelIp && !vercelIp.includes(",") && isIP(vercelIp) !== 0) return vercelIp;
  }

  if (deployment.isProduction) return null;
  return "local-development";
}

export function sanitizeProxyPayload(
  endpoint: ResolvedProxyEndpoint,
  body: Buffer
): Buffer | null {
  if (body.length === 0) return null;

  if (endpoint.path === "token/refreshTokenRequest") {
    try {
      const payload: unknown = JSON.parse(body.toString("utf8"));
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
      const record = payload as Record<string, unknown>;
      const keys = Object.keys(record).sort();
      if (
        keys.length !== 2 ||
        keys[0] !== "tokendate" ||
        keys[1] !== "username" ||
        typeof record.username !== "string" ||
        record.username.trim().length === 0 ||
        record.username.length > 128 ||
        typeof record.tokendate !== "string" ||
        record.tokendate.trim().length === 0 ||
        record.tokendate.length > 128
      ) {
        return null;
      }
      return Buffer.from(JSON.stringify({ username: record.username, tokendate: record.tokendate }));
    } catch {
      return null;
    }
  }

  const encryptedBody = body.toString("ascii");
  if (
    encryptedBody.length < 24 ||
    encryptedBody.length % 4 !== 0 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encryptedBody) ||
    Buffer.from(encryptedBody, "base64").toString("base64") !== encryptedBody
  ) {
    return null;
  }
  return body;
}

export type ProxyHeadersResult =
  | { ok: true; headers: Record<string, string> }
  | { ok: false; status: 400 | 401; message: string };

export function buildProxyHeaders(
  incoming: Headers,
  endpoint: ResolvedProxyEndpoint,
  method: string
): ProxyHeadersResult {
  const localName = incoming.get("localname")?.trim() ?? "";
  if (!/^[A-Za-z0-9+/]{1,256}={0,2}$/.test(localName)) {
    return { ok: false, status: 400, message: "Invalid request headers" };
  }

  const headers: Record<string, string> = {
    Origin: "https://studentportal.juet.ac.in",
    Referer: "https://studentportal.juet.ac.in/studentportal/",
    "Accept-Encoding": "identity",
    Accept: endpoint.rule.pdf
      ? "application/pdf, application/json, text/plain, */*"
      : "application/json, text/plain, */*",
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    LocalName: localName,
  };

  if (method === "POST") headers["Content-Type"] = "application/json";

  if (endpoint.rule.requiresAuthorization) {
    const authorization = incoming.get("authorization")?.trim() ?? "";
    if (!/^Bearer [\x21-\x7E]{1,4096}$/.test(authorization)) {
      return { ok: false, status: 401, message: "Authorization required" };
    }
    headers.Authorization = authorization;
  } else if (!AUTHORIZATION_EXEMPT_ENDPOINTS.has(endpoint.path)) {
    return { ok: false, status: 401, message: "Authorization required" };
  }

  return { ok: true, headers };
}

export interface RateLimitDecision {
  allowed: boolean;
  unavailable?: boolean;
  retryAfterSeconds?: number;
}

interface RateLimiterOptions {
  environment?: string;
  restApiUrl?: string;
  restApiToken?: string;
  fetcher?: typeof fetch;
  now?: () => number;
}

export function createProxyRateLimiter(options: RateLimiterOptions = {}) {
  const environment = options.environment ?? process.env.NODE_ENV ?? "development";
  const restApiUrl = options.restApiUrl ?? process.env.PROXY_RATE_LIMIT_REST_API_URL;
  const restApiToken = options.restApiToken ?? process.env.PROXY_RATE_LIMIT_REST_API_TOKEN;
  const fetcher = options.fetcher ?? fetch;
  const now = options.now ?? Date.now;
  const localCounters = new Map<string, { count: number; resetAt: number }>();

  return async function checkProxyRateLimit(
    endpoint: ResolvedProxyEndpoint,
    clientIp: string
  ): Promise<RateLimitDecision> {
    const policy = endpoint.rule.rateLimit;
    if (!policy) return { allowed: true };

    const ipHash = createHash("sha256").update(clientIp).digest("hex");
    const key = `juet:proxy:rate:${endpoint.path}:${ipHash}`;

    if (!restApiUrl || !restApiToken) {
      if (environment === "production") return { allowed: false, unavailable: true };

      const currentTime = now();
      const current = localCounters.get(key);
      if (!current || current.resetAt <= currentTime) {
        if (localCounters.size >= MAX_LOCAL_RATE_LIMIT_KEYS) {
          for (const [storedKey, counter] of localCounters) {
            if (counter.resetAt <= currentTime) localCounters.delete(storedKey);
          }
          if (localCounters.size >= MAX_LOCAL_RATE_LIMIT_KEYS) {
            return { allowed: false, unavailable: true };
          }
        }
        localCounters.set(key, { count: 1, resetAt: currentTime + policy.windowMs });
        return { allowed: true };
      }

      current.count += 1;
      const retryAfterSeconds = Math.max(1, Math.ceil((current.resetAt - currentTime) / 1000));
      return {
        allowed: current.count <= policy.limit,
        retryAfterSeconds: current.count > policy.limit ? retryAfterSeconds : undefined,
      };
    }

    let serviceUrl: URL;
    try {
      serviceUrl = new URL(restApiUrl);
    } catch {
      return { allowed: false, unavailable: true };
    }
    if (serviceUrl.protocol !== "https:") return { allowed: false, unavailable: true };

    try {
      const response = await fetcher(serviceUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${restApiToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(["EVAL", RATE_LIMIT_SCRIPT, "1", key, String(policy.windowMs)]),
        signal: AbortSignal.timeout(1500),
      });
      if (!response.ok) return { allowed: false, unavailable: true };

      const payload = (await response.json()) as { result?: unknown };
      const result = payload?.result;
      if (
        !Array.isArray(result) ||
        typeof result[0] !== "number" ||
        typeof result[1] !== "number"
      ) {
        return { allowed: false, unavailable: true };
      }

      const retryAfterSeconds = Math.max(1, Math.ceil(result[1] / 1000));
      return {
        allowed: result[0] <= policy.limit,
        retryAfterSeconds: result[0] > policy.limit ? retryAfterSeconds : undefined,
      };
    } catch {
      return { allowed: false, unavailable: true };
    }
  };
}
