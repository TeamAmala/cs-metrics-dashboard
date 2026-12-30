import { readSyncRuns, upsertSyncRun } from "@/lib/sync/upsert";
import type { SyncResult, SyncStatus } from "@/lib/sync/types";

export async function markRunning(source: string, accountLabel = "default"): Promise<void> {
  const existing = await findRun(source, accountLabel);
  await upsertSyncRun({
    source,
    account_label: accountLabel,
    status: "running",
    last_synced_at: existing?.last_synced_at ?? null,
    records_upserted: existing?.records_upserted ?? 0,
    error_detail: null,
  });
}

export async function finishSync(
  result: SyncResult,
  options?: { touchSyncedAt?: boolean },
): Promise<SyncResult> {
  const existing = await findRun(result.source, result.accountLabel);
  const touch =
    options?.touchSyncedAt ??
    (result.status === "success" || result.status === "partial");
  await upsertSyncRun({
    source: result.source,
    account_label: result.accountLabel,
    status: result.status,
    last_synced_at: touch
      ? new Date().toISOString()
      : (existing?.last_synced_at ?? null),
    records_upserted: result.recordsUpserted,
    error_detail: result.errorDetail,
  });
  return result;
}

export async function pendingCredentials(
  source: string,
  detail: string,
  accountLabel = "default",
): Promise<SyncResult> {
  return finishSync(
    {
      source,
      accountLabel,
      status: "pending_credentials",
      recordsUpserted: 0,
      errorDetail: detail,
    },
    { touchSyncedAt: false },
  );
}

export async function failSync(
  source: string,
  error: unknown,
  accountLabel = "default",
): Promise<SyncResult> {
  return finishSync(
    {
      source,
      accountLabel,
      status: "error",
      recordsUpserted: 0,
      errorDetail: error instanceof Error ? error.message : String(error),
    },
    { touchSyncedAt: false },
  );
}

export function successResult(
  source: string,
  recordsUpserted: number,
  accountLabel = "default",
  status: SyncStatus = "success",
  errorDetail: string | null = null,
): SyncResult {
  return { source, accountLabel, status, recordsUpserted, errorDetail };
}

async function findRun(source: string, accountLabel: string) {
  const runs = await readSyncRuns();
  return runs.find(
    (run) => run.source === source && run.account_label === accountLabel,
  );
}
