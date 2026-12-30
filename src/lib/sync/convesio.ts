import { readFile } from "node:fs/promises";
import { findField, parseCsv, rowsToObjects } from "@/lib/sync/csv";
import { toUsd } from "@/lib/sync/currency";
import { env, fetchJson, lookbackDays, toNumber } from "@/lib/sync/http";
import { normalizeReason, preserveRawReason } from "@/lib/sync/reason-normalizer";
import {
  failSync,
  finishSync,
  markRunning,
  pendingCredentials,
  successResult,
} from "@/lib/sync/sync-state";
import {
  addDaysIso,
  eventDateFromOccurredAt,
  todayInReportingTz,
  zonedEndUtcIso,
  zonedStartUtcIso,
} from "@/lib/sync/timezone";
import type { DisputeRow, RefundRow, SyncResult, TransactionRow } from "@/lib/sync/types";
import { upsertDisputes, upsertRefunds, upsertTransactions } from "@/lib/sync/upsert";

export async function syncConvesio(): Promise<SyncResult> {
  const apiKey = env("CONVESIO_API_KEY");
  const csvPath = env("CONVESIO_CSV_PATH");
  if (!apiKey && !csvPath) {
    return pendingCredentials(
      "convesio",
      "Missing CONVESIO_API_KEY or CONVESIO_CSV_PATH. Use a read-only ConvesioPay secret key.",
    );
  }

  await markRunning("convesio");
  try {
    let transactions: TransactionRow[] = [];
    let refunds: RefundRow[] = [];
    let disputes: DisputeRow[] = [];

    if (apiKey) {
      const pulled = await pullApi(apiKey);
      transactions = pulled.transactions;
      refunds = pulled.refunds;
      disputes = pulled.disputes;
    } else if (csvPath) {
      const parsed = parseConvesioCsv(await readFile(csvPath, "utf8"));
      transactions = parsed.transactions;
      refunds = parsed.refunds;
      disputes = parsed.disputes;
    }

    const records =
      (await upsertTransactions(transactions)) +
      (await upsertRefunds(refunds)) +
      (await upsertDisputes(disputes));
    return finishSync(successResult("convesio", records));
  } catch (error) {
    return failSync("convesio", error);
  }
}

export function parseConvesioCsv(text: string): {
  transactions: TransactionRow[];
  refunds: RefundRow[];
  disputes: DisputeRow[];
} {
  const records = rowsToObjects(parseCsv(text));
  const transactions: TransactionRow[] = [];
  const refunds: RefundRow[] = [];
  const disputes: DisputeRow[] = [];

  for (const record of records) {
    const id = findField(record, ["id", "paymentId", "transaction_id", "Transaction ID"]);
    const occurredRaw = findField(record, [
      "createdAt",
      "date",
      "occurred_at",
      "Transaction Date",
    ]);
    if (!id || !occurredRaw) continue;
    const occurred = new Date(occurredRaw);
    if (Number.isNaN(occurred.getTime())) continue;
    const amount = Math.abs(
      toNumber(findField(record, ["amount", "amount_usd", "Amount"])) ?? 0,
    );
    const currency = findField(record, ["currency", "Currency"]) || "USD";
    const type = findField(record, ["type", "status", "txnType", "Type"]).toLowerCase();
    const reason = preserveRawReason(
      findField(record, ["reason", "refundReason", "disputeReason", "Reason"]),
    );
    const base = {
      source: "convesio",
      processor: "convesio",
      account_label: "default",
      external_id: id,
      event_date: eventDateFromOccurredAt(occurred),
      occurred_at: occurred.toISOString(),
      amount_usd: amount,
      original_amount: amount,
      original_currency: currency,
    };
    if (type.includes("refund")) {
      refunds.push({
        ...base,
        order_external_id: findField(record, ["orderNumber", "order_id"]) || null,
        raw_reason: reason,
        normalized_reason: normalizeReason(reason),
      });
    } else if (type.includes("dispute") || type.includes("chargeback")) {
      disputes.push({
        ...base,
        order_external_id: findField(record, ["orderNumber", "order_id"]) || null,
        dispute_kind: type.includes("alert") ? "pre_dispute_alert" : "chargeback",
        reason_code: findField(record, ["reasonCode", "reason_code"]) || null,
        raw_reason: reason,
        normalized_reason: normalizeReason(reason),
        status: "open",
      });
    } else {
      transactions.push({
        ...base,
        tx_type: "sale",
        status: "settled",
      });
    }
  }

  return { transactions, refunds, disputes };
}

