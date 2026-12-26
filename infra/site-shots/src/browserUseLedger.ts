/**
 * What Tex has spent on Browser Use, and the block log.
 *
 * One Durable Object holds both (`browserUseObject.ts`). Spend is what the
 * cap reads before a session starts, so two jobs cannot both pass it. The
 * log is the block rate: it outlives Cloudflare's sampled logs, and it keeps
 * hosts, outcomes and costs, never a path, a page, or a CDP url.
 */

import { browserUseLedgerStub } from "./idle";
import {
  CAP_WARN_LEVELS,
  browseLogRow,
  capWarnings,
  effectiveCaps,
  nyPeriod,
  summarizeBrowseLog,
  type BrowseLogRow,
  type BrowseLogSummary,
  type BrowserUseCaps,
  type CapWarnLevel,
} from "./browserUsePolicy";

export interface LedgerKv {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<boolean>;
}

interface SpendRecord {
  day: string;
  dayUsd: number;
  month: string;
  monthUsd: number;
}

export interface OwnedSession {
  id: string;
  cdpUrl: string;
  host: string;
  started: number;
  outcome: BrowseLogRow["outcome"];
  reason?: BrowseLogRow["reason"];
  proxy?: BrowseLogRow["proxy"];
  /**
   * Sticky. True once any browse on this session cleared. Absent on a record
   * written before the field: that record is judged by `outcome`.
   */
  cleared?: boolean;
  charged: boolean;
  /**
   * The payment whose card is typed on this browser's page, by the id the caller sent (`./payment.ts`). Set before any
   * part of a card is typed and gone only with this record, so it outlives a caller that stopped half way.
   */
  payment?: string;
  /** The owner's generation when this browser started (`BrowseLedger.admit`). Absent is 0. */
  generation?: number;
  /** An earlier generation's browser, still to be stopped: never driven, shown or held again. */
  retired?: true;
  /** The effective caps the session started under, so its spend warns against them when the idle alarm stops it. */
  caps?: BrowserUseCaps;
}

/**
 * One warn row: a New York day or month whose spend reached 50% or 75% of
 * its cap. One row per period and level, ever. Amounts only: no owner,
 * host, phone or path.
 */
export interface CapWarnRow {
  period: "day" | "month";
  /** `YYYY-MM-DD` for a day, `YYYY-MM` for a month, New York time. */
  key: string;
  level: CapWarnLevel;
  usd: number;
  cap: number;
  at: number;
}

export type LedgerSummary = BrowseLogSummary & { dayUsd: number; monthUsd: number; warnings: CapWarnRow[] };

/** A browser owner's generation: it only goes up, and "sign Tex out" is what raises it. `at` is when it last did. */
export interface Generation {
  generation: number;
  at: number;
}

const MAX_LOGS = 500;
const MAX_WARNS = 100;

export class BrowseLedger {
  constructor(
    private kv: LedgerKv,
    private now: () => number = Date.now,
  ) {}

  private async spendRecord(): Promise<SpendRecord> {
    const saved = await this.kv.get<SpendRecord>("spend");
    const period = nyPeriod(new Date(this.now()));
    if (!saved || typeof saved.dayUsd !== "number" || typeof saved.monthUsd !== "number") {
      return { day: period.day, dayUsd: 0, month: period.month, monthUsd: 0 };
    }
    return {
      day: period.day,
      dayUsd: saved.day === period.day ? saved.dayUsd : 0,
      month: period.month,
      monthUsd: saved.month === period.month ? saved.monthUsd : 0,
    };
  }

  async spent(): Promise<{ dayUsd: number; monthUsd: number }> {
    const spend = await this.spendRecord();
    return { dayUsd: spend.dayUsd, monthUsd: spend.monthUsd };
  }

  /**
   * Add a stopped session's cost. A day or month that has rolled over starts
   * again first. `caps` are the effective caps the session ran under; when a
   * caller has none (a record from before they were kept), the last caps
   * given are used, and the ceiling when there were none.
   */
  async addSpend(usd: number, caps?: BrowserUseCaps): Promise<{ dayUsd: number; monthUsd: number }> {
    if (!Number.isFinite(usd) || usd < 0) throw new Error("browser-use cost");
    const spend = await this.spendRecord();
    const next = { ...spend, dayUsd: spend.dayUsd + usd, monthUsd: spend.monthUsd + usd };
    await this.kv.put("spend", next);
    // A warning that cannot be written never undoes or fails the charge.
    await this.warn(next, caps).catch(() => console.log(JSON.stringify({ event: "browser_use_cap_warn_failed" })));
    return { dayUsd: next.dayUsd, monthUsd: next.monthUsd };
  }

