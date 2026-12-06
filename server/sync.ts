/**
 * The daily run: search the mailbox for anything about applications since the last good run, decide
 * what each email means, and put the sure ones on the record. Everything else waits in the inbox.
 *
 * A run has a time budget. When the mailbox holds more than one run can read (a first sync of
 * several months, on Vercel), it stops, says so, and the next run carries on: emails already read
 * are skipped, and the starting date only moves once a run has read everything.
 */
import Anthropic from "@anthropic-ai/sdk";
import { AI, GMAIL, SYNC } from "./config.js";
import { aiEnabled, extract } from "./ai.js";
import { bareCompany, cleanRole, decide, isReply, noise, reconcile, UNNAMED, type Extraction, type Mail } from "./classify.js";
import { claimLock, getSetting, one, q, releaseLock, renewLock, setSetting, tx, type InboxItem } from "./db.js";
import { client, connection, type MailClient } from "./gmail.js";
import { createApplication, enrich, extraOf, known, mergeDuplicates, recordMail, restand, saveInbox, seenMail, sweepExpired, threadApplication, ignoredFor } from "./tracker.js";

const TERMS = ["application", "applying", "applied", "interview", "assessment", "candidate", "candidacy", "internship", "recruiting", "recruiter", '"your interest"', "offer", '"next steps"', "hackerrank", "codesignal", '"thank you for applying"', '"thanks for applying"', '"your submission"'];

/**
 * The mailbox is searched several times over, once per kind of news, and the hits are pooled. Gmail
 * matches these phrases in the body as well as the subject. A pass that turns up mail about anything
 * else costs nothing: such mail is dropped from its sender and subject before it is read.
 */
export const PASSES = [
  { key: "general", label: "Anything about an application", narrow: "-category:promotions -category:social", terms: TERMS },
  { key: "application", label: "Applications", narrow: "", terms: ["thank you for applying", "application received", "application submitted", "we received your application", "thank you for your interest", "job application", "candidate application", "application confirmation", "your recent job application"] },
  { key: "assessment", label: "Assessments", narrow: "", terms: ["online assessment", "coding assessment", "technical assessment", "HackerRank", "CodeSignal", "Codility", "HireVue", "take-home challenge", "assessment completed", "assessment invitation"] },
  { key: "interview", label: "Interviews", narrow: "", terms: ["interview invitation", "schedule your interview", "interview availability", "virtual interview", "phone screen", "recruiter screen", "technical interview", "behavioral interview", "final round", "interview confirmation", "interview feedback", "superday"] },
  { key: "rejection", label: "Rejections", narrow: "", terms: ["unfortunately", "not moving forward", "other candidates", "not selected", "unable to proceed", "application status", "position filled", "regret to inform", "after careful consideration", "we have decided not to proceed"] },
  { key: "offer", label: "Offers", narrow: "", terms: ["job offer", "offer letter", "congratulations", "employment offer", "internship offer", "compensation package", "offer expiration", "welcome to the team"] },
] as const;
type Pass = (typeof PASSES)[number];
/** The passes the verification run repeats over the whole range. */
const VERIFY: Pass["key"][] = ["assessment", "interview", "rejection"];

const quoted = (t: string) => (t.startsWith('"') || !/[\s-]/.test(t) ? t : `"${t}"`);

/** One mailbox search. Nothing about the person is in it. Spam and trash are left out by Gmail itself. */
export function syncQuery(since: Date, pass: Pass = PASSES[0], until: Date | null = null): string {
  // Gmail interprets date strings at midnight Pacific time. Epoch seconds preserve the exact cutoff.
  const from = since.getTime() > 0 ? `after:${Math.floor(since.getTime() / 1000)} ` : "";
  const to = until ? `before:${Math.floor(until.getTime() / 1000)} ` : "";
  // -from:me: the person's own follow-ups are not news about an application. Replies to them still match.
  return `${from}${to}${pass.narrow ? `${pass.narrow} ` : ""}-in:chats -from:me -from:reddit.com -from:redditmail.com (${pass.terms.map(quoted).join(" OR ")})`;
}

/**
 * The stretch of mail Lookly reads. Unless the person chose otherwise in Settings it starts June 15,
 * 2026 and has no end. "all" reads the whole mailbox.
 */
