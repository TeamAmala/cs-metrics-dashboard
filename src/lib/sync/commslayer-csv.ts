import { findField, parseCsv, rowsToObjects } from "@/lib/sync/csv";
import { toNumber } from "@/lib/sync/http";
import type { SupportMetricRow } from "@/lib/sync/types";
import { eventDateFromOccurredAt, isIsoDate } from "@/lib/sync/timezone";

export function parseCommslayerAgentCsv(
  text: string,
  fallbackDate: string,
): SupportMetricRow[] {
  const records = rowsToObjects(parseCsv(text));
  const byDate = new Map<string, SupportMetricRow>();

  for (const record of records) {
    const dateRaw = findField(record, [
      "Date",
      "Day",
      "event_date",
      "Period",
    ]);
    const eventDate = normalizeCsvDate(dateRaw) ?? fallbackDate;
    const current = byDate.get(eventDate) ?? emptyMetric(eventDate);
    current.tickets_replied += intField(record, [
      "Tickets Replied",
      "Unique tickets replied",
      "tickets_replied",
    ]);
    current.cs_responses_sent += intField(record, [
      "Messages Sent",
      "CS Responses Sent",
      "cs_responses_sent",
    ]);
    current.private_notes_sent += intField(record, [
      "Private Notes Sent",
      "Private notes",
      "private_notes_sent",
    ]);
    current.ai_responses_sent += intField(record, [
      "AI Responses Sent",
      "AI messages",
      "ai_responses_sent",
    ]);

    const frt = durationField(record, [
      "First Response Time",
      "FRT",
      "frt_avg_seconds",
    ]);
    if (frt !== null) {
      const samples = current.frt_sample_count + 1;
      current.frt_avg_seconds =
        ((current.frt_avg_seconds ?? 0) * current.frt_sample_count + frt) /
        samples;
      current.frt_sample_count = samples;
    }
    const art = durationField(record, [
      "Avg Response Time",
      "Average Response Time",
      "ART",
      "art_avg_seconds",
    ]);
    if (art !== null) {
      const samples = current.art_sample_count + 1;
      current.art_avg_seconds =
        ((current.art_avg_seconds ?? 0) * current.art_sample_count + art) /
        samples;
      current.art_sample_count = samples;
    }
    byDate.set(eventDate, current);
  }

  return [...byDate.values()];
}

function emptyMetric(eventDate: string): SupportMetricRow {
  return {
    source: "commslayer",
    account_label: "default",
    event_date: eventDate,
    tickets_replied: 0,
    cs_responses_sent: 0,
    private_notes_sent: 0,
    ai_responses_sent: 0,
    frt_avg_seconds: null,
    art_avg_seconds: null,
    frt_sample_count: 0,
    art_sample_count: 0,
  };
}

function intField(record: Record<string, string>, names: string[]): number {
  return Math.round(toNumber(findField(record, names)) ?? 0);
}

function durationField(
  record: Record<string, string>,
  names: string[],
): number | null {
  const raw = findField(record, names);
  if (!raw) return null;
  const numeric = toNumber(raw);
  if (numeric !== null) return numeric;
  const hours = raw.match(/(\d+)\s*h/i);
  const minutes = raw.match(/(\d+)\s*m/i);
  const seconds = raw.match(/(\d+)\s*s/i);
  if (!hours && !minutes && !seconds) return null;
  return (
    Number(hours?.[1] ?? 0) * 3600 +
    Number(minutes?.[1] ?? 0) * 60 +
    Number(seconds?.[1] ?? 0)
  );
}

function normalizeCsvDate(value: string): string | null {
  if (!value) return null;
  if (isIsoDate(value)) return value;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return eventDateFromOccurredAt(parsed);
}
