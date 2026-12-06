/**
 * The record: applications, what happened to each, and the email inbox that feeds it.
 */
import { getSetting, one, q, setSetting, tx, OPEN, STAGES, STATUSES, type Application, type Compensation, type Db, type Employment, type Event, type EventKind, type InboxItem, type Stage, type Status } from "./db.js";
import { companyKey, canonicalCompany, placeKey, roleKey, type Extraction, type Kind, type Known } from "./classify.js";
import { levelFit, projectPay, targetYear, type Projection } from "./pay.js";
import { bestOffers, headline, kept, type Keep, type Offer, type Perks } from "./living.js";

const STATUS_OF: Partial<Record<EventKind, Status>> = {
  action: "action",
  assessment: "assessment",
  assessment_done: "assessment_done",
  assessment_expired: "assessment_expired",
  interview: "interview",
  interview_scheduled: "interview_scheduled",
  interview_rescheduled: "interview_scheduled",
  interview_done: "interview_done",
  final_round: "final_round",
  offer: "offer",
  offer_accepted: "offer_accepted",
  offer_declined: "offer_declined",
  offer_expired: "offer_expired",
  rejection: "rejected",
  closed: "closed",
  withdrawal: "withdrawn",
};
const STAGE_OF: Partial<Record<EventKind, Stage>> = {
  assessment: "assessment",
  assessment_reminder: "assessment",
  assessment_done: "assessment",
  assessment_expired: "assessment",
  interview: "interview",
  interview_scheduled: "interview",
  interview_rescheduled: "interview",
  interview_done: "interview",
  final_round: "final",
  offer: "offer",
  offer_accepted: "offer",
  offer_declined: "offer",
  offer_expired: "offer",
};
const rank = (s: Stage) => STAGES.indexOf(s);
/** Events that say where the application stands. A recruiter's note counts only when nothing else has been said. */
const tells = (k: EventKind) => k in STATUS_OF;
const TELLING = Object.keys(STATUS_OF) as EventKind[];

/**
 * Where an application stands, from every event it has: the latest event that says something counts,
 * by when it happened, not by when it was read. A confirmation counts only when it is all there is.
 * The stage is the furthest one any event shows, so a rejection never erases an interview.
 */
export function standing(events: Pick<Event, "kind" | "at">[]): { status: Status; stage: Stage } {
  const inOrder = [...events].sort((a, b) => a.at.localeCompare(b.at));
  let stage: Stage = "application";
  for (const e of inOrder) {
    const s = STAGE_OF[e.kind];
    if (s && rank(s) > rank(stage)) stage = s;
  }
  // An assessment on record as completed did not expire, whatever a later notice says.
  const done = inOrder.some((e) => e.kind === "assessment_done");
  const said = inOrder.filter((e) => tells(e.kind) && !(done && e.kind === "assessment_expired")).at(-1);
  const status: Status = said ? (STATUS_OF[said.kind] ?? "applied") : inOrder.some((e) => e.kind === "recruiter") ? "recruiter" : "applied";
  return { status, stage };
}

/** Pay on file for an application. With `projected`, `amount` is the projection and `projected.from` the figure it came from. */
export type Pay = {
  amount: number;
  unit: "hour" | "year";
  currency: string;
  year: number | null;
  source_url: string | null;
  source_name: string | null;
  confidence: string;
  origin?: string | null;
  projected?: Projection | null;
  /** What it leaves after living where the job is, with perks counted. */
  keep?: Keep | null;
  /** That, less what the person's best offer of the same kind leaves: above 0 is better. Null with no offer on file, or for the offer itself. */
  vs?: number | null;
  /** Whether this figure is an offer made to the person. */
  offer?: boolean;
};
export type Listed = Application & {
  last_event: string | null;
  events: number;
  assessment_at: string | null;
  interview_at: string | null;
  /** When the invitation arrived, and the date the email itself gave for the deadline or the interview (null when it gave none). */
  assessment_invited: string | null;
  assessment_due: string | null;
  interview_invited: string | null;
  interview_on: string | null;
  offer_due: string | null;
  rejection_at: string | null;
  /** The first email that said anything beyond a receipt. */
  first_reply: string | null;
  /** The latest email on the timeline, for the source link. */
  last_gmail: string | null;
  /** Internship, full-time and so on: as stated, or read off the title when it plainly says intern or contract. */
  kind: Employment | null;
  cycle: string | null;
  /** What the employer has historically paid for this kind of role. An estimate, never this person's offer. */
  pay: Pay | null;
};

const inList = (kinds: EventKind[]) => kinds.map((k) => `'${k}'`).join(", ");

