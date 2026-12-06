/**
 * The record: applications, what happened to each, and the email inbox that feeds it.
 */
import { one, q, tx, STAGES, STATUSES, type Application, type Db, type Event, type EventKind, type InboxItem, type Stage, type Status } from "./db.js";
import type { Kind, Known } from "./classify.js";

const STAGE_OF: Partial<Record<EventKind, Stage>> = { assessment: "assessment", interview: "interview", offer: "offer" };
const rank = (s: Stage) => STAGES.indexOf(s);
const QUIET: EventKind[] = ["applied", "confirmation", "note", "status"];

/**
 * Where an application stands, from every event it has: the latest event that says something counts,
 * by when it happened, not by when it was read. A confirmation counts only when it is all there is.
 * The stage is the furthest one any event shows.
 */
export function standing(events: Pick<Event, "kind" | "at">[]): { status: Status; stage: Stage } {
  const inOrder = [...events].sort((a, b) => a.at.localeCompare(b.at));
  let stage: Stage = "application";
  for (const e of inOrder) {
    const s = STAGE_OF[e.kind];
    if (s && rank(s) > rank(stage)) stage = s;
  }
  const said = inOrder.filter((e) => !QUIET.includes(e.kind)).at(-1);
  const status: Status = !said ? "applied" : said.kind === "rejection" ? "rejected" : said.kind === "action" ? "action" : (said.kind as Status);
  return { status, stage };
}

export type Listed = Application & { last_event: string | null; events: number };

export async function listApplications(): Promise<Listed[]> {
  return q<Listed>(
    `SELECT a.*, (SELECT MAX(at) FROM events e WHERE e.application_id = a.id) AS last_event,
            (SELECT COUNT(*)::int FROM events e WHERE e.application_id = a.id) AS events
     FROM applications a ORDER BY COALESCE(a.updated_at, a.applied_at, a.created_at) DESC`,
  );
}

export async function getApplication(id: number): Promise<(Application & { timeline: Event[] }) | null> {
  const a = await one<Application>("SELECT * FROM applications WHERE id = ?", [id]);
  if (!a) return null;
  const timeline = await q<Event>("SELECT * FROM events WHERE application_id = ? ORDER BY at DESC, id DESC", [id]);
  return { ...a, timeline };
}

export async function known(d?: Db): Promise<Known[]> {
  const sql = "SELECT id, company, role, job_id, applied_at FROM applications";
  return d ? d.query<Known>(sql) : q<Known>(sql);
}

export type NewApplication = Partial<Omit<Application, "id" | "created_at">> & { company: string; role: string };

