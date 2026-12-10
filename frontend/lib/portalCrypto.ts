/**
 * portalCrypto.ts
 * JWT payload and expiry helpers for CampusLynx sessions.
 */

export function decodeJwtPayload(token: string): Record<string, unknown> {
  try {
    const part = token.split(".")[1];
    return JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/")));
  } catch {
    return {};
  }
}

/** Returns the JWT expiry as a Unix timestamp (seconds). */
export function jwtExpiry(token: string): number {
  const payload = decodeJwtPayload(token);
  return typeof payload.exp === "number" ? payload.exp : 0;
}

/** True if the token is expired or will expire within `bufferSec` seconds. */
export function isTokenExpired(token: string, bufferSec = 60): boolean {
  if (!token) return true;
  return jwtExpiry(token) - bufferSec < Date.now() / 1000;
}
