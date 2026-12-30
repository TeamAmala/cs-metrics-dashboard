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

type PaypalAccount = {
  label: string;
  clientId: string;
  clientSecret: string;
  env: "live" | "sandbox";
};

export async function syncPaypal(): Promise<SyncResult[]> {
  const accounts = loadAccounts();
  if (accounts.length === 0) {
    return [
      await pendingCredentials(
        "paypal",
        "Missing PAYPAL_CLIENT_ID/PAYPAL_CLIENT_SECRET or PAYPAL_ACCOUNTS_JSON. Use a read-only REST app with Transaction Search and Disputes read scopes.",
      ),
    ];
  }

  const results: SyncResult[] = [];
  for (const account of accounts) {
    results.push(await syncAccount(account));
  }

  const records = results.reduce((sum, item) => sum + item.recordsUpserted, 0);
  const failed = results.filter((item) => item.status === "error");
  const pending = results.filter((item) => item.status === "pending_credentials");
  const aggregateStatus =
    failed.length === results.length
      ? "error"
      : failed.length > 0 || pending.length > 0
        ? "partial"
        : "success";
  await finishSync(
    successResult(
      "paypal",
      records,
      "default",
      aggregateStatus,
      failed[0]?.errorDetail ?? pending[0]?.errorDetail ?? null,
    ),
    { touchSyncedAt: aggregateStatus === "success" || aggregateStatus === "partial" },
  );
  return results;
}

