import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { RESERVED_SLUGS } from "@tideway/shared";

describe("api smoke", () => {
  it("can import reserved slugs from @tideway/shared", () => {
    assert.ok(RESERVED_SLUGS.includes("tideway"));
    assert.ok(RESERVED_SLUGS.includes("api"));
  });
});