export async function scanRange(): Promise<{ from: number; to: number | null }> {
  const f = await getSetting<string | null>("scanFrom", null);
  const t = await getSetting<string | null>("scanTo", null);
  const from = f === "all" ? 0 : f && !Number.isNaN(Date.parse(f)) ? Date.parse(`${f}T00:00:00Z`) : SYNC.earliestMailAt;
  const to = t && !Number.isNaN(Date.parse(t)) ? Date.parse(`${t}T00:00:00Z`) + 86_400_000 : null;
  return { from, to };
}

export type SyncResult = { scanned: number; added: number; updated: number; pending: number; ignored: number; failures: number; more: boolean; cancelled?: boolean };

const CANCELLED = "Cancelled by you. Everything read before that is saved, and the next sync carries on.";

/** Runs going on in this process, and a stop asked of them. A run in another process (the hosted app) reads the saved request instead. */
let running = 0;
let stopNow = false;

/**
 * Stops the reading of Gmail. A run in this process finishes the few emails it is on and reads no
 * more. When nothing is running here and `clearLeftover` is set (Lookly on the Mac), the "syncing"
 * state is a lock left by a process that was restarted mid-run: it is cleared at once, and the run
 * it belonged to is closed as interrupted.
 */
export async function cancelSync(clearLeftover: boolean): Promise<{ stopping: boolean; cleared: boolean }> {
  await setSetting("syncCancel", new Date().toISOString());
  if (running > 0) {
    stopNow = true;
    return { stopping: true, cleared: false };
  }
  if (!clearLeftover) return { stopping: await isSyncing(), cleared: false };
  const had = (await q<{ key: string }>("DELETE FROM settings WHERE key = 'lock:sync' RETURNING key")).length > 0;
  await closeInterrupted();
  return { stopping: false, cleared: had };
}

/** True when the person asked for a stop after this run began. */
async function cancelledSince(started: number): Promise<boolean> {
  if (stopNow) return true;
  const at = Date.parse(await getSetting<string>("syncCancel", ""));
  return Number.isFinite(at) && at >= started;
}
type PassReport = { key: string; label: string; hits: number; complete: boolean };

export async function isSyncing(): Promise<boolean> {
  const row = await one<{ value: string }>("SELECT value FROM settings WHERE key = 'lock:sync'");
  return !!row && (JSON.parse(row.value) as { until: number }).until > Date.now();
}

/**
 * Reads the mailbox. "sync" picks up from the last complete run; "verify" goes over the whole range
 * again for assessments, interviews and rejections that may have been missed, and has the AI reader
 * retry the emails it failed on.
 */
