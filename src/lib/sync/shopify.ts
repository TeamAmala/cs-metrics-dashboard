import { toUsd } from "@/lib/sync/currency";
import { env, fetchJson, lookbackDays } from "@/lib/sync/http";
import { mapShopifyGateways } from "@/lib/sync/processor";
import { normalizeReason, preserveRawReason } from "@/lib/sync/reason-normalizer";
import {
  failSync,
  finishSync,
  markRunning,
  pendingCredentials,
  successResult,
} from "@/lib/sync/sync-state";
import { addDaysIso, eventDateFromOccurredAt, todayInReportingTz } from "@/lib/sync/timezone";
import type { DisputeRow, RefundRow, SyncResult, TransactionRow } from "@/lib/sync/types";
import { upsertDisputes, upsertRefunds, upsertTransactions } from "@/lib/sync/upsert";

type GraphqlResponse<T> = {
  data?: T;
  errors?: Array<{ message: string; extensions?: { code?: string } }>;
};

const ORDERS_QUERY = `
query Orders($cursor: String, $query: String!) {
  orders(first: 50, after: $cursor, query: $query, sortKey: UPDATED_AT) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id
      name
      createdAt
      processedAt
      displayFinancialStatus
      paymentGatewayNames
      currentTotalPriceSet { shopMoney { amount currencyCode } }
      totalPriceSet { shopMoney { amount currencyCode } }
      transactions(first: 20) {
        id
        kind
        status
        gateway
        processedAt
        amountSet { shopMoney { amount currencyCode } }
      }
      refunds {
        id
        createdAt
        note
        totalRefundedSet { shopMoney { amount currencyCode } }
      }
    }
  }
}`;

const DISPUTES_QUERY = `
query Disputes($cursor: String, $query: String) {
  shopifyPaymentsAccount {
    disputes(first: 50, after: $cursor, query: $query) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id
        initiatedAt
        status
        type
        amount { amount currencyCode }
        reasonDetails { reason networkReasonCode }
        order { id name }
      }
    }
  }
}`;

export async function syncShopifyOrders(): Promise<SyncResult> {
  const domain = env("SHOPIFY_STORE_DOMAIN");
  const token = env("SHOPIFY_ADMIN_ACCESS_TOKEN");
  if (!domain || !token) {
    return pendingCredentials(
      "shopify_orders",
      "Missing SHOPIFY_STORE_DOMAIN or SHOPIFY_ADMIN_ACCESS_TOKEN",
    );
  }

  await markRunning("shopify_orders");
  try {
    const { start, end } = lookbackRange();
    const query = `updated_at:>=${start} updated_at:<=${end}`;
    let cursor: string | null = null;
    const transactions: TransactionRow[] = [];
    const refunds: RefundRow[] = [];

    do {
      const payload: OrdersPayload = await shopifyGraphql<OrdersPayload>(ORDERS_QUERY, {
        cursor,
        query,
      });
      for (const order of payload.orders.nodes) {
        const occurredAt = order.processedAt || order.createdAt;
        const money = order.totalPriceSet?.shopMoney ?? order.currentTotalPriceSet?.shopMoney;
        const amount = Number(money?.amount ?? 0);
        const converted = await toUsd(
          amount,
          money?.currencyCode,
          eventDateFromOccurredAt(occurredAt),
        );
        const processor = mapShopifyGateways(
          order.paymentGatewayNames?.length
            ? order.paymentGatewayNames
            : order.transactions?.map((tx: { gateway?: string }) => tx.gateway ?? "") ?? [],
        );
        transactions.push({
          source: "shopify",
          processor,
          account_label: "default",
          external_id: order.id,
          event_date: eventDateFromOccurredAt(occurredAt),
          occurred_at: new Date(occurredAt).toISOString(),
          tx_type: "sale",
          amount_usd: converted.amountUsd,
          original_amount: converted.originalAmount,
          original_currency: converted.originalCurrency,
          status: (order.displayFinancialStatus || "settled").toLowerCase(),
        });

        for (const refund of order.refunds ?? []) {
          const refundMoney = refund.totalRefundedSet?.shopMoney;
          const refundAmount = Number(refundMoney?.amount ?? 0);
          const refundConverted = await toUsd(
            refundAmount,
            refundMoney?.currencyCode,
            eventDateFromOccurredAt(refund.createdAt),
          );
          const raw = preserveRawReason(refund.note);
          refunds.push({
            source: "shopify",
            processor,
            account_label: "default",
            external_id: refund.id,
            order_external_id: order.id,
            event_date: eventDateFromOccurredAt(refund.createdAt),
            occurred_at: new Date(refund.createdAt).toISOString(),
            amount_usd: refundConverted.amountUsd,
            original_amount: refundConverted.originalAmount,
            original_currency: refundConverted.originalCurrency,
            raw_reason: raw,
            normalized_reason: normalizeReason(raw),
          });
        }
      }
      cursor = payload.orders.pageInfo.hasNextPage
        ? payload.orders.pageInfo.endCursor
        : null;
    } while (cursor);

    const records =
      (await upsertTransactions(transactions)) + (await upsertRefunds(refunds));
    return finishSync(successResult("shopify_orders", records));
  } catch (error) {
    return failSync("shopify_orders", error);
  }
}

