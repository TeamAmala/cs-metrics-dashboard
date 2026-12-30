export async function fetchJson<T>(
  url: string,
  init: RequestInit = {},
  timeoutMs = 30000,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    const text = await response.text();
    let body: unknown = null;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
    }
    if (!response.ok) {
      const detail =
        typeof body === "string" ? body : JSON.stringify(body ?? {});
      throw new Error(`HTTP ${response.status} ${url}: ${detail.slice(0, 500)}`);
    }
    return body as T;
  } finally {
    clearTimeout(timer);
  }
}

export function env(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

export function lookbackDays(): number {
  const parsed = Number(process.env.SYNC_LOOKBACK_DAYS ?? "90");
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 365) : 90;
}

export function chunk<T>(items: T[], size: number): T[][] {
  const groups: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    groups.push(items.slice(i, i + size));
  }
  return groups;
}

export function toNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value.replace(/,/g, ""));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function roundUsd(value: number): number {
  return Math.round(value * 100) / 100;
}
