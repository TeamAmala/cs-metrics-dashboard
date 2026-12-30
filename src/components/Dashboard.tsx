"use client";

import {
  AlertTriangle,
  Clock3,
  CreditCard,
  MessageSquare,
  RefreshCw,
  ShieldAlert,
  Users,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  DISPUTE_RATE_TARGET,
  FRT_TARGET_SECONDS,
  PROCESSORS,
  REFUND_RATE_TARGET,
} from "@/lib/constants";
import {
  displayNumber,
  displayRate,
  formatCount,
  formatDuration,
  formatUsd,
  type MetricAvailability,
} from "@/lib/metrics/rates";

type DashboardPayload = {
  meta: {
    preset: string;
    start: string;
    end: string;
    timezone: string;
    currency: string;
    convention: string;
    processor: string;
    platform: string;
  };
  sync: Array<{
    source: string;
    label: string;
    status: string;
    lastSyncedLabel: string | null;
    errorDetail: string | null;
  }>;
  processors: ProcessorView[];
  comparison: ProcessorView[];
  support: {
    availability: MetricAvailability;
    ticketsReplied: number;
    csResponsesSent: number;
    privateNotesSent: number;
    aiResponsesSent: number;
    frtAvgSeconds: number | null;
    artAvgSeconds: number | null;
    daily: Array<{
      date: string;
      ticketsReplied: number;
      csResponsesSent: number;
      frtAvgSeconds: number | null;
      artAvgSeconds: number | null;
    }>;
  };
  subscriptions: {
    availability: MetricAvailability;
    active: number;
    newCount: number;
    renewed: number;
    cancelled: number;
    paused: number;
    recycleFailed: number;
    churnRate: number | null;
    daily: Array<{
      date: string;
      active: number;
      newCount: number;
      renewed: number;
      cancelled: number;
      paused: number;
      recycleFailed: number;
    }>;
  };
  reasons: {
    refunds: ReasonRow[];
    disputes: ReasonRow[];
    cancellations: ReasonRow[];
  };
};

type ProcessorView = {
  processor: string;
  label: string;
  availability: MetricAvailability;
  grossVolume: number;
  transactionCount: number;
  refundVolume: number;
  refundCount: number;
  disputeVolume: number;
  disputeCount: number;
  preDisputeAlerts: number;
  refundRateDollar: number | null;
  refundRateCount: number | null;
  disputeRateDollar: number | null;
  disputeRateCount: number | null;
  daily: Array<{
    date: string;
    refundRateDollar: number | null;
    disputeRateDollar: number | null;
    grossVolume: number;
  }>;
};

type ReasonRow = { reason: string; count: number; sharePct: number | null };

const PRESETS = [
  { id: "7d", label: "Last 7 days" },
  { id: "30d", label: "Last 30 days" },
  { id: "90d", label: "Last 90 days" },
  { id: "custom", label: "Custom" },
] as const;

