import test from "node:test";
import assert from "node:assert/strict";
import { formatEnrollment, isValidEnrollment } from "../utils/formatters.ts";
import {
  DASHBOARD_NAV_HREFS,
  DASHBOARD_NAV_LABELS,
  isDashboardNavActive,
} from "../utils/dashboardNav.ts";
import { sanitizeTelemetryUrl } from "../lib/telemetry.ts";

test("enrollment formatter and validator accept standard uppercase IDs", () => {
  assert.equal(formatEnrollment("24bcs-100 "), "24BCS100");
  assert.equal(isValidEnrollment("24BCS100"), true);
  assert.equal(isValidEnrollment("24BCS"), false);
  assert.equal(isValidEnrollment(""), false);
});

test("dashboard navigation labels and destinations are unified", () => {
  assert.deepEqual(DASHBOARD_NAV_LABELS, {
    attendance: "Attendance",
    performance: "Performance",
    grades: "Grades",
    exam: "Exams",
    settings: "Settings",
  });
  assert.deepEqual(DASHBOARD_NAV_HREFS, {
    attendance: "/dashboard",
    performance: "/dashboard#performance",
    grades: "/dashboard/grades",
    exam: "/dashboard#exam",
    settings: "/dashboard#settings",
  });
});

test("dashboard navigation keeps existing route and hash-tab active states", () => {
  assert.equal(isDashboardNavActive("attendance", "/dashboard"), true);
  assert.equal(isDashboardNavActive("attendance", "/dashboard/subject"), true);
  assert.equal(isDashboardNavActive("attendance", "/dashboard/subject/CS101"), true);
  assert.equal(isDashboardNavActive("performance", "/dashboard/performance"), true);
  assert.equal(isDashboardNavActive("exam", "/dashboard/exam"), true);
  assert.equal(isDashboardNavActive("settings", "/dashboard/settings"), true);
  assert.equal(isDashboardNavActive("exam", "/dashboard", "exam"), true);
  assert.equal(isDashboardNavActive("attendance", "/dashboard", "exam"), false);
  assert.equal(isDashboardNavActive("grades", "/dashboard", "performance"), false);
});

test("gradebook routes highlight Grades exclusively and not Performance", () => {
  for (const pathname of [DASHBOARD_NAV_HREFS.grades, "/dashboard/grades/", "/dashboard/grades/semester"]) {
    assert.equal(isDashboardNavActive("grades", pathname), true);
    assert.equal(isDashboardNavActive("performance", pathname), false);
    assert.equal(isDashboardNavActive("attendance", pathname), false);
    assert.equal(isDashboardNavActive("exam", pathname), false);
    assert.equal(isDashboardNavActive("settings", pathname), false);
  }
  assert.equal(isDashboardNavActive("grades", "/dashboard"), false);
  assert.equal(isDashboardNavActive("grades", "/dashboard/performance"), false);
  assert.equal(isDashboardNavActive("grades", "/dashboard/grades-extra"), false);
});

test("sanitizeTelemetryUrl strips sensitive query parameters and hashes", () => {
  assert.equal(
    sanitizeTelemetryUrl(
      "https://juetnexus.vercel.app/dashboard/subject?id=DEEP%20LEARNING&pct=87.5&link=campuslynx%3A%2F%2Fattendance%2Fdetail%3Fsubjectid%3D260047#top"
    ),
    "https://juetnexus.vercel.app/dashboard/subject"
  );
  assert.equal(
    sanitizeTelemetryUrl("/dashboard/exam?tab=t2"),
    "https://juetnexus.vercel.app/dashboard/exam"
  );
});
