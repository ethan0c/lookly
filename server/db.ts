/**
 * One SQLite file under data/. Node's own driver (node:sqlite), so there is nothing native to build.
 */
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./config.ts";

export type Status = "applied" | "action" | "assessment" | "interview" | "offer" | "rejected" | "closed" | "withdrawn";
export type Stage = "application" | "assessment" | "interview" | "offer";
export type EventKind = "applied" | "confirmation" | "assessment" | "interview" | "offer" | "rejection" | "action" | "note" | "status";

export const STATUSES: Status[] = ["applied", "action", "assessment", "interview", "offer", "rejected", "closed", "withdrawn"];
export const STAGES: Stage[] = ["application", "assessment", "interview", "offer"];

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
  /** True once the person set the status by hand: email no longer moves it. */
  status_locked: number;
  applied_at: string | null;
  updated_at: string | null;
  notes: string | null;
  pay_hourly: number | null;
  jev_id: string | null;
  starred: number;
  created_at: string;
};

export type Event = {
  id: number;
  application_id: number;
  kind: EventKind;
  at: string;
  subject: string | null;
  sender: string | null;
  gmail_id: string | null;
  detail: string | null;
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
};

let db: DatabaseSync | null = null;

export function open(file = path.join(DATA_DIR, "lookly.db")): DatabaseSync {
  if (db) return db;
  if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true });
  db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS applications (
      id INTEGER PRIMARY KEY,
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
      pay_hourly REAL,
      jev_id TEXT UNIQUE,
      starred INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY,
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
      id INTEGER PRIMARY KEY,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      trigger TEXT NOT NULL,
      scanned INTEGER NOT NULL DEFAULT 0,
      added INTEGER NOT NULL DEFAULT 0,
      updated INTEGER NOT NULL DEFAULT 0,
      pending INTEGER NOT NULL DEFAULT 0,
      error TEXT
    );
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS events_app ON events(application_id, at);
    CREATE INDEX IF NOT EXISTS inbox_state ON inbox(state, received_at);
  `);
  return db;
}

/** For tests: a fresh in-memory database. */
export function openMemory(): DatabaseSync {
  db = null;
  return open(":memory:");
}

export function getSetting<T>(key: string, fallback: T): T {
  const row = open().prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
  if (!row) return fallback;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return fallback;
  }
}

export function setSetting(key: string, value: unknown): void {
  open().prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, JSON.stringify(value));
}

export function tx<T>(fn: () => T): T {
  const d = open();
  d.exec("BEGIN");
  try {
    const out = fn();
    d.exec("COMMIT");
    return out;
  } catch (err) {
    d.exec("ROLLBACK");
    throw err;
  }
}
