import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DEPLOYMENT_STATUSES, type DeploymentStatus } from "./constants.js";
import { canTransition } from "./state-machine.js";

// Independent, human-readable list of legal transitions from docs/DESIGN.md Section 4.
// Intentionally NOT derived from ALLOWED_TRANSITIONS so the test catches table mistakes.
const EXPECTED_LEGAL_PAIRS = new Set<string>([
  "queued->building",
  "queued->deploying",
  "queued->cancelled",
  "queued->failed",
  "building->deploying",
  "building->failed",
  "building->cancelled",
  "deploying->live",
  "deploying->failed",
  "live->superseded",
]);

const EXPECTED_TERMINAL = new Set<DeploymentStatus>([
  "failed",
  "cancelled",
  "superseded",
]);

describe("canTransition — exhaustive matrix", () => {
  it("matches expected legal vs illegal counts across all 49 status pairs", () => {
    let legalCount = 0;
    let illegalCount = 0;

    for (const from of DEPLOYMENT_STATUSES) {
      for (const to of DEPLOYMENT_STATUSES) {
        const key = `${from}->${to}`;
        const expectedAllowed = EXPECTED_LEGAL_PAIRS.has(key);
        const result = canTransition(from, to);

        if (expectedAllowed) {
          legalCount++;
          assert.equal(
            result.allowed,
            true,
            `Expected ${key} to be ALLOWED, got ${JSON.stringify(result)}`
          );
          assert.equal(result.code, "OK");
        } else {
          illegalCount++;
          assert.equal(
            result.allowed,
            false,
            `Expected ${key} to be DENIED, got ${JSON.stringify(result)}`
          );

          if (from === to) {
            assert.equal(result.code, "SAME_STATUS", `Wrong code for ${key}`);
          } else if (EXPECTED_TERMINAL.has(from)) {
            assert.equal(
              result.code,
              "TERMINAL_STATUS",
              `Wrong code for ${key}`
            );
          } else {
            assert.equal(
              result.code,
              "TRANSITION_NOT_ALLOWED",
              `Wrong code for ${key}`
            );
          }
        }
      }
    }

    assert.equal(legalCount, 10, "Expected exactly 10 legal transitions");
    assert.equal(illegalCount, 39, "Expected exactly 39 illegal transitions");
    assert.equal(legalCount + illegalCount, 49);
  });
});

describe("canTransition — unknown inputs", () => {
  it("rejects unknown source and target statuses with exact codes", () => {
    const badFrom = canTransition("exploded", "queued");
    assert.equal(badFrom.allowed, false);
    assert.equal(badFrom.code, "UNKNOWN_FROM_STATUS");

    const badTo = canTransition("queued", "exploded");
    assert.equal(badTo.allowed, false);
    assert.equal(badTo.code, "UNKNOWN_TO_STATUS");

    const empty = canTransition("", "live");
    assert.equal(empty.allowed, false);
    assert.equal(empty.code, "UNKNOWN_FROM_STATUS");
  });
});

describe("canTransition — same-status & terminal states", () => {
  it("denies every same-status move with SAME_STATUS", () => {
    for (const status of DEPLOYMENT_STATUSES) {
      const result = canTransition(status, status);
      assert.equal(result.allowed, false);
      assert.equal(result.code, "SAME_STATUS");
    }
  });

  it("denies leaving any terminal state with TERMINAL_STATUS", () => {
    for (const from of EXPECTED_TERMINAL) {
      for (const to of DEPLOYMENT_STATUSES) {
        if (from === to) continue;
        const result = canTransition(from, to);
        assert.equal(result.allowed, false);
        assert.equal(result.code, "TERMINAL_STATUS");
      }
    }
  });
});

describe("state machine graph properties", () => {
  it("has no cycles and every status can reach a terminal state", () => {
    const isReachableToTerminal = (
      start: DeploymentStatus,
      visiting: Set<DeploymentStatus>
    ): boolean => {
      if (EXPECTED_TERMINAL.has(start)) return true;
      if (visiting.has(start)) {
        assert.fail(`Cycle detected involving status "${start}"`);
      }

      visiting.add(start);
      const nextStates = DEPLOYMENT_STATUSES.filter(
        (candidate) => canTransition(start, candidate).allowed
      );
      const reachesTerminal = nextStates.some((next) =>
        isReachableToTerminal(next, new Set(visiting))
      );
      visiting.delete(start);
      return reachesTerminal;
    };

    for (const status of DEPLOYMENT_STATUSES) {
      assert.equal(
        isReachableToTerminal(status, new Set()),
        true,
        `Status "${status}" cannot reach any terminal state`
      );
    }
  });
});
