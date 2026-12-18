/**
 * Postgres, two ways. With DATABASE_URL (Vercel's Neon database, locally too after
 * `vercel env pull`), Neon's serverless driver. Without it, PGlite: real Postgres compiled to
 * WebAssembly, kept in data/pglite, so local use and tests need no server.
 *
 * Queries are written with ? placeholders and numbered here. Timestamps are ISO text.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DATA_DIR, DATABASE_URL, HOSTED, SYNC } from "./config.js";

/**
 * Where an application stands now. "review" is set by hand (the employer said it is under review);
 * every other value follows from the latest event that says something.
 */
export const STATUSES = [
  "applied", "review", "action", "assessment", "assessment_done", "assessment_expired", "recruiter", "interview", "interview_scheduled", "interview_done",
  "final_round", "offer", "offer_accepted", "offer_declined", "offer_expired", "rejected", "withdrawn", "closed",
] as const;
export type Status = (typeof STATUSES)[number];
/** The furthest point an application reached. It only ever moves forward. */
export const STAGES = ["application", "assessment", "interview", "final", "offer"] as const;
export type Stage = (typeof STAGES)[number];
export const EVENT_KINDS = [
  "applied", "confirmation", "action", "assessment", "assessment_reminder", "assessment_done", "assessment_expired", "recruiter", "interview", "interview_scheduled",
  "interview_rescheduled", "interview_done", "final_round", "offer", "offer_accepted", "offer_declined", "offer_expired", "rejection", "closed",
  "withdrawal", "note", "status", "merged",
] as const;
export type EventKind = (typeof EVENT_KINDS)[number];
/** Statuses that still wait on the employer or on the person. */
export const OPEN: Status[] = ["applied", "review", "action", "assessment", "assessment_done", "recruiter", "interview", "interview_scheduled", "interview_done", "final_round", "offer"];
export const EMPLOYMENT = ["internship", "full_time", "contract", "part_time", "other"] as const;
export type Employment = (typeof EMPLOYMENT)[number];

export type Application = {
  id: number;
  company: string;
  role: string;
  job_id: string | null;
  location: string | null;
  url: string | null;
  source: "email" | "jev" | "manual" | "import";
  status: Status;
  stage: Stage;
  /** 1 once the person set the status by hand: email no longer moves it. */
  status_locked: number;
  applied_at: string | null;
  updated_at: string | null;
  notes: string | null;
  pay_hourly: number | null;
  jev_id: string | null;
  starred: number;
  created_at: string;
  employment_type: Employment | null;
  recruiter_name: string | null;
  recruiter_email: string | null;
  /** Pay the employer actually offered, as the email states it. Never an estimate. */
  offer_comp: string | null;
  /** JSON list of other titles and job ids this application answers to, from merged duplicates. */
  also_known: string | null;
};

export type Event = {
  id: number;
  application_id: number;
  kind: EventKind;
  /** When the email arrived (or when the person wrote the note). */
  at: string;
  subject: string | null;
  sender: string | null;
  gmail_id: string | null;
  detail: string | null;
  thread_id: string | null;
  /** The day the thing itself happens or happened (an interview's date), when the email states it. */
  occurs_at: string | null;
  /** A short quote from the email that supports the event. */
  evidence: string | null;
  confidence: number | null;
  platform: string | null;
  round: string | null;
};

export type Compensation = {
  id: number;
  company: string;
  company_key: string;
  role: string | null;
  level: string | null;
  employment_type: Employment;
  hourly: number | null;
  base: number | null;
  stock: number | null;
  bonus: number | null;
  total: number | null;
  currency: string;
  location: string | null;
  year: number | null;
  source_url: string | null;
  source_name: string | null;
  retrieved_at: string;
  confidence: "high" | "medium" | "low";
  origin: "manual" | "research" | "import";
  note: string | null;
  /** 1 when this is an offer made to the person: what other figures are compared with. */
  offer: number;
  /** Intern housing: provided, a stipend (housing_value, for the whole summer), none, or home (the person lives at home). */
  housing: "provided" | "stipend" | "home" | "none" | null;
  housing_value: number | null;
  /** A one-off signing or relocation bonus. */
  signing: number | null;
  /** Other perks, in a few words. */
  perks: string | null;
};

