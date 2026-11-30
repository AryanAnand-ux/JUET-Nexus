import test from "node:test";
import assert from "node:assert/strict";
import {
  matchesAssessment,
  selectAssessmentComponent,
} from "../lib/assessmentMapping.ts";

test("assessment labels map to their exact filter categories", () => {
  assert.equal(matchesAssessment("TEST-1", "T1"), true);
  assert.equal(matchesAssessment("T-1", "T1"), true);
  assert.equal(matchesAssessment("PRACTICAL-1", "P1"), true);
  assert.equal(matchesAssessment("PRACTICAL", "P1"), true);
  assert.equal(matchesAssessment("Midterm 2", "T2"), true);
  assert.equal(matchesAssessment("LAB-II", "P2"), true);
  assert.equal(matchesAssessment("END-SEMESTER", "T3"), true);
  assert.equal(matchesAssessment("P1", "T1"), false);
});

test("numbered assessment labels do not prefix-match a different assessment", () => {
  assert.equal(matchesAssessment("T10", "T1"), false);
  assert.equal(matchesAssessment("TEST-10", "T1"), false);
  assert.equal(matchesAssessment("P10", "P1"), false);
  assert.equal(matchesAssessment("PRACTICAL-10", "P1"), false);
  assert.equal(matchesAssessment("T10A", "T1"), false);
});

test("assessment selection returns one matching component per subject", () => {
  const components = [
    { name: "TEST-1 theory", obtained: 10, max: 20 },
    { name: "TEST-1 lab", obtained: 8, max: 10 },
    { name: "TEST-2", obtained: 12, max: 20 },
  ];

  assert.equal(selectAssessmentComponent(components, "T1"), components[0]);
});

test("generic T1 fallback does not absorb a different numbered assessment", () => {
  const components = [
    { name: "Marks" },
    { name: "T10" },
    { name: "P2" },
    { name: "PRACTICAL" },
  ];
  assert.equal(selectAssessmentComponent(components, "T1"), components[0]);
  assert.equal(selectAssessmentComponent([{ name: "T10" }], "T1"), undefined);
});
