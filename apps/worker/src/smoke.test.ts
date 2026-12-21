import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ALLOWED_TRANSITIONS } from "@tideway/shared";

describe("worker smoke", () => {
  it("can import transition rules from @tideway/shared", () => {
    assert.deepEqual(ALLOWED_TRANSITIONS.live, ["superseded"]);
  });
});