/** The employment type the title itself states, or null. Nothing is assumed about a title that does not say. */
export const typeFromRole = (role: string): Employment | null => (/\bintern(ship)?s?\b|\bco-?op\b/i.test(role) ? "internship" : /\bcontract(or)?\b|\bfreelance\b/i.test(role) ? "contract" : /\bpart[- ]time\b/i.test(role) ? "part_time" : /\bnew grad|\bfull[- ]time\b/i.test(role) ? "full_time" : null);

/** The recruiting season an application falls in: July to June, written 2026–27. */
export function cycleOf(day: string | null): string | null {
  if (!day || !/^\d{4}-\d{2}/.test(day)) return null;
  const y = Number(day.slice(0, 4));
  const start = Number(day.slice(5, 7)) >= 7 ? y : y - 1;
  return `${start}–${String(start + 1).slice(2)}`;
}

const CONF = { high: 3, medium: 2, low: 1 } as Record<string, number>;
function payFor(a: Application, kind: Employment | null, comp: Compensation[], offers: Partial<Record<Employment, Offer>>): Pay | null {
  const key = companyKey(canonicalCompany(a.company));
  const want = kind ?? "full_time";
  // An offer made to the person comes first, then anything else they entered, then the newest, then the best sourced.
  const mine = (c: Compensation) => (c.offer ? 2 : c.origin === "manual" ? 1 : 0);
  // A full-time figure for a level above a new graduate's is not this person's pay, and is passed over.
  const rows = comp.filter((c) => c.company_key === key && c.employment_type === want && !(want === "full_time" && !c.offer && levelFit(c.level, c.role, c.company) === "above")).sort((x, y) => mine(y) - mine(x) || (y.year ?? 0) - (x.year ?? 0) || (CONF[y.confidence] ?? 0) - (CONF[x.confidence] ?? 0));
  // The summer this application is for: the end of its recruiting cycle, or the coming one.
  const cycle = cycleOf(a.applied_at);
  const target = cycle ? Number(cycle.slice(0, 4)) + 1 : targetYear();
  const best = offers[want];
  const compare = (pay: Pay, location: string | null, perks: Partial<Perks>, id: number | null): Pay => {
    const keep = kept({ amount: pay.amount, unit: pay.unit }, location, perks);
    return { ...pay, keep, vs: best && best.id !== id ? Math.round((keep.amount - best.keep.amount) * 100) / 100 : null };
  };
  const c = rows[0];
  if (c) {
    const yearly = c.total ?? c.base;
    const amount = want === "full_time" ? yearly : (c.hourly ?? yearly);
    if (amount) {
      const pay: Pay = { amount, unit: want !== "full_time" && c.hourly ? "hour" : "year", currency: c.currency, year: c.year, source_url: c.source_url, source_name: c.source_name, confidence: c.confidence, origin: c.origin, offer: !!c.offer };
      return compare({ ...pay, ...(projectPay({ ...pay, origin: c.origin }, target) ?? {}) }, c.location, c, c.id);
    }
  }
  // The imported tracker carries a historical hourly figure for internships.
  if (a.pay_hourly && want === "internship") {
    const pay: Pay = { amount: a.pay_hourly, unit: "hour", currency: "USD", year: null, source_url: null, source_name: "your imported tracker", confidence: "low" };
    return compare({ ...pay, ...(projectPay(pay, target) ?? {}) }, a.location, {}, null);
  }
  return null;
}

/** Every figure on file with what it leaves after living costs, for finding the person's best offers. */
function withKeep(comp: Compensation[]) {
  return comp.map((c) => {
    const h = headline(c);
    const p = h ? projectPay({ ...h, year: c.year, confidence: c.confidence, origin: c.origin }) : null;
    return { ...c, keep: h ? kept({ amount: p?.amount ?? h.amount, unit: h.unit }, c.location, c) : null };
  });
}