export async function syncShopifyPaymentsDisputes(): Promise<SyncResult> {
  const domain = env("SHOPIFY_STORE_DOMAIN");
  const token = env("SHOPIFY_ADMIN_ACCESS_TOKEN");
  if (!domain || !token) {
    return pendingCredentials(
      "shopify_payments_disputes",
      "Missing SHOPIFY_STORE_DOMAIN or SHOPIFY_ADMIN_ACCESS_TOKEN. Add a read-only Admin token with Shopify Payments dispute read access.",
    );
  }

  await markRunning("shopify_payments_disputes");
  try {
    const { start, end } = lookbackRange();
    const query = `initiated_at:>=${start} AND initiated_at:<=${end}`;
    let cursor: string | null = null;
    const disputes: DisputeRow[] = [];

    do {
      let payload: DisputesPayload;
      try {
        payload = await shopifyGraphql<DisputesPayload>(DISPUTES_QUERY, {
          cursor,
          query,
        });
      } catch (error) {
        if (isScopeDenied(error)) {
          return pendingCredentials(
            "shopify_payments_disputes",
            "Shopify Payments disputes scope denied. Create a read-only custom app token with read_shopify_payments_accounts and read_shopify_payments_disputes (or the current disputes read scope). Orders sync can continue independently.",
          );
        }
        throw error;
      }

      if (!payload.shopifyPaymentsAccount) {
        return pendingCredentials(
          "shopify_payments_disputes",
          "shopifyPaymentsAccount is unavailable. Grant read-only Shopify Payments dispute access: read_shopify_payments_accounts and read_shopify_payments_disputes.",
        );
      }

      for (const dispute of payload.shopifyPaymentsAccount.disputes.nodes) {
        const converted = await toUsd(
          Number(dispute.amount?.amount ?? 0),
          dispute.amount?.currencyCode,
          eventDateFromOccurredAt(dispute.initiatedAt),
        );
        const raw = preserveRawReason(
          dispute.reasonDetails?.reason || dispute.reasonDetails?.networkReasonCode,
        );
        disputes.push({
          source: "shopify",
          processor: "shopify_payments",
          account_label: "default",
          external_id: dispute.id,
          order_external_id: dispute.order?.id ?? null,
          event_date: eventDateFromOccurredAt(dispute.initiatedAt),
          occurred_at: new Date(dispute.initiatedAt).toISOString(),
          amount_usd: converted.amountUsd,
          original_amount: converted.originalAmount,
          original_currency: converted.originalCurrency,
          dispute_kind: mapShopifyDisputeKind(dispute.type),
          reason_code: dispute.reasonDetails?.networkReasonCode ?? null,
          raw_reason: raw,
          normalized_reason: normalizeReason(
            raw,
            dispute.reasonDetails?.reason || dispute.reasonDetails?.networkReasonCode,
          ),
          status: mapShopifyDisputeStatus(dispute.status),
        });
      }
      cursor = payload.shopifyPaymentsAccount.disputes.pageInfo.hasNextPage
        ? payload.shopifyPaymentsAccount.disputes.pageInfo.endCursor
        : null;
    } while (cursor);

    const records = await upsertDisputes(disputes);
    return finishSync(successResult("shopify_payments_disputes", records));
  } catch (error) {
    if (isScopeDenied(error)) {
      return pendingCredentials(
        "shopify_payments_disputes",
        "Shopify Payments disputes scope denied. Add read-only scopes read_shopify_payments_accounts and read_shopify_payments_disputes.",
      );
    }
    return failSync("shopify_payments_disputes", error);
  }
}

