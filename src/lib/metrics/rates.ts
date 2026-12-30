export type RateResult = {
  dollarPct: number | null;
  countPct: number | null;
};

export function ratePercent(
  numerator: number,
  denominator: number,
): number | null {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator)) {
    return null;
  }
  if (denominator === 0) {
    return null;
  }
  return (numerator / denominator) * 100;
}

export function computeRates(input: {
  numeratorAmount: number;
  denominatorAmount: number;
  numeratorCount: number;
  denominatorCount: number;
}): RateResult {
  return {
    dollarPct: ratePercent(input.numeratorAmount, input.denominatorAmount),
    countPct: ratePercent(input.numeratorCount, input.denominatorCount),
  };
}

export type MetricAvailability =
  | { kind: "ready" }
  | { kind: "awaiting_credentials"; label: "Awaiting credentials" }
  | { kind: "sync_error"; label: "Sync error" }
  | { kind: "never_synced"; label: "Awaiting credentials" };

export function resolveAvailability(input: {
  hasDataInRange: boolean;
  statuses: Array<string | null | undefined>;
  lastSyncedAt: Array<string | null | undefined>;
}): MetricAvailability {
  if (input.hasDataInRange) {
    return { kind: "ready" };
  }

  const statuses = input.statuses.filter(Boolean) as string[];
  const neverSynced = input.lastSyncedAt.every((value) => !value);
  const pending = statuses.some((status) => status === "pending_credentials");
  const errored = statuses.some((status) => status === "error");

  if (errored) {
    return { kind: "sync_error", label: "Sync error" };
  }
  if (pending || neverSynced || statuses.length === 0) {
    return { kind: "awaiting_credentials", label: "Awaiting credentials" };
  }
  return { kind: "ready" };
}

export function displayRate(
  value: number | null,
  availability: MetricAvailability,
): string {
  if (availability.kind !== "ready") {
    return "—";
  }
  if (value === null) {
    return "—";
  }
  return `${value.toFixed(2)}%`;
}

export function displayNumber(
  value: number | null | undefined,
  availability: MetricAvailability,
  formatter: (value: number) => string = String,
): string {
  if (availability.kind !== "ready") {
    return "—";
  }
  if (value === null || value === undefined) {
    return "—";
  }
  return formatter(value);
}

export function formatDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) {
    return "—";
  }
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  if (minutes > 0) {
    return `${minutes}m`;
  }
  return `${total}s`;
}

export function formatUsd(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(value);
}

export function formatCount(value: number): string {
  return new Intl.NumberFormat("en-US").format(value);
}
