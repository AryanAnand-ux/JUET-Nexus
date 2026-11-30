/**
 * Resolve whether the CampusLynx HTTPS connection must verify its certificate.
 * Verification is always enabled unless development explicitly opts out.
 */
export function resolvePortalTlsVerification(
  value: string | undefined,
  nodeEnv: string | undefined
): boolean {
  if (value === undefined || value === "true") {
    return true;
  }

  if (value === "false" && nodeEnv === "development") {
    return false;
  }

  if (value === "false") {
    throw new Error(
      "PORTAL_REJECT_UNAUTHORIZED=false is allowed only when NODE_ENV=development"
    );
  }

  throw new Error(
    'Invalid PORTAL_REJECT_UNAUTHORIZED value; expected "true" or development-only "false"'
  );
}