export async function sync(trigger: "schedule" | "manual" | "cli" | "cron", given?: MailClient, mode: "sync" | "verify" = "sync"): Promise<SyncResult> {
  const lock = await claimLock("sync");
  if (!lock) throw new Error("A sync is already running. Try again in a few minutes.");
  // The lock is short so a run that dies frees it soon; a run that is still working keeps renewing it.
  const beat = setInterval(() => void renewLock("sync", lock).catch(() => {}), SYNC.lockMs / 3);
  running++;
  stopNow = false;
  await closeInterrupted();
  const started = Date.now();
  const useAi = aiEnabled() && !given;
  const range = await scanRange();
  const run = await one<{ id: number }>("INSERT INTO sync_runs (started_at, trigger, mode, ai, range_from, range_to) VALUES (?, ?, ?, ?, ?, ?) RETURNING id", [new Date().toISOString(), trigger, mode, useAi ? 1 : 0, range.from ? new Date(range.from).toISOString() : null, range.to ? new Date(range.to).toISOString() : null]);
  const out: SyncResult = { scanned: 0, added: 0, updated: 0, pending: 0, ignored: 0, failures: 0, more: false };
  const passes: PassReport[] = [];
  let found = 0;
  try {
    const mail = given ?? (await client());
    if (!mail) throw new Error("Gmail is not connected. Connect it in Settings.");
    const self = mail.email.toLowerCase();
    await prunePendingInbox();
    await repairRecords(self);
    const last = await getSetting<string | null>("lastGoodSync", null);
    // A checkpoint saved under another range must not skip the backfill of this one.
    const window = range.to ? `${range.from}-${range.to}` : String(range.from);
    const windowReady = (await getSetting("syncWindowStart", "")) === window;
    const requestedSince = mode === "sync" && last && windowReady ? Date.parse(last) - SYNC.overlapDays * 86_400_000 : range.from;
    const since = new Date(Math.max(range.from, requestedSince));
    const until = range.to ? new Date(range.to) : null;
    const seen = await seenMail();
    // The AI reader's failures are read again by a verification run.
    // So is mail the rules set aside as "not about an application" before the AI reader was on: the rules miss employers they do not know.
    // Only mail inside the range is fetched again: older rows left from another range would be fetched and dropped on every run.
    const inRange = `received_at >= ?${range.to ? " AND received_at < ?" : ""}`;
    const bounds = [new Date(range.from).toISOString(), ...(range.to ? [new Date(range.to).toISOString()] : [])];
    const again = mode === "verify" && useAi ? await q<{ gmail_id: string; state: string }>(`SELECT gmail_id, state FROM inbox WHERE ${inRange} AND (ai = -1 OR (ai = 0 AND state = 'ignored' AND reason = 'not about an application'))`, bounds) : [];
    const retry = again.map((r) => r.gmail_id);
    // A failure the rules filed is taken off its application first, so the reader's own reading decides where it goes.
    const refile = new Set(again.filter((r) => r.state === "placed").map((r) => r.gmail_id));
    const touched = new Set<number>();
    const pool = new Set<string>(retry);
    const skip = new Set(seen);
    for (const pass of PASSES.filter((p) => mode === "sync" || VERIFY.includes(p.key))) {
      if (await cancelledSince(started)) {
        out.cancelled = true;
        break;
      }
      const hit = await mail.search(syncQuery(since, pass, until), SYNC.maxMessages, skip);
      for (const id of hit.ids) {
        if (!seen.has(id)) pool.add(id);
        skip.add(id);
      }
      passes.push({ key: pass.key, label: pass.label, hits: hit.ids.length, complete: !hit.more });
      if (hit.more) out.more = true;
    }
    const ids = out.cancelled ? [] : [...pool];
    found = ids.length;
    // Gmail lists newest first. Within this run, process older mail first so a receipt can precede its reply.
    ids.reverse();
    const step = useAi ? AI.concurrency : GMAIL.concurrency;
    for (let i = 0; i < ids.length; i += step) {
      if (Date.now() - started > SYNC.budgetMs) {
        out.more = true;
        break;
      }
      if (await cancelledSince(started)) {
        out.cancelled = true;
        break;
      }
      const batch = (await Promise.all(ids.slice(i, i + step).map((id) => mail.brief(id)))).filter((m) => m.receivedAt >= range.from && (!range.to || m.receivedAt < range.to));
      const mine = (m: Mail) => m.from.toLowerCase() === self;
      const read = await Promise.all(batch.map((m) => (useAi && !noise(m) && !mine(m) ? readWithAi(mail, m) : Promise.resolve<Read>({ m }))));
      for (const r of read.sort((a, b) => a.m.receivedAt - b.m.receivedAt)) {
        if (refile.has(r.m.id)) for (const e of await q<{ application_id: number }>("DELETE FROM events WHERE gmail_id = ? RETURNING application_id", [r.m.id])) touched.add(e.application_id);
        await place(r.m, out, { ...r, mine: mine(r.m) });
        out.scanned++;
      }
    }
    // An application that lost a wrongly filed email is stood again; one email made that is left with nothing is removed.
    for (const id of touched) await restand(id);
    if (touched.size) await repairRecords(self);
    await mergeDuplicates();
    await sweepExpired();
    if (!out.more && !out.cancelled && mode === "sync") {
      await setSetting("lastGoodSync", new Date(started).toISOString());
      await setSetting("syncWindowStart", window);
    }
    if (!out.more && !out.cancelled && mode === "verify") await setSetting("verifiedAt", new Date(started).toISOString());
    await finish(run?.id, out, found, passes, out.cancelled ? CANCELLED : null);
    return out;
  } catch (err) {
    await finish(run?.id, out, found, passes, err instanceof Error ? err.message : String(err));
    throw err;
  } finally {
    clearInterval(beat);
    running--;
    await releaseLock("sync", lock);
  }
}

const INTERRUPTED = "Stopped part way: Lookly was restarted, or the run was cut off. Everything read before that is saved, and the next sync carries on.";

/** Runs left without an end (the process stopped mid-read) are closed, so they are not shown as still reading. Called with the sync lock held. */
async function closeInterrupted(): Promise<void> {
  await q("UPDATE sync_runs SET finished_at = ?, error = COALESCE(error, ?) WHERE finished_at IS NULL", [new Date().toISOString(), INTERRUPTED]);
}

