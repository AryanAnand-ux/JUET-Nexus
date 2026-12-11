import test from "node:test";
import assert from "node:assert/strict";
import https from "node:https";
import type { NextRequest } from "next/server";
import { GET, POST } from "../app/api/proxy/[...path]/route.ts";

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
