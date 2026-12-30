export type SyncStatus =
  | "pending_credentials"
  | "running"
  | "success"
  | "partial"
  | "error";

export type SyncResult = {
  source: string;
  accountLabel: string;
  status: SyncStatus;
  recordsUpserted: number;
  errorDetail: string | null;
};

export type TransactionRow = {
  source: string;
  processor: string;
  account_label: string;
  external_id: string;
  event_date: string;
  occurred_at: string;
  tx_type: "sale" | "rebill" | "other";
  amount_usd: number;
  original_amount: number | null;
  original_currency: string | null;
  status: string;
};

export type RefundRow = {
  source: string;
  processor: string;
  account_label: string;
  external_id: string;
  order_external_id: string | null;
  event_date: string;
  occurred_at: string;
  amount_usd: number;
  original_amount: number | null;
  original_currency: string | null;
  raw_reason: string | null;
  normalized_reason: string;
};

export type DisputeRow = {
  source: string;
  processor: string;
  account_label: string;
  external_id: string;
  order_external_id: string | null;
  event_date: string;
  occurred_at: string;
  amount_usd: number;
  original_amount: number | null;
  original_currency: string | null;
  dispute_kind: "chargeback" | "inquiry" | "pre_dispute_alert";
  reason_code: string | null;
  raw_reason: string | null;
  normalized_reason: string;
  status: "open" | "under_review" | "won" | "lost" | "closed";
};

export type SupportMetricRow = {
  source: string;
  account_label: string;
  event_date: string;
  tickets_replied: number;
  cs_responses_sent: number;
  private_notes_sent: number;
  ai_responses_sent: number;
  frt_avg_seconds: number | null;
  art_avg_seconds: number | null;
  frt_sample_count: number;
  art_sample_count: number;
};

export type SubscriptionEventRow = {
  source: "checkoutchamp" | "loop" | "shopify";
  account_label: string;
  external_id: string;
  event_date: string;
  occurred_at: string;
  event_type:
    | "new"
    | "renewed"
    | "cancelled"
    | "paused"
    | "reactivated"
    | "recycle_failed";
  status: "active" | "paused" | "cancelled" | "recycle_failed";
  amount_usd: number | null;
  raw_reason: string | null;
  normalized_reason: string;
};

export type SubscriptionSnapshotRow = {
  source: string;
  account_label: string;
  snapshot_date: string;
  active_count: number;
  new_count: number;
  renewed_count: number;
  cancelled_count: number;
  paused_count: number;
  recycle_failed_count: number;
};

export type SyncRunRow = {
  source: string;
  account_label: string;
  status: SyncStatus;
  last_synced_at: string | null;
  records_upserted: number;
  error_detail: string | null;
  updated_at?: string | null;
};
