/**
 * The record: applications, what happened to each, and the email inbox that feeds it.
 */
import { open, tx, STAGES, type Application, type Event, type EventKind, type InboxItem, type Stage, type Status } from "./db.ts";
import type { Kind, Known } from "./classify.ts";

const STAGE_OF: Partial<Record<EventKind, Stage>> = { assessment: "assessment", interview: "interview", offer: "offer" };
const rank = (s: Stage) => STAGES.indexOf(s);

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
  const said = inOrder.filter((e) => e.kind !== "confirmation" && e.kind !== "applied" && e.kind !== "note" && e.kind !== "status").at(-1);
  const status: Status = !said ? "applied" : said.kind === "rejection" ? "rejected" : said.kind === "action" ? "action" : (said.kind as Status);
  return { status, stage };
}

export function listApplications(): (Application & { last_event: string | null; events: number })[] {
  return open()
    .prepare(
      `SELECT a.*, (SELECT MAX(at) FROM events e WHERE e.application_id = a.id) AS last_event,
              (SELECT COUNT(*) FROM events e WHERE e.application_id = a.id) AS events
       FROM applications a ORDER BY COALESCE(a.updated_at, a.applied_at, a.created_at) DESC`,
    )
    .all() as (Application & { last_event: string | null; events: number })[];
}

export function getApplication(id: number): (Application & { timeline: Event[] }) | null {
  const a = open().prepare("SELECT * FROM applications WHERE id = ?").get(id) as Application | undefined;
  if (!a) return null;
  const timeline = open().prepare("SELECT * FROM events WHERE application_id = ? ORDER BY at DESC, id DESC").all(id) as Event[];
  return { ...a, timeline };
}

export function known(): Known[] {
  return open().prepare("SELECT id, company, role, job_id, applied_at FROM applications").all() as Known[];
}

export type NewApplication = Partial<Omit<Application, "id" | "created_at">> & { company: string; role: string };

