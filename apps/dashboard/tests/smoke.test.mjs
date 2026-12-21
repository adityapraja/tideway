import { describe, it } from "node:test";
import assert from "node:assert/strict";

describe("dashboard smoke", () => {
  it("test runner works in apps/dashboard", () => {
    assert.equal(1 + 1, 2);
  });
});
