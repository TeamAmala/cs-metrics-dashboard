import {
  PROCESSOR_LABELS,
  PROCESSORS,
  RATE_CONVENTION,
  REPORTING_CURRENCY,
  REPORTING_TIMEZONE,
  STALE_AFTER_HOURS,
  SYNC_SOURCE_LABELS,
  SYNC_SOURCES,
  WNW_REASONS,
  type ProcessorId,
  type SubscriptionPlatform,
  type SyncSource,
} from "@/lib/constants";
import { resolveDateRange, type DatePreset } from "@/lib/metrics/date-range";
import {
  computeRates,
  resolveAvailability,
  type MetricAvailability,
} from "@/lib/metrics/rates";
import { getServiceSupabase } from "@/lib/supabase/server";
import { addDaysIso, eachDateInclusive, formatTimestampInReportingTz } from "@/lib/sync/timezone";
import type { SyncRunRow } from "@/lib/sync/types";

type Transaction = {
  source: string;
  processor: string;
  event_date: string;
  amount_usd: number;
};
type Refund = {
  source: string;
  processor: string;
  event_date: string;
  amount_usd: number;
  normalized_reason: string;
};
type Dispute = {
  source: string;
  processor: string;
  event_date: string;
  amount_usd: number;
  dispute_kind: string;
  normalized_reason: string;
};
type Support = {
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
type Subscription = {
  source: string;
  event_date: string;
  event_type: string;
  normalized_reason: string;
};
type Snapshot = {
  source: string;
  snapshot_date: string;
  active_count: number;
  new_count: number;
  renewed_count: number;
  cancelled_count: number;
  paused_count: number;
  recycle_failed_count: number;
};

export type DashboardQuery = {
  preset?: string | null;
  start?: string | null;
  end?: string | null;
  processor?: string | null;
  platform?: string | null;
};

export async function buildDashboard(query: DashboardQuery) {
  const range = resolveDateRange(query);
  const processorFilter = normalizeProcessor(query.processor);
  const platformFilter = normalizePlatform(query.platform);
  const supabase = getServiceSupabase();

  const [syncRuns, transactions, refunds, disputes, support, subscriptions, snapshots] =
    await Promise.all([
      fetchAll<SyncRunRow>(supabase, "sync_runs", "source,account_label,status,last_synced_at,records_upserted,error_detail,updated_at"),
      fetchRange<Transaction>(supabase, "transactions", "source,processor,event_date,amount_usd", range.start, range.end),
      fetchRange<Refund>(supabase, "refunds", "source,processor,event_date,amount_usd,normalized_reason", range.start, range.end),
      fetchRange<Dispute>(supabase, "disputes", "source,processor,event_date,amount_usd,dispute_kind,normalized_reason", range.start, range.end),
      fetchRange<Support>(
        supabase,
        "support_metrics",
        "event_date,tickets_replied,cs_responses_sent,private_notes_sent,ai_responses_sent,frt_avg_seconds,art_avg_seconds,frt_sample_count,art_sample_count",
        range.start,
        range.end,
      ),
      fetchRange<Subscription>(
        supabase,
        "subscriptions",
        "source,event_date,event_type,normalized_reason",
        range.start,
        range.end,
      ),
      fetchSnapshots(supabase, range.start, range.end),
    ]);

  const sourceState = summarizeSources(syncRuns);
  const processors = PROCESSORS.filter(
    (processor) => processorFilter === "all" || processorFilter === processor,
  ).map((processor) =>
    buildProcessorView({
      processor,
      range,
      transactions,
      refunds,
      disputes,
      sourceState,
    }),
  );

  return {
    meta: {
      preset: range.preset as DatePreset,
      start: range.start,
      end: range.end,
      timezone: REPORTING_TIMEZONE,
      currency: REPORTING_CURRENCY,
      convention: RATE_CONVENTION,
      processor: processorFilter,
      platform: platformFilter,
    },
    sync: SYNC_SOURCES.map((source) => sourceState[source]),
    processors,
    comparison: processors,
    support: buildSupportView(support, sourceState.commslayer, range),
    subscriptions: buildSubscriptionView({
      range,
      platform: platformFilter,
      subscriptions,
      snapshots,
      sourceState,
    }),
    reasons: {
      refunds: buildReasonBreakdown(
        refunds.filter((row) => processorMatches(row, processorFilter, sourceState)),
      ),
      disputes: buildReasonBreakdown(
        disputes
          .filter((row) => row.dispute_kind === "chargeback")
          .filter((row) => processorMatches(row, processorFilter, sourceState)),
      ),
      cancellations: buildReasonBreakdown(
        subscriptions
          .filter((row) => row.event_type === "cancelled")
          .filter((row) => platformFilter === "all" || row.source === platformFilter)
          .map((row) => ({ normalized_reason: row.normalized_reason })),
      ),
    },
  };
}

function buildProcessorView(input: {
  processor: ProcessorId;
  range: { start: string; end: string };
  transactions: Transaction[];
  refunds: Refund[];
  disputes: Dispute[];
  sourceState: Record<SyncSource, SourceSummary>;
}) {
  const sources = preferredSources(input.processor, input.sourceState);
  const tx = input.transactions.filter(
    (row) => row.processor === input.processor && sources.includes(row.source),
  );
  const rf = input.refunds.filter(
    (row) => row.processor === input.processor && sources.includes(row.source),
  );
  const ds = input.disputes.filter(
    (row) => row.processor === input.processor && sources.includes(row.source),
  );
  const chargebacks = ds.filter((row) => row.dispute_kind === "chargeback");
  const alerts = ds.filter((row) => row.dispute_kind === "pre_dispute_alert");
  const relatedRuns = relatedSyncSources(input.processor).map(
    (source) => input.sourceState[source],
  );
  const availability = resolveAvailability({
    hasDataInRange: tx.length + rf.length + ds.length > 0,
    statuses: relatedRuns.map((run) => run.rawStatus),
    lastSyncedAt: relatedRuns.map((run) => run.lastSyncedAt),
  });

  const grossVolume = sum(tx.map((row) => Number(row.amount_usd)));
  const refundVolume = sum(rf.map((row) => Number(row.amount_usd)));
  const disputeVolume = sum(chargebacks.map((row) => Number(row.amount_usd)));
  const refundRates = computeRates({
    numeratorAmount: refundVolume,
    denominatorAmount: grossVolume,
    numeratorCount: rf.length,
    denominatorCount: tx.length,
  });
  const disputeRates = computeRates({
    numeratorAmount: disputeVolume,
    denominatorAmount: grossVolume,
    numeratorCount: chargebacks.length,
    denominatorCount: tx.length,
  });

  const daily = eachDateInclusive(input.range.start, input.range.end).map((date) => {
    const dayTx = tx.filter((row) => row.event_date === date);
    const dayRf = rf.filter((row) => row.event_date === date);
    const dayCb = chargebacks.filter((row) => row.event_date === date);
    const dayGross = sum(dayTx.map((row) => Number(row.amount_usd)));
    return {
      date,
      grossVolume: dayGross,
      transactionCount: dayTx.length,
      refundVolume: sum(dayRf.map((row) => Number(row.amount_usd))),
      refundCount: dayRf.length,
      disputeVolume: sum(dayCb.map((row) => Number(row.amount_usd))),
      disputeCount: dayCb.length,
      refundRateDollar: computeRates({
        numeratorAmount: sum(dayRf.map((row) => Number(row.amount_usd))),
        denominatorAmount: dayGross,
        numeratorCount: dayRf.length,
        denominatorCount: dayTx.length,
      }).dollarPct,
      disputeRateDollar: computeRates({
        numeratorAmount: sum(dayCb.map((row) => Number(row.amount_usd))),
        denominatorAmount: dayGross,
        numeratorCount: dayCb.length,
        denominatorCount: dayTx.length,
      }).dollarPct,
    };
  });

  return {
    processor: input.processor,
    label: PROCESSOR_LABELS[input.processor],
    availability,
    sources,
    grossVolume,
    transactionCount: tx.length,
    refundVolume,
    refundCount: rf.length,
    disputeVolume,
    disputeCount: chargebacks.length,
    preDisputeAlerts: alerts.length,
    refundRateDollar: refundRates.dollarPct,
    refundRateCount: refundRates.countPct,
    disputeRateDollar: disputeRates.dollarPct,
    disputeRateCount: disputeRates.countPct,
    daily,
  };
}

function buildSupportView(
  rows: Support[],
  source: SourceSummary,
  range: { start: string; end: string },
) {
  const availability = resolveAvailability({
    hasDataInRange: rows.length > 0,
    statuses: [source.rawStatus],
    lastSyncedAt: [source.lastSyncedAt],
  });
  const tickets = sum(rows.map((row) => row.tickets_replied));
  const responses = sum(rows.map((row) => row.cs_responses_sent));
  const notes = sum(rows.map((row) => row.private_notes_sent));
  const ai = sum(rows.map((row) => row.ai_responses_sent));
  const frtWeight = sum(rows.map((row) => row.frt_sample_count));
  const artWeight = sum(rows.map((row) => row.art_sample_count));
  const frt =
    frtWeight > 0
      ? sum(rows.map((row) => (row.frt_avg_seconds ?? 0) * row.frt_sample_count)) /
        frtWeight
      : null;
  const art =
    artWeight > 0
      ? sum(rows.map((row) => (row.art_avg_seconds ?? 0) * row.art_sample_count)) /
        artWeight
      : null;

  return {
    availability,
    ticketsReplied: tickets,
    csResponsesSent: responses,
    privateNotesSent: notes,
    aiResponsesSent: ai,
    frtAvgSeconds: frt,
    artAvgSeconds: art,
    daily: eachDateInclusive(range.start, range.end).map((date) => {
      const day = rows.filter((row) => row.event_date === date);
      return {
        date,
        ticketsReplied: sum(day.map((row) => row.tickets_replied)),
        csResponsesSent: sum(day.map((row) => row.cs_responses_sent)),
        frtAvgSeconds:
          sum(day.map((row) => row.frt_sample_count)) > 0
            ? sum(
                day.map(
                  (row) => (row.frt_avg_seconds ?? 0) * row.frt_sample_count,
                ),
              ) / sum(day.map((row) => row.frt_sample_count))
            : null,
        artAvgSeconds:
          sum(day.map((row) => row.art_sample_count)) > 0
            ? sum(
                day.map(
                  (row) => (row.art_avg_seconds ?? 0) * row.art_sample_count,
                ),
              ) / sum(day.map((row) => row.art_sample_count))
            : null,
      };
    }),
  };
}

function buildSubscriptionView(input: {
  range: { start: string; end: string };
  platform: SubscriptionPlatform;
  subscriptions: Subscription[];
  snapshots: Snapshot[];
  sourceState: Record<SyncSource, SourceSummary>;
}) {
  const platforms =
    input.platform === "all"
      ? (["checkoutchamp", "loop", "shopify"] as const)
      : [input.platform];
  const events = input.subscriptions.filter((row) =>
    platforms.includes(row.source as "checkoutchamp" | "loop" | "shopify"),
  );
  const snaps = input.snapshots.filter((row) =>
    platforms.includes(row.source as "checkoutchamp" | "loop" | "shopify"),
  );
  const related = platforms.flatMap((platform) => {
    if (platform === "checkoutchamp" || platform === "loop") {
      return [input.sourceState[platform]];
    }
    return [input.sourceState.shopify_orders];
  });
  const availability = resolveAvailability({
    hasDataInRange: events.length + snaps.length > 0,
    statuses: related.map((run) => run.rawStatus),
    lastSyncedAt: related.map((run) => run.lastSyncedAt),
  });

  const startSnapshotDate = addDaysIso(input.range.start, -1);
  const startingActive = sum(
    snaps
      .filter((row) => row.snapshot_date === startSnapshotDate)
      .map((row) => row.active_count),
  );
  const latestBySource = new Map<string, Snapshot>();
  for (const snap of snaps) {
    const current = latestBySource.get(snap.source);
    if (!current || snap.snapshot_date > current.snapshot_date) {
      latestBySource.set(snap.source, snap);
    }
  }
  const active = sum([...latestBySource.values()].map((row) => row.active_count));
  const cancelled = events.filter((row) => row.event_type === "cancelled").length;
  const churnDenominator = startingActive || active + cancelled;
  const churnRate =
    availability.kind === "ready" && churnDenominator > 0
      ? (cancelled / churnDenominator) * 100
      : null;

  return {
    availability,
    platform: input.platform,
    active,
    newCount: events.filter((row) => row.event_type === "new").length,
    renewed: events.filter((row) => row.event_type === "renewed").length,
    cancelled,
    paused: events.filter((row) => row.event_type === "paused").length,
    recycleFailed: events.filter((row) => row.event_type === "recycle_failed").length,
    churnRate,
    startingActive: startingActive || null,
    daily: eachDateInclusive(input.range.start, input.range.end).map((date) => {
      const dayEvents = events.filter((row) => row.event_date === date);
      const daySnaps = snaps.filter((row) => row.snapshot_date === date);
      return {
        date,
        active: sum(daySnaps.map((row) => row.active_count)),
        newCount: dayEvents.filter((row) => row.event_type === "new").length,
        renewed: dayEvents.filter((row) => row.event_type === "renewed").length,
        cancelled: dayEvents.filter((row) => row.event_type === "cancelled").length,
        paused: dayEvents.filter((row) => row.event_type === "paused").length,
        recycleFailed: dayEvents.filter((row) => row.event_type === "recycle_failed")
          .length,
      };
    }),
  };
}

function buildReasonBreakdown(rows: Array<{ normalized_reason: string }>) {
  const counts = new Map<string, number>();
  for (const reason of WNW_REASONS) counts.set(reason, 0);
  for (const row of rows) {
    const key = WNW_REASONS.includes(row.normalized_reason as (typeof WNW_REASONS)[number])
      ? row.normalized_reason
      : "Uncategorised";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const total = rows.length;
  return WNW_REASONS.map((reason) => ({
    reason,
    count: counts.get(reason) ?? 0,
    sharePct: total === 0 ? null : ((counts.get(reason) ?? 0) / total) * 100,
  })).filter((row) => row.count > 0 || row.reason === "Uncategorised");
}

type SourceSummary = {
  source: SyncSource;
  label: string;
  status: "Synced" | "Awaiting credentials" | "Error" | "Stale" | "Running";
  rawStatus: string | null;
  lastSyncedAt: string | null;
  lastSyncedLabel: string | null;
  recordsUpserted: number;
  errorDetail: string | null;
};

function summarizeSources(runs: SyncRunRow[]): Record<SyncSource, SourceSummary> {
  const result = {} as Record<SyncSource, SourceSummary>;
  for (const source of SYNC_SOURCES) {
    const matches = runs.filter((run) => run.source === source);
    const worst = pickWorst(matches);
    result[source] = {
      source,
      label: SYNC_SOURCE_LABELS[source],
      status: displaySyncStatus(worst),
      rawStatus: worst?.status ?? "pending_credentials",
      lastSyncedAt: worst?.last_synced_at ?? null,
      lastSyncedLabel: formatTimestampInReportingTz(worst?.last_synced_at ?? null),
      recordsUpserted: matches.reduce((sum, run) => sum + (run.records_upserted ?? 0), 0),
      errorDetail: worst?.error_detail ?? null,
    };
  }
  return result;
}

function pickWorst(runs: SyncRunRow[]): SyncRunRow | undefined {
  const rank: Record<string, number> = {
    error: 5,
    pending_credentials: 4,
    running: 3,
    partial: 2,
    success: 1,
  };
  return [...runs].sort(
    (a, b) => (rank[b.status] ?? 0) - (rank[a.status] ?? 0),
  )[0];
}

function displaySyncStatus(run: SyncRunRow | undefined): SourceSummary["status"] {
  if (!run || run.status === "pending_credentials" || !run.last_synced_at) {
    if (run?.status === "error") return "Error";
    if (run?.status === "running") return "Running";
    return "Awaiting credentials";
  }
  if (run.status === "error") return "Error";
  if (run.status === "running") return "Running";
  const ageHours =
    (Date.now() - new Date(run.last_synced_at).getTime()) / (1000 * 60 * 60);
  if (ageHours > STALE_AFTER_HOURS) return "Stale";
  return "Synced";
}

function preferredSources(
  processor: ProcessorId,
  sourceState: Record<SyncSource, SourceSummary>,
): string[] {
  if (processor === "paypal") {
    return sourceState.paypal.rawStatus === "success" ||
      sourceState.paypal.rawStatus === "partial"
      ? ["paypal"]
      : ["shopify", "checkoutchamp"];
  }
  if (processor === "convesio") {
    return sourceState.convesio.rawStatus === "success" ||
      sourceState.convesio.rawStatus === "partial"
      ? ["convesio"]
      : ["checkoutchamp"];
  }
  return ["shopify", "checkoutchamp"];
}

function relatedSyncSources(processor: ProcessorId): SyncSource[] {
  if (processor === "paypal") return ["paypal", "shopify_orders"];
  if (processor === "convesio") return ["convesio", "checkoutchamp"];
  return ["shopify_orders", "shopify_payments_disputes"];
}

function processorMatches(
  row: { processor: string; source: string },
  filter: ProcessorId | "all",
  sourceState: Record<SyncSource, SourceSummary>,
): boolean {
  if (filter !== "all" && row.processor !== filter) return false;
  if (!PROCESSORS.includes(row.processor as ProcessorId)) return filter === "all";
  return preferredSources(row.processor as ProcessorId, sourceState).includes(row.source);
}

async function fetchRange<T>(
  supabase: ReturnType<typeof getServiceSupabase>,
  table: string,
  columns: string,
  start: string,
  end: string,
): Promise<T[]> {
  return fetchAll<T>(supabase, table, columns, "event_date", start, end);
}

async function fetchSnapshots(
  supabase: ReturnType<typeof getServiceSupabase>,
  start: string,
  end: string,
): Promise<Snapshot[]> {
  return fetchAll<Snapshot>(
    supabase,
    "subscription_daily_snapshots",
    "source,snapshot_date,active_count,new_count,renewed_count,cancelled_count,paused_count,recycle_failed_count",
    "snapshot_date",
    addDaysIso(start, -1),
    end,
  );
}

async function fetchAll<T>(
  supabase: ReturnType<typeof getServiceSupabase>,
  table: string,
  columns: string,
  dateColumn?: string,
  start?: string,
  end?: string,
): Promise<T[]> {
  const pageSize = 1000;
  const rows: T[] = [];
  let from = 0;
  while (true) {
    let query = supabase.from(table).select(columns).range(from, from + pageSize - 1);
    if (dateColumn && start && end) {
      query = query.gte(dateColumn, start).lte(dateColumn, end);
    }
    const { data, error } = await query;
    if (error) throw new Error(`Query ${table} failed: ${error.message}`);
    const batch = (data ?? []) as T[];
    rows.push(...batch);
    if (batch.length < pageSize) break;
    from += pageSize;
  }
  return rows;
}

function normalizeProcessor(value?: string | null): ProcessorId | "all" {
  if (!value || value === "all") return "all";
  if ((PROCESSORS as readonly string[]).includes(value)) return value as ProcessorId;
  return "all";
}

function normalizePlatform(value?: string | null): SubscriptionPlatform {
  if (value === "checkoutchamp" || value === "loop" || value === "shopify") {
    return value;
  }
  return "all";
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + (Number.isFinite(value) ? value : 0), 0);
}

export type { MetricAvailability };