export type InboxItem = {
  gmail_id: string;
  sender: string;
  sender_name: string;
  subject: string;
  snippet: string;
  received_at: string;
  kind: string | null;
  company: string | null;
  role: string | null;
  application_id: number | null;
  state: "pending" | "placed" | "ignored";
  reason: string;
  thread_id?: string | null;
  /** 1 read by the AI, 0 by the rules, -1 the AI failed and the rules stood in. */
  ai?: number;
  confidence?: number | null;
  evidence?: string | null;
};

export type Param = string | number | null;
export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: Param[]): Promise<T[]>;
  /** Runs fn inside one transaction. */
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS applications (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    company TEXT NOT NULL,
    role TEXT NOT NULL,
    job_id TEXT,
    location TEXT,
    url TEXT,
    source TEXT NOT NULL DEFAULT 'manual',
    status TEXT NOT NULL DEFAULT 'applied',
    stage TEXT NOT NULL DEFAULT 'application',
    status_locked INTEGER NOT NULL DEFAULT 0,
    applied_at TEXT,
    updated_at TEXT,
    notes TEXT,
    pay_hourly DOUBLE PRECISION,
    jev_id TEXT UNIQUE,
    starred INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
  );
  CREATE TABLE IF NOT EXISTS events (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    at TEXT NOT NULL,
    subject TEXT,
    sender TEXT,
    gmail_id TEXT,
    detail TEXT,
    UNIQUE (application_id, gmail_id)
  );
  CREATE TABLE IF NOT EXISTS inbox (
    gmail_id TEXT PRIMARY KEY,
    sender TEXT NOT NULL,
    sender_name TEXT NOT NULL,
    subject TEXT NOT NULL,
    snippet TEXT NOT NULL,
    received_at TEXT NOT NULL,
    kind TEXT,
    company TEXT,
    role TEXT,
    application_id INTEGER REFERENCES applications(id) ON DELETE SET NULL,
    state TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS sync_runs (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    trigger TEXT NOT NULL,
    scanned INTEGER NOT NULL DEFAULT 0,
    added INTEGER NOT NULL DEFAULT 0,
    updated INTEGER NOT NULL DEFAULT 0,
    pending INTEGER NOT NULL DEFAULT 0,
    more INTEGER NOT NULL DEFAULT 0,
    error TEXT
  );
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS oauth_states (state TEXT PRIMARY KEY, verifier TEXT NOT NULL, purpose TEXT NOT NULL, return_to TEXT NOT NULL, created_at BIGINT NOT NULL);
  CREATE TABLE IF NOT EXISTS compensation (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    company TEXT NOT NULL,
    company_key TEXT NOT NULL,
    role TEXT,
    level TEXT,
    employment_type TEXT NOT NULL,
    hourly DOUBLE PRECISION,
    base DOUBLE PRECISION,
    stock DOUBLE PRECISION,
    bonus DOUBLE PRECISION,
    total DOUBLE PRECISION,
    currency TEXT NOT NULL DEFAULT 'USD',
    location TEXT,
    year INTEGER,
    source_url TEXT,
    source_name TEXT,
    retrieved_at TEXT NOT NULL,
    confidence TEXT NOT NULL DEFAULT 'medium',
    origin TEXT NOT NULL DEFAULT 'manual',
    note TEXT
  );
  CREATE INDEX IF NOT EXISTS compensation_company ON compensation(company_key, employment_type);
  ALTER TABLE compensation ADD COLUMN IF NOT EXISTS offer INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE compensation ADD COLUMN IF NOT EXISTS housing TEXT;
  ALTER TABLE compensation ADD COLUMN IF NOT EXISTS housing_value DOUBLE PRECISION;
  ALTER TABLE compensation ADD COLUMN IF NOT EXISTS signing DOUBLE PRECISION;
  ALTER TABLE compensation ADD COLUMN IF NOT EXISTS perks TEXT;
  ALTER TABLE applications ADD COLUMN IF NOT EXISTS employment_type TEXT;
  ALTER TABLE applications ADD COLUMN IF NOT EXISTS recruiter_name TEXT;
  ALTER TABLE applications ADD COLUMN IF NOT EXISTS recruiter_email TEXT;
  ALTER TABLE applications ADD COLUMN IF NOT EXISTS offer_comp TEXT;
  ALTER TABLE applications ADD COLUMN IF NOT EXISTS also_known TEXT;
  ALTER TABLE events ADD COLUMN IF NOT EXISTS thread_id TEXT;
  ALTER TABLE events ADD COLUMN IF NOT EXISTS occurs_at TEXT;
  ALTER TABLE events ADD COLUMN IF NOT EXISTS evidence TEXT;
  ALTER TABLE events ADD COLUMN IF NOT EXISTS confidence DOUBLE PRECISION;
  ALTER TABLE events ADD COLUMN IF NOT EXISTS platform TEXT;
  ALTER TABLE events ADD COLUMN IF NOT EXISTS round TEXT;
  ALTER TABLE inbox ADD COLUMN IF NOT EXISTS thread_id TEXT;
  ALTER TABLE inbox ADD COLUMN IF NOT EXISTS ai INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE inbox ADD COLUMN IF NOT EXISTS confidence DOUBLE PRECISION;
  ALTER TABLE inbox ADD COLUMN IF NOT EXISTS evidence TEXT;
  ALTER TABLE sync_runs ADD COLUMN IF NOT EXISTS found INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE sync_runs ADD COLUMN IF NOT EXISTS ignored INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE sync_runs ADD COLUMN IF NOT EXISTS failures INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE sync_runs ADD COLUMN IF NOT EXISTS ai INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE sync_runs ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'sync';
  ALTER TABLE sync_runs ADD COLUMN IF NOT EXISTS range_from TEXT;
  ALTER TABLE sync_runs ADD COLUMN IF NOT EXISTS range_to TEXT;
  ALTER TABLE sync_runs ADD COLUMN IF NOT EXISTS passes TEXT;
  CREATE INDEX IF NOT EXISTS events_thread ON events(thread_id);
  CREATE INDEX IF NOT EXISTS events_app ON events(application_id, at);
  CREATE INDEX IF NOT EXISTS inbox_state ON inbox(state, received_at);
`;

/** ? placeholders → $1, $2… (no query here has a literal question mark). */
const number = (sql: string) => {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
};

/** Waits before each retry of a query the network dropped: a Wi-Fi blip or a Mac waking from sleep. */
const RETRY_MS = [400, 1500, 4000];

/**
 * Whether a failed query may be sent again. A request that never left (no address, refused) may,
 * whatever it does. One cut off on the way may have reached the database, so only a read is resent.
 */
export function retryable(err: unknown, text: string): boolean {
  const codes: string[] = [];
  for (let e: unknown = err, i = 0; e && typeof e === "object" && i < 6; i++) {
    const x = e as { code?: unknown; cause?: unknown; sourceError?: unknown };
    if (typeof x.code === "string") codes.push(x.code);
    e = x.cause ?? x.sourceError;
  }
  if (codes.some((c) => ["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH"].includes(c))) return true;
  const read = /^\s*(select|with\s+[\s\S]*?\)\s*select)\b/i.test(text) && !/\b(insert|update|delete)\b/i.test(text);
  return read && codes.some((c) => ["ECONNRESET", "ETIMEDOUT", "EPIPE", "UND_ERR_SOCKET", "UND_ERR_CONNECT_TIMEOUT"].includes(c));
}

async function neonDb(url: string): Promise<Db> {
  const { neon, neonConfig, Pool } = await import("@neondatabase/serverless");
  // Node 22 has a WebSocket of its own; the pool (used for transactions) runs over it.
  neonConfig.webSocketConstructor = WebSocket;
  const sql = neon(url, { fullResults: true });
  const query = async <T>(text: string, params: Param[] = []) => {
    for (let attempt = 0; ; attempt++) {
      try {
        return (await sql.query(number(text), params)).rows as T[];
      } catch (err) {
        const wait = RETRY_MS[attempt];
        if (wait === undefined || !retryable(err, text)) throw err;
        await new Promise((r) => setTimeout(r, wait));
      }
    }
  };
  return {
    query,
    async tx(fn) {
      // A transaction needs one connection for its whole length: a pool used for this call only.
      const pool = new Pool({ connectionString: url });
      const client = await pool.connect();
      const inner: Db = { query: async <T>(text: string, params: Param[] = []) => (await client.query(number(text), params)).rows as T[], tx: (f) => f(inner) };
      try {
        await client.query("BEGIN");
        const out = await fn(inner);
        await client.query("COMMIT");
        return out;
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
        await pool.end();
      }
    },
  };
}

async function liteDb(dir: string | null): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  if (dir) mkdirSync(dir, { recursive: true });
  const pg = dir ? new PGlite(dir) : new PGlite();
  const wrap = (q: { query: <T>(s: string, p?: unknown[]) => Promise<{ rows: T[] }> }): Db => ({
    query: async <T>(text: string, params: Param[] = []) => (await q.query<T>(number(text), params)).rows,
    tx: (fn) => fn(wrap(q)),
  });
  const db = wrap(pg);
  return { ...db, tx: (fn) => pg.transaction((t) => fn(wrap(t))) };
}

let ready: Promise<Db> | null = null;

export function db(): Promise<Db> {
  ready ??= (async () => {
    if (HOSTED && !DATABASE_URL) throw new Error("DATABASE_URL is not set. Add a Neon database to the project under Storage in Vercel.");
    const d = DATABASE_URL ? await neonDb(DATABASE_URL) : await liteDb(path.join(DATA_DIR, "pglite"));
    for (const stmt of SCHEMA.split(";").map((s) => s.trim()).filter(Boolean)) await d.query(stmt);
    return d;
  })();
  return ready;
}

/** For tests: a fresh in-memory Postgres. */
export async function useMemoryDb(): Promise<Db> {
  const d = await liteDb(null);
  for (const stmt of SCHEMA.split(";").map((s) => s.trim()).filter(Boolean)) await d.query(stmt);
  ready = Promise.resolve(d);
  return d;
}

export async function q<T = Record<string, unknown>>(sql: string, params: Param[] = []): Promise<T[]> {
  return (await db()).query<T>(sql, params);
}
export async function one<T>(sql: string, params: Param[] = []): Promise<T | undefined> {
  return (await q<T>(sql, params))[0];
}
export async function tx<T>(fn: (d: Db) => Promise<T>): Promise<T> {
  return (await db()).tx(fn);
}

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const row = await one<{ value: string }>("SELECT value FROM settings WHERE key = ?", [key]);
  if (!row) return fallback;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return fallback;
  }
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  await q("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", [key, JSON.stringify(value)]);
}

/**
 * A lock that outlives no run: claimed only when free or expired, so two syncs (Vercel's cron and
 * your Mac) never read the same mail at once, and a crashed run frees it after SYNC.lockMs.
 */
export async function claimLock(name: string): Promise<string | null> {
  const token = randomBytes(8).toString("hex");
  const now = Date.now();
  const rows = await q<{ value: string }>(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value
     WHERE (settings.value::json->>'until')::bigint < ?
     RETURNING value`,
    [`lock:${name}`, JSON.stringify({ token, until: now + SYNC.lockMs }), now],
  );
  return rows.length ? token : null;
}
/** Keeps a held lock alive while a long run is still working. Returns false when the lock was lost. */
export async function renewLock(name: string, token: string): Promise<boolean> {
  const rows = await q("UPDATE settings SET value = ? WHERE key = ? AND value::json->>'token' = ? RETURNING key", [JSON.stringify({ token, until: Date.now() + SYNC.lockMs }), `lock:${name}`, token]);
  return rows.length > 0;
}
export async function releaseLock(name: string, token: string): Promise<void> {
  await q("DELETE FROM settings WHERE key = ? AND value::json->>'token' = ?", [`lock:${name}`, token]);
}

