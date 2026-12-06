/**
 * The daily run: search the mailbox for anything about applications since the last good run, decide
 * what each email means, and put the sure ones on the record. Everything else waits in the inbox.
 *
 * A run has a time budget. When the mailbox holds more than one run can read (a first sync of
 * several months, on Vercel), it stops, says so, and the next run carries on: emails already read
 * are skipped, and the starting date only moves once a run has read everything.
 */
import { decide, type Mail } from "./classify.js";
import { claimLock, getSetting, one, q, releaseLock, setSetting, tx } from "./db.js";
import { client, connection, type MailClient } from "./gmail.js";
import { GMAIL, SYNC } from "./config.js";
import { createApplication, known, recordMail, saveInbox, seenMail } from "./tracker.js";

const TERMS = ["application", "applying", "applied", "interview", "assessment", "candidate", '"your interest"', "offer", '"next steps"', "hackerrank", "codesignal", '"thank you for applying"'];

/** The mailbox search. Nothing about the person is in it. */
export function syncQuery(since: Date): string {
  // Gmail interprets date strings at midnight Pacific time. Epoch seconds preserve the exact cutoff.
  return `after:${Math.floor(since.getTime() / 1000)} -category:promotions -category:social -in:chats -from:reddit.com -from:redditmail.com (${TERMS.join(" OR ")})`;
}

export type SyncResult = { scanned: number; added: number; updated: number; pending: number; ignored: number; more: boolean };

export async function isSyncing(): Promise<boolean> {
  const row = await one<{ value: string }>("SELECT value FROM settings WHERE key = 'lock:sync'");
  return !!row && (JSON.parse(row.value) as { until: number }).until > Date.now();
}

export async function sync(trigger: "schedule" | "manual" | "cli" | "cron", given?: MailClient): Promise<SyncResult> {
  const lock = await claimLock("sync");
  if (!lock) throw new Error("A sync is already running. Try again in a few minutes.");
  const started = Date.now();
  const run = await one<{ id: number }>("INSERT INTO sync_runs (started_at, trigger) VALUES (?, ?) RETURNING id", [new Date().toISOString(), trigger]);
  const out: SyncResult = { scanned: 0, added: 0, updated: 0, pending: 0, ignored: 0, more: false };
  try {
    const mail = given ?? (await client());
    if (!mail) throw new Error("Gmail is not connected. Connect it in Settings.");
    const last = await getSetting<string | null>("lastGoodSync", null);
    // A saved checkpoint from the old rolling window must not skip the requested June 15 backfill.
    const windowReady = await getSetting("syncWindowStart", "");
    const requestedSince = last && windowReady === String(SYNC.earliestMailAt) ? Date.parse(last) - SYNC.overlapDays * 86_400_000 : SYNC.earliestMailAt;
    const since = new Date(Math.max(SYNC.earliestMailAt, requestedSince));
    const seen = await seenMail();
    const found = await mail.search(syncQuery(since), SYNC.maxMessages, seen);
    const ids = found.ids;
    out.more = found.more;
    // Gmail lists newest first. Within this run, process older mail first so a receipt can precede its reply.
    ids.reverse();
    for (let i = 0; i < ids.length; i += GMAIL.concurrency) {
      if (Date.now() - started > SYNC.budgetMs) {
        out.more = true;
        break;
      }
      const batch = (await Promise.all(ids.slice(i, i + GMAIL.concurrency).map((id) => mail.brief(id)))).sort((a, b) => a.receivedAt - b.receivedAt);
      for (const m of batch) {
        if (m.receivedAt < SYNC.earliestMailAt) continue;
        await place(m, out);
        out.scanned++;
      }
    }
    if (!out.more) {
      await setSetting("lastGoodSync", new Date(started).toISOString());
      await setSetting("syncWindowStart", String(SYNC.earliestMailAt));
    }
    await q("UPDATE sync_runs SET finished_at = ?, scanned = ?, added = ?, updated = ?, pending = ?, more = ? WHERE id = ?", [new Date().toISOString(), out.scanned, out.added, out.updated, out.pending, out.more ? 1 : 0, run?.id ?? 0]);
    return out;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await q("UPDATE sync_runs SET finished_at = ?, error = ?, scanned = ? WHERE id = ?", [new Date().toISOString(), msg, out.scanned, run?.id ?? 0]);
    throw err;
  } finally {
    await releaseLock("sync", lock);
  }
}

/** Decides one email and writes the outcome, in one transaction. */
export async function place(m: Mail, out: SyncResult): Promise<void> {
  await tx(async (d) => {
    const dec = decide(m, await known(d));
    const base = { gmail_id: m.id, sender: m.from, sender_name: m.fromName, subject: m.subject, snippet: m.snippet, received_at: new Date(m.receivedAt).toISOString() };
    if (dec.action === "ignore") {
      out.ignored++;
      return saveInbox({ ...base, kind: null, company: null, role: null, application_id: null, state: "ignored", reason: dec.reason }, d);
    }
    if (dec.action === "create") {
      const id = await createApplication({ company: dec.company, role: dec.role, job_id: dec.jobId, source: "email", applied_at: base.received_at.slice(0, 10) }, d);
      await recordMail(id, dec.kind, m, d);
      out.added++;
      return saveInbox({ ...base, kind: dec.kind, company: dec.company, role: dec.role, application_id: id, state: "placed", reason: "new application" }, d);
    }
    if (dec.action === "update") {
      await recordMail(dec.app.id, dec.kind, m, d);
      out.updated++;
      return saveInbox({ ...base, kind: dec.kind, company: dec.app.company, role: dec.app.role, application_id: dec.app.id, state: "placed", reason: "matched" }, d);
    }
    out.pending++;
    await saveInbox({ ...base, kind: dec.kind, company: dec.company, role: dec.role, application_id: dec.candidates.length === 1 ? (dec.candidates[0]?.id ?? null) : null, state: "pending", reason: dec.reason }, d);
  });
}

export async function lastRuns(n = 8) {
  return q("SELECT * FROM sync_runs ORDER BY id DESC LIMIT ?", [n]);
}

/**
 * The local schedule: while `npm start` runs, the sync fires once a day at the chosen time, and once
 * at start if a day was missed. Not used on Vercel, where vercel.json's cron calls /api/cron/sync.
 */
export function startScheduler(log: (s: string) => void): () => void {
  const tick = async () => {
    try {
      if (!(await getSetting("autoSync", true))) return;
      const [h, m] = (await getSetting("syncTime", SYNC.defaultTime as string)).split(":").map(Number);
      const now = new Date();
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h ?? 8, m ?? 0);
      const last = await getSetting<string | null>("lastGoodSync", null);
      if (now < today || (last && Date.parse(last) >= today.getTime())) return;
      if (!(await connection())) return;
      // A run that failed (Google refused, the network was down) is tried again an hour later, not every minute.
      if (Date.now() - (await getSetting("lastAttempt", 0)) < 60 * 60_000) return;
      await setSetting("lastAttempt", Date.now());
      const r = await sync("schedule");
      log(`daily sync: ${r.scanned} read, ${r.added} new, ${r.updated} updated, ${r.pending} for you to check${r.more ? ", more next run" : ""}`);
    } catch (e) {
      log(`daily sync: ${(e as Error).message}`);
    }
  };
  void tick();
  const t = setInterval(tick, SYNC.tickMs);
  return () => clearInterval(t);
}