/**
 * What Lookly does when it starts on the Mac. With its own database nothing else can be reading the
 * mailbox, so a sync lock the last process left behind is stale and is cleared at once. With a shared
 * database the hosted app may be mid-run, so the lock is only taken the ordinary way. Holding it, no
 * run can be going on: any run with no end is closed, and the record is checked against today's rules.
 */
export async function recoverAfterRestart(ownDatabase: boolean, self: string | null): Promise<(Awaited<ReturnType<typeof repairRecords>> & { merged: number }) | null> {
  if (ownDatabase) await q("DELETE FROM settings WHERE key = 'lock:sync'");
  const lock = await claimLock("sync");
  if (!lock) return null;
  try {
    await closeInterrupted();
    const fixed = await repairRecords(self);
    // Names tidied by the repair can show two applications to be one.
    return { ...fixed, merged: await mergeDuplicates() };
  } finally {
    await releaseLock("sync", lock);
  }
}

async function finish(id: number | undefined, out: SyncResult, found: number, passes: PassReport[], error: string | null) {
  await q("UPDATE sync_runs SET finished_at = ?, scanned = ?, added = ?, updated = ?, pending = ?, more = ?, ignored = ?, failures = ?, found = ?, passes = ?, error = ? WHERE id = ?", [new Date().toISOString(), out.scanned, out.added, out.updated, out.pending, out.more ? 1 : 0, out.ignored, out.failures, found, JSON.stringify(passes), error, id ?? 0]);
}

type Read = { m: Mail; x?: Extraction; failed?: boolean };

/** Fetches the body and has the AI reader extract it. A failure is not fatal: the rules file the email and the failure is counted. */
async function readWithAi(mail: MailClient, m: Mail): Promise<Read> {
  // A refusal from Gmail is not the AI reader's failure: it stops the run, and the email is read next time
  // (it is not marked seen), instead of being filed by the rules from its subject alone.
  const full = await mail.brief(m.id, true);
  try {
    return { m: full, x: await extract(full) };
  } catch (err) {
    // A rejected key or a missing permission fails every email the same way: stop the run and say so, instead of filing the whole mailbox by the rules.
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError)
      throw new Error("Anthropic rejected ANTHROPIC_API_KEY. Check the key at platform.claude.com, then restart Lookly so it picks up the new value; or remove the variable to sync with the built-in rules.");
    // A model that does not exist fails every email the same way: stop, rather than file the whole run by the rules.
    if (err instanceof Anthropic.NotFoundError || (err instanceof Anthropic.BadRequestError && /model/i.test(err.message)))
      throw new Error(`Anthropic has no model called "${AI.model}". Set LOOKLY_AI_MODEL to a model name such as claude-haiku-5-5 (nothing else on the line), then restart Lookly.`);
    console.error(`AI reader failed on ${m.id}: ${err instanceof Error ? err.message : String(err)}`);
    return { m, failed: true };
  }
}

/**
 * Goes through the emails waiting in the inbox and files the ones that can now be filed. With the AI
 * reader on, each waiting email it has not read yet is fetched and read in full; without it, the rules
 * look again (an application added since may now match). Whatever is still unclear stays for the person.
 */
export async function resortInbox(given?: MailClient): Promise<SyncResult> {
  const lock = await claimLock("sync");
  if (!lock) throw new Error("A sync is running. Try again when it has finished.");
  const started = Date.now();
  const out: SyncResult = { scanned: 0, added: 0, updated: 0, pending: 0, ignored: 0, failures: 0, more: false };
  running++;
  stopNow = false;
  try {
    const useAi = aiEnabled() && !given;
    const mail = useAi ? await client() : (given ?? null);
    if (useAi && !mail) throw new Error("Gmail is not connected. Connect it in Settings.");
    await prunePendingInbox();
    // An email the AI reader already read and left for the person is not read again: its answer would be the same.
    const waiting = await q<InboxItem>(`SELECT * FROM inbox WHERE state = 'pending'${useAi ? " AND (ai <> 1 OR reason LIKE 'no application to %')" : ""} ORDER BY received_at`);
    const step = useAi ? AI.concurrency : 50;
    for (let i = 0; i < waiting.length; i += step) {
      if (await cancelledSince(started)) {
        out.cancelled = true;
        break;
      }
      if (Date.now() - started > SYNC.budgetMs) {
        // Stop asking for more once a whole call makes no headway (every read failed).
        out.more = out.failures < out.scanned;
        break;
      }
      const batch = waiting.slice(i, i + step).map((w): Mail => ({ id: w.gmail_id, from: w.sender, fromName: w.sender_name, subject: w.subject, snippet: w.snippet, receivedAt: Date.parse(w.received_at), threadId: w.thread_id ?? null }));
      const read = await Promise.all(batch.map((m) => (useAi && mail ? readWithAi(mail, m) : Promise.resolve<Read>({ m }))));
      for (const r of read) {
        await place(r.m, out, r);
        out.scanned++;
      }
    }
    await mergeDuplicates();
    await sweepExpired();
    return out;
  } finally {
    running--;
    await releaseLock("sync", lock);
  }
}

