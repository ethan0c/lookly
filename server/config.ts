/**
 * Every tunable in one place.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DATA_DIR = process.env.LOOKLY_DATA ?? path.join(ROOT, "data");

export const SERVER = {
  host: "127.0.0.1",
  port: Number(process.env.LOOKLY_PORT ?? 4747),
  /** Vite's dev server, which proxies /api here. */
  devOrigin: "http://127.0.0.1:5173",
} as const;

export const SYNC = {
  /** The first sync looks this far back. Later syncs start a day before the last good one, so nothing falls between two runs. */
  firstRunDays: 220,
  overlapDays: 1,
  /** Upper bound on emails read in one sync. */
  maxMessages: 1500,
  /** Default time of the daily run, local time, when the person has not picked one. */
  defaultTime: "08:15",
  /** How often the scheduler checks whether the daily run is due. */
  tickMs: 60_000,
} as const;

export const GMAIL = {
  scope: "https://www.googleapis.com/auth/gmail.readonly",
  authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
  tokenUrl: "https://oauth2.googleapis.com/token",
  revokeUrl: "https://oauth2.googleapis.com/revoke",
  api: "https://gmail.googleapis.com/gmail/v1/users/me",
  /** Messages fetched at once. Gmail allows more, but a daily run is not in a hurry. */
  concurrency: 6,
} as const;

export const JEV = {
  /** Where the jev-job-search checkout lives. Settable in the app. */
  defaultPath: process.env.JEV_PATH ?? path.resolve(ROOT, "..", "jev-job-search"),
  /** A fill opens Chrome and can take a few minutes on a slow board. */
  fillTimeoutMs: 6 * 60_000,
  stepTimeoutMs: 3 * 60_000,
} as const;
