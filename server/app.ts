/**
 * Lookly's request handler, shared by the local server (server/index.ts) and Vercel (api/index.ts).
 *
 * Local:  listens on localhost; every request's Host must be a local one (against DNS rebinding),
 *         every change must come from Lookly's own page (Origin), and must be JSON.
 * Hosted: every /api request needs the owner's session, except the cron route, which needs
 *         CRON_SECRET. Every change must come from the app's own origin, and must be JSON.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { AI, AUTH, HOSTED, SERVER, SYNC, publicOrigin } from "./config.js";
import { EMPLOYMENT, getSetting, one, q, setSetting, STAGES, STATUSES, type Application, type Compensation } from "./db.js";
import { aiEnabled, readOffer, research } from "./ai.js";
import { canonicalCompany, companyKey, KINDS } from "./classify.js";
import { STAGE_LABEL, STATUS_LABEL, toSheets, toXlsx, workbook } from "./export.js";
import * as gmail from "./gmail.js";
import { clearCookie, isCron, sessionCookie, sessionOf } from "./auth.js";
import { importRows, readCsv, readXlsx } from "./importer.js";
import * as jev from "./jev.js";
import { audit, cancelSync, due, isSyncing, lastRuns, resortInbox, restoreMail, scanRange, sync } from "./sync.js";
import { addEvent, createApplication, deleteApplication, deleteData, exportData, getApplication, listApplications, mergeApplications, news, newsSeen, pendingInbox, settleInbox, stats, unlockStatus, updateApplication, ignoreEmployer } from "./tracker.js";
import { levelFit, projectPay, targetYear } from "./pay.js";
import { bestOffers, headline, kept } from "./living.js";

const PORT = SERVER.port;
const LOCAL_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`, "127.0.0.1:5173", "localhost:5173"]);
const LOCAL_ORIGINS = new Set([...LOCAL_HOSTS].map((h) => `http://${h}`));

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

type Ctx = { req: IncomingMessage; params: Record<string, string>; body: unknown; url: URL; origin: string };
type Handler = (c: Ctx) => Promise<unknown> | unknown;
const routes: { method: string; pattern: RegExp; keys: string[]; fn: Handler; open?: boolean }[] = [];
function route(method: string, p: string, fn: Handler, open = false) {
  const keys: string[] = [];
  const pattern = new RegExp(`^${p.replace(/:(\w+)/g, (_, k: string) => (keys.push(k), "([^/]+)"))}$`);
  routes.push({ method, pattern, keys, fn, open });
}

const idOf = (p: Record<string, string>) => {
  const n = Number(p.id);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, "Not an id.");
  return n;
};
const localOnly = () => {
  if (HOSTED) throw new HttpError(404, "Auto-apply runs on your Mac. Open Lookly locally (npm run dev) to use it.");
};
const redirectUri = (c: Ctx) => `${publicOrigin(c.req.headers.host, String(c.req.headers["x-forwarded-proto"] ?? "https"))}/oauth/callback`;

/* ── state ─────────────────────────────────────────────────── */

route("GET", "/api/state", async () => {
  const settings = {
    syncTime: await getSetting("syncTime", SYNC.defaultTime as string),
    autoSync: await getSetting("autoSync", true),
    syncEvery: await getSetting<"daily" | "weekly">("syncEvery", "daily"),
    notify: await getSetting("notify", true),
    scanFrom: await getSetting<string | null>("scanFrom", null),
    scanTo: await getSetting<string | null>("scanTo", null),
    lastGoodSync: await getSetting<string | null>("lastGoodSync", null),
    ignoreEmployers: await getSetting<string[]>("ignoreEmployers", []),
    pinned: await getSetting<Record<string, string>>("pinned", {}),
  };
  const range = await scanRange();
  if (!HOSTED) await jev.loadJevPath();
  return {
    mode: HOSTED ? "hosted" : "local",
    owner: HOSTED ? AUTH.ownerEmail : null,
    gmail: await gmail.connection(),
    sheets: await gmail.connection("sheets"),
    hasClient: gmail.hasClient(),
    ai: { enabled: aiEnabled(), model: aiEnabled() ? AI.model : null },
    range: { from: range.from ? new Date(range.from).toISOString() : null, to: range.to ? new Date(range.to).toISOString() : null },
    news: await news(),
    syncing: await isSyncing(),
    settings,
    runs: await lastRuns(8),
    jev: HOSTED ? null : jev.jevState(),
    pendingInbox: (await pendingInbox()).length,
  };
});

