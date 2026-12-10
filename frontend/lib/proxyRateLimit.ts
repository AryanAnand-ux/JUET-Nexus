import { createHash } from "node:crypto";

// Increment and set the expiry atomically across serverless instances.
const COUNTER_SCRIPT =
  "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],60) end; return n";

export async function exceedsProxyRateLimit(headers: Headers, isAuth: boolean): Promise<boolean> {
  const url = process.env.PROXY_RATE_LIMIT_REST_API_URL;
  const token = process.env.PROXY_RATE_LIMIT_REST_API_TOKEN;
  if (!url || !token) return false;

  // Vercel supplies this header. Ignore caller-supplied forwarding headers elsewhere.
  const ip = process.env.VERCEL === "1" ? headers.get("x-vercel-forwarded-for") : null;
  const client = createHash("sha256").update(ip?.split(",")[0].trim() || "shared").digest("hex");
  const key = `juet:proxy:${isAuth ? "auth" : "data"}:${client}`;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(["EVAL", COUNTER_SCRIPT, "1", key]),
      cache: "no-store",
      signal: AbortSignal.timeout(1000),
    });
    if (!response.ok) throw new Error("Counter unavailable");
    const { result } = await response.json();
    if (typeof result !== "number") throw new Error("Invalid counter");
    return result > (isAuth ? 120 : 1200);
  } catch {
    // A counter outage must not take down the student portal.
    console.warn("Proxy rate-limit counter unavailable");
    return false;
  }
}
