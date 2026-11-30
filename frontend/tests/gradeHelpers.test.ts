import test from "node:test";
import assert from "node:assert/strict";
import {
  formatGpa,
  getGradeBadgeStyle,
  isSubjectFailed,
  isSubjectPassed,
  parseOptionalGpa,
} from "../lib/gradeHelpers.ts";

test("GPA parsing and formatting preserve zero and distinguish unavailable values", () => {
  assert.equal(parseOptionalGpa(0), 0);
  assert.equal(parseOptionalGpa("0.00"), 0);
  assert.equal(parseOptionalGpa(null), null);
  assert.equal(parseOptionalGpa(undefined), null);
  assert.equal(parseOptionalGpa(""), null);
  assert.equal(parseOptionalGpa("not a GPA"), null);
  assert.equal(formatGpa(0), "0.00");
  assert.equal(formatGpa(null), "N/A");
  assert.equal(formatGpa(Number.NaN), "N/A");
});

test("failed grade classification is consistent with grade badge styling", () => {
  for (const grade of ["F", "E", "AB", "FAIL"]) {
    assert.equal(isSubjectFailed("Pass", grade), true);
    assert.equal(isSubjectPassed("Pass", grade), false);
    assert.match(getGradeBadgeStyle(grade), /rose-/);
  }
});

test("passing grades remain counted and receive non-failing badge styles", () => {
  for (const grade of ["O", "A+", "B", "C", "D", "P"]) {
    assert.equal(isSubjectFailed("Pass", grade), false);
    assert.equal(isSubjectPassed("Pass", grade), true);
    assert.doesNotMatch(getGradeBadgeStyle(grade), /rose-/);
  }
});
