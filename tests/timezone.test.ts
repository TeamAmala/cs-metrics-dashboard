import { describe, expect, it } from "vitest";
import {
  addDaysIso,
  eachDateInclusive,
  eventDateFromOccurredAt,
} from "@/lib/sync/timezone";

describe("eventDateFromOccurredAt", () => {
  it("uses America/Los_Angeles calendar dates, including UTC evening rollover", () => {
    expect(eventDateFromOccurredAt("2026-01-15T07:30:00.000Z")).toBe("2026-01-14");
    expect(eventDateFromOccurredAt("2026-01-15T08:30:00.000Z")).toBe("2026-01-15");
  });

  it("handles DST spring-forward and fall-back", () => {
    expect(eventDateFromOccurredAt("2026-03-08T09:30:00.000Z")).toBe("2026-03-08");
    expect(eventDateFromOccurredAt("2026-03-08T10:30:00.000Z")).toBe("2026-03-08");
    expect(eventDateFromOccurredAt("2026-11-01T08:30:00.000Z")).toBe("2026-11-01");
    expect(eventDateFromOccurredAt("2026-11-01T09:30:00.000Z")).toBe("2026-11-01");
  });
});

describe("date helpers", () => {
  it("builds inclusive ranges", () => {
    expect(addDaysIso("2026-03-01", -1)).toBe("2026-02-28");
    expect(eachDateInclusive("2026-12-29", "2026-12-31")).toEqual([
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
    ]);
  });
});
