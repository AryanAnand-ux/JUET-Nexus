import test from "node:test";
import assert from "node:assert/strict";
import { resolvePortalTlsVerification } from "../lib/portalTlsConfig.ts";

test("TLS verification defaults to enabled when the setting is missing", () => {
  assert.equal(resolvePortalTlsVerification(undefined, "development"), true);
  assert.equal(resolvePortalTlsVerification(undefined, "production"), true);
  assert.equal(resolvePortalTlsVerification(undefined, undefined), true);
});

test('TLS verification remains enabled when explicitly set to "true"', () => {
  assert.equal(resolvePortalTlsVerification("true", "development"), true);
  assert.equal(resolvePortalTlsVerification("true", "production"), true);
});

test('an explicit "false" opt-out is accepted in development only', () => {
  assert.equal(resolvePortalTlsVerification("false", "development"), false);
});

test('an explicit "false" setting fails closed outside development', () => {
  for (const nodeEnv of ["production", "test", undefined]) {
    assert.throws(
      () => resolvePortalTlsVerification("false", nodeEnv),
      /allowed only when NODE_ENV=development/
    );
  }
});

test("invalid settings fail closed in development and production", () => {
  for (const value of ["", "TRUE", "0", "yes", " false "]) {
    for (const nodeEnv of ["development", "production"]) {
      assert.throws(
        () => resolvePortalTlsVerification(value, nodeEnv),
        /Invalid PORTAL_REJECT_UNAUTHORIZED value/
      );
    }
  }
});