export function Dashboard() {
  const [preset, setPreset] = useState<(typeof PRESETS)[number]["id"]>("30d");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [processor, setProcessor] = useState("all");
  const [platform, setPlatform] = useState("all");
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const params = new URLSearchParams({ preset, processor, platform });
    if (preset === "custom") {
      if (!start || !end) return;
      params.set("start", start);
      params.set("end", end);
    }
    fetch(`/api/dashboard?${params.toString()}`)
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "Failed to load dashboard");
        setData(body);
        setError(null);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : "Failed to load dashboard");
      })
      .finally(() => setLoading(false));
  }, [preset, start, end, processor, platform]);

  const processors = data?.processors ?? fallbackProcessors(processor);
  const comparison = data?.comparison ?? processors;
  const syncSources = data?.sync ?? fallbackSync();
  const support = data?.support ?? fallbackSupport();
  const subscriptions = data?.subscriptions ?? fallbackSubscriptions();
  const reasons = data?.reasons ?? fallbackReasons();

  const trendData = useMemo(() => {
    const dates = processors[0]?.daily.map((row) => row.date) ?? [];
    return dates.map((date) => {
      const point: Record<string, string | number | null> = { date };
      for (const processorView of processors) {
        const day = processorView.daily.find((row) => row.date === date);
        point[`${processorView.processor}_refund`] = day?.refundRateDollar ?? null;
        point[`${processorView.processor}_dispute`] = day?.disputeRateDollar ?? null;
      }
      return point;
    });
  }, [processors]);

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-col gap-4 px-4 py-4 lg:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-teal-700">
                Amala Customer Service
              </p>
              <h1 className="text-2xl font-semibold text-slate-900">
                Metrics dashboard
              </h1>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {PRESETS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setPreset(item.id)}
                  className={`rounded-full px-3 py-1.5 text-sm font-medium ${
                    preset === item.id
                      ? "bg-slate-900 text-white"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          {preset === "custom" ? (
            <div className="flex flex-wrap gap-3">
              <label className="text-sm text-slate-600">
                Start
                <input
                  type="date"
                  value={start}
                  onChange={(event) => setStart(event.target.value)}
                  className="ml-2 rounded-md border border-slate-300 px-2 py-1"
                />
              </label>
              <label className="text-sm text-slate-600">
                End
                <input
                  type="date"
                  value={end}
                  onChange={(event) => setEnd(event.target.value)}
                  className="ml-2 rounded-md border border-slate-300 px-2 py-1"
                />
              </label>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-3">
            <FilterSelect
              label="Processor"
              value={processor}
              onChange={setProcessor}
              options={[
                { value: "all", label: "All processors" },
                ...PROCESSORS.map((id) => ({
                  value: id,
                  label:
                    id === "shopify_payments"
                      ? "Shopify Payments"
                      : id === "paypal"
                        ? "PayPal"
                        : "Convesio",
                })),
              ]}
            />
            <FilterSelect
              label="Subscription platform"
              value={platform}
              onChange={setPlatform}
              options={[
                { value: "all", label: "All" },
                { value: "checkoutchamp", label: "CheckoutChamp" },
                { value: "loop", label: "Loop" },
                { value: "shopify", label: "Shopify" },
              ]}
            />
          </div>
          {data ? (
            <p className="text-sm text-slate-600">
              {data.meta.start} → {data.meta.end} · {data.meta.convention}
            </p>
          ) : (
            <p className="text-sm text-slate-600">
              Event date · America/Los_Angeles · USD · Dollar % primary / Count %
              secondary
            </p>
          )}
        </div>
      </header>

      <main className="mx-auto flex max-w-7xl flex-col gap-8 px-4 py-6 lg:px-6">
        {error ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            {error.replace(/\.$/, "")}. Configure server-side Supabase
            credentials to load live metrics. Missing source data is never shown
            as 0%.
          </div>
        ) : null}

        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="mb-3 flex items-center gap-2">
            <RefreshCw className="h-4 w-4 text-slate-500" />
            <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
              Sync freshness
            </h2>
          </div>
          <div className="flex flex-wrap gap-2">
            {syncSources.map((source) => (
              <div
                key={source.source}
                className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs"
                title={source.errorDetail ?? undefined}
              >
                <span className="font-medium text-slate-800">{source.label}</span>
                <span className={`ml-2 rounded-full px-2 py-0.5 ${badgeClass(source.status)}`}>
                  {source.status}
                </span>
                <span className="ml-2 text-slate-500">
                  {source.lastSyncedLabel ?? "Never synced"}
                </span>
              </div>
            ))}
            {!data && !loading ? (
              <p className="text-sm text-slate-500">
                Live sync timestamps appear after server-side Supabase credentials
                are configured.
              </p>
            ) : null}
          </div>
        </section>

        <section className="space-y-4">
          <SectionTitle
            icon={<ShieldAlert className="h-5 w-5" />}
            title="Per-processor risk"
            subtitle="Refund rate target < 8% · Dispute ratio target < 1% · Pre-dispute alerts kept separate from filed chargebacks"
          />
          <div className="grid gap-4 lg:grid-cols-3">
            {processors.map((processorView) => (
              <article
                key={processorView.processor}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
              >
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="font-semibold">{processorView.label}</h3>
                  <AvailabilityBadge availability={processorView.availability} />
                </div>
                <MetricPair
                  label="Refund rate"
                  primary={displayRate(
                    processorView.refundRateDollar,
                    processorView.availability,
                  )}
                  secondary={displayRate(
                    processorView.refundRateCount,
                    processorView.availability,
                  )}
                  warn={
                    processorView.availability.kind === "ready" &&
                    (processorView.refundRateDollar ?? 0) >= REFUND_RATE_TARGET
                  }
                />
                <MetricPair
                  label="Dispute rate"
                  primary={displayRate(
                    processorView.disputeRateDollar,
                    processorView.availability,
                  )}
                  secondary={displayRate(
                    processorView.disputeRateCount,
                    processorView.availability,
                  )}
                  warn={
                    processorView.availability.kind === "ready" &&
                    (processorView.disputeRateDollar ?? 0) >= DISPUTE_RATE_TARGET
                  }
                />
                <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
                  <Stat
                    label="Gross volume"
                    value={displayNumber(
                      processorView.grossVolume,
                      processorView.availability,
                      formatUsd,
                    )}
                  />
                  <Stat
                    label="Transactions"
                    value={displayNumber(
                      processorView.transactionCount,
                      processorView.availability,
                      formatCount,
                    )}
                  />
                  <Stat
                    label="Refunds"
                    value={`${displayNumber(processorView.refundVolume, processorView.availability, formatUsd)} · ${displayNumber(processorView.refundCount, processorView.availability, formatCount)}`}
                  />
                  <Stat
                    label="Filed disputes"
                    value={`${displayNumber(processorView.disputeVolume, processorView.availability, formatUsd)} · ${displayNumber(processorView.disputeCount, processorView.availability, formatCount)}`}
                  />
                </dl>
                <p className="mt-3 text-xs text-slate-500">
                  Pre-dispute alerts:{" "}
                  {displayNumber(
                    processorView.preDisputeAlerts,
                    processorView.availability,
                    formatCount,
                  )}
                </p>
              </article>
            ))}
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3">Processor</th>
                  <th className="px-4 py-3">Refund $%</th>
                  <th className="px-4 py-3">Refund count %</th>
                  <th className="px-4 py-3">Dispute $%</th>
                  <th className="px-4 py-3">Dispute count %</th>
                  <th className="px-4 py-3">Gross</th>
                  <th className="px-4 py-3">Txns</th>
                  <th className="px-4 py-3">Alerts</th>
                </tr>
              </thead>
              <tbody>
                {comparison.map((row) => (
                  <tr key={row.processor} className="border-t border-slate-100">
                    <td className="px-4 py-3 font-medium">{row.label}</td>
                    <td className="px-4 py-3">
                      {displayRate(row.refundRateDollar, row.availability)}
                    </td>
                    <td className="px-4 py-3">
                      {displayRate(row.refundRateCount, row.availability)}
                    </td>
                    <td className="px-4 py-3">
                      {displayRate(row.disputeRateDollar, row.availability)}
                    </td>
                    <td className="px-4 py-3">
                      {displayRate(row.disputeRateCount, row.availability)}
                    </td>
                    <td className="px-4 py-3">
                      {displayNumber(row.grossVolume, row.availability, formatUsd)}
                    </td>
                    <td className="px-4 py-3">
                      {displayNumber(row.transactionCount, row.availability, formatCount)}
                    </td>
                    <td className="px-4 py-3">
                      {displayNumber(row.preDisputeAlerts, row.availability, formatCount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ChartCard title="Daily refund and dispute rates (dollar %)">
            <ResponsiveContainer width="100%" height={280}>
              <LineChart data={trendData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                {PROCESSORS.map((id, index) => (
                  <Line
                    key={`${id}-refund`}
                    type="monotone"
                    dataKey={`${id}_refund`}
                    name={`${id} refund %`}
                    stroke={["#0f766e", "#1d4ed8", "#b45309"][index]}
                    dot={false}
                    connectNulls={false}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </ChartCard>
        </section>

        <section className="space-y-4">
          <SectionTitle
            icon={<MessageSquare className="h-5 w-5" />}
            title="CS support"
            subtitle="Public replies only. First response time target < 4h."
          />
          <div className="grid gap-4 md:grid-cols-4">
            <Kpi
              label="CS responses sent"
              value={displayNumber(
                support.csResponsesSent,
                support.availability,
                formatCount,
              )}
              hint={`AI ${support.availability.kind === "ready" ? support.aiResponsesSent : "—"} · Private notes ${support.availability.kind === "ready" ? support.privateNotesSent : "—"}`}
            />
            <Kpi
              label="Tickets replied"
              value={displayNumber(
                support.ticketsReplied,
                support.availability,
                formatCount,
              )}
            />
            <Kpi
              label="First response time"
              value={
                support.availability.kind === "ready"
                  ? formatDuration(support.frtAvgSeconds)
                  : "—"
              }
              hint={
                support.frtAvgSeconds != null &&
                support.frtAvgSeconds > FRT_TARGET_SECONDS
                  ? "Above 4h target"
                  : "Target < 4h"
              }
              icon={<Clock3 className="h-4 w-4" />}
            />
            <Kpi
              label="Average response time"
              value={
                support.availability.kind === "ready"
                  ? formatDuration(support.artAvgSeconds)
                  : "—"
              }
            />
          </div>
          <ChartCard title="Daily support volume">
            <ResponsiveContainer width="100%" height={260}>
              <LineChart data={support.daily}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Line type="monotone" dataKey="csResponsesSent" name="CS responses" stroke="#0f766e" dot={false} />
                <Line type="monotone" dataKey="ticketsReplied" name="Tickets replied" stroke="#1d4ed8" dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </ChartCard>
        </section>

        <section className="space-y-4">
          <SectionTitle
            icon={<Users className="h-5 w-5" />}
            title="Subscriptions overview"
            subtitle="Churn rate = cancellations / starting active subscribers"
          />
          <div className="grid gap-4 md:grid-cols-4 xl:grid-cols-7">
            <Kpi label="Active" value={displayNumber(subscriptions.active, subscriptions.availability, formatCount)} />
            <Kpi label="New" value={displayNumber(subscriptions.newCount, subscriptions.availability, formatCount)} />
            <Kpi label="Renewed" value={displayNumber(subscriptions.renewed, subscriptions.availability, formatCount)} />
            <Kpi label="Cancelled" value={displayNumber(subscriptions.cancelled, subscriptions.availability, formatCount)} />
            <Kpi label="Paused" value={displayNumber(subscriptions.paused, subscriptions.availability, formatCount)} />
            <Kpi label="Recycle-failed" value={displayNumber(subscriptions.recycleFailed, subscriptions.availability, formatCount)} />
            <Kpi
              label="Churn rate"
              value={displayRate(subscriptions.churnRate, subscriptions.availability)}
            />
          </div>
          <ChartCard title="Daily subscription movement">
            <ResponsiveContainer width="100%" height={260}>
              <LineChart data={subscriptions.daily}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Line type="monotone" dataKey="newCount" name="New" stroke="#0f766e" dot={false} />
                <Line type="monotone" dataKey="cancelled" name="Cancelled" stroke="#b91c1c" dot={false} />
                <Line type="monotone" dataKey="renewed" name="Renewed" stroke="#1d4ed8" dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </ChartCard>
        </section>

        <section className="space-y-4">
          <SectionTitle
            icon={<CreditCard className="h-5 w-5" />}
            title="Reason breakdown"
            subtitle="WNW taxonomy. Blank or unmapped reasons stay Uncategorised."
          />
          <div className="grid gap-4 xl:grid-cols-3">
            <ReasonPanel title="Refund reasons" rows={reasons.refunds} />
            <ReasonPanel title="Dispute reasons" rows={reasons.disputes} />
            <ReasonPanel
              title="Subscription cancellation reasons"
              rows={reasons.cancellations}
            />
          </div>
        </section>
      </main>
    </div>
  );
}

function awaiting(): MetricAvailability {
  return { kind: "awaiting_credentials", label: "Awaiting credentials" };
}

function fallbackProcessors(filter: string): ProcessorView[] {
  return PROCESSORS.filter((id) => filter === "all" || filter === id).map((id) => ({
    processor: id,
    label:
      id === "shopify_payments"
        ? "Shopify Payments"
        : id === "paypal"
          ? "PayPal"
          : "Convesio",
    availability: awaiting(),
    grossVolume: 0,
    transactionCount: 0,
    refundVolume: 0,
    refundCount: 0,
    disputeVolume: 0,
    disputeCount: 0,
    preDisputeAlerts: 0,
    refundRateDollar: null,
    refundRateCount: null,
    disputeRateDollar: null,
    disputeRateCount: null,
    daily: [],
  }));
}

function fallbackSync() {
  return [
    "Shopify Orders",
    "Shopify Payments Disputes",
    "PayPal",
    "Convesio",
    "Commslayer",
    "CheckoutChamp",
    "Loop",
  ].map((label) => ({
    source: label,
    label,
    status: "Awaiting credentials",
    lastSyncedLabel: null,
    errorDetail: null,
  }));
}

function fallbackSupport() {
  return {
    availability: awaiting(),
    ticketsReplied: 0,
    csResponsesSent: 0,
    privateNotesSent: 0,
    aiResponsesSent: 0,
    frtAvgSeconds: null,
    artAvgSeconds: null,
    daily: [],
  };
}

function fallbackSubscriptions() {
  return {
    availability: awaiting(),
    active: 0,
    newCount: 0,
    renewed: 0,
    cancelled: 0,
    paused: 0,
    recycleFailed: 0,
    churnRate: null,
    daily: [],
  };
}

function fallbackReasons() {
  return { refunds: [], disputes: [], cancellations: [] };
}

function badgeClass(status: string): string {
  if (status === "Synced") return "bg-emerald-100 text-emerald-800";
  if (status === "Stale") return "bg-amber-100 text-amber-800";
  if (status === "Error") return "bg-rose-100 text-rose-800";
  if (status === "Running") return "bg-sky-100 text-sky-800";
  return "bg-slate-200 text-slate-700";
}

function AvailabilityBadge({ availability }: { availability: MetricAvailability }) {
  if (availability.kind === "ready") {
    return (
      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs text-emerald-700">
        Ready
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-800">
      <AlertTriangle className="h-3 w-3" />
      {availability.label}
    </span>
  );
}

function FilterSelect(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
}) {
  return (
    <label className="text-sm text-slate-600">
      {props.label}
      <select
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
        className="ml-2 rounded-md border border-slate-300 bg-white px-2 py-1"
      >
        {props.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function SectionTitle(props: {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
}) {
  return (
    <div>
      <div className="flex items-center gap-2 text-slate-900">
        {props.icon}
        <h2 className="text-lg font-semibold">{props.title}</h2>
      </div>
      <p className="mt-1 text-sm text-slate-500">{props.subtitle}</p>
    </div>
  );
}

function MetricPair(props: {
  label: string;
  primary: string;
  secondary: string;
  warn?: boolean;
}) {
  return (
    <div className="mb-2">
      <p className="text-xs uppercase tracking-wide text-slate-500">{props.label}</p>
      <p className={`text-2xl font-semibold ${props.warn ? "text-rose-700" : "text-slate-900"}`}>
        {props.primary}
      </p>
      <p className="text-xs text-slate-500">Count {props.secondary}</p>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}

function Kpi(props: {
  label: string;
  value: string;
  hint?: string;
  icon?: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between text-xs uppercase tracking-wide text-slate-500">
        <span>{props.label}</span>
        {props.icon}
      </div>
      <p className="mt-2 text-2xl font-semibold">{props.value}</p>
      {props.hint ? <p className="mt-1 text-xs text-slate-500">{props.hint}</p> : null}
    </div>
  );
}

function ChartCard({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <h3 className="mb-3 text-sm font-semibold text-slate-700">{title}</h3>
      {children}
    </div>
  );
}

function ReasonPanel({ title, rows }: { title: string; rows: ReasonRow[] }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <h3 className="mb-3 font-semibold">{title}</h3>
      <div className="h-56">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} layout="vertical" margin={{ left: 24 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
            <XAxis type="number" tick={{ fontSize: 11 }} />
            <YAxis type="category" dataKey="reason" width={120} tick={{ fontSize: 10 }} />
            <Tooltip />
            <Bar dataKey="count" fill="#0f766e" radius={[0, 4, 4, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <table className="mt-3 min-w-full text-left text-sm">
        <thead className="text-xs uppercase text-slate-500">
          <tr>
            <th className="py-1">Reason</th>
            <th className="py-1">Count</th>
            <th className="py-1">Share</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr className="border-t border-slate-100">
              <td className="py-1.5 text-slate-500" colSpan={3}>
                Awaiting credentials
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr key={row.reason} className="border-t border-slate-100">
                <td className="py-1.5">{row.reason}</td>
                <td className="py-1.5">{row.count}</td>
                <td className="py-1.5">
                  {row.sharePct === null ? "—" : `${row.sharePct.toFixed(1)}%`}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
