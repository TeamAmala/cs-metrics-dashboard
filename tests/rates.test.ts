import { describe, expect, it } from "vitest";
import {
  computeRates,
  displayRate,
  ratePercent,
  resolveAvailability,
} from "@/lib/metrics/rates";

describe("rate calculation", () => {
  it("computes dollar and count rates", () => {
    const rates = computeRates({
      numeratorAmount: 80,
      denominatorAmount: 1000,
      numeratorCount: 4,
      denominatorCount: 50,
    });
    expect(rates.dollarPct).toBeCloseTo(8);
    expect(rates.countPct).toBeCloseTo(8);
  });

  it("returns null for a zero denominator instead of 0%", () => {
    expect(ratePercent(0, 0)).toBeNull();
    expect(ratePercent(10, 0)).toBeNull();
    expect(
      displayRate(ratePercent(0, 0), { kind: "ready" }),
    ).toBe("—");
  });
});

describe("missing data display", () => {
  it("never renders missing source data as 0%", () => {
    const awaiting = resolveAvailability({
      hasDataInRange: false,
      statuses: ["pending_credentials"],
      lastSyncedAt: [null],
    });
    expect(awaiting.kind).toBe("awaiting_credentials");
    expect(displayRate(0, awaiting)).toBe("—");

    const errored = resolveAvailability({
      hasDataInRange: false,
      statuses: ["error"],
      lastSyncedAt: [null],
    });
    expect(errored.kind).toBe("sync_error");
    expect(displayRate(0, errored)).toBe("—");
  });

  it("allows a true zero rate only after a successful sync with volume", () => {
    const ready = resolveAvailability({
      hasDataInRange: true,
      statuses: ["success"],
      lastSyncedAt: ["2026-12-30T08:00:00.000Z"],
    });
    expect(displayRate(0, ready)).toBe("0.00%");
  });
});