export async function listApplications(): Promise<Listed[]> {
  const at = (name: string, fn: string, kinds: EventKind[], col = "COALESCE(e.occurs_at, e.at)") => `(SELECT ${fn}(${col}) FROM events e WHERE e.application_id = a.id AND e.kind IN (${inList(kinds)})) AS ${name}`;
  const rows = await q<Listed>(
    `SELECT a.*, (SELECT MAX(at) FROM events e WHERE e.application_id = a.id) AS last_event,
            (SELECT COUNT(*)::int FROM events e WHERE e.application_id = a.id) AS events,
            ${at("assessment_at", "MIN", ["assessment", "assessment_done"])},
            ${at("interview_at", "MAX", ["interview", "interview_scheduled", "interview_rescheduled", "interview_done", "final_round"])},
            ${at("assessment_invited", "MIN", ["assessment"], "e.at")},
            ${at("assessment_due", "MAX", ["assessment", "assessment_reminder"], "e.occurs_at")},
            ${at("interview_invited", "MAX", ["interview", "interview_scheduled", "interview_rescheduled", "final_round"], "e.at")},
            ${at("interview_on", "MAX", ["interview", "interview_scheduled", "interview_rescheduled", "final_round"], "e.occurs_at")},
            ${at("offer_due", "MAX", ["offer"], "e.occurs_at")},
            ${at("rejection_at", "MAX", ["rejection"], "e.at")},
            ${at("first_reply", "MIN", TELLING, "e.at")},
            (SELECT e.gmail_id FROM events e WHERE e.application_id = a.id AND e.gmail_id IS NOT NULL ORDER BY e.at DESC LIMIT 1) AS last_gmail
     FROM applications a ORDER BY lower(a.company), COALESCE(a.applied_at, a.created_at) DESC`,
  );
  const comp = await q<Compensation>("SELECT * FROM compensation");
  const offers = bestOffers(withKeep(comp));
  return rows.map((a) => {
    const kind = a.employment_type ?? typeFromRole(a.role);
    return { ...a, kind, cycle: cycleOf(a.applied_at), pay: payFor(a, kind, comp, offers) };
  });
}

export async function getApplication(id: number): Promise<(Application & { timeline: Event[] }) | null> {
  const a = await one<Application>("SELECT * FROM applications WHERE id = ?", [id]);
  if (!a) return null;
  const timeline = await q<Event>("SELECT * FROM events WHERE application_id = ? ORDER BY at DESC, id DESC", [id]);
  return { ...a, timeline };
}

export async function known(d?: Db): Promise<Known[]> {
  const sql = "SELECT id, company, role, job_id, applied_at, also_known, location FROM applications";
  return d ? d.query<Known>(sql) : q<Known>(sql);
}

export type NewApplication = Partial<Omit<Application, "id" | "created_at">> & { company: string; role: string };

