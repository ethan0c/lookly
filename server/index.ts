/**
 * Lookly's server: the API, the Gmail sign-in callback, the daily schedule, and in production the
 * built web app. It listens on 127.0.0.1 only, checks the Host header of every request (a guard
 * against DNS rebinding) and the Origin of every change (a guard against other sites posting here).
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { ROOT, SERVER, SYNC } from "./config.ts";
import { getSetting, open, setSetting, STAGES, STATUSES } from "./db.ts";
import * as gmail from "./gmail.ts";
import { importRows, readCsv, readXlsx } from "./importer.ts";
import * as jev from "./jev.ts";
import { isSyncing, lastRuns, startScheduler, sync } from "./sync.ts";
import { createApplication, deleteApplication, getApplication, listApplications, pendingInbox, settleInbox, stats, unlockStatus, updateApplication, addEvent } from "./tracker.ts";

const PORT = SERVER.port;
const HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`, "127.0.0.1:5173", "localhost:5173"]);
const ORIGINS = new Set([...HOSTS].map((h) => `http://${h}`));
const DIST = path.join(ROOT, "web", "dist");

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

type Handler = (req: IncomingMessage, params: Record<string, string>, body: unknown, url: URL) => Promise<unknown> | unknown;
const routes: { method: string; pattern: RegExp; keys: string[]; fn: Handler }[] = [];
function route(method: string, p: string, fn: Handler) {
  const keys: string[] = [];
  const pattern = new RegExp(`^${p.replace(/:(\w+)/g, (_, k: string) => (keys.push(k), "([^/]+)"))}$`);
  routes.push({ method, pattern, keys, fn });
}

const idOf = (p: Record<string, string>) => {
  const n = Number(p.id);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, "Not an id.");
  return n;
};

/* ── state ─────────────────────────────────────────────────────── */

route("GET", "/api/state", () => ({
  gmail: gmail.connection(),
  hasClient: gmail.hasClient(),
  syncing: isSyncing(),
  settings: {
    syncTime: getSetting("syncTime", SYNC.defaultTime),
    autoSync: getSetting("autoSync", true),
    firstRunDays: getSetting("firstRunDays", SYNC.firstRunDays),
    lastGoodSync: getSetting<string | null>("lastGoodSync", null),
    pinned: getSetting<Record<string, string>>("pinned", {}),
  },
  runs: lastRuns(8),
  jev: jev.jevState(),
  pendingInbox: pendingInbox().length,
  redirect: `http://127.0.0.1:${PORT}/oauth/callback`,
}));

route("GET", "/api/stats", () => stats());

/* ── applications ─────────────────────────────────────────────── */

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
route("POST", "/api/applications", (_r, _p, body) => {
  const a = AppPatch.required({ company: true, role: true }).parse(body);
  const id = createApplication({ ...a, source: "manual", status: (a.status ?? "applied") as never, stage: (a.stage ?? "application") as never, status_locked: a.status && a.status !== "applied" ? 1 : 0, applied_at: a.applied_at ?? new Date().toISOString().slice(0, 10) });
  addEvent(id, { kind: "applied", at: a.applied_at ?? new Date().toISOString().slice(0, 10), detail: "added by you" });
  return getApplication(id);
});
route("GET", "/api/applications/:id", (_r, p) => getApplication(idOf(p)) ?? Promise.reject(new HttpError(404, "No such application.")));
route("PATCH", "/api/applications/:id", (_r, p, body) => {
  const out = updateApplication(idOf(p), AppPatch.parse(body) as never);
  if (!out) throw new HttpError(404, "No such application.");
  return getApplication(idOf(p));
});
route("POST", "/api/applications/:id/unlock", (_r, p) => {
  unlockStatus(idOf(p));
  return getApplication(idOf(p));
});
route("POST", "/api/applications/:id/note", (_r, p, body) => {
  const { text } = z.object({ text: z.string().min(1).max(2000) }).parse(body);
  addEvent(idOf(p), { kind: "note", at: new Date().toISOString(), detail: text });
  return getApplication(idOf(p));
});
route("DELETE", "/api/applications/:id", (_r, p) => {
  deleteApplication(idOf(p));
  return { ok: true };
});