async function pullApi(apiKey: string): Promise<{
  transactions: TransactionRow[];
  refunds: RefundRow[];
  disputes: DisputeRow[];
}> {
  const base = (env("CONVESIO_API_BASE_URL") || "https://api.convesiopay.com").replace(
    /\/$/,
    "",
  );
  const end = todayInReportingTz();
  const start = addDaysIso(end, -(lookbackDays() - 1));
  const transactions: TransactionRow[] = [];
  const refunds: RefundRow[] = [];
  const disputes: DisputeRow[] = [];
  let page = 1;
  let totalPages = 1;

  do {
    const params = new URLSearchParams({
      from: zonedStartUtcIso(start),
      to: zonedEndUtcIso(end),
      pageSize: "100",
      pageNumber: String(page),
    });
    const payload = await fetchJson<{
      payments?: ConvesioPayment[];
      pagination?: { totalPages?: number; pageCount?: number };
    }>(`${base}/v1/payments?${params}`, {
      headers: { Authorization: apiKey, Accept: "application/json" },
    });
    totalPages =
      payload.pagination?.totalPages ?? payload.pagination?.pageCount ?? 1;
    for (const payment of payload.payments ?? []) {
      if (!payment.id || !payment.createdAt) continue;
      const major = minorToMajor(payment.amount ?? 0);
      const converted = await toUsd(
        major,
        payment.currency,
        eventDateFromOccurredAt(payment.createdAt),
      );
      const status = (payment.status ?? "").toLowerCase();
      if (status === "succeeded" || status === "refunded" || status === "disputed") {
        transactions.push({
          source: "convesio",
          processor: "convesio",
          account_label: "default",
          external_id: payment.id,
          event_date: eventDateFromOccurredAt(payment.createdAt),
          occurred_at: new Date(payment.createdAt).toISOString(),
          tx_type: "sale",
          amount_usd: converted.amountUsd,
          original_amount: converted.originalAmount,
          original_currency: converted.originalCurrency,
          status: "settled",
        });
      }
      if (status === "refunded" || (payment.refundedAmount ?? 0) > 0) {
        const refundMajor = minorToMajor(payment.refundedAmount ?? payment.amount ?? 0);
        const refundConverted = await toUsd(
          refundMajor,
          payment.currency,
          eventDateFromOccurredAt(payment.updatedAt || payment.createdAt),
        );
        refunds.push({
          source: "convesio",
          processor: "convesio",
          account_label: "default",
          external_id: `${payment.id}:refund`,
          order_external_id: payment.orderNumber ?? payment.id,
          event_date: eventDateFromOccurredAt(payment.updatedAt || payment.createdAt),
          occurred_at: new Date(payment.updatedAt || payment.createdAt).toISOString(),
          amount_usd: refundConverted.amountUsd,
          original_amount: refundConverted.originalAmount,
          original_currency: refundConverted.originalCurrency,
          raw_reason: null,
          normalized_reason: "Uncategorised",
        });
      }
      if (status === "disputed" || payment.disputeDetails) {
        const disputeDate =
          payment.disputeDetails?.createdAt || payment.updatedAt || payment.createdAt;
        const raw = preserveRawReason(
          payment.disputeDetails?.reason || payment.disputeDetails?.reasonCode,
        );
        disputes.push({
          source: "convesio",
          processor: "convesio",
          account_label: "default",
          external_id: payment.disputeDetails?.id || `${payment.id}:dispute`,
          order_external_id: payment.orderNumber ?? payment.id,
          event_date: eventDateFromOccurredAt(disputeDate),
          occurred_at: new Date(disputeDate).toISOString(),
          amount_usd: converted.amountUsd,
          original_amount: converted.originalAmount,
          original_currency: converted.originalCurrency,
          dispute_kind: "chargeback",
          reason_code: payment.disputeDetails?.reasonCode ?? null,
          raw_reason: raw,
          normalized_reason: normalizeReason(raw, payment.disputeDetails?.reasonCode),
          status: mapDisputeStatus(payment.disputeDetails?.status),
        });
      }
    }
    page += 1;
  } while (page <= totalPages && page <= 100);

  return { transactions, refunds, disputes };
}

function minorToMajor(amount: number): number {
  return amount / 100;
}

function mapDisputeStatus(status: string | undefined): DisputeRow["status"] {
  const value = (status ?? "").toLowerCase();
  if (value.includes("won")) return "won";
  if (value.includes("lost")) return "lost";
  if (value.includes("submitted") || value.includes("pending")) return "under_review";
  return "open";
}

type ConvesioPayment = {
  id?: string;
  createdAt?: string;
  updatedAt?: string;
  status?: string;
  amount?: number;
  refundedAmount?: number;
  currency?: string;
  orderNumber?: string;
  disputeDetails?: {
    id?: string;
    status?: string;
    reason?: string;
    reasonCode?: string;
    createdAt?: string;
  };
};
