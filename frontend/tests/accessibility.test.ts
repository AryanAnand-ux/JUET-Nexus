import test from "node:test";
import assert from "node:assert/strict";
import {
  getNextTrapFocusIndex,
  getNextTabIndexForKey,
} from "../hooks/useDialogFocusTrap.ts";

test("dialog focus trap wraps Tab and Shift+Tab cleanly across focusable items", () => {
  assert.equal(getNextTrapFocusIndex(0, 0, false), -1);
  assert.equal(getNextTrapFocusIndex(-1, 3, false), 0);
  assert.equal(getNextTrapFocusIndex(-1, 3, true), 2);
  assert.equal(getNextTrapFocusIndex(2, 3, false), 0);
  assert.equal(getNextTrapFocusIndex(0, 3, true), 2);
  assert.equal(getNextTrapFocusIndex(1, 3, false), 2);
  assert.equal(getNextTrapFocusIndex(1, 3, true), 0);
});

test("tablist keyboard navigation wraps Arrow keys, Home, and End for horizontal and vertical tabs", () => {
  assert.equal(getNextTabIndexForKey("ArrowRight", 3, 4, "horizontal"), 0);
  assert.equal(getNextTabIndexForKey("ArrowLeft", 0, 4, "horizontal"), 3);
  assert.equal(getNextTabIndexForKey("ArrowDown", 3, 4, "vertical"), 0);
  assert.equal(getNextTabIndexForKey("ArrowUp", 0, 4, "vertical"), 3);
  assert.equal(getNextTabIndexForKey("Home", 2, 4, "horizontal"), 0);
  assert.equal(getNextTabIndexForKey("End", 1, 4, "horizontal"), 3);
  assert.equal(getNextTabIndexForKey("Enter", 1, 4, "horizontal"), null);
});