  /**
   * Write a warn row, and log `browser_use_cap_warn`, for each level this
   * day's or month's spend has newly reached. A level already written for
   * the same New York day or month is not written again. Never refuses.
   */
  private async warn(spend: SpendRecord, given?: BrowserUseCaps): Promise<void> {
    let caps: BrowserUseCaps;
    if (given) {
      caps = effectiveCaps(given);
      await this.kv.put("caps", caps);
    } else {
      caps = effectiveCaps(await this.kv.get<BrowserUseCaps>("caps"));
    }
    const reached = capWarnings(spend, caps);
    const rows = (await this.kv.get<CapWarnRow[]>("warns")) ?? [];
    const added: CapWarnRow[] = [];
    const periods = [
      { period: "day" as const, key: spend.day, usd: spend.dayUsd, cap: caps.dayUsd, top: reached.day },
      { period: "month" as const, key: spend.month, usd: spend.monthUsd, cap: caps.monthUsd, top: reached.month },
    ];
    for (const { period, key, usd, cap, top } of periods) {
      if (top === null) continue;
      for (const level of CAP_WARN_LEVELS) {
        if (level > top) continue;
        if (rows.some((row) => row.period === period && row.key === key && row.level === level)) continue;
        added.push({ period, key, level, usd: Math.round(usd * 1_000_000) / 1_000_000, cap, at: this.now() });
      }
    }
    if (added.length === 0) return;
    await this.kv.put("warns", [...rows, ...added].slice(-MAX_WARNS));
    for (const row of added) {
      console.log(JSON.stringify({ event: "browser_use_cap_warn", period: row.period, level: row.level, usd: row.usd, cap: row.cap }));
    }
  }

  /** Warn rows for the current New York day and month. */
  async warnings(): Promise<CapWarnRow[]> {
    const period = nyPeriod(new Date(this.now()));
    const rows = (await this.kv.get<CapWarnRow[]>("warns")) ?? [];
    return rows.filter((row) => (row.period === "day" ? row.key === period.day : row.key === period.month));
  }

  async record(raw: unknown): Promise<boolean> {
    const row = browseLogRow(raw, this.now());
    if (row === null) return false;
    const logs = (await this.kv.get<BrowseLogRow[]>("logs")) ?? [];
    logs.push(row);
    await this.kv.put("logs", logs.slice(-MAX_LOGS));
    return true;
  }

  async summary(): Promise<LedgerSummary> {
    const logs = (await this.kv.get<BrowseLogRow[]>("logs")) ?? [];
    const spend = await this.spent();
    return { ...summarizeBrowseLog(logs), ...spend, warnings: await this.warnings() };
  }

  /** The owner's generation; an owner never retired is at 0. */
  async generation(owner: string): Promise<Generation> {
    return (await this.kv.get<Generation>(`generation:${owner}`)) ?? { generation: 0, at: 0 };
  }

  private async moveTo(owner: string, generation: number): Promise<void> {
    await this.kv.put(`generation:${owner}`, { generation, at: this.now() } satisfies Generation);
    const sessions = (await this.kv.get<Record<string, OwnedSession>>("sessions")) ?? {};
    const session = sessions[owner];
    if (!session || (session.generation ?? 0) >= generation) return;
    sessions[owner] = { ...session, retired: true };
    await this.kv.put("sessions", sessions);
  }

  /** Starts the owner's next generation. Answers it, and the id of a browser still starting, for the caller to stop. */
  async retire(owner: string): Promise<Generation & { starting: string | null }> {
    await this.moveTo(owner, (await this.generation(owner)).generation + 1);
    return { ...(await this.generation(owner)), starting: (await this.kv.get<string>(`starting:${owner}`)) ?? null };
  }

  /** Whether a call of `generation` may run: not when it is behind the owner's. One ahead moves the owner to it. */
  async admit(owner: string, generation: number): Promise<boolean> {
    const now = (await this.generation(owner)).generation;
    if (generation > now) await this.moveTo(owner, generation);
    return generation >= now;
  }

  /** Files a browser just made, before any sign-in goes on it. False, and nothing filed, for an earlier generation's. */
  async starting(owner: string, id: string, generation: number): Promise<boolean> {
    if (generation !== (await this.generation(owner)).generation) return false;
    await this.kv.put(`starting:${owner}`, id);
    return true;
  }

  async started(owner: string, id: string): Promise<void> {
    if ((await this.kv.get<string>(`starting:${owner}`)) === id) await this.kv.delete(`starting:${owner}`);
  }

