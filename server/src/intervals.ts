// Intervals.icu API client (spec 4.1). Runtime-agnostic: give it a fetch and a key.
// Read methods are public. Write methods live on IntervalsWriter, which only commit.ts
// may construct (spec 4.6; enforced by lint on the import path).
import type { Device } from "@coach/core";

export interface IntervalsActivity {
  id: string;
  start_date_local: string;
  /** Missing on rides that only came through Strava, which its terms keep out of the API. */
  type?: string;
  source?: string;
  moving_time?: number;
  icu_training_load?: number | null;
  icu_weighted_avg_watts?: number | null;
  icu_average_watts?: number | null;
  commute?: boolean;
  paired_event_id?: number | null;
  elapsed_time?: number;
  /** The rider's RPE (1-10) on the activity, if they gave one in Intervals.icu. */
  icu_rpe?: number | null;
}

export interface IntervalsEvent {
  id?: number;
  category: "WORKOUT" | "NOTE" | "RACE_A" | "RACE_B" | "RACE_C";
  type?: string;
  start_date_local: string;
  name: string;
  description?: string;
  external_id?: string;
  icu_training_load?: number | null;
  moving_time?: number | null;
  push_errors?: unknown;
  paired_activity_id?: string | null;
}

export interface Wellness {
  id: string; // date
  ctl?: number;
  atl?: number;
  weight?: number | null;
  /** Morning RMSSD (ms) and the 1-4 wellness answers (3-4 poor). */
  hrv?: number | null;
  restingHR?: number | null;
  soreness?: number | null;
  fatigue?: number | null;
  stress?: number | null;
  mood?: number | null;
  motivation?: number | null;
  sleepQuality?: number | null;
}

export interface ClientOptions {
  fetch?: typeof fetch;
  /** Personal API key. Omit when a proxy injects credentials (the build container). */
  apiKey?: string;
  base?: string;
  /** Minimum gap between requests in ms (published limit is 10/s; we use 5/s). */
  minGapMs?: number;
  retries?: number;
  sleep?: (ms: number) => Promise<void>;
}

export class IntervalsError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

// Last request time per account, shared by every client in this process (the reader and the
// writer are separate instances but hit the same rate limit).
const lastByAccount = new Map<string, { t: number }>();

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class IntervalsClient {
  protected readonly f: typeof fetch;
  protected readonly base: string;
  private readonly headers: Record<string, string>;
  private readonly minGap: number;
  private readonly retries: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly clock: { t: number };

  constructor(o: ClientOptions = {}) {
    this.f = o.fetch ?? fetch;
    this.base = o.base ?? "https://intervals.icu/api/v1";
    this.headers = { "Content-Type": "application/json" };
    if (o.apiKey) this.headers.Authorization = `Basic ${btoa(`API_KEY:${o.apiKey}`)}`;
    this.minGap = o.minGapMs ?? 200;
    this.retries = o.retries ?? 3;
    this.sleep = o.sleep ?? defaultSleep;
    // Injected fetch (tests) gets its own clock; real clients share one per account.
    const key = `${this.base}|${o.apiKey ?? ""}`;
    if (o.fetch) this.clock = { t: 0 };
    else {
      if (!lastByAccount.has(key)) lastByAccount.set(key, { t: 0 });
      this.clock = lastByAccount.get(key)!;
    }
  }

  protected async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const wait = this.clock.t + this.minGap - Date.now();
      if (wait > 0) await this.sleep(wait);
      this.clock.t = Date.now();
      const res = await this.f(`${this.base}${path}`, { method, headers: this.headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      if (res.ok) return (res.status === 204 ? undefined : await res.json()) as T;
      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable || attempt >= this.retries) throw new IntervalsError(`${method} ${path} failed: ${res.status}`, res.status);
      await this.sleep(500 * 2 ** attempt);
    }
  }

  athlete() {
    return this.request<Record<string, unknown>>("GET", "/athlete/0");
  }
  /** FTP on the Ride sport settings, or null if none is set. */
  async rideFtp(): Promise<number | null> {
    const a = await this.athlete();
    const ride = (a.sportSettings as { ftp?: number; types?: string[] }[] | undefined)?.find((s) => s.types?.includes("Ride"));
    return ride?.ftp ?? null;
  }
  activities(oldest: string, newest: string) {
    return this.request<IntervalsActivity[]>("GET", `/athlete/0/activities?oldest=${oldest}&newest=${newest}`);
  }
  async streams(activityId: string): Promise<{ watts: number[]; heartrate: number[] }> {
    const s = await this.request<{ type: string; data: (number | null)[] }[]>("GET", `/activity/${activityId}/streams.json?types=watts,heartrate`);
    const get = (t: string) => (s.find((x) => x.type === t)?.data ?? []).map((v) => v ?? 0);
    return { watts: get("watts"), heartrate: get("heartrate") };
  }
  wellness(oldest: string, newest: string) {
    return this.request<Wellness[]>("GET", `/athlete/0/wellness?oldest=${oldest}&newest=${newest}`);
  }
  /** Best power at the profile durations for each requested window (e.g. "1y", "42d"). */
  async powerCurves(curves: string[], secs: number[]): Promise<Record<string, Record<number, number | null>>> {
    const r = await this.request<{ list: { id: string; secs: number[]; values?: number[]; watts?: number[] }[] }>("GET", `/athlete/0/power-curves.json?type=Ride&curves=${curves.join(",")}&secs=${secs.join(",")}`);
    const out: Record<string, Record<number, number | null>> = {};
    for (const c of r.list ?? []) {
      const vals = c.values ?? c.watts ?? [];
      const m = new Map(c.secs.map((s, i) => [s, vals[i] ?? null]));
      out[c.id] = Object.fromEntries(secs.map((s) => [s, m.get(s) ?? null]));
    }
    return out;
  }
  events(oldest: string, newest: string) {
    return this.request<IntervalsEvent[]>("GET", `/athlete/0/events?oldest=${oldest}&newest=${newest}`);
  }
}

export interface AthleteSummary {
  id: string;
  ftp: number | null;
  weightKg: number | null;
  maxHr: number | null;
  /** What Intervals.icu exchanges with each service: rides in, planned workouts out. */
  links: Record<Device, { rides: boolean; workouts: boolean }>;
}

/** The parts of an Intervals.icu athlete the app uses. */
export function readAthlete(a: Record<string, unknown>): AthleteSummary {
  const ride = (a.sportSettings as { ftp?: number | null; max_hr?: number | null; types?: string[] }[] | undefined)?.find((s) => s.types?.includes("Ride"));
  const num = (v: unknown) => (typeof v === "number" && v > 0 ? v : null);
  return {
    id: String(a.id ?? ""),
    ftp: num(ride?.ftp),
    weightKg: num(a.icu_weight) ?? num(a.weight),
    maxHr: num(ride?.max_hr),
    links: {
      garmin: { rides: a.icu_garmin_sync_activities === true, workouts: a.icu_garmin_upload_workouts === true },
      wahoo: { rides: a.wahoo_sync_activities === true, workouts: a.wahoo_upload_workouts === true },
    },
  };
}
