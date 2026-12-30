import { getServiceSupabase } from "@/lib/supabase/server";
import { chunk } from "@/lib/sync/http";
import type {
  DisputeRow,
  RefundRow,
  SubscriptionEventRow,
  SubscriptionSnapshotRow,
  SupportMetricRow,
  SyncRunRow,
  TransactionRow,
} from "@/lib/sync/types";

async function upsertRows(
  table: string,
  rows: object[],
  onConflict: string,
): Promise<number> {
  if (rows.length === 0) return 0;
  const supabase = getServiceSupabase();
  let count = 0;
  for (const group of chunk(rows, 200)) {
    const { error } = await supabase.from(table).upsert(group, { onConflict });
    if (error) {
      throw new Error(`Upsert ${table} failed: ${error.message}`);
    }
    count += group.length;
  }
  return count;
}

export async function upsertTransactions(rows: TransactionRow[]): Promise<number> {
  return upsertRows("transactions", rows, "source,account_label,external_id");
}

export async function upsertRefunds(rows: RefundRow[]): Promise<number> {
  return upsertRows("refunds", rows, "source,account_label,external_id");
}

export async function upsertDisputes(rows: DisputeRow[]): Promise<number> {
  return upsertRows("disputes", rows, "source,account_label,external_id");
}

export async function upsertSupportMetrics(
  rows: SupportMetricRow[],
): Promise<number> {
  return upsertRows("support_metrics", rows, "source,account_label,event_date");
}

export async function upsertSubscriptions(
  rows: SubscriptionEventRow[],
): Promise<number> {
  return upsertRows(
    "subscriptions",
    rows,
    "source,account_label,external_id,event_type,event_date",
  );
}

export async function upsertSnapshots(
  rows: SubscriptionSnapshotRow[],
): Promise<number> {
  return upsertRows(
    "subscription_daily_snapshots",
    rows,
    "source,account_label,snapshot_date",
  );
}

export async function upsertSyncRun(row: SyncRunRow): Promise<void> {
  const supabase = getServiceSupabase();
  const { error } = await supabase.from("sync_runs").upsert(
    {
      source: row.source,
      account_label: row.account_label,
      status: row.status,
      last_synced_at: row.last_synced_at,
      records_upserted: row.records_upserted,
      error_detail: row.error_detail,
    },
    { onConflict: "source,account_label" },
  );
  if (error) {
    throw new Error(`Upsert sync_runs failed: ${error.message}`);
  }
}

export async function readSyncRuns(): Promise<SyncRunRow[]> {
  const supabase = getServiceSupabase();
  const { data, error } = await supabase
    .from("sync_runs")
    .select(
      "source,account_label,status,last_synced_at,records_upserted,error_detail,updated_at",
    );
  if (error) {
    throw new Error(`Read sync_runs failed: ${error.message}`);
  }
  return (data ?? []) as SyncRunRow[];
}