route("GET", "/api/stats", ({ url }) => {
  const p = (k: string) => url.searchParams.get(k) || null;
  const d = (k: string) => (/^\d{4}-\d{2}-\d{2}$/.test(p(k) ?? "") ? p(k) : null);
  return stats({ from: d("from"), to: d("to"), company: p("company"), type: p("type"), cycle: p("cycle") });
});
route("POST", "/api/news/seen", async () => {
  await newsSeen();
  return { ok: true };
});

/* ── applications ─────────────────────────────────────────── */

const AppPatch = z
  .object({
    company: z.string().min(1).max(120),
    role: z.string().min(1).max(200),
    job_id: z.string().max(60).nullable(),
    location: z.string().max(120).nullable(),
    url: z.string().max(1000).nullable(),
    status: z.enum(STATUSES),
    stage: z.enum(STAGES),
    applied_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    notes: z.string().max(10_000).nullable(),
    pay_hourly: z.number().min(0).max(1000).nullable(),
    starred: z.number().int().min(0).max(1),
    employment_type: z.enum(EMPLOYMENT).nullable(),
    recruiter_name: z.string().max(120).nullable(),
    recruiter_email: z.string().max(200).nullable(),
    offer_comp: z.string().max(200).nullable(),
  })
  .partial();

route("GET", "/api/applications", () => listApplications());
route("POST", "/api/applications", async ({ body }) => {
  const a = AppPatch.required({ company: true, role: true }).parse(body) as Partial<Application> & { company: string; role: string };
  const day = a.applied_at ?? new Date().toISOString().slice(0, 10);
  const id = await createApplication({ ...a, source: "manual", status: a.status ?? "applied", stage: a.stage ?? "application", status_locked: a.status && a.status !== "applied" ? 1 : 0, applied_at: day });
  await addEvent(id, { kind: "applied", at: day, detail: "added by you" });
  return getApplication(id);
});
route("GET", "/api/applications/:id", async ({ params }) => (await getApplication(idOf(params))) ?? Promise.reject(new HttpError(404, "No such application.")));
route("PATCH", "/api/applications/:id", async ({ params, body }) => {
  const out = await updateApplication(idOf(params), AppPatch.parse(body) as Partial<Application>);
  if (!out) throw new HttpError(404, "No such application.");
  return getApplication(idOf(params));
});
route("POST", "/api/applications/:id/unlock", async ({ params }) => {
  await unlockStatus(idOf(params));
  return getApplication(idOf(params));
});
route("POST", "/api/applications/:id/note", async ({ params, body }) => {
  const { text } = z.object({ text: z.string().min(1).max(2000) }).parse(body);
  await addEvent(idOf(params), { kind: "note", at: new Date().toISOString(), detail: text });
  return getApplication(idOf(params));
});
route("POST", "/api/applications/:id/merge", async ({ params, body }) => {
  const { from } = z.object({ from: z.number().int().positive() }).parse(body);
  const out = await mergeApplications(idOf(params), from);
  if (!out.ok) throw new HttpError(409, out.error ?? "Not merged.");
  return getApplication(idOf(params));
});
route("DELETE", "/api/applications/:id", async ({ params }) => {
  await deleteApplication(idOf(params));
  return { ok: true };
});

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  // A cell that starts like a formula is kept as text in a spreadsheet.
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
route("GET", "/api/export.csv", async () => {
  const rows = await listApplications();
  const cols = ["company", "role", "status", "stage", "kind", "applied_at", "updated_at", "job_id", "location", "url", "source", "recruiter_name", "recruiter_email", "offer_comp", "notes"] as const;
  return { __raw: [cols.join(","), ...rows.map((r) => cols.map((c) => csvCell(c === "status" ? STATUS_LABEL[r.status] : c === "stage" ? STAGE_LABEL[r.stage] : r[c])).join(","))].join("\n"), type: "text/csv; charset=utf-8" };
});

/**
 * The nine-tab workbook, as an .xlsx (sent back as base64 for the page to save) or as a Google Sheet.
 * When the Sheet cannot be made, the answer still carries the .xlsx, with the reason.
 */
