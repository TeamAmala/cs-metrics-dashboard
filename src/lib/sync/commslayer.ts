import { readFile } from "node:fs/promises";
import { parseCommslayerAgentCsv } from "@/lib/sync/commslayer-csv";
import { env, fetchJson, lookbackDays, toNumber } from "@/lib/sync/http";
import {
  failSync,
  finishSync,
  markRunning,
  pendingCredentials,
  successResult,
} from "@/lib/sync/sync-state";
import { addDaysIso, todayInReportingTz } from "@/lib/sync/timezone";
import type { SupportMetricRow, SyncResult } from "@/lib/sync/types";
import { upsertSupportMetrics } from "@/lib/sync/upsert";

export { parseCommslayerAgentCsv };

export async function syncCommslayer(): Promise<SyncResult> {
  const token = env("COMMSLAYER_API_TOKEN");
  const csvPath = env("COMMSLAYER_CSV_PATH");
  if (!token && !csvPath) {
    return pendingCredentials(
      "commslayer",
      "Missing COMMSLAYER_API_TOKEN (reports:read) or COMMSLAYER_CSV_PATH. Create a read-only integration token.",
    );
  }

  await markRunning("commslayer");
  try {
    const end = todayInReportingTz();
    const start = addDaysIso(end, -(lookbackDays() - 1));
    let rows: SupportMetricRow[] = [];

    if (token) {
      rows = await fetchDailyReports(token, start, end);
    }
    if (rows.length === 0 && csvPath) {
      const text = await readFile(csvPath, "utf8");
      rows = parseCommslayerAgentCsv(text, end);
    }

    const records = await upsertSupportMetrics(rows);
    return finishSync(successResult("commslayer", records));
  } catch (error) {
    return failSync("commslayer", error);
  }
}

async function fetchDailyReports(
  token: string,
  start: string,
  end: string,
): Promise<SupportMetricRow[]> {
  const base = (
    env("COMMSLAYER_API_BASE_URL") ||
    "https://app.commslayer.com/api/integration/v1"
  ).replace(/\/$/, "");
  const params = new URLSearchParams({
    start_date: start,
    end_date: end,
    since: start,
    until: end,
  });
  const accountId = env("COMMSLAYER_ACCOUNT_ID");
  if (accountId) params.set("account_id", accountId);

  const payload = await fetchJson<unknown>(`${base}/reports/daily?${params}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    },
  });

  const rows = extractDailyRows(payload);
  const byDate = new Map<string, SupportMetricRow>();
  for (const row of rows) {
    const eventDate = String(row.date || row.day || row.event_date || "");
    if (!eventDate) continue;
    const current = byDate.get(eventDate) ?? emptyMetric(eventDate);
    current.tickets_replied += intValue(
      row.tickets_replied ?? row.unique_tickets_replied ?? row.conversations_replied,
    );
    current.cs_responses_sent += intValue(
      row.messages_sent ?? row.public_messages_sent ?? row.cs_responses_sent,
    );
    current.private_notes_sent += intValue(
      row.private_notes ?? row.private_notes_sent,
    );
    current.ai_responses_sent += intValue(
      row.ai_responses_sent ?? row.ai_messages_sent ?? row.ai_automated,
    );

    const frtTotal = toNumber(
      row.first_response_time_total ?? row.frt_total_seconds ?? row.first_response_total,
    );
    const frtCount = intValue(
      row.first_response_time_count ?? row.frt_count ?? row.first_response_count,
    );
    const frtAvg = toNumber(
      row.first_response_time ?? row.frt_avg_seconds ?? row.median_first_response_time,
    );
    if (frtTotal !== null && frtCount > 0) {
      current.frt_avg_seconds = frtTotal / frtCount;
      current.frt_sample_count = frtCount;
    } else if (frtAvg !== null) {
      current.frt_avg_seconds = frtAvg;
      current.frt_sample_count = Math.max(current.frt_sample_count, 1);
    }

    const artTotal = toNumber(
      row.reply_time_total ?? row.art_total_seconds ?? row.avg_response_total,
    );
    const artCount = intValue(row.reply_time_count ?? row.art_count);
    const artAvg = toNumber(
      row.avg_response_time ?? row.art_avg_seconds ?? row.average_response_time,
    );
    if (artTotal !== null && artCount > 0) {
      current.art_avg_seconds = artTotal / artCount;
      current.art_sample_count = artCount;
    } else if (artAvg !== null) {
      current.art_avg_seconds = artAvg;
      current.art_sample_count = Math.max(current.art_sample_count, 1);
    }
    byDate.set(eventDate, current);
  }
  return [...byDate.values()];
}

function extractDailyRows(payload: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(payload)) return payload as Array<Record<string, unknown>>;
  if (payload && typeof payload === "object") {
    const record = payload as Record<string, unknown>;
    for (const key of ["data", "rows", "results", "daily"]) {
      if (Array.isArray(record[key])) {
        return record[key] as Array<Record<string, unknown>>;
      }
    }
  }
  return [];
}

function emptyMetric(eventDate: string): SupportMetricRow {
  return {
    source: "commslayer",
    account_label: env("COMMSLAYER_ACCOUNT_ID") || "default",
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

function intValue(value: unknown): number {
  return Math.round(toNumber(value) ?? 0);
}