export async function createApplication(a: NewApplication, d?: Db): Promise<number> {
  const run = d ? d.query.bind(d) : q;
  const rows = await run<{ id: number }>(
    `INSERT INTO applications (company, role, job_id, location, url, source, status, stage, status_locked, applied_at, updated_at, notes, pay_hourly, jev_id, employment_type, recruiter_name, recruiter_email, offer_comp)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    [a.company.trim(), a.role.trim(), a.job_id ?? null, a.location ?? null, a.url ?? null, a.source ?? "manual", a.status ?? "applied", a.stage ?? "application", a.status_locked ?? 0, a.applied_at ?? null, a.updated_at ?? null, a.notes ?? null, a.pay_hourly ?? null, a.jev_id ?? null, a.employment_type ?? null, a.recruiter_name ?? null, a.recruiter_email ?? null, a.offer_comp ?? null],
  );
  return Number(rows[0]?.id);
}

const EDITABLE = ["company", "role", "job_id", "location", "url", "status", "stage", "applied_at", "notes", "pay_hourly", "starred", "employment_type", "recruiter_name", "recruiter_email", "offer_comp"] as const;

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

/**
 * The employer or sender on the person's ignore list that an email is from or about, if any. A term
 * matches the sender's address, the sender's name, or the employer the email names.
 */
export function ignoredFor(m: { from: string; fromName: string }, company: string | null | undefined, terms: string[]): string | null {
  const hay = [m.from, m.fromName, company ?? ""].join(" \n ").toLowerCase();
  return terms.map((t) => t.trim()).find((t) => t.length >= 2 && hay.includes(t.toLowerCase())) ?? null;
}

/**
 * Takes an employer the person chose to ignore off the record: the applications email made for it
 * are removed and its mail is set aside. An application the person added, imported or sent through
 * jev is theirs and stays.
 */
export async function ignoreEmployer(term: string): Promise<{ applications: number; mail: number }> {
  const t = `%${term.trim().toLowerCase().replace(/[%_]/g, "")}%`;
  if (t.length < 4) return { applications: 0, mail: 0 };
  return tx(async (d) => {
    const gone = await d.query<{ id: number }>("DELETE FROM applications WHERE source = 'email' AND lower(company) LIKE ? RETURNING id", [t]);
    const mail = await d.query<{ gmail_id: string }>(
      "UPDATE inbox SET state = 'ignored', reason = ?, kind = NULL, company = NULL, role = NULL, application_id = NULL, subject = '', snippet = '', evidence = NULL WHERE state <> 'ignored' AND (lower(sender) LIKE ? OR lower(sender_name) LIKE ? OR lower(COALESCE(company, '')) LIKE ?) RETURNING gmail_id",
      [`you chose to ignore ${term.trim()}`, t, t, t],
    );
    return { applications: gone.length, mail: mail.length };
  });
}

export type EventExtra = Partial<Pick<Event, "thread_id" | "occurs_at" | "evidence" | "confidence" | "platform" | "round" | "detail">>;

/** Adds an event. An email is on an application's timeline once: a second attempt adds nothing. */
export async function addEvent(appId: number, e: { kind: EventKind; at: string; subject?: string | null; sender?: string | null; gmail_id?: string | null } & EventExtra, d?: Db): Promise<boolean> {
  const run = d ? d.query.bind(d) : q;
  const rows = await run(
    "INSERT INTO events (application_id, kind, at, subject, sender, gmail_id, detail, thread_id, occurs_at, evidence, confidence, platform, round) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING id",
    [appId, e.kind, e.at, e.subject ?? null, e.sender ?? null, e.gmail_id ?? null, e.detail ?? null, e.thread_id ?? null, e.occurs_at ?? null, e.evidence ?? null, e.confidence ?? null, e.platform ?? null, e.round ?? null],
  );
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
  const telling = events.filter((e) => tells(e.kind) || e.kind === "recruiter");
  const last = telling.map((e) => e.at).sort().at(-1);
  const status = a.status_locked || !telling.length ? a.status : s.status;
  await run("UPDATE applications SET status = ?, stage = ?, updated_at = COALESCE(?, updated_at) WHERE id = ?", [status, stage, last?.slice(0, 10) ?? null, appId]);
}

/**
 * Marks assessments whose stated deadline has passed with no completion on record. Only a deadline an
 * email gave counts: an invitation with no date is never assumed to have lapsed. A status the person
 * set by hand is left alone, and a completion email that turns up later still wins.
 */
export async function sweepExpired(today = new Date().toISOString().slice(0, 10)): Promise<number> {
  const due = await q<{ id: number; deadline: string }>(
    `SELECT a.id, MAX(e.occurs_at) AS deadline FROM applications a JOIN events e ON e.application_id = a.id
     WHERE a.status = 'assessment' AND a.status_locked = 0 AND e.kind IN ('assessment', 'assessment_reminder') AND e.occurs_at IS NOT NULL
     GROUP BY a.id HAVING MAX(e.occurs_at) < ?`,
    [today],
  );
  for (const a of due) {
    // Dated the day after the deadline, so it sorts after the invitation and before anything that came later.
    const at = new Date(Date.parse(`${a.deadline.slice(0, 10)}T00:00:00Z`) + 86_400_000).toISOString();
    await addEvent(a.id, { kind: "assessment_expired", at, detail: `the deadline (${a.deadline.slice(0, 10)}) passed with no completion on record` });
    await restand(a.id);
  }
  return due.length;
}

/** Puts an email's event on an application and moves its status. */
export async function recordMail(appId: number, kind: Kind, mail: { id: string; subject: string; from: string; receivedAt: number; threadId?: string | null }, d?: Db, extra: EventExtra = {}): Promise<boolean> {
  const run = d ? d.query.bind(d) : q;
  const at = new Date(mail.receivedAt).toISOString();
  const added = await addEvent(appId, { kind, at, subject: mail.subject, sender: mail.from, gmail_id: mail.id, thread_id: mail.threadId ?? null, ...extra }, d);
  if (kind === "confirmation") await run("UPDATE applications SET applied_at = COALESCE(applied_at, ?) WHERE id = ?", [at.slice(0, 10), appId]);
  await restand(appId, d);
  return added;
}

/**
 * What the AI reader found, written onto the application. Only empty fields are filled: anything the
 * person typed, or an earlier email already gave, is left as it is.
 */
export async function enrich(appId: number, x: Extraction, kind: Kind, d?: Db): Promise<void> {
  const run = d ? d.query.bind(d) : q;
  await run(
    `UPDATE applications SET job_id = COALESCE(job_id, ?), location = COALESCE(location, ?), employment_type = COALESCE(employment_type, ?),
       recruiter_name = COALESCE(recruiter_name, ?), recruiter_email = COALESCE(recruiter_email, ?), offer_comp = COALESCE(offer_comp, ?), applied_at = COALESCE(applied_at, ?)
     WHERE id = ?`,
    [x.job_id, x.location, x.employment_type, x.recruiter_name, x.recruiter_email, kind === "offer" ? x.offered_compensation : null, x.application_date, appId],
  );
}

/** The event fields an extraction carries. */
export const extraOf = (x: Extraction): EventExtra => ({ occurs_at: x.event_date, evidence: x.evidence, confidence: x.confidence, platform: x.assessment_platform, round: x.interview_round, detail: x.rejection_reason ?? x.offered_compensation ?? (x.via ? `via ${x.via}` : null) });

/** The application that already holds an email from this Gmail thread. */
export async function threadApplication(threadId: string | null | undefined, d: Db): Promise<Known | null> {
  if (!threadId) return null;
  const rows = await d.query<Known>("SELECT DISTINCT a.id, a.company, a.role, a.job_id, a.applied_at, a.also_known FROM events e JOIN applications a ON a.id = e.application_id WHERE e.thread_id = ?", [threadId]);
  return rows.length === 1 ? (rows[0] ?? null) : null;
}

const list = (json: string | null): string[] => {
  try {
    return json ? (JSON.parse(json) as string[]) : [];
  } catch {
    return [];
  }
};

/**
 * Folds a duplicate into the application it duplicates: its emails and notes move over, empty
 * fields are filled from it, and its title and job id are remembered so later mail still finds the
 * kept application.
 */
export async function mergeApplications(keepId: number, dropId: number, by: "you" | "auto" = "you"): Promise<{ ok: boolean; error?: string }> {
  if (keepId === dropId) return { ok: false, error: "Choose a different application to merge." };
  return tx(async (d) => {
    const keep = (await d.query<Application>("SELECT * FROM applications WHERE id = ? FOR UPDATE", [keepId]))[0];
    const drop = (await d.query<Application>("SELECT * FROM applications WHERE id = ? FOR UPDATE", [dropId]))[0];
    if (!keep || !drop) return { ok: false, error: "One of those applications no longer exists." };
    // An email both hold stays once.
    await d.query("DELETE FROM events WHERE application_id = ? AND gmail_id IS NOT NULL AND gmail_id IN (SELECT gmail_id FROM events WHERE application_id = ? AND gmail_id IS NOT NULL)", [dropId, keepId]);
    await d.query("UPDATE events SET application_id = ? WHERE application_id = ?", [keepId, dropId]);
    await d.query("UPDATE inbox SET application_id = ? WHERE application_id = ?", [keepId, dropId]);
    const names = [...new Set([...list(keep.also_known), ...list(drop.also_known), drop.role, ...(drop.job_id && drop.job_id !== keep.job_id ? [drop.job_id] : [])])].filter((n) => n !== keep.role);
    const fill = ["job_id", "location", "url", "applied_at", "pay_hourly", "employment_type", "recruiter_name", "recruiter_email", "offer_comp"] as const;
    const sets = fill.filter((k) => keep[k] === null && drop[k] !== null);
    const earliest = keep.applied_at && drop.applied_at && drop.applied_at < keep.applied_at ? drop.applied_at : null;
    const notes = [keep.notes, drop.notes].filter(Boolean).join("\n\n") || null;
    await d.query(`UPDATE applications SET also_known = ?, notes = ?, starred = ?${sets.map((k) => `, ${k} = ?`).join("")}${earliest ? ", applied_at = ?" : ""} WHERE id = ?`, [JSON.stringify(names), notes, Math.max(keep.starred, drop.starred), ...sets.map((k) => drop[k]), ...(earliest ? [earliest] : []), keepId]);
    await d.query("DELETE FROM applications WHERE id = ?", [dropId]);
    await addEvent(keepId, { kind: "merged", at: new Date().toISOString(), detail: `${by === "auto" ? "merged automatically (same company, title and place)" : "merged"} with ${drop.company} · ${drop.role}` }, d);
    await restand(keepId, d);
    const n = Number((await d.query<{ value: string }>("SELECT value FROM settings WHERE key = 'mergedCount'"))[0]?.value ?? 0);
    await d.query("INSERT INTO settings (key, value) VALUES ('mergedCount', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", [String(n + 1)]);
    return { ok: true };
  });
}

/**
 * Merges applications that are plainly one: the same company, the same title, the same place, the same
 * hiring cycle, and no two different requisition numbers. A place or number only one of them has does
 * not set them apart; two different ones do. The one with the most history is kept.
 */
export async function mergeDuplicates(): Promise<number> {
  const apps = await q<Application & { n: number }>("SELECT a.*, (SELECT COUNT(*)::int FROM events e WHERE e.application_id = a.id) AS n FROM applications a ORDER BY a.id");
  const groups = new Map<string, (Application & { n: number })[]>();
  for (const a of apps) {
    const key = `${companyKey(canonicalCompany(a.company))}|${roleKey(a.role)}`;
    groups.set(key, [...(groups.get(key) ?? []), a]);
  }
  const differ = (x: string | null, y: string | null) => !!x && !!y && x !== y;
  const one = (x: Application, y: Application) =>
    !differ(x.job_id?.toLowerCase() ?? null, y.job_id?.toLowerCase() ?? null) && !differ(placeKey(x.location) || null, placeKey(y.location) || null) && !differ(cycleOf(x.applied_at), cycleOf(y.applied_at));
  let merged = 0;
  for (const group of groups.values()) {
    const left = [...group].sort((x, y) => y.n - x.n || x.id - y.id);
    while (left.length > 1) {
      const keep = left.shift()!;
      for (const other of [...left]) {
        // Compared against what the kept one has taken on so far, so a chain of merges cannot join two different places.
        const now = (await q<Application>("SELECT * FROM applications WHERE id = ?", [keep.id]))[0];
        if (!now || !one(now, other)) continue;
        if ((await mergeApplications(keep.id, other.id, "auto")).ok) {
          left.splice(left.indexOf(other), 1);
          merged++;
        }
      }
    }
  }
  return merged;
}

/** Writes an email's row. Mail that is not about an application keeps its sender and the reason only: its subject and preview are not retained. */
export async function saveInbox(item: InboxItem, d?: Db): Promise<void> {
  const run = d ? d.query.bind(d) : q;
  const keep = item.state !== "ignored";
  await run(
    `INSERT INTO inbox (gmail_id, sender, sender_name, subject, snippet, received_at, kind, company, role, application_id, state, reason, thread_id, ai, confidence, evidence)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (gmail_id) DO UPDATE SET subject = excluded.subject, snippet = excluded.snippet, kind = excluded.kind, company = excluded.company, role = excluded.role, application_id = excluded.application_id,
       state = excluded.state, reason = excluded.reason, thread_id = COALESCE(excluded.thread_id, inbox.thread_id), ai = excluded.ai, confidence = excluded.confidence, evidence = excluded.evidence`,
    [item.gmail_id, item.sender, item.sender_name, keep ? item.subject : "", keep ? item.snippet : "", item.received_at, item.kind, item.company, item.role, item.application_id, item.state, item.reason, item.thread_id ?? null, item.ai ?? 0, item.confidence ?? null, keep ? (item.evidence ?? null) : null],
  );
}

export async function seenMail(): Promise<Set<string>> {
  return new Set((await q<{ gmail_id: string }>("SELECT gmail_id FROM inbox")).map((r) => r.gmail_id));
}

export async function pendingInbox(): Promise<(InboxItem & { candidates: Known[] })[]> {
  const items = await q<InboxItem>("SELECT * FROM inbox WHERE state = 'pending' ORDER BY received_at DESC");
  const all = await known();
  return items.map((i) => ({ ...i, candidates: i.company ? all.filter((a) => companyKey(canonicalCompany(a.company)) === companyKey(canonicalCompany(i.company ?? ""))) : [] }));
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
      await d.query("UPDATE inbox SET state = 'ignored', reason = 'ignored by you', subject = '', snippet = '', evidence = NULL WHERE gmail_id = ?", [gmailId]);
      return { ok: true };
    }
    const mail = { id: item.gmail_id, subject: item.subject, from: item.sender, receivedAt: Date.parse(item.received_at), threadId: item.thread_id ?? null };
    let appId: number;
    if (answer.action === "create") {
      if (!answer.company.trim() || !answer.role.trim()) return { ok: false, error: "A company and a role are needed." };
      appId = await createApplication({ company: answer.company, role: answer.role, source: "email", applied_at: item.received_at.slice(0, 10) }, d);
    } else {
      const exists = (await d.query("SELECT id FROM applications WHERE id = ?", [answer.applicationId]))[0];
      if (!exists) return { ok: false, error: "That application no longer exists." };
      appId = answer.applicationId;
    }
    await recordMail(appId, answer.kind, mail, d, { evidence: item.evidence ?? null, confidence: item.confidence ?? null });
    await d.query("UPDATE inbox SET state = 'placed', application_id = ?, kind = ?, reason = 'placed by you' WHERE gmail_id = ?", [appId, answer.kind, gmailId]);
    return { ok: true, applicationId: appId };
  });
}

export type Filter = { from?: string | null; to?: string | null; company?: string | null; type?: string | null; cycle?: string | null };

const mondayOf = (day: string) => {
  const d = new Date(`${day.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
};
const isDay = (s: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}/.test(s);

/**
 * Every figure on the dashboard. Each counts applications, never emails: an application with five
 * interview emails reached the interview stage once.
 */
export async function stats(f: Filter = {}) {
  const all = await listApplications();
  const apps = all.filter(
    (a) =>
      (!f.from || (isDay(a.applied_at) && a.applied_at >= f.from)) &&
      (!f.to || (isDay(a.applied_at) && a.applied_at.slice(0, 10) <= f.to)) &&
      (!f.company || companyKey(a.company) === companyKey(f.company)) &&
      (!f.type || (a.kind ?? "unknown") === f.type) &&
      (!f.cycle || a.cycle === f.cycle),
  );
  const ids = new Set(apps.map((a) => a.id));
  const events = (await q<{ application_id: number; kind: EventKind }>("SELECT DISTINCT application_id, kind FROM events")).filter((e) => ids.has(e.application_id));
  const withEvent = (...kinds: EventKind[]) => new Set(events.filter((e) => kinds.includes(e.kind)).map((e) => e.application_id));
  const by = (s: Status) => apps.filter((a) => a.status === s).length;
  const reached = (s: Stage) => apps.filter((a) => rank(a.stage) >= rank(s)).length;
  const heard = apps.filter((a) => a.status !== "applied" || a.stage !== "application").length;
  const total = apps.length;
  const rate = (n: number, of: number) => (of ? n / of : 0);

  const assessDone = withEvent("assessment_done");
  for (const a of apps) if (a.status === "assessment_done") assessDone.add(a.id);
  const interviewsDone = withEvent("interview_done");
  for (const a of apps) if (a.status === "interview_done") interviewsDone.add(a.id);
  const interviewed = reached("interview");
  const offers = reached("offer");
  const rejectedAfterInterview = apps.filter((a) => a.status === "rejected" && rank(a.stage) >= rank("interview")).length;
  const waits = apps.filter((a) => isDay(a.applied_at) && a.first_reply).map((a) => (Date.parse(a.first_reply!) - Date.parse(`${a.applied_at!.slice(0, 10)}T00:00:00Z`)) / 86_400_000).filter((n) => n >= 0);

  const weeks = new Map<string, number>();
  const months = new Map<string, { applied: number; rejected: number }>();
  const month = (k: string) => months.get(k) ?? months.set(k, { applied: 0, rejected: 0 }).get(k)!;
  for (const a of apps) {
    if (isDay(a.applied_at)) {
      weeks.set(mondayOf(a.applied_at), (weeks.get(mondayOf(a.applied_at)) ?? 0) + 1);
      month(a.applied_at.slice(0, 7)).applied++;
    }
    if (a.rejection_at) month(a.rejection_at.slice(0, 7)).rejected++;
  }
  const tally = (key: (a: Listed) => string) => {
    const m = new Map<string, number>();
    for (const a of apps) m.set(key(a), (m.get(key(a)) ?? 0) + 1);
    return [...m].map(([name, n]) => ({ name, n })).sort((x, y) => y.n - x.n || x.name.localeCompare(y.name));
  };
  // One row per company, and hourly internship pay is never ranked against annual full-time pay.
  const topPay = (type: Employment, unit: "hour" | "year") => {
    const best = new Map<string, Listed>();
    for (const a of apps) if ((a.kind ?? "full_time") === type && a.pay?.unit === unit && (best.get(companyKey(a.company))?.pay?.amount ?? 0) < a.pay.amount) best.set(companyKey(a.company), a);
    return [...best.values()].sort((x, y) => y.pay!.amount - x.pay!.amount).slice(0, 10).map((a) => ({ company: a.company, role: a.role, ...a.pay! }));
  };
  const recent = (await q<{ kind: string; at: string; subject: string | null; company: string; role: string; application_id: number }>("SELECT e.kind, e.at, e.subject, a.company, a.role, a.id AS application_id FROM events e JOIN applications a ON a.id = e.application_id ORDER BY e.at DESC LIMIT 200")).filter((e) => ids.has(e.application_id)).slice(0, 12);
  const pending = (await one<{ n: number }>("SELECT COUNT(*)::int AS n FROM inbox WHERE state = 'pending'"))?.n ?? 0;
  const uniq = (xs: (string | null)[]) => [...new Set(xs.filter((x): x is string => !!x))].sort();
  return {
    total,
    active: apps.filter((a) => OPEN.includes(a.status)).length,
    companies: new Set(apps.map((a) => companyKey(a.company))).size,
    byStatus: Object.fromEntries(STATUSES.map((s) => [s, by(s)])),
    funnel: STAGES.map((s) => ({ stage: s, n: reached(s) })),
    responseRate: rate(heard, total),
    undated: apps.filter((a) => !a.applied_at).length,
    metrics: {
      assessmentInvites: reached("assessment") - apps.filter((a) => rank(a.stage) > rank("assessment") && !withEvent("assessment", "assessment_reminder", "assessment_done").has(a.id)).length,
      assessmentsDone: assessDone.size,
      interviewInvites: interviewed,
      interviewsDone: interviewsDone.size,
      finalRounds: reached("final") - apps.filter((a) => a.stage === "offer" && !withEvent("final_round").has(a.id)).length,
      rejections: by("rejected"),
      offers,
      outstanding: apps.filter((a) => OPEN.includes(a.status) && a.status !== "offer").length,
      quiet: apps.filter((a) => a.status === "applied" && isDay(a.applied_at) && Date.now() - Date.parse(a.applied_at) > 45 * 86_400_000).length,
      assessmentRate: rate(reached("assessment"), total),
      interviewRate: rate(interviewed, total),
      offerRate: rate(offers, total),
      postInterviewRejectionRate: rate(rejectedAfterInterview, interviewed),
      interviewToOffer: rate(offers, interviewed),
      avgResponseDays: waits.length ? waits.reduce((x, y) => x + y, 0) / waits.length : null,
    },
    weekly: [...weeks].map(([start, n]) => ({ start, n })).sort((x, y) => x.start.localeCompare(y.start)),
    monthly: [...months].map(([m, v]) => ({ month: m, ...v })).sort((x, y) => x.month.localeCompare(y.month)),
    byCompany: tally((a) => a.company).slice(0, 12),
    byType: tally((a) => a.kind ?? "unknown"),
    topPay: { internship: topPay("internship", "hour"), full_time: topPay("full_time", "year"), contract: topPay("contract", "hour") },
    recent,
    pendingInbox: pending,
    options: { companies: uniq(all.map((a) => a.company)), cycles: uniq(all.map((a) => a.cycle)).reverse(), types: uniq(all.map((a) => a.kind ?? "unknown")) },
  };
}

/* ── news ──────────────────────────────────────────────────── */

const NEWS: EventKind[] = ["interview", "interview_scheduled", "interview_rescheduled", "final_round", "assessment", "rejection", "offer"];

/** Invitations, rejections and offers that email brought in since the person last looked. */
export async function news() {
  if (!(await getSetting("notify", true))) return [];
  const seen = await getSetting("newsSeen", 0);
  return q<{ id: number; kind: EventKind; at: string; company: string; role: string; application_id: number }>(
    `SELECT e.id, e.kind, e.at, a.company, a.role, a.id AS application_id FROM events e JOIN applications a ON a.id = e.application_id
     WHERE e.id > ? AND e.gmail_id IS NOT NULL AND e.kind IN (${inList(NEWS)}) ORDER BY e.at DESC LIMIT 12`,
    [seen],
  );
}
export async function newsSeen(): Promise<void> {
  await setSetting("newsSeen", (await one<{ n: number }>("SELECT COALESCE(MAX(id), 0)::int AS n FROM events"))?.n ?? 0);
}

/* ── the person's data ─────────────────────────────────────── */

/** Everything Lookly holds, for the person to keep. Tokens are not part of it. */
export async function exportData() {
  return {
    exported_at: new Date().toISOString(),
    applications: await q("SELECT * FROM applications ORDER BY id"),
    events: await q("SELECT * FROM events ORDER BY id"),
    inbox: await q("SELECT * FROM inbox ORDER BY received_at"),
    compensation: await q("SELECT * FROM compensation ORDER BY id"),
    sync_runs: await q("SELECT * FROM sync_runs ORDER BY id"),
  };
}

/**
 * "email": everything that came from Gmail goes (the inbox, email events, applications that only
 * email made), and the next sync starts over. "all": every row Lookly holds.
 */
export async function deleteData(what: "email" | "all"): Promise<void> {
  await tx(async (d) => {
    if (what === "all") {
      for (const t of ["events", "inbox", "applications", "compensation", "sync_runs", "oauth_states"]) await d.query(`DELETE FROM ${t}`);
      await d.query("DELETE FROM settings WHERE key NOT LIKE 'lock:%'");
      return;
    }
    await d.query("DELETE FROM inbox");
    await d.query("DELETE FROM sync_runs");
    await d.query("DELETE FROM events WHERE gmail_id IS NOT NULL");
    await d.query("DELETE FROM applications WHERE source = 'email' AND NOT EXISTS (SELECT 1 FROM events e WHERE e.application_id = applications.id AND e.kind IN ('note', 'status'))");
    await d.query("DELETE FROM settings WHERE key IN ('lastGoodSync', 'syncWindowStart', 'newsSeen', 'mergedCount', 'verifiedAt')");
    for (const a of await d.query<{ id: number }>("SELECT id FROM applications")) await restand(a.id, d);
  });
}