route("POST", "/api/export", async ({ body }) => {
  const { format, ids } = z.object({ format: z.enum(["xlsx", "sheets"]), ids: z.array(z.number().int()).max(20_000).optional() }).parse(body);
  const book = await workbook(ids);
  const name = `Lookly applications ${new Date().toISOString().slice(0, 10)}`;
  const file = () => ({ name: `${name}.xlsx`, data: Buffer.from(toXlsx(book)).toString("base64") });
  if (format === "xlsx") return { file: file() };
  try {
    return { sheet: await toSheets(book, name) };
  } catch (err) {
    return { file: file(), sheetError: err instanceof Error ? err.message : String(err) };
  }
});

/* ── pay ──────────────────────────────────────────────────── */

const Pay = z.object({
  company: z.string().min(1).max(120),
  role: z.string().max(200).nullable().default(null),
  level: z.string().max(60).nullable().default(null),
  employment_type: z.enum(EMPLOYMENT),
  hourly: z.number().positive().max(10_000).nullable().default(null),
  base: z.number().positive().max(100_000_000).nullable().default(null),
  stock: z.number().positive().max(100_000_000).nullable().default(null),
  bonus: z.number().positive().max(100_000_000).nullable().default(null),
  total: z.number().positive().max(100_000_000).nullable().default(null),
  currency: z.string().regex(/^[A-Z]{3}$/).default("USD"),
  location: z.string().max(120).nullable().default(null),
  year: z.number().int().min(2000).max(2100).nullable().default(null),
  source_url: z.string().max(1000).regex(/^https?:\/\//i, "A source link starts with http:// or https://").nullable().default(null),
  source_name: z.string().max(120).nullable().default(null),
  confidence: z.enum(["high", "medium", "low"]).default("medium"),
  note: z.string().max(500).nullable().default(null),
  offer: z.boolean().default(false),
  housing: z.enum(["provided", "stipend", "home", "none"]).nullable().default(null),
  housing_value: z.number().positive().max(100_000).nullable().default(null),
  signing: z.number().positive().max(1_000_000).nullable().default(null),
  perks: z.string().max(200).nullable().default(null),
});
async function savePay(p: z.infer<typeof Pay>, origin: Compensation["origin"]): Promise<Compensation> {
  if (p.hourly === null && p.base === null && p.total === null) throw new HttpError(400, "Give an hourly figure, a base salary or a total.");
  if (p.housing === "stipend" && !p.housing_value) throw new HttpError(400, "Give the housing stipend for the whole summer, or choose another kind of housing.");
  const company = canonicalCompany(p.company);
  return (await one<Compensation>(
    `INSERT INTO compensation (company, company_key, role, level, employment_type, hourly, base, stock, bonus, total, currency, location, year, source_url, source_name, retrieved_at, confidence, origin, note, offer, housing, housing_value, signing, perks)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
    [company, companyKey(company), p.role, p.level, p.employment_type, p.hourly, p.base, p.stock, p.bonus, p.total, p.currency, p.location, p.year, p.source_url, p.source_name, new Date().toISOString(), p.confidence, origin, p.note, p.offer ? 1 : 0, p.housing, p.housing === "stipend" ? p.housing_value : null, p.signing, p.perks],
  ))!;
}
route("GET", "/api/compensation", async () => {
  const apps = await listApplications();
  // Each company and kind of role applied to, once, with whether a figure is on file.
  const seen = new Map<string, { company: string; role: string; type: string; has: boolean; n: number }>();
  for (const a of apps) {
    const type = a.kind ?? "full_time";
    const k = `${companyKey(canonicalCompany(a.company))}|${type}`;
    const row = seen.get(k) ?? { company: canonicalCompany(a.company), role: a.role, type, has: false, n: 0 };
    row.has ||= !!a.pay && a.pay.source_name !== "your imported tracker";
    row.n++;
    seen.set(k, row);
  }
  // Each figure with its projection (when it is old, undated or thinly sourced), what it leaves after
  // living where the job is, and how that compares with the best offer the person holds of the same kind.
  const rows = (await q<Compensation>("SELECT * FROM compensation ORDER BY lower(company), year DESC NULLS LAST")).map((c) => {
    const h = headline(c);
    const p = h ? projectPay({ ...h, year: c.year, confidence: c.confidence, origin: c.origin }) : null;
    const keep = h ? kept({ amount: p?.amount ?? h.amount, unit: h.unit }, c.location, c) : null;
    // Full-time figures are for a new graduate's level; one for a higher level is shown but not compared.
    const fit = c.employment_type === "full_time" && !c.offer ? levelFit(c.level, c.role, c.company) : null;
    return { ...c, projected: p ? { amount: p.amount, ...p.projected } : null, keep, fit };
  });
  const offers = bestOffers(rows);
  const compared = rows.map((c) => {
    const o = offers[c.employment_type];
    return { ...c, vs: o && c.keep && o.id !== c.id && c.fit !== "above" ? Math.round((c.keep.amount - o.keep.amount) * 100) / 100 : null };
  });
  return { rows: compared, offers, applied: [...seen.values()].sort((x, y) => x.company.localeCompare(y.company)), ai: aiEnabled(), target: targetYear() };
});
// Marks a figure as an offer made to the person, or not.
route("PATCH", "/api/compensation/:id", async ({ params, body }) => {
  const { offer } = z.object({ offer: z.boolean() }).parse(body);
  const row = await one<Compensation>("UPDATE compensation SET offer = ? WHERE id = ? RETURNING *", [offer ? 1 : 0, idOf(params)]);
  if (!row) throw new HttpError(404, "No such figure.");
  return row;
});
route("POST", "/api/compensation", async ({ body }) => savePay(Pay.parse(body), "manual"));
// Changes a figure the person entered, such as one of their offers.
route("PUT", "/api/compensation/:id", async ({ params, body }) => {
  const p = Pay.parse(body);
  if (p.hourly === null && p.base === null && p.total === null) throw new HttpError(400, "Give an hourly figure, a base salary or a total.");
  const company = canonicalCompany(p.company);
  const row = await one<Compensation>(
    `UPDATE compensation SET company = ?, company_key = ?, role = ?, level = ?, employment_type = ?, hourly = ?, base = ?, stock = ?, bonus = ?, total = ?, location = ?, year = ?, source_name = ?, confidence = ?, note = ?, offer = ?, housing = ?, housing_value = ?, signing = ?, perks = ?
     WHERE id = ? AND origin = 'manual' RETURNING *`,
    [company, companyKey(company), p.role, p.level, p.employment_type, p.hourly, p.base, p.stock, p.bonus, p.total, p.location, p.year, p.source_name, p.confidence, p.note, p.offer ? 1 : 0, p.housing, p.housing === "stipend" ? p.housing_value : null, p.signing, p.perks, idOf(params)],
  );
  if (!row) throw new HttpError(404, "Only a figure you entered can be changed.");
  return row;
});
// Reads an uploaded offer letter into the fields of an offer, for the person to check. The file is not kept.
route("POST", "/api/offers/read", async ({ body }) => {
  if (!aiEnabled()) throw new HttpError(400, "Reading a letter needs the AI reader. Set ANTHROPIC_API_KEY, or fill the offer in by hand.");
  const { name, data } = z.object({ name: z.string().max(200), data: z.string().max(5_500_000) }).parse(body);
  if (!/\.(pdf|png|jpe?g|webp|txt|eml|html?|md)$/i.test(name)) throw new HttpError(400, "Upload a PDF, an image, or a text or email file.");
  try {
    const read = await readOffer(name, Buffer.from(data, "base64"));
    if (!read) throw new HttpError(422, "That does not read as an offer letter. Fill the offer in by hand.");
    return read;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(502, `The letter could not be read: ${e instanceof Error ? e.message : String(e)}`);
  }
});

/* ── compare ──────────────────────────────────────────────── */

// An offer that might be made: kept with the comparison, never mixed into the pay on file.
const Choice = z.object({
  id: z.string().min(1).max(40),
  kind: z.enum(["internship", "full_time"]),
  company: z.string().min(1).max(120),
  role: z.string().max(200).nullable().default(null),
  amount: z.number().positive().max(10_000_000),
  location: z.string().max(120).nullable().default(null),
  housing: z.enum(["provided", "stipend", "home", "none"]).nullable().default(null),
  housing_value: z.number().positive().max(100_000).nullable().default(null),
  signing: z.number().positive().max(1_000_000).nullable().default(null),
  perks: z.string().max(200).nullable().default(null),
});
// Where the person is headed: what the level for full-time roles is judged on.
const Path = z.object({
  job: z.string().max(120).nullable().default(null),
  jobUntil: z.string().max(40).nullable().default(null),
  graduation: z.string().max(40).nullable().default(null),
});
const Compare = z.object({ hypotheticals: z.array(Choice).max(40), path: Path });
type Kind = "internship" | "full_time";

async function comparison() {
  const saved = Compare.safeParse(await getSetting<unknown>("compare", null));
  const { hypotheticals, path } = saved.success ? saved.data : { hypotheticals: [], path: Path.parse({}) };
  const comp = await q<Compensation>("SELECT * FROM compensation");
  const kinds: Kind[] = ["internship", "full_time"];
  const items = [
    ...comp.flatMap((c) => {
      const h = headline(c);
      if (!c.offer || !h || !kinds.includes(c.employment_type as Kind)) return [];
      return [{ id: `o${c.id}`, source: "offer" as const, kind: c.employment_type as Kind, company: c.company, role: c.role, amount: h.amount, unit: h.unit, location: c.location, housing: c.housing, housing_value: c.housing_value, signing: c.signing, perks: c.perks, keep: kept(h, c.location, c) }];
    }),
    ...hypotheticals.map((x) => {
      const unit = x.kind === "full_time" ? ("year" as const) : ("hour" as const);
      return { ...x, source: "hypothetical" as const, unit, keep: kept({ amount: x.amount, unit }, x.location, x) };
    }),
  ];
  // What everything is measured against: the best real offer of each kind.
  const best: Partial<Record<Kind, string>> = {};
  for (const k of kinds) {
    const top = items.filter((i) => i.kind === k && i.source === "offer").sort((a, b) => b.keep.amount - a.keep.amount)[0];
    if (top) best[k] = top.id;
  }
  const withVs = items.map((i) => {
    const b = items.find((x) => x.id === best[i.kind]);
    return { ...i, vs: b && b.id !== i.id ? Math.round((i.keep.amount - b.keep.amount) * 100) / 100 : null };
  });
  // Figures on file to start a hypothetical from: full-time ones only at a new graduate's level.
  const figures = comp.flatMap((c) => {
    const h = headline(c);
    if (c.offer || !h || !kinds.includes(c.employment_type as Kind)) return [];
    if (c.employment_type === "full_time" && levelFit(c.level, c.role, c.company) === "above") return [];
    const p = projectPay({ ...h, year: c.year, confidence: c.confidence, origin: c.origin });
    return [{ id: c.id, kind: c.employment_type as Kind, company: c.company, role: c.role, level: c.level, amount: p?.amount ?? h.amount, location: c.location, housing: c.housing, housing_value: c.housing_value, signing: c.signing, perks: c.perks }];
  });
  return { items: withVs, best, path, hypotheticals, figures: figures.sort((a, b) => a.company.localeCompare(b.company)), summer: targetYear() };
}
route("GET", "/api/compare", comparison);
route("PUT", "/api/compare", async ({ body }) => {
  await setSetting("compare", Compare.parse(body));
  return comparison();
});
route("DELETE", "/api/compensation/:id", async ({ params }) => {
  await q("DELETE FROM compensation WHERE id = ?", [idOf(params)]);
  return { ok: true };
});
route("POST", "/api/compensation/research", async ({ body }) => {
  if (!aiEnabled()) throw new HttpError(400, "Pay research needs the AI reader. Set ANTHROPIC_API_KEY.");
  const { company, role, type } = z.object({ company: z.string().min(1).max(120), role: z.string().max(200).nullable().default(null), type: z.enum(EMPLOYMENT) }).parse(body);
  let found;
  try {
    found = await research(company, role, type);
  } catch (err) {
    throw new HttpError(502, `The research did not finish: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!found) return { found: false };
  const parsed = Pay.safeParse({ ...found, company, employment_type: type, role: found.role ?? role, note: found.note ? found.note.slice(0, 500) : null });
  if (!parsed.success) return { found: false };
  return { found: true, row: await savePay(parsed.data, "research") };
});

/* ── inbox and sync ───────────────────────────────────────── */

route("GET", "/api/inbox", () => pendingInbox());
// Files whatever in the queue can be filed without the person. Registered before /api/inbox/:gid so "sort" is not taken for an email id.
route("POST", "/api/inbox/sort", async () => {
  try {
    return await resortInbox();
  } catch (e) {
    throw new HttpError(409, (e as Error).message);
  }
});
const Kind = z.enum(KINDS);
route("POST", "/api/inbox/:gid", async ({ params, body }) => {
  const answer = z
    .discriminatedUnion("action", [
      z.object({ action: z.literal("ignore") }),
      z.object({ action: z.literal("place"), kind: Kind, applicationId: z.number().int() }),
      z.object({ action: z.literal("create"), kind: Kind, company: z.string().min(1).max(120), role: z.string().min(1).max(200) }),
    ])
    .parse(body);
  const out = await settleInbox(String(params.gid), answer);
  if (!out.ok) throw new HttpError(409, out.error ?? "Not settled.");
  return out;
});

route("POST", "/api/sync", async () => {
  if (!(await gmail.connection())) throw new HttpError(400, "Connect Gmail first.");
  try {
    return await sync("manual");
  } catch (e) {
    throw new HttpError(409, (e as Error).message);
  }
});

// Goes over the whole range again for missed assessments, interviews and rejections.
route("POST", "/api/sync/cancel", async () => {
  return { ok: true, ...(await cancelSync(!HOSTED)) };
});

route("POST", "/api/verify", async () => {
  if (!(await gmail.connection())) throw new HttpError(400, "Connect Gmail first.");
  try {
    return await sync("manual", undefined, "verify");
  } catch (e) {
    throw new HttpError(409, (e as Error).message);
  }
});
route("GET", "/api/audit", () => audit());
route("POST", "/api/audit/restore/:gid", async ({ params }) => {
  if (!(await restoreMail(String(params.gid)))) throw new HttpError(404, "That email is not among the excluded ones.");
  return { ok: true };
});

// Vercel Cron calls this once a day (vercel.json). It is the only /api route open without a session, and it needs CRON_SECRET.
route(
  "GET",
  "/api/cron/sync",
  async ({ req }) => {
    if (!isCron(req)) throw new HttpError(401, "Not the scheduler.");
    if (!(await due())) return { skipped: (await getSetting("autoSync", true)) ? "weekly sync, not due yet" : "automatic sync is off" };
    if (!(await gmail.connection())) return { skipped: "Gmail is not connected" };
    return sync("cron");
  },
  true,
);

route("POST", "/api/settings", async ({ body }) => {
  const s = z
    .object({
      syncTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      autoSync: z.boolean(),
      syncEvery: z.enum(["daily", "weekly"]),
      notify: z.boolean(),
      // A day, "all" for the whole mailbox, or null for the default start (June 15, 2026).
      scanFrom: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal("all")]).nullable(),
      scanTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
      jevPath: z.string().min(1).max(500),
      pinned: z.record(z.string(), z.string().max(80)),
      // Employers and senders whose mail is never tracked.
      ignoreEmployers: z.array(z.string().trim().min(2).max(80)).max(100),
    })
    .partial()
    .parse(body);
  if (s.ignoreEmployers) {
    const before = new Set((await getSetting<string[]>("ignoreEmployers", [])).map((t) => t.toLowerCase()));
    s.ignoreEmployers = [...new Set(s.ignoreEmployers)];
    await setSetting("ignoreEmployers", s.ignoreEmployers);
    // A newly ignored employer is taken off the record at once.
    let applications = 0;
    let mail = 0;
    for (const t of s.ignoreEmployers.filter((x) => !before.has(x.toLowerCase()))) {
      const r = await ignoreEmployer(t);
      applications += r.applications;
      mail += r.mail;
    }
    delete s.ignoreEmployers;
    if (!Object.keys(s).length) return { ok: true, removed: { applications, mail } };
  }
  if (HOSTED && s.jevPath) delete s.jevPath;
  for (const [k, v] of Object.entries(s)) await setSetting(k, k === "pinned" ? Object.fromEntries(Object.entries(v as Record<string, string>).filter(([, x]) => x.trim())) : v);
  return { ok: true };
});

