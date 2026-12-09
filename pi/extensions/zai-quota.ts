// GLM Coding Plan quota, from the undocumented endpoint behind Z.ai's Usage Statistics
// page: GET https://<api host>/api/monitor/usage/quota/limit, bearer-authenticated with the
// plan's key. Same endpoint and same window mapping as claude/usage-refresh.sh, so both
// statuslines read the same numbers.

export interface QuotaWindow {
  label: string;
  name: string;
  pct: number;
  /** Epoch seconds, or null when the API sent none or an implausible one. */
  resetEpoch: number | null;
}

export interface Quota {
  /** The shortest window, under a day: the one that throttles mid-session. */
  session: QuotaWindow | null;
  weeks: QuotaWindow[];
  maxPct: number;
  raw: unknown;
  fetchedAt: number;
}

export interface Limit {
  type?: unknown;
  unit?: unknown;
  number?: unknown;
  percentage?: unknown;
  nextResetTime?: unknown;
}

// Each limit is one quota window: unit codes 1/3/5/6 mean day/hour/minute/week, number is
// how many of those per window, percentage how much is used. TIME_LIMIT is the MCP
// tool-call lane, not token usage, and is dropped.
const UNIT_MINUTES: Record<string, number> = { "1": 1440, "3": 60, "5": 1, "6": 10080 };
const UNIT_NAMES: Record<string, string> = { "1": "day", "3": "hour", "5": "minute", "6": "week" };
const SESSION_LABEL = "S";

export function parseQuota(limits: unknown, nowMs: number): Omit<Quota, "fetchedAt" | "raw"> {
  const rows = (Array.isArray(limits) ? limits : [])
    .filter((limit): limit is Limit => !!limit && typeof limit === "object")
    .flatMap((limit) => {
      const minutes = UNIT_MINUTES[String(limit.unit)];
      if (limit.type === "TIME_LIMIT" || !minutes) return [];
      if (typeof limit.percentage !== "number" || typeof limit.number !== "number") return [];
      const unitName = UNIT_NAMES[String(limit.unit)] ?? "window";
      return [{
        min: minutes * limit.number,
        label: unitName[0].toUpperCase(),
        name: `${limit.number} ${unitName} window`,
        pct: Math.round(limit.percentage),
        epoch: typeof limit.nextResetTime === "number" ? Math.floor(limit.nextResetTime / 1000) : 0,
      }];
    })
    .sort((a, b) => a.min - b.min);

  const nowSec = Math.floor(nowMs / 1000);
  const quota: Omit<Quota, "fetchedAt" | "raw"> = { session: null, weeks: [], maxPct: 0 };
  rows.forEach((row, index) => {
    // A 5-hour reset more than 5h+1m out is a timezone bug on the API side (CodexBar
    // guards the same way): keep the percentage, drop the countdown. 0 means no reset time.
    let resetEpoch: number | null = row.epoch;
    if (resetEpoch === 0 || (row.min === 300 && resetEpoch > nowSec + 18120)) resetEpoch = null;
    const window = { label: row.label, name: row.name, pct: row.pct, resetEpoch };
    if (index === 0 && row.min < 1440) quota.session = window;
    else quota.weeks.push(window);
    quota.maxPct = Math.max(quota.maxPct, row.pct);
  });
  return quota;
}

/** "4h12m", or "12m" with a floor of one minute, as statusline.sh renders it. */
export function formatCountdown(secondsLeft: number): string {
  if (secondsLeft >= 3600) return `${Math.floor(secondsLeft / 3600)}h${Math.floor((secondsLeft % 3600) / 60)}m`;
  return `${Math.max(1, Math.floor(secondsLeft / 60))}m`;
}

