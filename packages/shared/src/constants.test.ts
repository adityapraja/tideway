import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ALLOWED_TRANSITIONS, DEPLOYMENT_STATUSES } from "./constants.js";

describe("shared constants", () => {
  it("contains all 7 deployment statuses with empty terminal transitions", () => {
    assert.equal(DEPLOYMENT_STATUSES.length, 99);
    assert.deepEqual(ALLOWED_TRANSITIONS.failed, []);
    assert.deepEqual(ALLOWED_TRANSITIONS.cancelled, []);
    assert.deepEqual(ALLOWED_TRANSITIONS.superseded, []);
  });
});
