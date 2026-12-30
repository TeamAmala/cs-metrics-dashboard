import { REPORTING_TIMEZONE } from "@/lib/constants";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: string): boolean {
  return DATE_RE.test(value);
}

/**
 * Convert an instant to the America/Los_Angeles calendar date.
 * Matches Postgres `(occurred_at AT TIME ZONE 'America/Los_Angeles')::date`.
 */
export function eventDateFromOccurredAt(occurredAt: Date | string): string {
  const date = occurredAt instanceof Date ? occurredAt : new Date(occurredAt);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid occurred_at value: ${String(occurredAt)}`);
  }
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: REPORTING_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function todayInReportingTz(now: Date = new Date()): string {
  return eventDateFromOccurredAt(now);
}

export function addDaysIso(isoDate: string, days: number): string {
  if (!isIsoDate(isoDate)) {
    throw new Error(`Invalid ISO date: ${isoDate}`);
  }
  const [year, month, day] = isoDate.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day + days));
  return utc.toISOString().slice(0, 10);
}

export function eachDateInclusive(start: string, end: string): string[] {
  if (!isIsoDate(start) || !isIsoDate(end)) {
    throw new Error("Date range must use YYYY-MM-DD");
  }
  if (start > end) {
    throw new Error("start date must be on or before end date");
  }
  const dates: string[] = [];
  let cursor = start;
  while (cursor <= end) {
    dates.push(cursor);
    cursor = addDaysIso(cursor, 1);
  }
  return dates;
}

export function formatTimestampInReportingTz(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: REPORTING_TIMEZONE,
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(date);
}

export function zonedStartUtcIso(isoDate: string): string {
  return zonedWallTimeToUtcIso(isoDate, "00:00:00");
}

export function zonedEndUtcIso(isoDate: string): string {
  return zonedWallTimeToUtcIso(isoDate, "23:59:59");
}

function zonedWallTimeToUtcIso(isoDate: string, time: string): string {
  const guess = new Date(`${isoDate}T${time}Z`);
  const asZoned = new Date(
    guess.toLocaleString("en-US", { timeZone: REPORTING_TIMEZONE }),
  );
  const offsetMs = asZoned.getTime() - guess.getTime();
  return new Date(guess.getTime() - offsetMs).toISOString();
}
