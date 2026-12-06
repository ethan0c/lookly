/**
 * The daily run: search the mailbox for anything about applications since the last good run, decide
 * what each email means, and put the sure ones on the record. Everything else waits in the inbox.
 */
import { decide, type Mail } from "./classify.ts";
import { open, getSetting, setSetting } from "./db.ts";
import { client, type MailClient } from "./gmail.ts";
import { SYNC, GMAIL } from "./config.ts";
import { createApplication, known, recordMail, saveInbox, seenMail } from "./tracker.ts";

const TERMS = ['application', 'applying', 'applied', 'interview', 'assessment', 'candidate', '"your interest"', 'offer', '"next steps"', 'hackerrank', 'codesignal', '"thank you for applying"'];

/** The mailbox search. Nothing about the person is in it. */
export function syncQuery(since: Date): string {
  const d = `${since.getFullYear()}/${since.getMonth() + 1}/${since.getDate()}`;
  return `after:${d} -category:promotions -category:social -in:chats (${TERMS.join(" OR ")})`;
}

export type SyncResult = { scanned: number; added: number; updated: number; pending: number; ignored: number };

let running: Promise<SyncResult> | null = null;
export const isSyncing = () => running !== null;

/** One run at a time: a second request while one is going waits for that one. */
export function sync(trigger: "schedule" | "manual" | "cli", mail?: MailClient): Promise<SyncResult> {
  running ??= run(trigger, mail).finally(() => {
    running = null;
  });
  return running;
}

async function run(trigger: string, given?: MailClient): Promise<SyncResult> {
  const db = open();
  const runId = Number(db.prepare("INSERT INTO sync_runs (started_at, trigger) VALUES (?, ?)").run(new Date().toISOString(), trigger).lastInsertRowid);
  const out: SyncResult = { scanned: 0, added: 0, updated: 0, pending: 0, ignored: 0 };
  try {
    const mail = given ?? (await client());
    if (!mail) throw new Error("Gmail is not connected. Connect it in Settings.");
    const last = getSetting<string | null>("lastGoodSync", null);
    const since = last ? new Date(Date.parse(last) - SYNC.overlapDays * 86_400_000) : new Date(Date.now() - getSetting("firstRunDays", SYNC.firstRunDays) * 86_400_000);
    const seen = seenMail();
    const ids = (await mail.search(syncQuery(since), SYNC.maxMessages)).filter((id) => !seen.has(id));
    // Oldest first, so an application exists before the rejection that follows it.
    const briefs = (await inBatches(ids, GMAIL.concurrency, (id) => mail.brief(id))).sort((a, b) => a.receivedAt - b.receivedAt);
    for (const m of briefs) {
      out.scanned++;
      place(m, out);
    }
    setSetting("lastGoodSync", new Date().toISOString());
    db.prepare("UPDATE sync_runs SET finished_at = ?, scanned = ?, added = ?, updated = ?, pending = ? WHERE id = ?").run(new Date().toISOString(), out.scanned, out.added, out.updated, out.pending, runId);
    return out;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    db.prepare("UPDATE sync_runs SET finished_at = ?, error = ?, scanned = ? WHERE id = ?").run(new Date().toISOString(), msg, out.scanned, runId);
    throw err;
  }
}

/** Decides one email and writes the outcome. Exported for tests and for the importer of saved mail. */
export function place(m: Mail, out: SyncResult): void {
  const d = decide(m, known());
  const base = { gmail_id: m.id, sender: m.from, sender_name: m.fromName, subject: m.subject, snippet: m.snippet, received_at: new Date(m.receivedAt).toISOString() };
  if (d.action === "ignore") {
    out.ignored++;
    return saveInbox({ ...base, kind: null, company: null, role: null, application_id: null, state: "ignored", reason: d.reason });
  }
  if (d.action === "create") {
    const id = createApplication({ company: d.company, role: d.role, job_id: d.jobId, source: "email", applied_at: base.received_at.slice(0, 10) });
    recordMail(id, d.kind, m);
    out.added++;
    return saveInbox({ ...base, kind: d.kind, company: d.company, role: d.role, application_id: id, state: "placed", reason: "new application" });
  }
  if (d.action === "update") {
    recordMail(d.app.id, d.kind, m);
    out.updated++;
    return saveInbox({ ...base, kind: d.kind, company: d.app.company, role: d.app.role, application_id: d.app.id, state: "placed", reason: "matched" });
  }
  out.pending++;
  saveInbox({ ...base, kind: d.kind, company: d.company, role: d.role, application_id: d.candidates.length === 1 ? (d.candidates[0]?.id ?? null) : null, state: "pending", reason: d.reason });
}

async function inBatches<T, R>(items: T[], size: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return out;
}

export function lastRuns(n = 10) {
  return open().prepare("SELECT * FROM sync_runs ORDER BY id DESC LIMIT ?").all(n);
}

/** The daily schedule: while the server runs, the sync fires once a day at the chosen local time, and once at start if a day was missed. */
export function startScheduler(log: (s: string) => void): () => void {
  const due = () => {
    if (!getSetting("autoSync", true) || isSyncing()) return false;
    const [h, m] = getSetting("syncTime", SYNC.defaultTime).split(":").map(Number);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h ?? 8, m ?? 0);
    const last = getSetting<string | null>("lastGoodSync", null);
    return now >= today && (!last || Date.parse(last) < today.getTime());
  };
  const tick = () => {
    if (!due()) return;
    sync("schedule")
      .then((r) => log(`daily sync: ${r.scanned} read, ${r.added} new, ${r.updated} updated, ${r.pending} for you to check`))
      .catch((e: Error) => log(`daily sync failed: ${e.message}`));
  };
  tick();
  const t = setInterval(tick, SYNC.tickMs);
  return () => clearInterval(t);
}