/** Whether a scheduled run is due: every day, or once a week unless a long first read is still unfinished. */
export async function due(): Promise<boolean> {
  if (!(await getSetting("autoSync", true))) return false;
  if ((await getSetting("syncEvery", "daily")) !== "weekly") return true;
  const last = await getSetting<string | null>("lastGoodSync", null);
  const unfinished = (await one<{ more: number }>("SELECT more FROM sync_runs WHERE mode = 'sync' ORDER BY id DESC LIMIT 1"))?.more;
  return !last || !!unfinished || Date.now() - Date.parse(last) > 6.5 * 86_400_000;
}

/** Remove previously queued messages that the current rules can confidently dismiss. */
export async function prunePendingInbox(): Promise<number> {
  return tx(async (d) => {
    const apps = await known(d);
    const pending = await d.query<InboxItem>("SELECT * FROM inbox WHERE state = 'pending'");
    let cleared = 0;
    for (const item of pending) {
      const mail: Mail = { id: item.gmail_id, from: item.sender, fromName: item.sender_name, subject: item.subject, snippet: item.snippet, receivedAt: Date.parse(item.received_at) };
      // What the AI reader kept is only dropped when it is plainly noise; the rules' other doubts do not overrule it.
      const reason = item.ai === 1 ? noise(mail) : (() => { const dec = decide(mail, apps); return dec.action === "ignore" ? dec.reason : null; })();
      if (!reason) continue;
      await d.query("UPDATE inbox SET state = 'ignored', kind = NULL, application_id = NULL, subject = '', snippet = '', evidence = NULL, reason = ? WHERE gmail_id = ? AND state = 'pending'", [reason, item.gmail_id]);
      cleared++;
    }
    // Mail that is not about an application keeps no subject or preview.
    await d.query("UPDATE inbox SET subject = '', snippet = '', evidence = NULL WHERE state = 'ignored' AND (subject <> '' OR snippet <> '')");
    return cleared;
  });
}

/** Decides one email and writes the outcome, in one transaction. With the AI reader's extraction, reconcile() decides; without, the rules do. */
export async function place(m: Mail, out: SyncResult, read: { x?: Extraction; failed?: boolean; mine?: boolean } = {}): Promise<void> {
  const x = read.x;
  if (read.failed) out.failures++;
  await tx(async (d) => {
    const apps = await known(d);
    const first: ReturnType<typeof decide> = read.mine ? { action: "ignore", reason: "sent by you" } : x ? reconcile(x, m, apps, await threadApplication(m.threadId, d), AI.sure) : decide(m, apps);
    // An employer or sender the person chose to ignore is set aside whatever the email says.
    const terms = (await d.query<{ value: string }>("SELECT value FROM settings WHERE key = 'ignoreEmployers'"))[0]?.value;
    const about = first.action === "update" ? first.app.company : first.action === "ignore" ? null : first.company;
    const skip = terms ? ignoredFor(m, x?.company ?? about, JSON.parse(terms) as string[]) : null;
    const dec: ReturnType<typeof decide> = skip ? { action: "ignore", reason: `you chose to ignore ${skip}` } : first;
    const received = new Date(m.receivedAt).toISOString();
    const base = { gmail_id: m.id, sender: m.from, sender_name: m.fromName, subject: m.subject, snippet: m.snippet, received_at: received, thread_id: m.threadId ?? null, ai: x ? 1 : read.failed ? -1 : 0, confidence: x?.confidence ?? null, evidence: x?.evidence ?? null };
    const extra = x ? extraOf(x) : {};
    if (dec.action === "ignore") {
      out.ignored++;
      return saveInbox({ ...base, kind: null, company: null, role: null, application_id: null, state: "ignored", reason: dec.reason }, d);
    }
    if (dec.action === "create") {
      // The day a receipt arrived is the day of the application. For any other email the date is known only if the email states it.
      const id = await createApplication({ company: dec.company, role: dec.role, job_id: dec.jobId, source: "email", applied_at: dec.appliedAt === undefined ? received.slice(0, 10) : dec.appliedAt }, d);
      await recordMail(id, dec.kind, m, d, extra);
      if (x) await enrich(id, x, dec.kind, d);
      out.added++;
      return saveInbox({ ...base, kind: dec.kind, company: dec.company, role: dec.role, application_id: id, state: "placed", reason: "new application" }, d);
    }
    if (dec.action === "update") {
      if (dec.rename) await d.query("UPDATE applications SET role = ? WHERE id = ? AND role = ?", [dec.rename, dec.app.id, UNNAMED]);
      await recordMail(dec.app.id, dec.kind, m, d, extra);
      if (x) await enrich(dec.app.id, x, dec.kind, d);
      out.updated++;
      return saveInbox({ ...base, kind: dec.kind, company: dec.app.company, role: dec.rename ?? dec.app.role, application_id: dec.app.id, state: "placed", reason: "matched" }, d);
    }
    out.pending++;
    await saveInbox({ ...base, kind: dec.kind, company: dec.company, role: dec.role, application_id: dec.candidates.length === 1 ? (dec.candidates[0]?.id ?? null) : null, state: "pending", reason: dec.reason }, d);
  });
}

