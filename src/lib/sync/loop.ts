import { env, fetchJson, lookbackDays, toNumber } from "@/lib/sync/http";
import { normalizeReason, preserveRawReason } from "@/lib/sync/reason-normalizer";
import {
  failSync,
  finishSync,
  markRunning,
  pendingCredentials,
  successResult,
} from "@/lib/sync/sync-state";
import { addDaysIso, eventDateFromOccurredAt, todayInReportingTz } from "@/lib/sync/timezone";
import type {
  SubscriptionEventRow,
  SubscriptionSnapshotRow,
  SyncResult,
} from "@/lib/sync/types";
import { upsertSnapshots, upsertSubscriptions } from "@/lib/sync/upsert";

export async function syncLoop(): Promise<SyncResult> {
  const apiKey = env("LOOP_API_KEY");
  if (!apiKey) {
    return pendingCredentials(
      "loop",
      "Missing LOOP_API_KEY. Create a read-only Loop admin token with subscription and cancellation-flow read scopes.",
    );
  }

  await markRunning("loop");
  try {
    const end = todayInReportingTz();
    const start = addDaysIso(end, -(lookbackDays() - 1));
    const startEpoch = Math.floor(new Date(`${start}T00:00:00Z`).getTime() / 1000);
    const endEpoch = Math.floor(new Date(`${end}T23:59:59Z`).getTime() / 1000);

    const subscriptions = await listSubscriptions(apiKey);
    const logs = await listCancellationLogs(apiKey, startEpoch, endEpoch);
    const events: SubscriptionEventRow[] = [];
    let active = 0;
    let paused = 0;

    for (const sub of subscriptions) {
      const id = String(sub.id ?? sub.shopifySubscriptionId ?? "");
      if (!id) continue;
      const status = mapStatus(sub.status);
      if (status === "active") active += 1;
      if (status === "paused") paused += 1;
      const created = parseDate(sub.createdAt);
      if (created) {
        events.push(eventRow(id, created, "new", "active", toNumber(sub.totalLineItemPrice)));
      }
      if (status === "paused") {
        const pausedAt = parseDate(sub.pausedAt || sub.updatedAt);
        if (pausedAt) events.push(eventRow(id, pausedAt, "paused", "paused", null));
      }
      if (status === "cancelled") {
        const cancelledAt = parseDate(sub.cancelledAt || sub.updatedAt);
        if (cancelledAt) {
          events.push(
            eventRow(
              id,
              cancelledAt,
              "cancelled",
              "cancelled",
              null,
              preserveRawReason(sub.cancellationReason),
            ),
          );
        }
      }
      if ((sub.lastPaymentStatus ?? "").toUpperCase() === "FAILED") {
        const failedAt = parseDate(sub.updatedAt || sub.createdAt);
        if (failedAt) {
          events.push(eventRow(id, failedAt, "recycle_failed", "recycle_failed", null));
        }
      }
    }

    for (const log of logs) {
      if ((log.cancellationAction ?? "").toLowerCase() !== "cancelled") continue;
      const occurred = parseDate(log.createdAt);
      const id = String(log.subscriptionContractShopifyId ?? log.id ?? "");
      if (!occurred || !id) continue;
      events.push(
        eventRow(
          id,
          occurred,
          "cancelled",
          "cancelled",
          null,
          preserveRawReason(log.cancellationReason),
        ),
      );
    }

    const daily = new Map<string, SubscriptionSnapshotRow>();
    for (const event of dedupeEvents(events)) {
      const snap = daily.get(event.event_date) ?? emptySnapshot(event.event_date);
      if (event.event_type === "new") snap.new_count += 1;
      if (event.event_type === "renewed") snap.renewed_count += 1;
      if (event.event_type === "cancelled") snap.cancelled_count += 1;
      if (event.event_type === "paused") snap.paused_count += 1;
      if (event.event_type === "recycle_failed") snap.recycle_failed_count += 1;
      daily.set(event.event_date, snap);
    }
    const todaySnap = daily.get(end) ?? emptySnapshot(end);
    todaySnap.active_count = active;
    todaySnap.paused_count = Math.max(todaySnap.paused_count, paused);
    daily.set(end, todaySnap);

    const records =
      (await upsertSubscriptions(dedupeEvents(events))) +
      (await upsertSnapshots([...daily.values()]));
    return finishSync(successResult("loop", records));
  } catch (error) {
    return failSync("loop", error);
  }
}