export function createApplication(a: NewApplication): number {
  const r = open()
    .prepare(
      `INSERT INTO applications (company, role, job_id, location, url, source, status, stage, status_locked, applied_at, updated_at, notes, pay_hourly, jev_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(a.company.trim(), a.role.trim(), a.job_id ?? null, a.location ?? null, a.url ?? null, a.source ?? "manual", a.status ?? "applied", a.stage ?? "application", a.status_locked ?? 0, a.applied_at ?? null, a.updated_at ?? null, a.notes ?? null, a.pay_hourly ?? null, a.jev_id ?? null);
  return Number(r.lastInsertRowid);
}

const EDITABLE = ["company", "role", "job_id", "location", "url", "status", "stage", "applied_at", "notes", "pay_hourly", "starred"] as const;

/** A change the person made. Setting the status by hand locks it, so email no longer moves it. */
export function updateApplication(id: number, patch: Partial<Pick<Application, (typeof EDITABLE)[number]>>): Application | null {
  const before = open().prepare("SELECT * FROM applications WHERE id = ?").get(id) as Application | undefined;
  if (!before) return null;
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  for (const k of EDITABLE) {
    if (!(k in patch)) continue;
    sets.push(`${k} = ?`);
    values.push((patch[k] ?? null) as string | number | null);
  }
  if ("status" in patch && patch.status !== before.status) {
    sets.push("status_locked = 1");
    addEvent(id, { kind: "status", at: new Date().toISOString(), detail: `${before.status} → ${patch.status}` });
  }
  if (!sets.length) return before;
  sets.push("updated_at = ?");
  values.push(new Date().toISOString().slice(0, 10));
  open().prepare(`UPDATE applications SET ${sets.join(", ")} WHERE id = ?`).run(...values, id);
  return open().prepare("SELECT * FROM applications WHERE id = ?").get(id) as Application;
}

export function unlockStatus(id: number): void {
  open().prepare("UPDATE applications SET status_locked = 0 WHERE id = ?").run(id);
  restand(id);
}

export function deleteApplication(id: number): void {
  open().prepare("DELETE FROM applications WHERE id = ?").run(id);
}

export function addEvent(appId: number, e: { kind: EventKind; at: string; subject?: string | null; sender?: string | null; gmail_id?: string | null; detail?: string | null }): boolean {
  const r = open()
    .prepare("INSERT OR IGNORE INTO events (application_id, kind, at, subject, sender, gmail_id, detail) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(appId, e.kind, e.at, e.subject ?? null, e.sender ?? null, e.gmail_id ?? null, e.detail ?? null);
  return r.changes > 0;
}

/** Recomputes status and stage from the events, unless the person set the status by hand. */
export function restand(appId: number): void {
  const a = open().prepare("SELECT * FROM applications WHERE id = ?").get(appId) as Application | undefined;
  if (!a) return;
  const events = open().prepare("SELECT kind, at FROM events WHERE application_id = ?").all(appId) as Pick<Event, "kind" | "at">[];
  const s = standing(events);
  // The stage only ever moves forward: an import may know of a stage no email on file shows.
  const stage = rank(s.stage) > rank(a.stage) ? s.stage : a.stage;
  const last = events.filter((e) => e.kind !== "applied" && e.kind !== "confirmation" && e.kind !== "note").map((e) => e.at).sort().at(-1);
  const status = a.status_locked ? a.status : events.some((e) => e.kind !== "applied" && e.kind !== "confirmation" && e.kind !== "note" && e.kind !== "status") ? s.status : a.status;
  open().prepare("UPDATE applications SET status = ?, stage = ?, updated_at = COALESCE(?, updated_at) WHERE id = ?").run(status, stage, last?.slice(0, 10) ?? null, appId);
}

/** Puts an email's event on an application and moves its status. */
export function recordMail(appId: number, kind: Kind, mail: { id: string; subject: string; from: string; receivedAt: number }): boolean {
  const at = new Date(mail.receivedAt).toISOString();
  const added = addEvent(appId, { kind, at, subject: mail.subject, sender: mail.from, gmail_id: mail.id });
  if (kind === "confirmation") open().prepare("UPDATE applications SET applied_at = COALESCE(applied_at, ?) WHERE id = ?").run(at.slice(0, 10), appId);
  restand(appId);
  return added;
}

export function saveInbox(item: InboxItem): void {
  open()
    .prepare(
      `INSERT INTO inbox (gmail_id, sender, sender_name, subject, snippet, received_at, kind, company, role, application_id, state, reason)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(gmail_id) DO UPDATE SET kind = excluded.kind, company = excluded.company, role = excluded.role, application_id = excluded.application_id, state = excluded.state, reason = excluded.reason`,
    )
    .run(item.gmail_id, item.sender, item.sender_name, item.subject, item.snippet, item.received_at, item.kind, item.company, item.role, item.application_id, item.state, item.reason);
}

export function seenMail(): Set<string> {
  return new Set((open().prepare("SELECT gmail_id FROM inbox").all() as { gmail_id: string }[]).map((r) => r.gmail_id));
}

export function pendingInbox(): (InboxItem & { candidates: Known[] })[] {
  const items = open().prepare("SELECT * FROM inbox WHERE state = 'pending' ORDER BY received_at DESC").all() as InboxItem[];
  const all = known();
  return items.map((i) => ({ ...i, candidates: i.company ? all.filter((a) => a.company.toLowerCase() === i.company?.toLowerCase()) : [] }));
}

/**
 * The person's answer to an email the sync was unsure of: put it on an application (an existing one,
 * or a new one), or ignore it. Checked against the email as it is now, so a stale page changes nothing.
 */
export function settleInbox(gmailId: string, answer: { action: "ignore" } | { action: "place"; kind: Kind; applicationId: number } | { action: "create"; kind: Kind; company: string; role: string }): { ok: boolean; applicationId?: number; error?: string } {
  return tx(() => {
    const item = open().prepare("SELECT * FROM inbox WHERE gmail_id = ?").get(gmailId) as InboxItem | undefined;
    if (!item) return { ok: false, error: "That email is not in the inbox." };
    if (item.state !== "pending") return { ok: false, error: "That email was already settled." };
    if (answer.action === "ignore") {
      open().prepare("UPDATE inbox SET state = 'ignored', reason = 'ignored by you' WHERE gmail_id = ?").run(gmailId);
      return { ok: true };
    }
    const mail = { id: item.gmail_id, subject: item.subject, from: item.sender, receivedAt: Date.parse(item.received_at) };
    let appId: number;
    if (answer.action === "create") {
      if (!answer.company.trim() || !answer.role.trim()) return { ok: false, error: "A company and a role are needed." };
      appId = createApplication({ company: answer.company, role: answer.role, source: "email", applied_at: item.received_at.slice(0, 10) });
    } else {
      const exists = open().prepare("SELECT id FROM applications WHERE id = ?").get(answer.applicationId);
      if (!exists) return { ok: false, error: "That application no longer exists." };
      appId = answer.applicationId;
    }
    recordMail(appId, answer.kind, mail);
    open().prepare("UPDATE inbox SET state = 'placed', application_id = ?, kind = ?, reason = 'placed by you' WHERE gmail_id = ?").run(appId, answer.kind, gmailId);
    return { ok: true, applicationId: appId };
  });
}

export function stats() {
  const apps = open().prepare("SELECT status, stage, applied_at, created_at FROM applications").all() as Pick<Application, "status" | "stage" | "applied_at" | "created_at">[];
  const by = (s: Status) => apps.filter((a) => a.status === s).length;
  const reached = (s: Stage) => apps.filter((a) => rank(a.stage) >= rank(s)).length;
  const heard = apps.filter((a) => a.status !== "applied" || a.stage !== "application").length;
  const events = open().prepare("SELECT e.kind, e.at, e.subject, a.company, a.role, a.id AS application_id FROM events e JOIN applications a ON a.id = e.application_id ORDER BY e.at DESC LIMIT 12").all();
  const weekly = open()
    .prepare(
      `SELECT date(applied_at, '-6 days', 'weekday 1') AS start, COUNT(*) AS n
       FROM applications WHERE applied_at IS NOT NULL GROUP BY start ORDER BY start`,
    )
    .all() as { start: string; n: number }[];
  const pending = (open().prepare("SELECT COUNT(*) AS n FROM inbox WHERE state = 'pending'").get() as { n: number }).n;
  return {
    total: apps.length,
    active: by("applied") + by("action") + by("assessment") + by("interview"),
    byStatus: Object.fromEntries((["applied", "action", "assessment", "interview", "offer", "rejected", "closed", "withdrawn"] as Status[]).map((s) => [s, by(s)])),
    funnel: STAGES.map((s) => ({ stage: s, n: reached(s) })),
    responseRate: apps.length ? heard / apps.length : 0,
    undated: apps.filter((a) => !a.applied_at).length,
    weekly,
    recent: events,
    pendingInbox: pending,
  };
}