  /** Keeps the owner's browser for the next step. False, and nothing kept, for an earlier generation's. */
  async remember(owner: string, session: OwnedSession): Promise<boolean> {
    if ((session.generation ?? 0) !== (await this.generation(owner)).generation) return false;
    const sessions = (await this.kv.get<Record<string, OwnedSession>>("sessions")) ?? {};
    const kept = sessions[owner];
    // The same browser written back by a call that read it earlier keeps its payment.
    const payment = kept?.id === session.id ? kept.payment : undefined;
    sessions[owner] = payment === undefined ? session : { ...session, payment };
    await this.kv.put("sessions", sessions);
    return true;
  }

  /** Keeps a browser that would not stop, only so that it is stopped later; never over one in use. */
  async keepToStop(owner: string, session: OwnedSession): Promise<void> {
    const sessions = (await this.kv.get<Record<string, OwnedSession>>("sessions")) ?? {};
    if (sessions[owner] && sessions[owner].id !== session.id) return;
    const earlier = (session.generation ?? 0) !== (await this.generation(owner)).generation;
    sessions[owner] = { ...session, ...(earlier ? { retired: true as const } : {}) };
    await this.kv.put("sessions", sessions);
  }

  /** Gives the owner's running browser to one payment. False when it is another browser now, or another payment's. */
  async claimPayment(owner: string, id: string, payment: string): Promise<boolean> {
    const sessions = (await this.kv.get<Record<string, OwnedSession>>("sessions")) ?? {};
    const session = sessions[owner];
    if (!session || session.id !== id || session.charged || session.retired) return false;
    if (session.payment !== undefined) return session.payment === payment;
    sessions[owner] = { ...session, payment };
    await this.kv.put("sessions", sessions);
    return true;
  }

  async recall(owner: string): Promise<OwnedSession | null> {
    const sessions = (await this.kv.get<Record<string, OwnedSession>>("sessions")) ?? {};
    return sessions[owner] ?? null;
  }

  /** With `id`, only that browser: one kept since stays. */
  async forget(owner: string, id?: string): Promise<void> {
    const sessions = (await this.kv.get<Record<string, OwnedSession>>("sessions")) ?? {};
    if (!sessions[owner] || (id !== undefined && sessions[owner].id !== id)) return;
    delete sessions[owner];
    await this.kv.put("sessions", sessions);
  }
}

export interface LedgerNamespace {
  idFromName: (name: string) => DurableObjectId;
  get: (id: DurableObjectId, options?: { locationHint?: "enam" }) => LedgerStub;
}

/** The methods the object exposes. A test passes a plain object with the same shape. */
export interface LedgerStub {
  spent(): Promise<{ dayUsd: number; monthUsd: number }>;
  addSpend(usd: number, caps?: BrowserUseCaps): Promise<{ dayUsd: number; monthUsd: number }>;
  record(row: unknown): Promise<boolean>;
  summary(): Promise<LedgerSummary>;
  generation(owner: string): Promise<Generation>;
  retire(owner: string): Promise<Generation & { starting: string | null }>;
  admit(owner: string, generation: number): Promise<boolean>;
  starting(owner: string, id: string, generation: number): Promise<boolean>;
  started(owner: string, id: string): Promise<void>;
  remember(owner: string, session: OwnedSession): Promise<boolean>;
  keepToStop(owner: string, session: OwnedSession): Promise<void>;
  recall(owner: string): Promise<OwnedSession | null>;
  forget(owner: string, id?: string): Promise<void>;
  claimPayment(owner: string, id: string, payment: string): Promise<boolean>;
}

export interface LedgerEnv {
  BROWSER_USE_LEDGER?: LedgerNamespace;
}

/** The one ledger, or null when this Worker has no binding (a test, a self-hoster). */
export function ledgerStub(env: LedgerEnv): LedgerStub | null {
  return browserUseLedgerStub(env.BROWSER_USE_LEDGER);
}

/** Writes a row. A failure is logged and swallowed: the browse itself still answers. */
export async function safeRecord(env: object, row: unknown): Promise<void> {
  const stub = ledgerStub(env as LedgerEnv);
  if (!stub) return;
  try {
    await stub.record(row);
  } catch {
    console.log(JSON.stringify({ event: "site_shots_browse_log_failed" }));
  }
}

export async function blockSummary(env: LedgerEnv): Promise<LedgerSummary> {
  const stub = ledgerStub(env);
  if (!stub) return { ...summarizeBrowseLog([]), dayUsd: 0, monthUsd: 0, warnings: [] };
  const summary = await stub.summary();
  // An object deployed before warn rows existed answers without them.
  return { ...summary, warnings: Array.isArray(summary.warnings) ? summary.warnings : [] };
}

/** A gateway job row. Invalid rows are dropped. */
export async function acceptBrowseLog(env: LedgerEnv, body: unknown): Promise<{ ok: boolean }> {
  const row = browseLogRow(body);
  if (row === null || row.kind !== "job") return { ok: false };
  await safeRecord(env, row);
  return { ok: true };
}
