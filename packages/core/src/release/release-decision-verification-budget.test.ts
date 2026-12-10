import { describe, expect, it, vi } from "vitest";
import {
  ReleaseDecisionVerificationBudget,
  ReleaseDecisionVerificationBudgetError,
} from "./release-decision-verification-budget.js";

const limits = {
  maxAcquisitionRecords: 3,
  maxAcquisitionRecordBytes: 1_024,
  maxApprovalRecords: 1,
};
describe("one aggregate release decision verification admission", () => {
  it("charges every normalized row in one retained history while counting its canonical bytes once", () => {
    const meter = new ReleaseDecisionVerificationBudget(limits);
    meter.observe({ rows: [{}, {}] }, "metadata", 3);
    expect(meter.snapshot()).toEqual({ records: 3, recordBytes: 16, approvalRecords: 0 });
    expect(() => meter.observe({})).toThrow(expect.objectContaining({ reason: "record_limit" }));
    expect(() => meter.snapshot()).toThrow(ReleaseDecisionVerificationBudgetError);
  });
  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])(
    "taints an invalid normalized count %s instead of accepting refundable history",
    (count) => {
      const meter = new ReleaseDecisionVerificationBudget(limits);
      expect(() => meter.observe({}, "metadata", count)).toThrow(
        expect.objectContaining({ reason: "invalid_observation" }),
      );
      expect(() => meter.snapshot()).toThrow(ReleaseDecisionVerificationBudgetError);
    },
  );
  it("does not let a packed metadata count hide several approval records", () => {
    const meter = new ReleaseDecisionVerificationBudget(limits);
    expect(() => meter.observe({}, "approval", 2)).toThrow(
      expect.objectContaining({ reason: "invalid_observation" }),
    );
  });
  it("rejects a history over the remaining record allowance before inspecting its contents", () => {
    const meter = new ReleaseDecisionVerificationBudget(limits);
    meter.observe({});
    const inspect = vi.fn(() => []);
    const history = new Proxy({}, { ownKeys: inspect });
    expect(() => meter.observe(history, "metadata", 3)).toThrow(
      expect.objectContaining({ reason: "record_limit" }),
    );
    expect(inspect).not.toHaveBeenCalled();
    expect(() => meter.snapshot()).toThrow(expect.objectContaining({ reason: "record_limit" }));
  });
  it("preserves the first owning source failure and cannot publish usage after a caught read error", () => {
    const meter = new ReleaseDecisionVerificationBudget(limits);
    const cause = new Error("The isolated owning source read failed");
    meter.observe({ sourceReadAttempt: "source_original" });
    let failure: unknown;
    try {
      meter.rejectSourceRead(cause);
    } catch (error) {
      failure = error;
    }
    expect(failure).toMatchObject({
      code: "release_decision_verification_source_read_failed",
      reason: "source_read_failed",
      cause,
    });
    expect(() => meter.snapshot()).toThrow(failure as Error);
    expect(() => meter.observe({})).toThrow(failure as Error);
    expect(() => meter.rejectSourceRead(new Error("later failure"))).toThrow(failure as Error);
  });
  it("does not replace an already exhausted admission with a later source failure", () => {
    const meter = new ReleaseDecisionVerificationBudget({
      ...limits,
      maxAcquisitionRecordBytes: 2,
    });
    let failure: unknown;
    try {
      meter.observe({ tooLarge: true });
    } catch (error) {
      failure = error;
    }
    expect(() => meter.rejectSourceRead(new Error("later source error"))).toThrow(failure as Error);
    expect(() => meter.snapshot()).toThrow(failure as Error);
  });
  it("counts every repeated and missing observation instead of deduplicating costs", () => {
    const meter = new ReleaseDecisionVerificationBudget(limits);
    const missing = { state: "missing" };
    meter.observe(missing);
    meter.observe(missing);
    expect(meter.snapshot()).toEqual({ records: 2, recordBytes: 38, approvalRecords: 0 });
  });
  it("uses original UTF-8/JSON escape bytes, not JS string length", () => {
    const meter = new ReleaseDecisionVerificationBudget(limits);
    const encoded = '{"rationale":"한글😀\\u0000"}';
    meter.observe({ rationale: "한글😀\0" });
    expect(meter.snapshot().recordBytes).toBe(Buffer.byteLength(encoded, "utf8"));
  });
  it("admits the exact original byte/row/approval limits", () => {
    const meter = new ReleaseDecisionVerificationBudget({
      maxAcquisitionRecords: 2,
      maxAcquisitionRecordBytes: 4,
      maxApprovalRecords: 1,
    });
    meter.observe({}, "approval");
    meter.observe({});
    expect(meter.snapshot()).toEqual({ records: 2, recordBytes: 4, approvalRecords: 1 });
  });
  it.each(["records", "recordBytes", "approvals"])(
    "taints the complete cut after %s admission fails",
    (kind) => {
      const meter = new ReleaseDecisionVerificationBudget({
        maxAcquisitionRecords: 2,
        maxAcquisitionRecordBytes: kind === "recordBytes" ? 3 : 100,
        maxApprovalRecords: 1,
      });
      meter.observe({}, "approval");
      if (kind === "records") meter.observe({});
      expect(() => meter.observe({}, kind === "approvals" ? "approval" : "metadata")).toThrow(
        ReleaseDecisionVerificationBudgetError,
      );
      expect(() => meter.observe({})).toThrow(ReleaseDecisionVerificationBudgetError);
      expect(() => meter.snapshot()).toThrow(ReleaseDecisionVerificationBudgetError);
    },
  );
  it("allows a no-approval cut while rejecting its first actual approval row", () => {
    const meter = new ReleaseDecisionVerificationBudget({ ...limits, maxApprovalRecords: 0 });
    meter.observe({ state: "complete" });
    expect(meter.snapshot().approvalRecords).toBe(0);
    expect(() => meter.observe({}, "approval")).toThrow(ReleaseDecisionVerificationBudgetError);
  });
  it("owns original limits and returns isolated usage values", () => {
    const original = { ...limits };
    const meter = new ReleaseDecisionVerificationBudget(original);
    original.maxAcquisitionRecords = 100;
    meter.observe({});
    const view = meter.snapshot();
    (view as { records: number }).records = 100;
    expect(meter.snapshot().records).toBe(1);
    meter.observe({});
    meter.observe({});
    expect(() => meter.observe({})).toThrow(ReleaseDecisionVerificationBudgetError);
  });
  it.each([undefined, { value: Number.NaN }, { value: BigInt(1) }])(
    "taints malformed canonical observations without a refundable successful report",
    (value) => {
      const meter = new ReleaseDecisionVerificationBudget(limits);
      expect(() => meter.observe(value)).toThrow(ReleaseDecisionVerificationBudgetError);
      expect(() => meter.snapshot()).toThrow(ReleaseDecisionVerificationBudgetError);
    },
  );
  it("distinguishes corrupt observations from quota exhaustion and preserves the first failure", () => {
    const quota = new ReleaseDecisionVerificationBudget({ ...limits, maxApprovalRecords: 0 });
    const invalid = new ReleaseDecisionVerificationBudget(limits);
    let quotaFailure: unknown;
    let invalidFailure: unknown;
    try {
      quota.observe({}, "approval");
    } catch (error) {
      quotaFailure = error;
    }
    try {
      invalid.observe(undefined);
    } catch (error) {
      invalidFailure = error;
    }
    expect(quotaFailure).toMatchObject({
      code: "release_decision_verification_budget_exhausted",
      reason: "approval_limit",
    });
    expect(invalidFailure).toMatchObject({
      code: "release_decision_verification_observation_invalid",
      reason: "invalid_observation",
    });
    expect(() => quota.snapshot()).toThrow(quotaFailure as Error);
    expect(() => invalid.observe({})).toThrow(invalidFailure as Error);
  });
});
