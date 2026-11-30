import test from "node:test";
import assert from "node:assert/strict";
import {
  buildProxyHeaders,
  createProxyRateLimiter,
  getTrustedClientIp,
  isAllowedProxyMethod,
  isJsonContentType,
  resolveProxyEndpoint,
  sanitizeProxyPayload,
} from "../app/api/proxy/proxySecurity.ts";

const localName = "YWJjZA==";

test("proxy only resolves known ERP endpoints and allowed methods", () => {
  const captcha = resolveProxyEndpoint(["token", "getcaptcha"]);
  const marks = resolveProxyEndpoint(["studentsexamview", "getstudent-exammarks"]);

  assert.ok(captcha);
  assert.ok(marks);
  assert.equal(isAllowedProxyMethod(captcha, "GET"), true);
  assert.equal(isAllowedProxyMethod(captcha, "POST"), false);
  assert.equal(isAllowedProxyMethod(marks, "POST"), true);
  assert.equal(isAllowedProxyMethod(marks, "DELETE"), false);
  assert.equal(resolveProxyEndpoint(["admin", "users"]), null);
  assert.equal(resolveProxyEndpoint(["token", "..", "admin"]), null);
});

test("proxy permits only the fixed three-identifier marks PDF route", () => {
  const endpoint = resolveProxyEndpoint([
    "studentsexamview",
    "printstudent-exammarks",
    "12345",
    "7",
    "TEST-2",
  ]);

  assert.ok(endpoint);
  assert.equal(endpoint.rule.pdf, true);
  assert.equal(isAllowedProxyMethod(endpoint, "GET"), true);
  assert.equal(resolveProxyEndpoint(["studentsexamview", "printstudent-exammarks", "1", "2"]), null);
  assert.equal(resolveProxyEndpoint(["studentsexamview", "printstudent-exammarks", "..", "2", "3"]), null);
});

test("proxy forwards only required headers and validates authentication", () => {
  const grades = resolveProxyEndpoint(["studentgradecard", "getstudentgradecard"]);
  const headers = buildProxyHeaders(
    new Headers({
      authorization: "Bearer eyJhbGciOiJub25lIn0.eyJzdWIiOiIxMjMifQ.sig",
      localname: localName,
      "content-type": "application/json",
      cookie: "session=private",
      "x-forwarded-for": "203.0.113.1",
      "x-untrusted-header": "discard-me",
      accept: "text/html",
    }),
    grades!,
    "POST"
  );

  assert.equal(headers.ok, true);
  if (!headers.ok) return;
  assert.equal(headers.headers.Authorization, "Bearer eyJhbGciOiJub25lIn0.eyJzdWIiOiIxMjMifQ.sig");
  assert.equal(headers.headers.LocalName, localName);
  assert.equal(headers.headers["Content-Type"], "application/json");
  assert.equal(headers.headers.Accept, "application/json, text/plain, */*");
  assert.equal(headers.headers.cookie, undefined);
  assert.equal(headers.headers["x-forwarded-for"], undefined);
  assert.equal(headers.headers["x-untrusted-header"], undefined);

  const missingAuth = buildProxyHeaders(new Headers({ localname: localName }), grades!, "POST");
  assert.deepEqual(missingAuth, { ok: false, status: 401, message: "Authorization required" });
});

test("public auth routes ignore caller-supplied authorization and require a valid LocalName", () => {
  const preTokenCheck = resolveProxyEndpoint(["token", "pretoken-check"]);
  const headers = buildProxyHeaders(
    new Headers({ localname: localName, authorization: "Bearer attacker-supplied" }),
    preTokenCheck!,
    "POST"
  );

  assert.equal(headers.ok, true);
  if (headers.ok) assert.equal(headers.headers.Authorization, undefined);

  assert.equal(
    buildProxyHeaders(new Headers({ localname: "bad value" }), preTokenCheck!, "POST").ok,
    false
  );
});

test("proxy accepts JSON content types and rejects other payload types", () => {
  assert.equal(isJsonContentType("application/json"), true);
  assert.equal(isJsonContentType("application/json; charset=utf-8"), true);
  assert.equal(isJsonContentType("text/plain"), false);
  assert.equal(isJsonContentType(null), false);
});

test("all four authentication endpoints retain rate-limit policies", () => {
  for (const path of [
    ["token", "getcaptcha"],
    ["token", "pretoken-check"],
    ["token", "generatewebtoken"],
    ["token", "refreshTokenRequest"],
  ]) {
    assert.ok(resolveProxyEndpoint(path)?.rule.rateLimit);
  }
});

test("trusted rate-limit IP comes only from Vercel's forwarded-for header", () => {
  const vercelDeployment = { isVercel: true, isProduction: true };
  const requestHeaders = new Headers({
    "x-real-ip": "198.51.100.10",
    "x-forwarded-for": "203.0.113.10",
    "x-vercel-forwarded-for": "192.0.2.10",
  });

  assert.equal(getTrustedClientIp(requestHeaders, vercelDeployment), "192.0.2.10");
  assert.equal(
    getTrustedClientIp(
      new Headers({ "x-real-ip": "198.51.100.10", "x-forwarded-for": "203.0.113.10" }),
      { isVercel: false, isProduction: true }
    ),
    null
  );
  assert.equal(getTrustedClientIp(new Headers(), vercelDeployment), null);
  assert.equal(
    getTrustedClientIp(
      new Headers({ "x-vercel-forwarded-for": "192.0.2.10, 198.51.100.10" }),
      vercelDeployment
    ),
    null
  );
  assert.equal(
    getTrustedClientIp(
      new Headers({ "x-vercel-forwarded-for": "not-an-ip" }),
      vercelDeployment
    ),
    null
  );
});

