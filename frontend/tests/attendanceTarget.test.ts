import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_ATTENDANCE_TARGET,
  normalizeAttendanceTarget,
  isBelowAttendanceTarget,
} from "../lib/attendanceTarget.ts";

test("attendance target: default is 75%", () => {
  assert.equal(DEFAULT_ATTENDANCE_TARGET, 75);
});

test("attendance target: normalises and clamps user input", () => {
  assert.equal(normalizeAttendanceTarget("82"), 82);
  assert.equal(normalizeAttendanceTarget("82.6"), 83);
  assert.equal(normalizeAttendanceTarget(0), 1);
  assert.equal(normalizeAttendanceTarget(150), 100);
  assert.equal(normalizeAttendanceTarget(""), null);
  assert.equal(normalizeAttendanceTarget("abc"), null);
  assert.equal(normalizeAttendanceTarget(undefined), null);
});

test("published zero is below target, while missing and exactly-on-target attendance are excluded", () => {
  const values = [null, undefined, 0, 74.9, 75, 80];
  assert.deepEqual(values.filter(value => isBelowAttendanceTarget(value, 75, 3)), [0, 74.9]);
  assert.equal(isBelowAttendanceTarget(75, 80, 3), true);
});

test("empty logs and unconfirmed zeroes are excluded from the low-attendance warning", () => {
  assert.equal(isBelowAttendanceTarget(0, 75, 0), false);
  assert.equal(isBelowAttendanceTarget(0, 75, undefined), false);
  assert.equal(isBelowAttendanceTarget(0, 75, 1), true);
  assert.equal(isBelowAttendanceTarget(50, 75, undefined), true);
  assert.equal(isBelowAttendanceTarget(50, 75, 0), false);
});