async function syncAccount(account: PaypalAccount): Promise<SyncResult> {
  await markRunning("paypal", account.label);
  try {
    const token = await getAccessToken(account);
    const end = todayInReportingTz();
    const start = addDaysIso(end, -(lookbackDays() - 1));
    const transactions: TransactionRow[] = [];
    const refunds: RefundRow[] = [];

    for (const window of dateWindows(start, end, 31)) {
      let page = 1;
      let totalPages = 1;
      do {
        const params = new URLSearchParams({
          start_date: zonedStartUtcIso(window.start),
          end_date: zonedEndUtcIso(window.end),
          fields: "all",
          page_size: "100",
          page: String(page),
        });
        const payload = await fetchJson<{
          transaction_details?: PaypalTransaction[];
          total_pages?: number;
        }>(`${apiBase(account)}/v1/reporting/transactions?${params}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        totalPages = payload.total_pages ?? 1;
        for (const detail of payload.transaction_details ?? []) {
          const info = detail.transaction_info;
          if (!info?.transaction_id || !info.transaction_initiation_date) continue;
          const amount = Math.abs(toNumber(info.transaction_amount?.value) ?? 0);
          const converted = await toUsd(
            amount,
            info.transaction_amount?.currency_code,
            eventDateFromOccurredAt(info.transaction_initiation_date),
          );
          const eventCode = info.transaction_event_code ?? "";
          const isRefund =
            eventCode.startsWith("T11") ||
            (toNumber(info.transaction_amount?.value) ?? 0) < 0;
          if (isRefund) {
            const raw = preserveRawReason(info.transaction_subject || info.transaction_note);
            refunds.push({
              source: "paypal",
              processor: "paypal",
              account_label: account.label,
              external_id: info.transaction_id,
              order_external_id: info.paypal_reference_id ?? null,
              event_date: eventDateFromOccurredAt(info.transaction_initiation_date),
              occurred_at: new Date(info.transaction_initiation_date).toISOString(),
              amount_usd: converted.amountUsd,
              original_amount: converted.originalAmount,
              original_currency: converted.originalCurrency,
              raw_reason: raw,
              normalized_reason: normalizeReason(raw),
            });
          } else if (info.transaction_status === "S" || info.transaction_status === "P") {
            transactions.push({
              source: "paypal",
              processor: "paypal",
              account_label: account.label,
              external_id: info.transaction_id,
              event_date: eventDateFromOccurredAt(info.transaction_initiation_date),
              occurred_at: new Date(info.transaction_initiation_date).toISOString(),
              tx_type: "sale",
              amount_usd: converted.amountUsd,
              original_amount: converted.originalAmount,
              original_currency: converted.originalCurrency,
              status: info.transaction_status === "S" ? "settled" : "pending",
            });
          }
        }
        page += 1;
      } while (page <= totalPages);
    }

    const disputes = await listDisputes(account, token);
    const records =
      (await upsertTransactions(transactions)) +
      (await upsertRefunds(refunds)) +
      (await upsertDisputes(disputes));
    return finishSync(successResult("paypal", records, account.label));
  } catch (error) {
    return failSync("paypal", error, account.label);
  }
}

async function listDisputes(
  account: PaypalAccount,
  token: string,
): Promise<DisputeRow[]> {
  const disputes: DisputeRow[] = [];
  let page = 1;
  let next = true;
  while (next && page <= 50) {
    const params = new URLSearchParams({
      page_size: "50",
      page: String(page),
    });
    const payload = await fetchJson<{
      items?: PaypalDispute[];
      links?: Array<{ rel: string }>;
    }>(`${apiBase(account)}/v1/customer/disputes?${params}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    for (const item of payload.items ?? []) {
      if (!item.dispute_id || !item.create_time) continue;
      const amount = toNumber(item.dispute_amount?.value) ?? 0;
      const converted = await toUsd(
        amount,
        item.dispute_amount?.currency_code,
        eventDateFromOccurredAt(item.create_time),
      );
      const raw = preserveRawReason(item.reason);
      disputes.push({
        source: "paypal",
        processor: "paypal",
        account_label: account.label,
        external_id: item.dispute_id,
        order_external_id: item.disputed_transactions?.[0]?.seller_transaction_id ?? null,
        event_date: eventDateFromOccurredAt(item.create_time),
        occurred_at: new Date(item.create_time).toISOString(),
        amount_usd: converted.amountUsd,
        original_amount: converted.originalAmount,
        original_currency: converted.originalCurrency,
        dispute_kind: mapPaypalKind(item.dispute_life_cycle_stage),
        reason_code: item.reason ?? null,
        raw_reason: raw,
        normalized_reason: normalizeReason(raw, item.reason),
        status: mapPaypalStatus(item.status, item.dispute_state),
      });
    }
    next = Boolean(payload.links?.some((link) => link.rel === "next"));
    page += 1;
  }
  return disputes;
}

async function getAccessToken(account: PaypalAccount): Promise<string> {
  const credentials = Buffer.from(
    `${account.clientId}:${account.clientSecret}`,
  ).toString("base64");
  const payload = await fetchJson<{ access_token?: string }>(
    `${apiBase(account)}/v1/oauth2/token`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${credentials}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
    },
  );
  if (!payload.access_token) {
    throw new Error(`PayPal auth failed for account ${account.label}`);
  }
  return payload.access_token;
}

function loadAccounts(): PaypalAccount[] {
  const json = env("PAYPAL_ACCOUNTS_JSON");
  if (json) {
    const parsed = JSON.parse(json) as Array<{
      label?: string;
      clientId?: string;
      clientSecret?: string;
      env?: string;
    }>;
    return parsed
      .filter((item) => item.clientId && item.clientSecret)
      .map((item, index) => ({
        label: item.label || `account_${index + 1}`,
        clientId: item.clientId!,
        clientSecret: item.clientSecret!,
        env: item.env === "sandbox" ? "sandbox" : "live",
      }));
  }
  const clientId = env("PAYPAL_CLIENT_ID");
  const clientSecret = env("PAYPAL_CLIENT_SECRET");
  if (!clientId || !clientSecret) return [];
  return [
    {
      label: "default",
      clientId,
      clientSecret,
      env: env("PAYPAL_ENV") === "sandbox" ? "sandbox" : "live",
    },
  ];
}

function apiBase(account: PaypalAccount): string {
  return account.env === "sandbox"
    ? "https://api-m.sandbox.paypal.com"
    : "https://api-m.paypal.com";
}

function dateWindows(start: string, end: string, size: number) {
  const windows: Array<{ start: string; end: string }> = [];
  let cursor = start;
  while (cursor <= end) {
    const windowEnd = addDaysIso(cursor, size - 1);
    windows.push({ start: cursor, end: windowEnd < end ? windowEnd : end });
    cursor = addDaysIso(windowEnd < end ? windowEnd : end, 1);
  }
  return windows;
}

function mapPaypalKind(stage: string | undefined): DisputeRow["dispute_kind"] {
  const value = (stage ?? "").toUpperCase();
  if (value === "INQUIRY") return "inquiry";
  if (value.includes("ALERT")) return "pre_dispute_alert";
  return "chargeback";
}

function mapPaypalStatus(
  status: string | undefined,
  state: string | undefined,
): DisputeRow["status"] {
  const value = `${status ?? ""} ${state ?? ""}`.toUpperCase();
  if (value.includes("RESOLVED") && value.includes("SELLER")) return "won";
  if (value.includes("WON")) return "won";
  if (value.includes("LOST")) return "lost";
  if (value.includes("UNDER_PAYPAL_REVIEW") || value.includes("REVIEW")) {
    return "under_review";
  }
  if (value.includes("RESOLVED")) return "closed";
  return "open";
}

type PaypalTransaction = {
  transaction_info?: {
    transaction_id?: string;
    paypal_reference_id?: string;
    transaction_event_code?: string;
    transaction_initiation_date?: string;
    transaction_status?: string;
    transaction_subject?: string;
    transaction_note?: string;
    transaction_amount?: { value?: string; currency_code?: string };
  };
};

type PaypalDispute = {
  dispute_id?: string;
  create_time?: string;
  reason?: string;
  status?: string;
  dispute_state?: string;
  dispute_life_cycle_stage?: string;
  dispute_amount?: { value?: string; currency_code?: string };
  disputed_transactions?: Array<{ seller_transaction_id?: string }>;
};
