import { toUsd } from "@/lib/sync/currency";
import { env, fetchJson, lookbackDays, toNumber } from "@/lib/sync/http";
import { mapProcessor } from "@/lib/sync/processor";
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
  DisputeRow,
  RefundRow,
  SubscriptionEventRow,
  SubscriptionSnapshotRow,
  SyncResult,
  TransactionRow,
} from "@/lib/sync/types";
import {
  upsertDisputes,
  upsertRefunds,
  upsertSnapshots,
  upsertSubscriptions,
  upsertTransactions,
} from "@/lib/sync/upsert";

export async function syncCheckoutChamp(): Promise<SyncResult> {
  const loginId = env("CHECKOUTCHAMP_LOGIN_ID");
  const password = env("CHECKOUTCHAMP_PASSWORD");
  if (!loginId || !password) {
    return pendingCredentials(
      "checkoutchamp",
      "Missing CHECKOUTCHAMP_LOGIN_ID or CHECKOUTCHAMP_PASSWORD. Create a read-only API user with Transactions and Purchases query access.",
    );
  }

  await markRunning("checkoutchamp");
  try {
    const end = todayInReportingTz();
    const start = addDaysIso(end, -(lookbackDays() - 1));
    const sales = await queryAll("transactions/query/", {
      startDate: toCheckoutDate(start),
      endDate: toCheckoutDate(end),
      txnType: "SALE",
      responseType: "SUCCESS",
    });
    const refundTxns = await queryAll("transactions/query/", {
      startDate: toCheckoutDate(start),
      endDate: toCheckoutDate(end),
      txnType: "REFUND",
    });
    const chargebacks = await queryAll("transactions/query/", {
      startDate: toCheckoutDate(start),
      endDate: toCheckoutDate(end),
      txnType: "CHARGEBACK",
    });
    const purchases = await queryAll("purchase/query/", {
      startDate: toCheckoutDate(start),
      endDate: toCheckoutDate(end),
    });

    const transactions: TransactionRow[] = [];
    for (const row of sales) {
      const occurred = parseCheckoutDate(row.dateCreated || row.dateUpdated);
      if (!occurred || !row.transactionId) continue;
      const converted = await toUsd(
        toNumber(row.totalAmount) ?? 0,
        row.currencyCode || row.currency || "USD",
        eventDateFromOccurredAt(occurred),
      );
      const cycle = toNumber(row.billingCycleNumber) ?? 1;
      transactions.push({
        source: "checkoutchamp",
        processor: mapProcessor(row.merchant || row.paySource || row.cardType),
        account_label: "default",
        external_id: String(row.transactionId),
        event_date: eventDateFromOccurredAt(occurred),
        occurred_at: occurred.toISOString(),
        tx_type: cycle > 1 ? "rebill" : "sale",
        amount_usd: converted.amountUsd,
        original_amount: converted.originalAmount,
        original_currency: converted.originalCurrency,
        status: "settled",
      });
    }

    const refunds: RefundRow[] = [];
    for (const row of refundTxns) {
      const occurred = parseCheckoutDate(row.dateCreated || row.dateUpdated);
      if (!occurred || !row.transactionId) continue;
      const converted = await toUsd(
        Math.abs(toNumber(row.totalAmount) ?? 0),
        row.currencyCode || row.currency || "USD",
        eventDateFromOccurredAt(occurred),
      );
      const raw = preserveRawReason(row.refundReason || row.reason);
      refunds.push({
        source: "checkoutchamp",
        processor: mapProcessor(row.merchant || row.paySource),
        account_label: "default",
        external_id: String(row.transactionId),
        order_external_id: row.orderId ? String(row.orderId) : null,
        event_date: eventDateFromOccurredAt(occurred),
        occurred_at: occurred.toISOString(),
        amount_usd: converted.amountUsd,
        original_amount: converted.originalAmount,
        original_currency: converted.originalCurrency,
        raw_reason: raw,
        normalized_reason: normalizeReason(raw),
      });
    }

    const disputes: DisputeRow[] = [];
    for (const row of [...chargebacks, ...sales.filter((item) => isTruthy(item.isChargedback))]) {
      const occurred = parseCheckoutDate(
        row.chargebackDate || row.dateUpdated || row.dateCreated,
      );
      const id = row.transactionId || row.chargebackId;
      if (!occurred || !id) continue;
      const converted = await toUsd(
        Math.abs(toNumber(row.chargebackAmount || row.totalAmount) ?? 0),
        row.currencyCode || "USD",
        eventDateFromOccurredAt(occurred),
      );
      const raw = preserveRawReason(row.chargebackReason || row.reason);
      const alert = /ethoca|rdr|verifi|alert/i.test(`${raw ?? ""} ${row.txnType ?? ""}`);
      disputes.push({
        source: "checkoutchamp",
        processor: mapProcessor(row.merchant || row.paySource),
        account_label: "default",
        external_id: String(id),
        order_external_id: row.orderId ? String(row.orderId) : null,
        event_date: eventDateFromOccurredAt(occurred),
        occurred_at: occurred.toISOString(),
        amount_usd: converted.amountUsd,
        original_amount: converted.originalAmount,
        original_currency: converted.originalCurrency,
        dispute_kind: alert ? "pre_dispute_alert" : "chargeback",
        reason_code: row.chargebackReasonCode ? String(row.chargebackReasonCode) : null,
        raw_reason: raw,
        normalized_reason: normalizeReason(raw, row.chargebackReasonCode),
        status: "open",
      });
    }

    const events: SubscriptionEventRow[] = [];
    let active = 0;
    let paused = 0;
    let recycleFailed = 0;
    const daily = new Map<string, SubscriptionSnapshotRow>();

    for (const row of purchases) {
      const purchaseId = row.purchaseId || row.orderId;
      if (!purchaseId) continue;
      const status = mapPurchaseStatus(row.status);
      if (status === "active") active += 1;
      if (status === "paused") paused += 1;
      if (status === "recycle_failed") recycleFailed += 1;

      const created = parseCheckoutDate(row.dateCreated);
      if (created) {
        events.push(subscriptionEvent(row, String(purchaseId), created, "new", "active"));
      }
      const cycle = toNumber(row.billingCycleNumber) ?? 0;
      const updated = parseCheckoutDate(row.dateUpdated || row.lastBillDate);
      if (cycle > 1 && updated) {
        events.push(subscriptionEvent(row, String(purchaseId), updated, "renewed", "active"));
      }
      if (status === "cancelled") {
        const cancelledAt = parseCheckoutDate(row.cancelDate || row.dateUpdated) ?? updated;
        if (cancelledAt) {
          events.push(
            subscriptionEvent(row, String(purchaseId), cancelledAt, "cancelled", "cancelled"),
          );
        }
      }
      if (status === "paused" && updated) {
        events.push(subscriptionEvent(row, String(purchaseId), updated, "paused", "paused"));
      }
      if (status === "recycle_failed" && updated) {
        events.push(
          subscriptionEvent(
            row,
            String(purchaseId),
            updated,
            "recycle_failed",
            "recycle_failed",
          ),
        );
      }
    }

    for (const event of events) {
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
    todaySnap.recycle_failed_count = Math.max(
      todaySnap.recycle_failed_count,
      recycleFailed,
    );
    daily.set(end, todaySnap);

    const records =
      (await upsertTransactions(transactions)) +
      (await upsertRefunds(refunds)) +
      (await upsertDisputes(dedupeDisputes(disputes))) +
      (await upsertSubscriptions(events)) +
      (await upsertSnapshots([...daily.values()]));
    return finishSync(successResult("checkoutchamp", records));
  } catch (error) {
    return failSync("checkoutchamp", error);
  }
}

async function queryAll(
  path: string,
  params: Record<string, string>,
): Promise<Array<Record<string, string>>> {
  const base = (
    env("CHECKOUTCHAMP_API_BASE_URL") || "https://api.checkoutchamp.com"
  ).replace(/\/$/, "");
  const rows: Array<Record<string, string>> = [];
  let page = 1;
  let totalPages = 1;
  do {
    const search = new URLSearchParams({
      loginId: env("CHECKOUTCHAMP_LOGIN_ID")!,
      password: env("CHECKOUTCHAMP_PASSWORD")!,
      page: String(page),
      resultsPerPage: "200",
      ...params,
    });
    const payload = await fetchJson<{
      result?: string;
      message?: unknown;
    }>(`${base}/${path}?${search.toString()}`, { method: "POST" });
    if (payload.result && payload.result !== "SUCCESS") {
      throw new Error(
        `CheckoutChamp ${path} failed: ${typeof payload.message === "string" ? payload.message : JSON.stringify(payload.message)}`,
      );
    }
    const message = payload.message as
      | { data?: Array<Record<string, string>>; totalResults?: number; resultsPerPage?: number }
      | Array<Record<string, string>>
      | undefined;
    const data = Array.isArray(message) ? message : (message?.data ?? []);
    rows.push(...data);
    const total = Array.isArray(message) ? data.length : (message?.totalResults ?? data.length);
    const perPage = Array.isArray(message) ? 200 : (message?.resultsPerPage ?? 200);
    totalPages = Math.max(1, Math.ceil(total / perPage));
    page += 1;
  } while (page <= totalPages && page <= 100);
  return rows;
}

function toCheckoutDate(isoDate: string): string {
  const [year, month, day] = isoDate.split("-");
  return `${Number(month)}/${Number(day)}/${year.slice(2)}`;
}

function parseCheckoutDate(value: string | undefined): Date | null {
  if (!value) return null;
  const parsed = new Date(value.includes("T") ? value : value.replace(" ", "T") + "Z");
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function isTruthy(value: unknown): boolean {
  return value === true || value === "1" || value === "true" || value === "Y";
}

function mapPurchaseStatus(
  status: string | undefined,
): SubscriptionEventRow["status"] {
  const value = (status ?? "").toUpperCase();
  if (value.includes("PAUSE")) return "paused";
  if (value.includes("RECYCLE") || value.includes("DECLINE")) return "recycle_failed";
  if (value.includes("CANCEL") || value.includes("INACTIVE")) return "cancelled";
  return "active";
}

function subscriptionEvent(
  row: Record<string, string>,
  purchaseId: string,
  occurred: Date,
  eventType: SubscriptionEventRow["event_type"],
  status: SubscriptionEventRow["status"],
): SubscriptionEventRow {
  const raw = preserveRawReason(row.cancelReason || row.cancellationReason);
  return {
    source: "checkoutchamp",
    account_label: "default",
    external_id: purchaseId,
    event_date: eventDateFromOccurredAt(occurred),
    occurred_at: occurred.toISOString(),
    event_type: eventType,
    status,
    amount_usd: toNumber(row.price || row.totalBilled),
    raw_reason: eventType === "cancelled" ? raw : null,
    normalized_reason:
      eventType === "cancelled" ? normalizeReason(raw) : "Uncategorised",
  };
}

function emptySnapshot(date: string): SubscriptionSnapshotRow {
  return {
    source: "checkoutchamp",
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

function dedupeDisputes(rows: DisputeRow[]): DisputeRow[] {
  const map = new Map<string, DisputeRow>();
  for (const row of rows) {
    map.set(`${row.account_label}:${row.external_id}`, row);
  }
  return [...map.values()];
}