export async function createApplication(a: NewApplication, d?: Db): Promise<number> {
  const run = d ? d.query.bind(d) : q;
  const rows = await run<{ id: number }>(
    `INSERT INTO applications (company, role, job_id, location, url, source, status, stage, status_locked, applied_at, updated_at, notes, pay_hourly, jev_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    [a.company.trim(), a.role.trim(), a.job_id ?? null, a.location ?? null, a.url ?? null, a.source ?? "manual", a.status ?? "applied", a.stage ?? "application", a.status_locked ?? 0, a.applied_at ?? null, a.updated_at ?? null, a.notes ?? null, a.pay_hourly ?? null, a.jev_id ?? null],
  );
  return Number(rows[0]?.id);
}

const EDITABLE = ["company", "role", "job_id", "location", "url", "status", "stage", "applied_at", "notes", "pay_hourly", "starred"] as const;

/** A change the person made. Setting the status by hand locks it, so email no longer moves it. */
export async function updateApplication(id: number, patch: Partial<Pick<Application, (typeof EDITABLE)[number]>>): Promise<Application | null> {
  const before = await one<Application>("SELECT * FROM applications WHERE id = ?", [id]);
  if (!before) return null;
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  for (const k of EDITABLE) {
    if (!(k in patch)) continue;
    if (k === "status" && !STATUSES.includes(patch.status as Status)) continue;
    sets.push(`${k} = ?`);
    values.push((patch[k] ?? null) as string | number | null);
  }
  if ("status" in patch && patch.status !== before.status) {
    sets.push("status_locked = 1");
    await addEvent(id, { kind: "status", at: new Date().toISOString(), detail: `${before.status} → ${patch.status}` });
  }
  if (!sets.length) return before;
  sets.push("updated_at = ?");
  values.push(new Date().toISOString().slice(0, 10));
  return (await one<Application>(`UPDATE applications SET ${sets.join(", ")} WHERE id = ? RETURNING *`, [...values, id])) ?? null;
}

export async function unlockStatus(id: number): Promise<void> {
  await q("UPDATE applications SET status_locked = 0 WHERE id = ?", [id]);
  await restand(id);
}

export async function deleteApplication(id: number): Promise<void> {
  await q("DELETE FROM applications WHERE id = ?", [id]);
}

export async function addEvent(appId: number, e: { kind: EventKind; at: string; subject?: string | null; sender?: string | null; gmail_id?: string | null; detail?: string | null }, d?: Db): Promise<boolean> {
  const run = d ? d.query.bind(d) : q;
  const rows = await run("INSERT INTO events (application_id, kind, at, subject, sender, gmail_id, detail) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING id", [appId, e.kind, e.at, e.subject ?? null, e.sender ?? null, e.gmail_id ?? null, e.detail ?? null]);
  return rows.length > 0;
}

/** Recomputes status and stage from the events, unless the person set the status by hand. */
export async function restand(appId: number, d?: Db): Promise<void> {
  const run = d ? d.query.bind(d) : q;
  const a = (await run<Application>("SELECT * FROM applications WHERE id = ?", [appId]))[0];
  if (!a) return;
  const events = await run<Pick<Event, "kind" | "at">>("SELECT kind, at FROM events WHERE application_id = ?", [appId]);
  const s = standing(events);
  // The stage only ever moves forward: an import may know of a stage no email on file shows.
  const stage = rank(s.stage) > rank(a.stage) ? s.stage : a.stage;
  const telling = events.filter((e) => !QUIET.includes(e.kind));
  const last = telling.map((e) => e.at).sort().at(-1);
  const status = a.status_locked || !telling.length ? a.status : s.status;
  await run("UPDATE applications SET status = ?, stage = ?, updated_at = COALESCE(?, updated_at) WHERE id = ?", [status, stage, last?.slice(0, 10) ?? null, appId]);
}

/** Puts an email's event on an application and moves its status. */
export async function recordMail(appId: number, kind: Kind, mail: { id: string; subject: string; from: string; receivedAt: number }, d?: Db): Promise<boolean> {
  const run = d ? d.query.bind(d) : q;
  const at = new Date(mail.receivedAt).toISOString();
  const added = await addEvent(appId, { kind, at, subject: mail.subject, sender: mail.from, gmail_id: mail.id }, d);
  if (kind === "confirmation") await run("UPDATE applications SET applied_at = COALESCE(applied_at, ?) WHERE id = ?", [at.slice(0, 10), appId]);
  await restand(appId, d);
  return added;
}

export async function saveInbox(item: InboxItem, d?: Db): Promise<void> {
  const run = d ? d.query.bind(d) : q;
  await run(
    `INSERT INTO inbox (gmail_id, sender, sender_name, subject, snippet, received_at, kind, company, role, application_id, state, reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (gmail_id) DO UPDATE SET kind = excluded.kind, company = excluded.company, role = excluded.role, application_id = excluded.application_id, state = excluded.state, reason = excluded.reason`,
    [item.gmail_id, item.sender, item.sender_name, item.subject, item.snippet, item.received_at, item.kind, item.company, item.role, item.application_id, item.state, item.reason],
  );
}

export async function seenMail(): Promise<Set<string>> {
  return new Set((await q<{ gmail_id: string }>("SELECT gmail_id FROM inbox")).map((r) => r.gmail_id));
}

export async function pendingInbox(): Promise<(InboxItem & { candidates: Known[] })[]> {
  const items = await q<InboxItem>("SELECT * FROM inbox WHERE state = 'pending' ORDER BY received_at DESC");
  const all = await known();
  return items.map((i) => ({ ...i, candidates: i.company ? all.filter((a) => a.company.toLowerCase() === i.company?.toLowerCase()) : [] }));
}

export type Settle = { action: "ignore" } | { action: "place"; kind: Kind; applicationId: number } | { action: "create"; kind: Kind; company: string; role: string };

/**
 * The person's answer to an email the sync was unsure of: put it on an application (an existing one,
 * or a new one), or ignore it. Checked against the email as it is now, so a stale page changes nothing.
 */
export async function settleInbox(gmailId: string, answer: Settle): Promise<{ ok: boolean; applicationId?: number; error?: string }> {
  return tx(async (d) => {
    const item = (await d.query<InboxItem>("SELECT * FROM inbox WHERE gmail_id = ? FOR UPDATE", [gmailId]))[0];
    if (!item) return { ok: false, error: "That email is not in the inbox." };
    if (item.state !== "pending") return { ok: false, error: "That email was already settled." };
    if (answer.action === "ignore") {
      await d.query("UPDATE inbox SET state = 'ignored', reason = 'ignored by you' WHERE gmail_id = ?", [gmailId]);
      return { ok: true };
    }
    const mail = { id: item.gmail_id, subject: item.subject, from: item.sender, receivedAt: Date.parse(item.received_at) };
    let appId: number;
    if (answer.action === "create") {
      if (!answer.company.trim() || !answer.role.trim()) return { ok: false, error: "A company and a role are needed." };
      appId = await createApplication({ company: answer.company, role: answer.role, source: "email", applied_at: item.received_at.slice(0, 10) }, d);
    } else {
      const exists = (await d.query("SELECT id FROM applications WHERE id = ?", [answer.applicationId]))[0];
      if (!exists) return { ok: false, error: "That application no longer exists." };
      appId = answer.applicationId;
    }
    await recordMail(appId, answer.kind, mail, d);
    await d.query("UPDATE inbox SET state = 'placed', application_id = ?, kind = ?, reason = 'placed by you' WHERE gmail_id = ?", [appId, answer.kind, gmailId]);
    return { ok: true, applicationId: appId };
  });
}

export async function stats() {
  const apps = await q<Pick<Application, "status" | "stage" | "applied_at">>("SELECT status, stage, applied_at FROM applications");
  const by = (s: Status) => apps.filter((a) => a.status === s).length;
  const reached = (s: Stage) => apps.filter((a) => rank(a.stage) >= rank(s)).length;
  const heard = apps.filter((a) => a.status !== "applied" || a.stage !== "application").length;
  const recent = await q("SELECT e.kind, e.at, e.subject, a.company, a.role, a.id AS application_id FROM events e JOIN applications a ON a.id = e.application_id ORDER BY e.at DESC LIMIT 12");
  // Weeks start on Monday. applied_at is a YYYY-MM-DD text date.
  const weekly = await q<{ start: string; n: number }>(
    `SELECT to_char(date_trunc('week', applied_at::date), 'YYYY-MM-DD') AS start, COUNT(*)::int AS n
     FROM applications WHERE applied_at ~ '^\\d{4}-\\d{2}-\\d{2}' GROUP BY 1 ORDER BY 1`,
  );
  const pending = (await one<{ n: number }>("SELECT COUNT(*)::int AS n FROM inbox WHERE state = 'pending'"))?.n ?? 0;
  return {
    total: apps.length,
    active: by("applied") + by("action") + by("assessment") + by("interview"),
    byStatus: Object.fromEntries(STATUSES.map((s) => [s, by(s)])),
    funnel: STAGES.map((s) => ({ stage: s, n: reached(s) })),
    responseRate: apps.length ? heard / apps.length : 0,
    undated: apps.filter((a) => !a.applied_at).length,
    weekly,
    recent,
    pendingInbox: pending,
  };
}