/* ── google ───────────────────────────────────────────────── */

route("POST", "/api/gmail/connect", async (c) => ({ url: await gmail.authLink("gmail", redirectUri(c), c.origin) }));
route("POST", "/api/gmail/disconnect", async () => {
  await gmail.disconnect();
  return { ok: true };
});
route("POST", "/api/sheets/connect", async (c) => ({ url: await gmail.authLink("sheets", redirectUri(c), c.origin) }));
route("POST", "/api/sheets/disconnect", async () => {
  await gmail.disconnect("sheets");
  return { ok: true };
});

/* ── your data ────────────────────────────────────────────── */

route("GET", "/api/data/export.json", async () => ({ __raw: JSON.stringify(await exportData(), null, 2), type: "application/json; charset=utf-8" }));
route("POST", "/api/data/delete", async ({ body }) => {
  const { what } = z.object({ what: z.enum(["email", "all"]), confirm: z.literal("DELETE") }).parse(body);
  if (await isSyncing()) throw new HttpError(409, "A sync is running. Try again when it has finished.");
  if (what === "all") {
    // Deleting everything also ends Lookly's access at Google.
    await gmail.disconnect();
    await gmail.disconnect("sheets");
  }
  await deleteData(what);
  return { ok: true };
});

/* ── import ───────────────────────────────────────────────── */