/**
 * Puts right what earlier, looser rules filed, using today's rules on what is already on the record:
 * - the person's own mail, and notices the rules now recognise as not about a job (bank payments,
 *   shopping, social and Reddit notifications, job alerts), come off the applications they were on;
 * - a "receipt" that is really a reply in a conversation becomes what it is, a recruiter writing;
 * - roles caught with the sentence around them ("your interest in the …") and companies with a stray
 *   "at" are trimmed to the name;
 * - an application read from email that is left with no event at all is removed.
 * Statuses are recomputed for every application touched. What the person set by hand stays.
 */
export async function repairRecords(self: string | null): Promise<{ unfiled: number; relabelled: number; renamed: number; removed: number }> {
  return tx(async (d) => {
    const touched = new Set<number>();
    let unfiled = 0;
    const filed = await d.query<InboxItem & { event_id: number; app: number }>(
      "SELECT i.*, e.id AS event_id, e.application_id AS app FROM events e JOIN inbox i ON i.gmail_id = e.gmail_id WHERE e.gmail_id IS NOT NULL",
    );
    for (const f of filed) {
      const m: Mail = { id: f.gmail_id, from: f.sender, fromName: f.sender_name, subject: f.subject, snippet: f.snippet, receivedAt: Date.parse(f.received_at) };
      const why = self && f.sender.toLowerCase() === self ? "sent by you" : noise(m);
      // "No job context" judges subject and preview alone, which is too little to take a filed email back.
      if (!why || why === "no job application context") continue;
      await d.query("DELETE FROM events WHERE id = ?", [f.event_id]);
      await d.query("UPDATE inbox SET state = 'ignored', kind = NULL, company = NULL, role = NULL, application_id = NULL, subject = '', snippet = '', evidence = NULL, reason = ? WHERE gmail_id = ?", [why, f.gmail_id]);
      touched.add(f.app);
      unfiled++;
    }
    let relabelled = 0;
    for (const e of await d.query<{ id: number; application_id: number; subject: string | null; gmail_id: string }>("SELECT id, application_id, subject, gmail_id FROM events WHERE kind = 'confirmation' AND gmail_id IS NOT NULL")) {
      if (!isReply({ subject: e.subject ?? "" })) continue;
      await d.query("UPDATE events SET kind = 'recruiter' WHERE id = ?", [e.id]);
      await d.query("UPDATE inbox SET kind = 'recruiter' WHERE gmail_id = ? AND kind = 'confirmation'", [e.gmail_id]);
      touched.add(e.application_id);
      relabelled++;
    }
    let renamed = 0;
    for (const a of await d.query<{ id: number; company: string; role: string }>("SELECT id, company, role FROM applications")) {
      const role = a.role === UNNAMED ? a.role : cleanRole(a.role);
      const company = bareCompany(a.company);
      if ((role === a.role || role.length < 3) && (company === a.company || company.length < 2)) continue;
      await d.query("UPDATE applications SET role = ?, company = ? WHERE id = ?", [role.length >= 3 ? role : a.role, company.length >= 2 ? company : a.company, a.id]);
      renamed++;
    }
    let removed = 0;
    for (const id of touched) {
      const left = await d.query<{ n: number }>("SELECT COUNT(*)::int AS n FROM events WHERE application_id = ?", [id]);
      if (!left[0]?.n && (await d.query("DELETE FROM applications WHERE id = ? AND source = 'email' RETURNING id", [id])).length) removed++;
      else await restand(id, d);
    }
    return { unfiled, relabelled, renamed, removed };
  });
}