type OrdersPayload = {
  orders: {
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
    nodes: Array<{
      id: string;
      createdAt: string;
      processedAt: string | null;
      displayFinancialStatus: string | null;
      paymentGatewayNames: string[] | null;
      currentTotalPriceSet?: { shopMoney?: { amount: string; currencyCode: string } };
      totalPriceSet?: { shopMoney?: { amount: string; currencyCode: string } };
      transactions?: Array<{ gateway?: string }>;
      refunds?: Array<{
        id: string;
        createdAt: string;
        note: string | null;
        totalRefundedSet?: { shopMoney?: { amount: string; currencyCode: string } };
      }>;
    }>;
  };
};

type DisputesPayload = {
  shopifyPaymentsAccount: null | {
    disputes: {
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
      nodes: Array<{
        id: string;
        initiatedAt: string;
        status: string;
        type: string;
        amount?: { amount: string; currencyCode: string };
        reasonDetails?: { reason?: string; networkReasonCode?: string };
        order?: { id: string; name?: string };
      }>;
    };
  };
};

async function shopifyGraphql<T>(
  query: string,
  variables: Record<string, unknown>,
): Promise<T> {
  const domain = env("SHOPIFY_STORE_DOMAIN")!.replace(/^https?:\/\//, "");
  const version = env("SHOPIFY_API_VERSION") || "2026-01";
  const payload = await fetchJson<GraphqlResponse<T>>(
    `https://${domain}/admin/api/${version}/graphql.json`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Shopify-Access-Token": env("SHOPIFY_ADMIN_ACCESS_TOKEN")!,
      },
      body: JSON.stringify({ query, variables }),
    },
  );
  if (payload.errors?.length) {
    const message = payload.errors.map((error) => error.message).join("; ");
    const error = new Error(message);
    (error as Error & { codes?: string[] }).codes = payload.errors.map(
      (item) => item.extensions?.code ?? "",
    );
    throw error;
  }
  if (!payload.data) {
    throw new Error("Shopify GraphQL returned no data");
  }
  return payload.data;
}

function lookbackRange(): { start: string; end: string } {
  const end = todayInReportingTz();
  return { start: addDaysIso(end, -(lookbackDays() - 1)), end };
}

function mapShopifyDisputeKind(
  type: string | null | undefined,
): DisputeRow["dispute_kind"] {
  const value = (type ?? "").toUpperCase();
  if (value.includes("INQUIRY")) return "inquiry";
  if (value.includes("ALERT") || value.includes("PRE")) return "pre_dispute_alert";
  return "chargeback";
}

function mapShopifyDisputeStatus(status: string | null | undefined): DisputeRow["status"] {
  const value = (status ?? "").toUpperCase();
  if (value.includes("WON")) return "won";
  if (value.includes("LOST")) return "lost";
  if (value.includes("REVIEW") || value.includes("SUBMITTED")) return "under_review";
  if (value.includes("ACCEPTED") || value.includes("CLOSED")) return "closed";
  return "open";
}

function isScopeDenied(error: unknown): boolean {
  const message = error instanceof Error ? error.message.toLowerCase() : String(error);
  return (
    message.includes("access denied") ||
    message.includes("access_denied") ||
    message.includes("not approved") ||
    message.includes("scope")
  );
}
