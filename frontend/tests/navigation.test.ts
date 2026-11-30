import test from "node:test";
import assert from "node:assert/strict";
import { shouldRefreshDashboardOnNavigation } from "../lib/navigation.ts";

test("valid cached dashboard skips revalidation only on browser back/forward restoration", () => {
  assert.equal(shouldRefreshDashboardOnNavigation("back_forward"), false);
  assert.equal(shouldRefreshDashboardOnNavigation("navigate"), true);
  assert.equal(shouldRefreshDashboardOnNavigation("reload"), true);
  assert.equal(shouldRefreshDashboardOnNavigation(undefined), true);
});