test("changing spoofed x-real-ip and x-forwarded-for cannot bypass the shared IP limit", async () => {
  const limiter = createProxyRateLimiter({ environment: "test" });
  const captcha = resolveProxyEndpoint(["token", "getcaptcha"]);

  for (let i = 0; i < 60; i++) {
    const clientIp = getTrustedClientIp(
      new Headers({
        "x-real-ip": `198.51.100.${(i % 250) + 1}`,
        "x-forwarded-for": `203.0.113.${(i % 250) + 1}`,
        "x-vercel-forwarded-for": "192.0.2.10",
      }),
      { isVercel: true, isProduction: true }
    );
    assert.equal(clientIp, "192.0.2.10");
    assert.equal((await limiter(captcha!, clientIp!)).allowed, true);
  }

  const finalSpoofedAttempt = getTrustedClientIp(
    new Headers({
      "x-real-ip": "198.51.100.251",
      "x-forwarded-for": "203.0.113.251",
      "x-vercel-forwarded-for": "192.0.2.10",
    }),
    { isVercel: true, isProduction: true }
  );
  assert.equal((await limiter(captcha!, finalSpoofedAttempt!)).allowed, false);
});

test("non-Vercel development uses one shared bucket instead of caller IP headers", () => {
  const clientIp = getTrustedClientIp(
    new Headers({
      "x-real-ip": "198.51.100.10",
      "x-forwarded-for": "203.0.113.10",
      "x-vercel-forwarded-for": "192.0.2.10",
    }),
    { isVercel: false, isProduction: false }
  );
  assert.equal(clientIp, "local-development");
});

test("encrypted ERP payloads must be canonical base64, while refresh JSON is schema-checked", () => {
  const gradeRequest = resolveProxyEndpoint(["studentgradecard", "getstudentgradecard"]);
  const refreshRequest = resolveProxyEndpoint(["token", "refreshTokenRequest"]);

  const encryptedBody = Buffer.from("YWJjZGVmZ2hpamtsbW5vcA==");
  assert.deepEqual(sanitizeProxyPayload(gradeRequest!, encryptedBody), encryptedBody);
  assert.equal(sanitizeProxyPayload(gradeRequest!, Buffer.from('{"arbitrary":true}')), null);
  assert.equal(sanitizeProxyPayload(gradeRequest!, Buffer.alloc(0)), null);

  assert.deepEqual(
    sanitizeProxyPayload(
      refreshRequest!,
      Buffer.from(JSON.stringify({ username: "221B001", tokendate: "2026-11-30" }))
    ),
    Buffer.from(JSON.stringify({ username: "221B001", tokendate: "2026-11-30" }))
  );
  assert.equal(
    sanitizeProxyPayload(
      refreshRequest!,
      Buffer.from(JSON.stringify({ username: "221B001", tokendate: "today", extra: "no" }))
    ),
    null
  );
  assert.equal(sanitizeProxyPayload(refreshRequest!, Buffer.from("not-json")), null);
});

test("local authentication rate limits block repeated requests and reset by window", async () => {
  let currentTime = 10_000;
  const limiter = createProxyRateLimiter({ environment: "test", now: () => currentTime });
  const captcha = resolveProxyEndpoint(["token", "getcaptcha"]);

  for (let i = 0; i < 60; i++) {
    assert.equal((await limiter(captcha!, "192.0.2.4")).allowed, true);
  }
  const limited = await limiter(captcha!, "192.0.2.4");
  assert.equal(limited.allowed, false);
  assert.equal(limited.retryAfterSeconds, 600);

  currentTime += 600_000;
  assert.equal((await limiter(captcha!, "192.0.2.4")).allowed, true);
});

test("production fails closed when shared rate-limit configuration is missing", async () => {
  const limiter = createProxyRateLimiter({ environment: "production", restApiUrl: "", restApiToken: "" });
  const preTokenCheck = resolveProxyEndpoint(["token", "pretoken-check"]);

  assert.deepEqual(await limiter(preTokenCheck!, "192.0.2.4"), {
    allowed: false,
    unavailable: true,
  });
});

test("production fails closed when the shared rate-limit service is unreachable", async () => {
  const limiter = createProxyRateLimiter({
    environment: "production",
    restApiUrl: "https://redis.example.test",
    restApiToken: "unit-test-rate-limit-credential",
    fetcher: async () => {
      throw new Error("connection failed");
    },
  });
  const preTokenCheck = resolveProxyEndpoint(["token", "pretoken-check"]);

  assert.deepEqual(await limiter(preTokenCheck!, "192.0.2.4"), {
    allowed: false,
    unavailable: true,
  });
});

test("shared rate-limit service uses an atomic Redis counter and blocks at the configured limit", async () => {
  let requestBody: unknown;
  let requestAuthorization: string | null = null;
  const limiter = createProxyRateLimiter({
    environment: "production",
    restApiUrl: "https://redis.example.test",
    restApiToken: "unit-test-rate-limit-credential",
    fetcher: async (_url, init) => {
      requestBody = JSON.parse(String(init?.body));
      requestAuthorization = new Headers(init?.headers).get("authorization");
      return Response.json({ result: [31, 2500] });
    },
  });
  const preTokenCheck = resolveProxyEndpoint(["token", "pretoken-check"]);

  const result = await limiter(preTokenCheck!, "192.0.2.4");
  assert.equal(result.allowed, false);
  assert.equal(result.retryAfterSeconds, 3);
  assert.equal(requestAuthorization, "Bearer unit-test-rate-limit-credential");
  assert.ok(Array.isArray(requestBody));
  assert.equal(requestBody[0], "EVAL");
  assert.equal(requestBody[2], "1");
  assert.equal(requestBody[4], "600000");
});