/**
 * What the reading of the mailbox amounts to, for the audit page. "complete" is only said when the
 * last run read everything in range, nothing failed, and no search pass was cut short.
 */
export async function audit() {
  const range = await scanRange();
  const counts = await q<{ state: string; ai: number; n: number }>("SELECT state, ai, COUNT(*)::int AS n FROM inbox GROUP BY state, ai");
  const sum = (f: (c: { state: string; ai: number }) => boolean) => counts.filter(f).reduce((n, c) => n + c.n, 0);
  const runs = (await q<Record<string, unknown> & { passes: string | null }>("SELECT * FROM sync_runs ORDER BY id DESC LIMIT 20")).map((r) => ({ ...r, passes: r.passes ? (JSON.parse(r.passes) as PassReport[]) : [] }));
  const lastSync = runs.find((r) => (r as { mode?: string }).mode !== "verify") as ({ error: string | null; more: number; failures: number; passes: PassReport[] } & Record<string, unknown>) | undefined;
  const lastGood = await getSetting<string | null>("lastGoodSync", null);
  const failures = sum((c) => c.ai === -1);
  const gaps: string[] = [];
  if (!lastGood) gaps.push("No run has read the whole range yet.");
  if (lastSync?.error) gaps.push(`The last run stopped with an error: ${lastSync.error}`);
  if (lastSync?.more) gaps.push("The last run ran out of time with mail still unread. Sync again to continue.");
  if (lastSync?.passes.some((p) => !p.complete)) gaps.push("A search returned more mail than one run takes. Sync again to continue.");
  if (failures) gaps.push(`The AI reader failed on ${failures} email${failures === 1 ? "" : "s"}; the rules filed them instead. A verification pass reads them again and moves any the rules filed wrongly.`);
  const apps = await one<{ n: number; mail: number }>("SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE source = 'email')::int AS mail FROM applications");
  return {
    range: { from: range.from ? new Date(range.from).toISOString() : null, to: range.to ? new Date(range.to).toISOString() : null },
    ai: aiEnabled(),
    model: aiEnabled() ? AI.model : null,
    lastGoodSync: lastGood,
    verifiedAt: await getSetting<string | null>("verifiedAt", null),
    complete: gaps.length === 0,
    gaps,
    retrieved: sum(() => true),
    relevant: sum((c) => c.state !== "ignored"),
    excluded: sum((c) => c.state === "ignored"),
    filed: sum((c) => c.state === "placed"),
    uncertain: sum((c) => c.state === "pending"),
    readByAi: sum((c) => c.ai === 1),
    failures,
    applications: apps?.n ?? 0,
    applicationsFromEmail: apps?.mail ?? 0,
    merged: Number(await getSetting("mergedCount", 0)),
    passes: PASSES.map((p) => ({ key: p.key, label: p.label, terms: p.terms.length })),
    runs,
    excludedMail: await q("SELECT gmail_id, sender, sender_name, received_at, reason, ai FROM inbox WHERE state = 'ignored' ORDER BY received_at DESC LIMIT 150"),
    failedMail: await q("SELECT gmail_id, sender, sender_name, subject, received_at, state FROM inbox WHERE ai = -1 ORDER BY received_at DESC LIMIT 50"),
  };
}

/** Puts an email Lookly had set aside back in front of the person. */
export async function restoreMail(gmailId: string): Promise<boolean> {
  const rows = await q("UPDATE inbox SET state = 'pending', reason = 'you asked to look at it again', subject = CASE WHEN subject = '' THEN '(open it in Gmail to read it)' ELSE subject END WHERE gmail_id = ? AND state = 'ignored' RETURNING gmail_id", [gmailId]);
  return rows.length > 0;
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
      if (!(await due())) return;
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
