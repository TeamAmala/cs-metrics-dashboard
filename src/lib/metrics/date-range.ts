import { addDaysIso, isIsoDate, todayInReportingTz } from "@/lib/sync/timezone";

export type DatePreset = "7d" | "30d" | "90d" | "custom";

export type ResolvedDateRange = {
  preset: DatePreset;
  start: string;
  end: string;
};

export function resolveDateRange(input: {
  preset?: string | null;
  start?: string | null;
  end?: string | null;
  now?: Date;
}): ResolvedDateRange {
  const today = todayInReportingTz(input.now ?? new Date());
  const preset = (input.preset ?? "30d") as DatePreset;

  if (preset === "custom") {
    const start = input.start ?? "";
    const end = input.end ?? "";
    if (!isIsoDate(start) || !isIsoDate(end)) {
      throw new Error("Custom date range requires start and end as YYYY-MM-DD");
    }
    if (start > end) {
      throw new Error("Custom start date must be on or before end date");
    }
    return { preset: "custom", start, end };
  }

  const days = preset === "7d" ? 7 : preset === "90d" ? 90 : 30;
  return {
    preset: preset === "7d" || preset === "90d" ? preset : "30d",
    start: addDaysIso(today, -(days - 1)),
    end: today,
  };
}
