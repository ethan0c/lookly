/**
 * Every tunable in one place, and the two ways Lookly runs:
 *
 *   hosted  on Vercel: dashboard, daily Gmail sync (Vercel Cron), inbox. Behind a Google sign-in.
 *   local   on your Mac (npm run dev / npm start): all of that, plus auto-apply through jev,
 *           which needs your machine. Listens on localhost only.
 *
 * Both use the same Postgres when DATABASE_URL is set, so an application sent from your Mac shows
 * up on the hosted dashboard. Without DATABASE_URL, local mode keeps an embedded Postgres in data/.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// A local .env (for example from `vercel env pull .env`) is read once. Vercel sets its variables itself.
if (!process.env.VERCEL && existsSync(path.join(ROOT, ".env"))) process.loadEnvFile(path.join(ROOT, ".env"));

export const HOSTED = !!process.env.VERCEL || process.env.LOOKLY_HOSTED === "1";
export const DATA_DIR = process.env.LOOKLY_DATA ?? path.join(ROOT, "data");
export const DATABASE_URL = process.env.DATABASE_URL ?? process.env.POSTGRES_URL ?? null;

export const SERVER = {
  host: "127.0.0.1",
  port: Number(process.env.LOOKLY_PORT ?? 4747),
} as const;

export const AUTH = {
  /** The one Google account allowed to sign in to the hosted app. */
  ownerEmail: (process.env.OWNER_EMAIL ?? "").trim().toLowerCase(),
  sessionDays: 30,
  cookie: "lookly_session",
} as const;

export const SYNC = {
  /** The first sync looks this far back. Later syncs start a day before the last good one, so nothing falls between two runs. */
  firstRunDays: 220,
  overlapDays: 1,
  /** Upper bound on unread search hits processed in one sync. */
  maxMessages: 1500,
  /**
   * A run stops reading after this long and says there is more. On Vercel a function has a time
   * limit, so a big first sync is spread over several runs; emails already read are skipped.
   */
  budgetMs: HOSTED ? 45_000 : 10 * 60_000,
  /** Default time of the local daily run. Hosted runs at the time in vercel.json. */
  defaultTime: "08:15",
  tickMs: 60_000,
  /** A sync holds a lock for at most this long, so a crashed run does not block the next day. */
  lockMs: 5 * 60_000,
} as const;

export const GMAIL = {
  scope: "https://www.googleapis.com/auth/gmail.readonly",
  authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
  tokenUrl: "https://oauth2.googleapis.com/token",
  revokeUrl: "https://oauth2.googleapis.com/revoke",
  userinfo: "https://openidconnect.googleapis.com/v1/userinfo",
  api: "https://gmail.googleapis.com/gmail/v1/users/me",
  concurrency: 8,
  clientId: process.env.GOOGLE_CLIENT_ID ?? "",
  clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
} as const;

export const JEV = {
  /** Where the jev-job-search checkout lives. Settable in the app. */
  defaultPath: process.env.JEV_PATH ?? path.resolve(ROOT, "..", "jev-job-search"),
  fillTimeoutMs: 6 * 60_000,
  stepTimeoutMs: 3 * 60_000,
} as const;

/** The address the app is reached at, for OAuth redirects. Local always uses localhost, which Google accepts for web clients. */
export function publicOrigin(hostHeader: string | undefined, proto: string | undefined): string {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, "");
  if (!HOSTED) return `http://localhost:${SERVER.port}`;
  return `${proto ?? "https"}://${hostHeader ?? process.env.VERCEL_PROJECT_PRODUCTION_URL ?? ""}`;
}