route("GET", "/api/export.csv", () => {
  const rows = listApplications();
  const cols = ["company", "role", "status", "stage", "applied_at", "updated_at", "job_id", "location", "url", "source", "notes"] as const;
  const cell = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    // A cell that starts like a formula is kept as text in a spreadsheet.
    const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return { __raw: [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\n"), type: "text/csv" };
});

/* ── inbox and sync ───────────────────────────────────────────── */

route("GET", "/api/inbox", () => pendingInbox());
const Kind = z.enum(["confirmation", "rejection", "assessment", "interview", "offer", "action"]);
route("POST", "/api/inbox/:gid", (_r, p, body) => {
  const answer = z
    .discriminatedUnion("action", [
      z.object({ action: z.literal("ignore") }),
      z.object({ action: z.literal("place"), kind: Kind, applicationId: z.number().int() }),
      z.object({ action: z.literal("create"), kind: Kind, company: z.string().min(1).max(120), role: z.string().min(1).max(200) }),
    ])
    .parse(body);
  const out = settleInbox(String(p.gid), answer);
  if (!out.ok) throw new HttpError(409, out.error ?? "Not settled.");
  return out;
});

route("POST", "/api/sync", async () => {
  if (!gmail.connection()) throw new HttpError(400, "Connect Gmail first.");
  return sync("manual");
});

route("POST", "/api/settings", (_r, _p, body) => {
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
  for (const [k, v] of Object.entries(s)) setSetting(k, k === "pinned" ? Object.fromEntries(Object.entries(v as Record<string, string>).filter(([, x]) => x.trim())) : v);
  return { ok: true };
});

/* ── gmail ────────────────────────────────────────────────────── */

route("POST", "/api/gmail/client", (_r, _p, body) => {
  const { json } = z.object({ json: z.string().min(10).max(10_000) }).parse(body);
  try {
    gmail.saveClient(json);
  } catch {
    throw new HttpError(400, "That is not a Google OAuth client file. Download the JSON of a Desktop app client.");
  }
  return { ok: true };
});
let returnTo = `http://127.0.0.1:${PORT}`;
route("POST", "/api/gmail/connect", (req) => {
  const origin = String(req.headers.origin ?? "");
  if (ORIGINS.has(origin)) returnTo = origin;
  return { url: gmail.authLink(`http://127.0.0.1:${PORT}/oauth/callback`) };
});
route("POST", "/api/gmail/disconnect", async () => {
  await gmail.disconnect();
  return { ok: true };
});

/* ── import ───────────────────────────────────────────────────── */

route("POST", "/api/import", (_r, _p, body) => {
  const { name, data } = z.object({ name: z.string().max(200), data: z.string().max(20_000_000) }).parse(body);
  const buf = Buffer.from(data, "base64");
  const rows = /\.xlsx$/i.test(name) ? readXlsx(new Uint8Array(buf)) : /\.csv$/i.test(name) ? readCsv(buf.toString("utf8")) : null;
  if (!rows) throw new HttpError(400, "Import an .xlsx or a .csv file.");
  return importRows(rows);
});

/* ── jev ──────────────────────────────────────────────────────── */

const wrap = <T>(fn: () => T) => {
  try {
    return fn();
  } catch (err) {
    throw new HttpError(400, err instanceof Error ? err.message : String(err));
  }
};
route("GET", "/api/jev/queue", () => ({ state: jev.jevState(), jobs: jev.queue(), active: jev.activeTask() }));
route("GET", "/api/jev/review/:id", (_r, p) => wrap(() => jev.review(String(p.id))));
route("POST", "/api/jev/prepare/:id", (_r, p) => wrap(() => jev.prepare(String(p.id))));
route("POST", "/api/jev/amend/:id", (_r, p, body) => wrap(() => jev.amend(String(p.id), z.object({ edits: z.array(jev.Edit).min(1).max(200) }).parse(body).edits)));
route("POST", "/api/jev/send/:id", (_r, p, body) => wrap(() => jev.send(String(p.id), z.object({ confirmed: z.array(z.string()).max(500) }).parse(body).confirmed)));
route("POST", "/api/jev/close/:id", (_r, p) => wrap(() => jev.closeTab(String(p.id))));
route("GET", "/api/jev/task/:id", (_r, p) => jev.taskOf(String(p.id)) ?? Promise.reject(new HttpError(404, "No such task.")));

/* ── server ───────────────────────────────────────────────────── */

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json" };

function send(res: ServerResponse, status: number, body: unknown, type = "application/json") {
  const data = type === "application/json" ? JSON.stringify(body) : String(body);
  res.writeHead(status, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" });
  res.end(data);
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 30_000_000) throw new HttpError(413, "Too large.");
    chunks.push(c as Buffer);
  }
  if (!size) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "The body is not JSON.");
  }
}