route("POST", "/api/import", async ({ body }) => {
  const { name, data } = z.object({ name: z.string().max(200), data: z.string().max(4_000_000) }).parse(body);
  const buf = Buffer.from(data, "base64");
  const rows = /\.xlsx$/i.test(name) ? readXlsx(new Uint8Array(buf)) : /\.csv$/i.test(name) ? readCsv(buf.toString("utf8")) : null;
  if (!rows) throw new HttpError(400, "Import an .xlsx or a .csv file.");
  return importRows(rows);
});

/* ── jev, on your Mac only ────────────────────────────────── */

const wrap = async <T>(fn: () => T | Promise<T>) => {
  localOnly();
  await jev.loadJevPath();
  try {
    return await fn();
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, err instanceof Error ? err.message : String(err));
  }
};
route("GET", "/api/jev/queue", () => wrap(() => ({ state: jev.jevState(), jobs: jev.queue(), active: jev.activeTask() })));
route("GET", "/api/jev/today", () => wrap(() => jev.today()));
route("POST", "/api/jev/show/:id", ({ params }) => wrap(() => jev.show(String(params.id))));
route("POST", "/api/jev/hide", () => wrap(() => jev.hideChrome()));
route("POST", "/api/jev/resume/:id", ({ params }) => wrap(() => jev.resume(String(params.id))));
route("GET", "/api/jev/questions/:id", ({ params }) => wrap(() => jev.questions(String(params.id))));
route("POST", "/api/jev/answer/:id", ({ params, body }) => wrap(() => jev.answer(String(params.id), z.object({ answers: z.array(jev.Answer).min(1).max(50) }).parse(body).answers)));
route("POST", "/api/jev/settle/:id", ({ params, body }) => wrap(() => jev.settle(String(params.id), z.object({ outcome: z.enum(["sent", "retry"]) }).parse(body).outcome)));
route("GET", "/api/jev/review/:id", ({ params }) => wrap(() => jev.review(String(params.id))));
route("POST", "/api/jev/prepare/:id", ({ params }) => wrap(() => jev.prepare(String(params.id))));
route("POST", "/api/jev/amend/:id", ({ params, body }) => wrap(() => jev.amend(String(params.id), z.object({ edits: z.array(jev.Edit).min(1).max(200) }).parse(body).edits)));
route("POST", "/api/jev/send/:id", ({ params, body }) => wrap(() => jev.send(String(params.id), z.object({ confirmed: z.array(z.string()).max(500) }).parse(body).confirmed)));
route("GET", "/api/jev/info", () => wrap(() => jev.info()));
route("POST", "/api/jev/info/:kind", ({ params, body }) => wrap(() => jev.putInfo(z.enum(["profile", "policy"]).parse(params.kind), z.object({ value: z.record(z.string(), z.unknown()) }).parse(body).value)));
route("POST", "/api/jev/auto", ({ body }) => wrap(() => jev.autoApply(z.object({ count: z.number().int().min(1).max(25) }).parse(body).count)));
route("POST", "/api/jev/auto/stop", () => wrap(() => jev.stopAuto()));
route("POST", "/api/jev/skip/:id", ({ params, body }) => wrap(() => jev.skip(String(params.id), z.object({ reason: z.string().min(1).max(200) }).parse(body).reason)));
route("POST", "/api/jev/close/:id", ({ params }) => wrap(() => jev.closeTab(String(params.id))));
route("GET", "/api/jev/task/:id", ({ params }) => wrap(() => jev.taskOf(String(params.id)) ?? Promise.reject(new HttpError(404, "No such task."))));

