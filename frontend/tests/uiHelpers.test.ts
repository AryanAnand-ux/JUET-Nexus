import test from "node:test";
import assert from "node:assert/strict";
import { formatEnrollment, isValidEnrollment } from "../utils/formatters.ts";
import {
  DASHBOARD_NAV_LABELS,
  isDashboardNavActive,
} from "../utils/dashboardNav.ts";

test("enrollment formatter and validator accept standard uppercase IDs", () => {
  assert.equal(formatEnrollment("24bcs-100 "), "24BCS100");
  assert.equal(isValidEnrollment("24BCS100"), true);
  assert.equal(isValidEnrollment("24BCS"), false);
  assert.equal(isValidEnrollment(""), false);
});

test("dashboard navigation labels are unified and map subject and grades routes cleanly", () => {
  assert.deepEqual(DASHBOARD_NAV_LABELS, {
    attendance: "Attendance",
    performance: "Performance",
    exam: "Exams",
    settings: "Settings",
  });

  assert.equal(isDashboardNavActive("attendance", "/dashboard"), true);
  assert.equal(isDashboardNavActive("attendance", "/dashboard/subject"), true);
  assert.equal(isDashboardNavActive("attendance", "/dashboard/subject/CS101"), true);
  assert.equal(isDashboardNavActive("performance", "/dashboard/grades"), true);
  assert.equal(isDashboardNavActive("performance", "/dashboard/performance"), true);
  assert.equal(isDashboardNavActive("exam", "/dashboard/exam"), true);
  assert.equal(isDashboardNavActive("settings", "/dashboard/settings"), true);
  assert.equal(isDashboardNavActive("attendance", "/dashboard/grades"), false);
  assert.equal(isDashboardNavActive("exam", "/dashboard", "exam"), true);
});
