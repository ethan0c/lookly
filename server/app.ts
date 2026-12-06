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
import { AUTH, HOSTED, SERVER, SYNC, publicOrigin } from "./config.js";
import { getSetting, setSetting, STAGES, STATUSES, type Application } from "./db.js";
import * as gmail from "./gmail.js";
import { clearCookie, isCron, sessionCookie, sessionOf } from "./auth.js";
import { importRows, readCsv, readXlsx } from "./importer.js";
import * as jev from "./jev.js";
import { isSyncing, lastRuns, sync } from "./sync.js";
import { addEvent, createApplication, deleteApplication, getApplication, listApplications, pendingInbox, settleInbox, stats, unlockStatus, updateApplication } from "./tracker.js";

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
    firstRunDays: await getSetting("firstRunDays", SYNC.firstRunDays as number),
    lastGoodSync: await getSetting<string | null>("lastGoodSync", null),
    pinned: await getSetting<Record<string, string>>("pinned", {}),
  };
  if (!HOSTED) await jev.loadJevPath();
  return {
    mode: HOSTED ? "hosted" : "local",
    owner: HOSTED ? AUTH.ownerEmail : null,
    gmail: await gmail.connection(),
    hasClient: gmail.hasClient(),
    syncing: await isSyncing(),
    settings,
    runs: await lastRuns(8),
    jev: HOSTED ? null : jev.jevState(),
    pendingInbox: (await pendingInbox()).length,
  };
});

route("GET", "/api/stats", () => stats());

/* ── applications ─────────────────────────────────────────── */

const AppPatch = z
  .object({
    company: z.string().min(1).max(120),
    role: z.string().min(1).max(200),
    job_id: z.string().max(60).nullable(),
    location: z.string().max(120).nullable(),
    url: z.string().max(1000).nullable(),
    status: z.enum(STATUSES as [string, ...string[]]),
    stage: z.enum(STAGES as [string, ...string[]]),
    applied_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    notes: z.string().max(10_000).nullable(),
    pay_hourly: z.number().min(0).max(1000).nullable(),
    starred: z.number().int().min(0).max(1),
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
route("DELETE", "/api/applications/:id", async ({ params }) => {
  await deleteApplication(idOf(params));
  return { ok: true };
});

route("GET", "/api/export.csv", async () => {
  const rows = await listApplications();
  const cols = ["company", "role", "status", "stage", "applied_at", "updated_at", "job_id", "location", "url", "source", "notes"] as const;
  const cell = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    // A cell that starts like a formula is kept as text in a spreadsheet.
    const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return { __raw: [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\n"), type: "text/csv; charset=utf-8" };
});

/* ── inbox and sync ───────────────────────────────────────── */

route("GET", "/api/inbox", () => pendingInbox());
const Kind = z.enum(["confirmation", "rejection", "assessment", "interview", "offer", "action"]);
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

// Vercel Cron calls this once a day (vercel.json). It is the only /api route open without a session, and it needs CRON_SECRET.
route(
  "GET",
  "/api/cron/sync",
  async ({ req }) => {
    if (!isCron(req)) throw new HttpError(401, "Not the scheduler.");
    if (!(await getSetting("autoSync", true))) return { skipped: "daily sync is off" };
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
      firstRunDays: z.number().int().min(1).max(730),
      jevPath: z.string().min(1).max(500),
      pinned: z.record(z.string(), z.string().max(80)),
    })
    .partial()
    .parse(body);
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
route("GET", "/api/jev/review/:id", ({ params }) => wrap(() => jev.review(String(params.id))));
route("POST", "/api/jev/prepare/:id", ({ params }) => wrap(() => jev.prepare(String(params.id))));
route("POST", "/api/jev/amend/:id", ({ params, body }) => wrap(() => jev.amend(String(params.id), z.object({ edits: z.array(jev.Edit).min(1).max(200) }).parse(body).edits)));
route("POST", "/api/jev/send/:id", ({ params, body }) => wrap(() => jev.send(String(params.id), z.object({ confirmed: z.array(z.string()).max(500) }).parse(body).confirmed)));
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
        return redirect(res, `${done.returnTo}/settings?gmail=connected`), true;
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
