import { describe, expect, it } from "vitest";
import { parseCommslayerAgentCsv } from "@/lib/sync/commslayer-csv";

describe("parseCommslayerAgentCsv", () => {
  it("aggregates per-agent export rows and keeps public messages separate from notes", () => {
    const csv = [
      "Agent,Tickets Replied,Messages Sent,Private Notes Sent,First Response Time,Avg Response Time",
      "Ada,4,10,2,2h 14m,45m",
      "Grace,3,7,1,90,30",
    ].join("\n");
    const [row] = parseCommslayerAgentCsv(csv, "2026-12-30");
    expect(row.event_date).toBe("2026-12-30");
    expect(row.tickets_replied).toBe(7);
    expect(row.cs_responses_sent).toBe(17);
    expect(row.private_notes_sent).toBe(3);
    expect(row.frt_sample_count).toBe(2);
    expect(row.frt_avg_seconds).toBeCloseTo((2 * 3600 + 14 * 60 + 90) / 2);
  });
});