async function listSubscriptions(apiKey: string): Promise<LoopSubscription[]> {
  const rows: LoopSubscription[] = [];
  let cursor: string | null = null;
  do {
    const params = new URLSearchParams({ pageSize: "100" });
    if (cursor) params.set("afterCursor", cursor);
    const payload = await loopGet<{
      data?: LoopSubscription[];
      pageInfo?: { hasNextPage?: boolean; nextCursor?: string | null };
    }>(apiKey, `/subscription?${params}`);
    rows.push(...(payload.data ?? []));
    cursor = payload.pageInfo?.hasNextPage ? (payload.pageInfo.nextCursor ?? null) : null;
  } while (cursor);
  return rows;
}

async function listCancellationLogs(
  apiKey: string,
  startEpoch: number,
  endEpoch: number,
): Promise<LoopCancelLog[]> {
  const rows: LoopCancelLog[] = [];
  let cursor: string | null = null;
  do {
    const params = new URLSearchParams({
      pageSize: "100",
      createdAtStartEpoch: String(startEpoch),
      createdAtEndEpoch: String(endEpoch),
    });
    if (cursor) params.set("afterCursor", cursor);
    const payload = await loopGet<{
      data?: LoopCancelLog[];
      pageInfo?: { hasNextPage?: boolean; nextCursor?: string | null };
    }>(apiKey, `/cancellationFlowLogs?${params}`);
    rows.push(...(payload.data ?? []));
    cursor = payload.pageInfo?.hasNextPage ? (payload.pageInfo.nextCursor ?? null) : null;
    if (cursor) await sleep(2100);
  } while (cursor);
  return rows;
}

async function loopGet<T>(apiKey: string, path: string): Promise<T> {
  const base = (
    env("LOOP_API_BASE_URL") || "https://api.loopsubscriptions.com/admin/2026-04"
  ).replace(/\/$/, "");
  return fetchJson<T>(`${base}${path}`, {
    headers: { "X-Loop-Token": apiKey, Accept: "application/json" },
  });
}

function mapStatus(status: string | undefined): SubscriptionEventRow["status"] {
  const value = (status ?? "").toUpperCase();
  if (value.includes("PAUSE")) return "paused";
  if (value.includes("CANCEL") || value.includes("EXPIRE")) return "cancelled";
  return "active";
}

function eventRow(
  id: string,
  occurred: Date,
  eventType: SubscriptionEventRow["event_type"],
  status: SubscriptionEventRow["status"],
  amount: number | null,
  rawReason: string | null = null,
): SubscriptionEventRow {
  return {
    source: "loop",
    account_label: "default",
    external_id: id,
    event_date: eventDateFromOccurredAt(occurred),
    occurred_at: occurred.toISOString(),
    event_type: eventType,
    status,
    amount_usd: amount,
    raw_reason: eventType === "cancelled" ? rawReason : null,
    normalized_reason:
      eventType === "cancelled" ? normalizeReason(rawReason) : "Uncategorised",
  };
}

function emptySnapshot(date: string): SubscriptionSnapshotRow {
  return {
    source: "loop",
    account_label: "default",
    snapshot_date: date,
    active_count: 0,
    new_count: 0,
    renewed_count: 0,
    cancelled_count: 0,
    paused_count: 0,
    recycle_failed_count: 0,
  };
}

function dedupeEvents(events: SubscriptionEventRow[]): SubscriptionEventRow[] {
  const map = new Map<string, SubscriptionEventRow>();
  for (const event of events) {
    map.set(
      `${event.external_id}:${event.event_type}:${event.event_date}`,
      event,
    );
  }
  return [...map.values()];
}

function parseDate(value: string | undefined): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

type LoopSubscription = {
  id?: number | string;
  shopifySubscriptionId?: number | string;
  status?: string;
  createdAt?: string;
  updatedAt?: string;
  pausedAt?: string;
  cancelledAt?: string;
  cancellationReason?: string;
  lastPaymentStatus?: string;
  totalLineItemPrice?: number | string;
};

type LoopCancelLog = {
  id?: number;
  createdAt?: string;
  cancellationAction?: string;
  subscriptionContractShopifyId?: number;
  cancellationReason?: string | null;
};