const page = (title: string, text: string) => `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:15px system-ui;padding:48px;background:#f6f6f4;color:#151515"><h1 style="font-size:20px">${title}</h1><p>${text}</p>`;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const server = createServer(async (req, res) => {
  try {
    if (!HOSTS.has(String(req.headers.host))) return send(res, 421, { error: "Unknown host." });
    const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
    if (url.pathname === "/oauth/callback") {
      try {
        const code = url.searchParams.get("code");
        const state = url.searchParams.get("state");
        if (!code || !state) throw new Error(url.searchParams.get("error") ?? "Google sent no code.");
        await gmail.finishAuth(state, code);
        res.writeHead(302, { location: `${returnTo}/settings?gmail=connected` });
        return res.end();
      } catch (err) {
        return send(res, 400, page("Gmail was not connected", esc(err instanceof Error ? err.message : String(err))), "text/html; charset=utf-8");
      }
    }
    if (url.pathname.startsWith("/api/")) {
      const method = req.method ?? "GET";
      if (method !== "GET") {
        if (!ORIGINS.has(String(req.headers.origin))) return send(res, 403, { error: "Changes are taken only from Lookly's own page." });
        if (!String(req.headers["content-type"] ?? "").includes("application/json")) return send(res, 415, { error: "Send JSON." });
      }
      for (const r of routes) {
        if (r.method !== method) continue;
        const m = r.pattern.exec(url.pathname);
        if (!m) continue;
        const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1] ?? "")]));
        const body = method === "GET" ? undefined : await readBody(req);
        const out = (await r.fn(req, params, body, url)) as { __raw?: string; type?: string } | null;
        if (out && typeof out === "object" && "__raw" in out) return send(res, 200, out.__raw, out.type);
        return send(res, 200, out ?? null);
      }
      return send(res, 404, { error: "No such route." });
    }
    // The built app. Any other path is the app's own route.
    if (!existsSync(DIST)) return send(res, 200, page("Lookly", "The web app is not built. Run <code>npm run build</code>, or use <code>npm run dev</code> and open http://127.0.0.1:5173."), "text/html; charset=utf-8");
    const file = path.join(DIST, path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, ""));
    const target = file.startsWith(DIST) && existsSync(file) && statSync(file).isFile() ? file : path.join(DIST, "index.html");
    res.writeHead(200, { "content-type": TYPES[path.extname(target)] ?? "application/octet-stream", "x-content-type-options": "nosniff" });
    res.end(readFileSync(target));
  } catch (err) {
    if (err instanceof z.ZodError) return send(res, 400, { error: err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
    if (err instanceof HttpError) return send(res, err.status, { error: err.message });
    console.error(err);
    return send(res, 500, { error: err instanceof Error ? err.message : "Something went wrong." });
  }
});

open();
server.listen(PORT, SERVER.host, () => {
  console.log(`Lookly is running at http://127.0.0.1:${PORT}`);
  startScheduler((s) => console.log(s));
});