/* ── secrets ───────────────────────────────────────────────────
   The Gmail refresh token is kept in the database, encrypted with AES-256-GCM under LOOKLY_SECRET.
   The hosted app and your Mac need the same LOOKLY_SECRET to read it. Locally, with none set, a
   random key is made once in data/secret.key. */

function key(): Buffer {
  let secret = process.env.LOOKLY_SECRET;
  if (!secret) {
    if (HOSTED) throw new Error("LOOKLY_SECRET is not set. Add a long random value in Vercel's environment variables.");
    const file = path.join(DATA_DIR, "secret.key");
    if (!existsSync(file)) {
      mkdirSync(DATA_DIR, { recursive: true });
      writeFileSync(file, randomBytes(32).toString("hex"), { mode: 0o600 });
    }
    secret = readFileSync(file, "utf8").trim();
  }
  if (secret.length < 24) throw new Error("LOOKLY_SECRET must be at least 24 characters.");
  return createHash("sha256").update(secret).digest();
}

export const signingKey = () => key();

export function seal(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), body].map((b) => b.toString("base64url")).join(".");
}

export function unseal(sealed: string): string {
  const [iv, tag, body] = sealed.split(".").map((p) => Buffer.from(p, "base64url"));
  if (!iv || !tag || !body) throw new Error("A stored secret is damaged.");
  const d = createDecipheriv("aes-256-gcm", key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(body), d.final()]).toString("utf8");
}
