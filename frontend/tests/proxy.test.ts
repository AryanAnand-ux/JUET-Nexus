import test from "node:test";
import assert from "node:assert/strict";
import https from "node:https";
import { Readable } from "node:stream";
import { EventEmitter } from "node:events";
import type { NextRequest } from "next/server";
import { GET, POST } from "../app/api/proxy/[...path]/route.ts";

test("proxy accepts dashboard routes only with the expected method and verifies TLS", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ result: 1 }));
  const observedTls: (boolean | undefined)[] = [];
  const request = t.mock.method(https, "request", (options: https.RequestOptions) => {
    observedTls.push(options.rejectUnauthorized);
    throw new Error("mock upstream unavailable");
  });
  async function check(path: string, method: "GET" | "POST", status: number) {
    const nextUrl = new URL("https://localhost/api/proxy/" + path);
    const req = Object.assign(new Request(nextUrl, { method }), { nextUrl }) as NextRequest;
    const handler = method === "GET" ? GET : POST;
    const res = await handler(req, { params: Promise.resolve({ path: path.split("/") }) });
    assert.equal(res.status, status);
  }
  await check("token/getcaptcha", "POST", 404);
  await check("unlisted/path", "GET", 404);
  await check("studentsexamview/printstudent-exammarks/1/2", "GET", 404);
  assert.equal(request.mock.callCount(), 0);
  await check("token/getcaptcha", "GET", 502);
  await check("studentsexamview/printstudent-exammarks/1/2/sem-3", "GET", 502);
  await check("studentgradecard/getregistrationList", "POST", 502);
  assert.deepEqual(observedTls, [true, true, true]);
});

test("configured shared limit returns 429 before forwarding login traffic", async (t) => {
  const priorUrl = process.env.PROXY_RATE_LIMIT_REST_API_URL;
  const priorToken = process.env.PROXY_RATE_LIMIT_REST_API_TOKEN;
  process.env.PROXY_RATE_LIMIT_REST_API_URL = "https://counter.invalid";
  process.env.PROXY_RATE_LIMIT_REST_API_TOKEN = "test";
  t.after(() => {
    if (priorUrl === undefined) delete process.env.PROXY_RATE_LIMIT_REST_API_URL;
    else process.env.PROXY_RATE_LIMIT_REST_API_URL = priorUrl;
    if (priorToken === undefined) delete process.env.PROXY_RATE_LIMIT_REST_API_TOKEN;
    else process.env.PROXY_RATE_LIMIT_REST_API_TOKEN = priorToken;
  });
  t.mock.method(globalThis, "fetch", async () => Response.json({ result: 121 }));
  const nextUrl = new URL("https://localhost/api/proxy/token/getcaptcha");
  const req = Object.assign(new Request(nextUrl), { nextUrl }) as NextRequest;
  const res = await GET(req, { params: Promise.resolve({ path: ["token", "getcaptcha"] }) });
  assert.equal(res.status, 429);
  assert.equal(res.headers.get("retry-after"), "60");
});

test("proxy preserves streamed PDF bytes and empty 204 responses", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ result: 1 }));
  let statusCode = 200;
  t.mock.method(https, "request", (_options: unknown, respond: (stream: Readable) => void) => {
    const chunks = statusCode === 200 ? [Buffer.from("%PDF-"), Buffer.from("body")] : [];
    return Object.assign(new EventEmitter(), {
      setTimeout() {},
      end() {
        respond(Object.assign(Readable.from(chunks), {
          statusCode, headers: { "content-type": "application/pdf" },
        }));
      },
    });
  });
  const path = ["studentsexamview", "printstudent-exammarks", "1", "2", "sem-3"];
  const nextUrl = new URL("https://localhost/api/proxy/" + path.join("/"));
  const req = Object.assign(new Request(nextUrl), { nextUrl }) as NextRequest;
  const context = { params: Promise.resolve({ path }) };
  const pdf = await GET(req, context);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get("content-type"), "application/pdf");
  assert.equal(await pdf.text(), "%PDF-body");
  statusCode = 204;
  const empty = await GET(req, context);
  assert.equal(empty.status, 204);
  assert.equal(empty.body, null);
});

test("proxy rejects malformed path segments before forwarding", async (t) => {
  const priorUrl = process.env.PROXY_RATE_LIMIT_REST_API_URL;
  const priorToken = process.env.PROXY_RATE_LIMIT_REST_API_TOKEN;
  process.env.PROXY_RATE_LIMIT_REST_API_URL = "https://counter.invalid";
  process.env.PROXY_RATE_LIMIT_REST_API_TOKEN = "test";
  t.after(() => {
    if (priorUrl === undefined) delete process.env.PROXY_RATE_LIMIT_REST_API_URL;
    else process.env.PROXY_RATE_LIMIT_REST_API_URL = priorUrl;
    if (priorToken === undefined) delete process.env.PROXY_RATE_LIMIT_REST_API_TOKEN;
    else process.env.PROXY_RATE_LIMIT_REST_API_TOKEN = priorToken;
  });

  const counter = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ result: 1 })
  );
  const upstream = t.mock.method(https, "request", () => {
    throw new Error("Invalid requests must not reach upstream");
  });

  const invalidPaths = [
    [],
    ["token", ".."],
    ["token", "."],
    ["token", "invalid/path"],
  ];

  for (const path of invalidPaths) {
    const nextUrl = new URL("https://localhost/api/proxy/token/getcaptcha");
    const req = Object.assign(new Request(nextUrl), { nextUrl }) as NextRequest;
    const res = await GET(req, { params: Promise.resolve({ path }) });

    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { message: "Invalid proxy path" });
  }

  assert.equal(counter.mock.callCount(), 0);
  assert.equal(upstream.mock.callCount(), 0);
});

test("proxy rejects oversized declared and actual request bodies", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ result: 1 }));
  const upstream = t.mock.method(https, "request", () => {
    throw new Error("Oversized requests must not reach upstream");
  });

  const maxBytes = 512 * 1024;
  const path = ["studentsgpacgpa", "loadData"];
  const nextUrl = new URL("https://localhost/api/proxy/" + path.join("/"));

  const requests = [
    new Request(nextUrl, {
      method: "POST",
      headers: { "content-length": String(maxBytes + 1) },
      body: "{}",
    }),
    new Request(nextUrl, {
      method: "POST",
      body: "x".repeat(maxBytes + 1),
    }),
  ];

  for (const request of requests) {
    const req = Object.assign(request, { nextUrl }) as NextRequest;
    const res = await POST(req, { params: Promise.resolve({ path }) });

    assert.equal(res.status, 413);
    assert.deepEqual(await res.json(), {
      status: { responseStatus: "Failure" },
      message: "Payload Too Large",
    });
  }

  assert.equal(upstream.mock.callCount(), 0);
});