/* ── plumbing ─────────────────────────────────────────────── */

function send(res: ServerResponse, status: number, body: unknown, type = "application/json", headers: Record<string, string> = {}) {
  const data = type === "application/json" ? JSON.stringify(body) : String(body);
  res.writeHead(status, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", ...headers });
  res.end(data);
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  // On Vercel the platform may have read and parsed the body already.
  const pre = (req as IncomingMessage & { body?: unknown }).body;
  if (pre !== undefined) {
    if (Buffer.isBuffer(pre) || typeof pre === "string") return pre.length ? JSON.parse(pre.toString()) : {};
    return pre;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 6_000_000) throw new HttpError(413, "Too large.");
    chunks.push(c as Buffer);
  }
  if (!size) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "The body is not JSON.");
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const page = (title: string, text: string) =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title><body style="font:15px system-ui;padding:48px;background:#f4f4f1;color:#141414"><h1 style="font-size:20px;font-weight:600">${esc(title)}</h1><p>${esc(text)}</p><p><a href="/" style="color:inherit">Back to Lookly</a></p>`;

/**
 * Handles one request. Returns false for a path that is not Lookly's API, so the caller can serve
 * the web app instead.
 */
export async function handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const host = String(req.headers.host ?? "");
  const proto = String(req.headers["x-forwarded-proto"] ?? (HOSTED ? "https" : "http")).split(",")[0];
  try {
    if (!HOSTED && !LOCAL_HOSTS.has(host)) {
      send(res, 421, { error: "Unknown host." });
      return true;
    }
    const url = new URL(req.url ?? "/", `${proto}://${host}`);
    const self = HOSTED ? `${proto}://${host}` : null;

    if (url.pathname === "/auth/login") {
      if (!HOSTED) return redirect(res, "/"), true;
      if (!AUTH.ownerEmail) return send(res, 500, page("Sign-in is not set up", "Set OWNER_EMAIL in the project's environment variables to the Google address allowed to use Lookly."), "text/html; charset=utf-8"), true;
      return redirect(res, await gmail.authLink("login", `${publicOrigin(host, proto)}/oauth/callback`, `${self}/`)), true;
    }
    if (url.pathname === "/auth/logout") {
      res.writeHead(302, { location: "/", "set-cookie": clearCookie() });
      res.end();
      return true;
    }
    if (url.pathname === "/oauth/callback") {
      try {
        const code = url.searchParams.get("code");
        const state = url.searchParams.get("state");
        if (!code || !state) throw new Error(url.searchParams.get("error") ?? "Google sent no code.");
        const done = await gmail.finishAuth(state, code, `${publicOrigin(host, proto)}/oauth/callback`);
        if (done.purpose === "login") {
          if (done.email !== AUTH.ownerEmail) return send(res, 403, page("Not this account", `${done.email} is not allowed to use this Lookly.`), "text/html; charset=utf-8"), true;
          res.writeHead(302, { location: done.returnTo, "set-cookie": sessionCookie(done.email) });
          res.end();
          return true;
        }
        return redirect(res, `${done.returnTo}/settings?${done.purpose}=connected`), true;
      } catch (err) {
        return send(res, 400, page("That did not work", err instanceof Error ? err.message : String(err)), "text/html; charset=utf-8"), true;
      }
    }
    if (!url.pathname.startsWith("/api/")) return false;

    const method = req.method ?? "GET";
    const r = routes.find((x) => x.method === method && x.pattern.test(url.pathname));
    if (!r) {
      send(res, 404, { error: "No such route." });
      return true;
    }
    if (HOSTED && !r.open && !sessionOf(req)) {
      send(res, 401, { error: "Sign in first." });
      return true;
    }
    const origin = String(req.headers.origin ?? "");
    if (method !== "GET") {
      const allowed = HOSTED ? origin === self : LOCAL_ORIGINS.has(origin);
      if (!allowed) {
        send(res, 403, { error: "Changes are taken only from Lookly's own page." });
        return true;
      }
      if (!String(req.headers["content-type"] ?? "").includes("application/json")) {
        send(res, 415, { error: "Send JSON." });
        return true;
      }
    }
    const m = r.pattern.exec(url.pathname)!;
    const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1] ?? "")]));
    const body = method === "GET" ? undefined : await readBody(req);
    const out = (await r.fn({ req, params, body, url, origin: HOSTED ? (self ?? "") : LOCAL_ORIGINS.has(origin) ? origin : `http://127.0.0.1:${PORT}` })) as { __raw?: string; type?: string } | null;
    if (out && typeof out === "object" && "__raw" in out) send(res, 200, out.__raw, out.type);
    else send(res, 200, out ?? null);
    return true;
  } catch (err) {
    if (err instanceof z.ZodError) send(res, 400, { error: err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
    else if (err instanceof HttpError) send(res, err.status, { error: err.message });
    else {
      console.error(err);
      send(res, 500, { error: err instanceof Error ? err.message : "Something went wrong." });
    }
    return true;
  }
}

function redirect(res: ServerResponse, to: string) {
  res.writeHead(302, { location: to });
  res.end();
}