/** "2d 3h", "3h 12m" or "12m", as the /my-usage report renders it. */
export function formatLongCountdown(secondsLeft: number): string {
  const days = Math.floor(secondsLeft / 86400);
  const hours = Math.floor((secondsLeft % 86400) / 3600);
  const minutes = Math.floor((secondsLeft % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

/** One segment per window: `S:<pct>% (<countdown>)` for the session window, then `<label>:<pct>%` per longer one, as statusline.sh renders them. The countdown is derived at render time so it keeps ticking between fetches. */
export function formatQuota(quota: Quota, nowSec: number, color: (pct: number, text: string) => string): string[] {
  const segment = (label: string, window: QuotaWindow) => `${color(window.pct, `${label}:${window.pct}%`)}`;
  const session = quota.session;
  if (!session) return quota.weeks.map((window) => segment(window.label, window));
  const countdown = session.resetEpoch !== null && session.resetEpoch > nowSec ? ` (${formatCountdown(session.resetEpoch - nowSec)})` : "";
  return [`${segment(SESSION_LABEL, session)}${countdown}`, ...quota.weeks.map((window) => segment(window.label, window))];
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Local-time reset text in the shape `date "+%b %d at %H:%M (%Z)"` gives, e.g. "Dec 10 at 04:14 (+06)". */
export function formatReset(epochSec: number): string {
  const d = new Date(epochSec * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  const zone = new Intl.DateTimeFormat("en-US", { timeZoneName: "short" })
    .formatToParts(d)
    .find((part) => part.type === "timeZoneName")?.value;
  return `${MONTHS[d.getMonth()]} ${pad(d.getDate())} at ${pad(d.getHours())}:${pad(d.getMinutes())}${zone ? ` (${zone})` : ""}`;
}

/** The /my-usage table: one row per window, columns fixed-width because the transcript does not expand tabs. */
export function usageTable(quota: Quota, nowSec: number): string[] {
  const row = (title: string, window: QuotaWindow) => {
    const left = window.resetEpoch === null ? "unknown" : window.resetEpoch > nowSec ? `in ${formatLongCountdown(window.resetEpoch - nowSec)}` : "already reset";
    return `${title.padEnd(30)}${`${window.pct}% used`.padEnd(12)}${(window.resetEpoch === null ? "no reset time" : formatReset(window.resetEpoch)).padEnd(26)}${left}`;
  };
  return [
    `${"window".padEnd(30)}${"used".padEnd(12)}${"resets".padEnd(26)}from now`,
    ...(quota.session ? [row("Current session", quota.session)] : []),
    ...quota.weeks.map((window) => row(`Current week (${window.name})`, window)),
  ];
}

/** The cache shape of claude/usage-refresh.sh, so anything that reads one cache reads the other. */
export function cacheJson(quota: Quota): Record<string, unknown> {
  const window = (w: QuotaWindow) => ({ label: w.label, name: w.name, pct: w.pct, reset_text: w.resetEpoch === null ? "" : formatReset(w.resetEpoch), reset_epoch: w.resetEpoch });
  return {
    fetched_at: Math.floor(quota.fetchedAt / 1000),
    session: quota.session ? window(quota.session) : null,
    weeks: quota.weeks.map(window),
    max_pct: quota.maxPct,
    report: typeof quota.raw === "string" ? quota.raw : JSON.stringify(quota.raw, null, 2),
  };
}

export function quotaHost(baseUrl: string): string | undefined {
  try {
    return new URL(baseUrl).host;
  } catch {
    return undefined;
  }
}

/** Fetch the quota. Undefined whenever the answer cannot be trusted: unreachable host, a non-2xx body, or a response without success=true. */
export async function fetchQuota(baseUrl: string, apiKey: string, signal?: AbortSignal): Promise<Quota | undefined> {
  const host = quotaHost(baseUrl);
  if (!host) return undefined;
  const timeout = AbortSignal.timeout(15_000);
  try {
    const response = await fetch(`https://${host}/api/monitor/usage/quota/limit`, {
      headers: { accept: "application/json", authorization: `Bearer ${apiKey}` },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    const raw = (await response.json()) as { success?: unknown; data?: { limits?: unknown } };
    if (raw?.success !== true) return undefined;
    return { ...parseQuota(raw.data?.limits ?? [], Date.now()), raw, fetchedAt: Date.now() };
  } catch {
    return undefined;
  }
}
