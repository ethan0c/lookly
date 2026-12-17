/**
 * The bridge to jev-job-search. Lookly never drives the browser and never writes jev's files: it runs
 * jev's own commands (fill, amend, submit, close) and reads what jev leaves in data/runs and
 * data/queue.json. Every guard jev has (read back, ready, never send twice, work authorization from
 * the profile) stays in force; Lookly adds a person in front of the Send button.
 *
 *   prepare  →  npx jev fill <id>            fill page one in jev's Chrome, send nothing
 *   review   →  read data/runs/<id>.plan.json and .report.json
 *   amend    →  npx jev amend <id> --values  write the person's answers, read the form back
 *   send     →  npx jev submit <id>          jev refuses unless the form is ready
 *   show     →  npx jev show <id>            bring a form open in jev's hidden Chrome to the front
 *   answer   →  npx jev answer <id> --file   answer open questions, the job goes back in the queue
 *
 * Every jev command runs with JEV_BACKGROUND=1: jev's Chrome is a real window kept hidden, so a
 * form left for the person can be shown, and nothing takes the screen while forms are filled.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { DATA_DIR, JEV } from "./config.js";
import { getSetting, one } from "./db.js";
import { addEvent, createApplication } from "./tracker.js";
import { categoryOf, CATEGORY_LABEL, agrees, suggestion, type Category } from "./sensitive.js";
import { TODO_ORDER, todoOf, type TodoKind } from "./jevTodo.js";
import { samePosting } from "./tabMatch.js";

/** Read once per request from the settings, then used synchronously. */
let root = JEV.defaultPath as string;
export async function loadJevPath(): Promise<string> {
  root = await getSetting("jevPath", JEV.defaultPath as string);
  return root;
}
const runs = () => path.join(root, "data", "runs");

export function jevState() {
  return {
    path: root,
    found: existsSync(path.join(root, "package.json")) && existsSync(path.join(root, "src", "cli.ts")),
    profile: existsSync(path.join(root, "data", "profile.json")),
    queue: existsSync(path.join(root, "data", "queue.json")),
    // The amend command is what lets an edited form pass jev's own submit guard.
    amend: existsSync(path.join(root, "src", "browser", "amend.ts")),
  };
}

/* ── the queue, read only ───────────────────────────────────────── */

const Entry = z
  .object({
    job: z.object({ id: z.string(), company: z.string(), title: z.string(), url: z.string(), ats: z.string(), locations: z.array(z.string()).default([]), postedAt: z.string().nullable().default(null) }).passthrough(),
    fit: z.object({ score: z.number(), reasons: z.array(z.string()).default([]) }).passthrough().nullable().default(null),
    status: z.string(),
    statusReason: z.string().nullable().default(null),
    appliedAt: z.string().nullable().default(null),
    waitingFor: z.string().nullable().default(null),
    updatedAt: z.string().default(""),
  })
  .passthrough();

export type QueueJob = { id: string; company: string; title: string; url: string; ats: string; location: string; score: number | null; reasons: string[]; status: string; statusReason: string | null; appliedAt: string | null; prepared: boolean; /** Why jev could not fill the form, when it could not: the posting closed, a sign-in, no form on the page. */ blocked: string | null; ready: boolean | null; postedAt: string | null; waitingFor: string | null; updatedAt: string };

/**
 * The statuses of a filled form that is still waiting: on a send from Lookly (in_progress, which a
 * Prepare leaves), on the person, or on a check of whether it went. Old fill files of a job that is
 * back in the queue, skipped or failed are history, not a form to review.
 */
const WAITING = new Set(["in_progress", "needs_review", "awaiting_user_action", "awaiting_email_verification", "login_required", "submission_unknown"]);

export function queue(): QueueJob[] {
  const file = path.join(root, "data", "queue.json");
  if (!existsSync(file)) return [];
  const raw = z.object({ entries: z.array(z.unknown()) }).parse(JSON.parse(readFileSync(file, "utf8")));
  const out: QueueJob[] = [];
  for (const e of raw.entries) {
    const p = Entry.safeParse(e);
    if (!p.success) continue;
    const x = p.data;
    const report = path.join(runs(), `${x.job.id}.report.json`);
    let prepared = WAITING.has(x.status) && existsSync(report) && existsSync(path.join(runs(), `${x.job.id}.plan.json`));
    let ready: boolean | null = null;
    let blocked: string | null = null;
    if (prepared) {
      try {
        const r = JSON.parse(readFileSync(report, "utf8")) as { ready?: boolean; state?: string; reason?: string | null };
        ready = !!r.ready;
        // A fill that never reached a form left a report with nothing in it: there is nothing to review.
        if (r.state === "blocked") {
          blocked = r.reason || "jev could not open the form";
          prepared = false;
          ready = null;
        }
      } catch {
        ready = null;
      }
    }
    out.push({ id: x.job.id, company: x.job.company, title: x.job.title, url: x.job.url, ats: x.job.ats, location: x.job.locations.join(" · "), score: x.fit?.score ?? null, reasons: x.fit?.reasons ?? [], status: x.status, statusReason: x.statusReason, appliedAt: x.appliedAt, prepared, blocked, ready, postedAt: x.job.postedAt, waitingFor: x.waitingFor, updatedAt: x.updatedAt });
  }
  return out;
}

/* ── the review ─────────────────────────────────────────────────── */

const Option = z.object({ value: z.string(), label: z.string() });
const Plan = z.object({
  dump: z.object({ url: z.string(), fields: z.array(z.object({ id: z.string(), selector: z.string(), kind: z.string(), label: z.string(), hint: z.string().default(""), section: z.string().default(""), required: z.boolean().default(false), options: z.array(Option).default([]), maxLength: z.number().nullable().default(null) }).passthrough()) }).passthrough(),
  plan: z.object({ fields: z.array(z.object({ id: z.string(), selector: z.string(), kind: z.string(), label: z.string(), required: z.boolean(), action: z.string(), key: z.string(), value: z.string().nullable(), optionLabel: z.string().nullable(), confidence: z.number(), note: z.string().nullable() })) }).passthrough(),
});
const Report = z
  .object({
    jobId: z.string(),
    company: z.string(),
    title: z.string(),
    ats: z.string(),
    url: z.string(),
    state: z.string(),
    reason: z.string().nullable(),
    ready: z.boolean(),
    page: z.number().default(1),
    hasNext: z.boolean().default(false),
    fields: z.array(z.object({ label: z.string(), required: z.boolean(), action: z.string(), shown: z.string(), note: z.string().nullable() })),
    failed: z.array(z.object({ selector: z.string(), label: z.string(), why: z.string() })).default([]),
    leftBlank: z.array(z.object({ selector: z.string(), label: z.string(), why: z.string() })).default([]),
    missingRequired: z.array(z.string()).default([]),
    reviews: z.array(z.object({ selector: z.string(), why: z.string() }).passthrough()).default([]),
    drafts: z.array(z.object({ selector: z.string() }).passthrough()).default([]),
    resolution: z.object({ verdict: z.string(), reason: z.string().default("") }).passthrough().optional(),
    takeHome: z.array(z.object({ text: z.string(), url: z.string() })).default([]),
  })
  .passthrough();

export type Flag = "sensitive" | "mismatch" | "unsure" | "failed" | "empty" | "open" | "edited";

export type ReviewField = {
  selector: string;
  kind: string;
  label: string;
  section: string;
  hint: string;
  required: boolean;
  options: { value: string; label: string }[];
  maxLength: number | null;
  /** For an "Other, please specify" box: the question it belongs to. */
  context: string | null;
  /** What jev meant to put there, and what the page shows now. */
  planned: string;
  plannedLabel: string | null;
  shown: string;
  action: string;
  key: string;
  confidence: number;
  note: string | null;
  category: Category | null;
  categoryLabel: string | null;
  pinned: string | null;
  suggestion: { value: string; label: string } | null;
  locked: string | null;
  flags: Flag[];
  why: string | null;
};

export type Review = {
  jobId: string;
  company: string;
  title: string;
  ats: string;
  url: string;
  ready: boolean;
  state: string;
  reason: string | null;
  page: number;
  hasNext: boolean;
  takeHome: { text: string; url: string }[];
  fields: ReviewField[];
  /** Fields the person must look at before Send is allowed. */
  mustConfirm: string[];
};

/** Confidence below which jev's choice is shown as unsure. */
const UNSURE = 0.8;

/** A field left on the page to catch bots. Older plans still list them; nobody should fill one. */
export function isTrap(f: { selector: string; id?: string; name?: string }): boolean {
  const names = [f.id, f.name, ...[...f.selector.matchAll(/(?:#|\[(?:name|id)=["']?)([\w-]+)/g)].map((m) => m[1] ?? "")];
  return names.some((x) => !!x && /^hp([_-]|$)|(^|[_-])(honeypot|hpot)([_-]|$)/i.test(x));
}

/** "Other" / "Please specify" boxes say nothing on their own: name the question before them. */
export function contextOf(labels: string[], i: number): string | null {
  if (!/^\s*(other\b|please (specify|explain|describe)|if (other|yes|so)\b|specify\b)/i.test(labels[i] ?? "")) return null;
  for (let j = i - 1; j >= 0; j--) {
    const l = labels[j]?.trim() ?? "";
    if (l && !/^(other\b|please specify)/i.test(l)) return l;
  }
  return null;
}

export async function review(jobId: string): Promise<Review> {
  if (!/^[\w.-]+$/.test(jobId)) throw new Error("Not a job id.");
  const planFile = path.join(runs(), `${jobId}.plan.json`);
  const reportFile = path.join(runs(), `${jobId}.report.json`);
  if (!existsSync(planFile) || !existsSync(reportFile)) throw new Error("This job has not been prepared yet.");
  const { dump, plan } = Plan.parse(JSON.parse(readFileSync(planFile, "utf8")));
  const r = Report.parse(JSON.parse(readFileSync(reportFile, "utf8")));
  const pinned = await getSetting<Record<string, string>>("pinned", {});
  const labels = plan.fields.map((p) => p.label);
  const all: (ReviewField | null)[] = plan.fields.map((p, i) => {
    const d = dump.fields.find((f) => f.selector === p.selector) ?? dump.fields.find((f) => f.id === p.id);
    if (isTrap({ selector: p.selector, id: p.id, name: typeof d?.name === "string" ? d.name : undefined })) return null;
    const shown = r.fields[i]?.shown ?? "";
    const category = categoryOf({ key: p.key, label: p.label, section: d?.section ?? "" });
    const pin = category ? (pinned[category] ?? null) : null;
    const options = d?.options ?? [];
    const flags: Flag[] = [];
    if (category) flags.push("sensitive");
    const answer = p.optionLabel ?? shown ?? p.value ?? "";
    if (pin && answer && !agrees(answer, pin)) flags.push("mismatch");
    if (p.action === "fill" && p.confidence < UNSURE && p.key !== "person") flags.push("unsure");
    const failed = r.failed.find((f) => f.selector === p.selector);
    if (failed) flags.push("failed");
    if (r.missingRequired.includes(p.label) || (p.required && !shown && p.kind !== "file")) flags.push("empty");
    if (r.reviews.some((x) => x.selector === p.selector) || r.drafts.some((x) => x.selector === p.selector)) flags.push("open");
    if (p.key === "person") flags.push("edited");
    return {
      selector: p.selector,
      kind: p.kind,
      label: p.label,
      section: d?.section ?? "",
      hint: d?.hint ?? "",
      required: p.required,
      options,
      maxLength: d?.maxLength ?? null,
      context: contextOf(labels, i),
      planned: p.value ?? "",
      plannedLabel: p.optionLabel,
      shown,
      action: r.fields[i]?.action ?? p.action,
      key: p.key,
      confidence: p.confidence,
      note: p.note,
      category,
      categoryLabel: category ? CATEGORY_LABEL[category] : null,
      pinned: pin,
      suggestion: pin && flags.includes("mismatch") ? suggestion(options, pin) : null,
      locked: category === "work_auth" ? "Work authorization comes from your jev profile, one answer per country. Change it in Settings, under Your details for auto-apply." : p.kind === "file" ? "Files are attached by jev." : null,
      flags,
      why: failed?.why ?? r.reviews.find((x) => x.selector === p.selector)?.why ?? null,
    };
  });
  const fields = all.filter((f): f is ReviewField => f !== null);
  const mustConfirm = fields.filter((f) => f.flags.some((x) => x === "sensitive" || x === "mismatch" || x === "unsure")).map((f) => f.selector);
  return { jobId, company: r.company, title: r.title, ats: r.ats, url: r.url, ready: r.ready, state: r.state, reason: r.resolution?.reason || r.reason, page: r.page, hasNext: r.hasNext, takeHome: r.takeHome, fields, mustConfirm };
}

/* ── jev's Chrome, hidden but there ─────────────────────────────── */

// jev starts its own Chrome as a real window hidden the way Cmd-H hides an app (JEV_BACKGROUND=1):
// nothing takes the screen while forms are filled, and a form left for the person can be shown.
// A Chrome Lookly used to start headless has no window to show, so it is closed once, when no form
// is being worked on; jev then starts the hidden one.
const CDP_PORT = Number(process.env.JEV_CDP_PORT || 9333);
const jevEnv = () => ({ ...process.env, JEV_BACKGROUND: "1" });

async function retireHeadless(): Promise<void> {
  try {
    const v = (await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`, { signal: AbortSignal.timeout(1500) })).json()) as { Browser?: string; webSocketDebuggerUrl: string };
    if (!/Headless/i.test(v.Browser ?? "")) return;
    await new Promise<void>((resolve) => {
      const ws = new WebSocket(v.webSocketDebuggerUrl);
      const done = () => (clearTimeout(timer), resolve());
      const timer = setTimeout(done, 2000);
      ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: "Browser.close" }));
      ws.onclose = done;
      ws.onerror = done;
    });
  } catch {
    /* no Chrome on jev's port: jev starts one */
  }
}

const tsxOf = (dir: string) => path.join(dir, "node_modules", ".bin", process.platform === "win32" ? "tsx.cmd" : "tsx");

/** Runs one short jev command outside the task queue (it does not take the browser): show, needs, mark. */
async function jevQuick(args: string[], timeoutMs = 30_000): Promise<{ code: number; output: string }> {
  const st = jevState();
  const tsx = tsxOf(st.path);
  if (!st.found || !existsSync(tsx)) throw new Error(`No usable jev-job-search checkout at ${st.path}.`);
  return new Promise((resolve) => {
    const child = spawn(tsx, ["src/cli.ts", ...args], { cwd: st.path, env: jevEnv(), stdio: ["ignore", "pipe", "pipe"] });
    const timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs);
    let output = "";
    child.stdout.on("data", (b: Buffer) => (output += b.toString()));
    child.stderr.on("data", (b: Buffer) => (output += b.toString()));
    child.on("close", (c) => (clearTimeout(timer), resolve({ code: c ?? 1, output })));
    child.on("error", (err) => (clearTimeout(timer), resolve({ code: 1, output: err.message })));
  });
}

const lastJson = <T>(output: string): T | null => {
  const at = output.lastIndexOf("\n{");
  const text = output.slice(at >= 0 ? at + 1 : output.indexOf("{")).trim();
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
};

/** Brings one job's form to the front of jev's Chrome, showing the window. */
export async function show(jobId: string): Promise<{ shown: boolean; why: string | null }> {
  const { output } = await jevQuick(["show", safeId(jobId), "--json"]);
  return lastJson<{ shown: boolean; why: string | null }>(output) ?? { shown: false, why: /unknown command/i.test(output) ? "This jev checkout has no show command. Update jev-job-search." : output.trim().split("\n").pop() || "jev did not answer." };
}

/** Hides jev's Chrome again. */
export async function hideChrome(): Promise<{ shown: boolean; why: string | null }> {
  const { output } = await jevQuick(["show", "--hide", "--json"]);
  return lastJson<{ shown: boolean; why: string | null }>(output) ?? { shown: false, why: null };
}

/* ── what jev knows about the person ────────────────────────────── */

const INFO = { profile: "profile.json", policy: "policy.json" } as const;
export type InfoKind = keyof typeof INFO;

/** jev's profile (who you are, your standing answers) and policy (what the unattended run may apply to), as they are on disk. */
export function info(): Record<InfoKind, unknown> {
  const read = (file: string) => {
    const f = path.join(root, "data", file);
    return existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as unknown) : null;
  };
  return { profile: read(INFO.profile), policy: read(INFO.policy) };
}

/**
 * Saves a changed profile or policy through jev's own `put`, which checks it against jev's schema and
 * keeps the file before it as .bak. A file jev would not accept is never written; its reasons come back.
 */
export async function putInfo(kind: InfoKind, value: unknown): Promise<{ ok: true }> {
  if (busy) throw new Error("jev is working on a form. Save again when it has finished.");
  const dir = path.join(DATA_DIR, "tmp");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `put-${kind}-${Date.now()}.json`);
  writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
  try {
    const { code, output } = await jevQuick(["put", kind, "--file", file]);
    if (code !== 0) throw new Error(/unknown command/i.test(output) ? "This jev checkout has no put command. Update jev-job-search." : `jev did not accept it:\n${output.trim().split("\n").slice(-8).join("\n")}`);
    return { ok: true };
  } finally {
    rmSync(file, { force: true });
  }
}

/* ── running jev ────────────────────────────────────────────────── */

export type Task = { id: string; jobId: string; step: "prepare" | "amend" | "send" | "close" | "skip" | "auto" | "resume" | "answer" | "settle"; state: "running" | "done" | "failed"; startedAt: string; finishedAt: string | null; output: string; result: unknown };
const tasks = new Map<string, Task>();
let busy: string | null = null;

export const taskOf = (id: string) => tasks.get(id) ?? null;
export const activeTask = () => (busy ? (tasks.get(busy) ?? null) : null);

/** jev holds one run at a time (its run lock), so Lookly starts one jev command at a time too. */
function runJev(jobId: string, step: Task["step"], args: string[], timeoutMs: number, after?: (t: Task) => unknown): Task {
  if (busy) throw new Error("jev is already working on another step. Wait for it to finish.");
  const st = jevState();
  if (!st.found) throw new Error(`No jev-job-search checkout at ${st.path}. Set the path in Settings.`);
  const t: Task = { id: randomUUID(), jobId, step, state: "running", startedAt: new Date().toISOString(), finishedAt: null, output: "", result: null };
  tasks.set(t.id, t);
  busy = t.id;
  const tsx = tsxOf(st.path);
  if (!existsSync(tsx)) {
    busy = null;
    tasks.delete(t.id);
    throw new Error(`jev's dependencies are not installed. Run npm install in ${st.path}.`);
  }
  void (step === "close" || step === "skip" ? Promise.resolve() : retireHeadless()).then(() => start(t, tsx, st.path, args, timeoutMs, after));
  return t;
}

function start(t: Task, tsx: string, cwd: string, args: string[], timeoutMs: number, after?: (t: Task) => unknown) {
  const child = spawn(tsx, ["src/cli.ts", ...args], { cwd, env: jevEnv(), stdio: ["ignore", "pipe", "pipe"] });
  const timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs);
  const take = (b: Buffer) => {
    t.output = (t.output + b.toString()).slice(-40_000);
  };
  child.stdout.on("data", take);
  child.stderr.on("data", take);
  child.on("close", async (code) => {
    clearTimeout(timer);
    try {
      if (after) t.result = await after({ ...t, state: code === 0 ? "done" : "failed" });
    } catch (err) {
      t.output += `\n${err instanceof Error ? err.message : String(err)}`;
      code = 1;
    }
    // The task reads as finished only once its result is on record.
    t.state = code === 0 ? "done" : "failed";
    t.finishedAt = new Date().toISOString();
    busy = null;
  });
  child.on("error", (err) => {
    t.state = "failed";
    t.output += `\n${err.message}`;
    busy = null;
  });
}

const safeId = (id: string) => {
  if (!/^[\w.-]+$/.test(id)) throw new Error("Not a job id.");
  return id;
};

/**
 * Fills a form the whole way: jev's `apply` without --submit fills each page, answers the questions
 * its first pass leaves open (from its answer memory, or by Claude), walks to the last page and checks
 * every value. A plain `fill` stops after page one with those questions unanswered, and jev will not
 * send a form in that state. Nothing is sent here.
 */
export function prepare(jobId: string): Task {
  return runJev(safeId(jobId), "prepare", ["apply", jobId], JEV.fillTimeoutMs * 2);
}

/** The applications jev sent since a moment, put on Lookly's record. One the record already holds is left alone. */
async function recordApplied(since: string, detail: string): Promise<number> {
  let n = 0;
  for (const job of queue().filter((j) => j.status === "applied" && !!j.appliedAt && j.appliedAt >= since)) {
    const existing = await one<{ id: number }>("SELECT id FROM applications WHERE jev_id = ?", [job.id]);
    if (existing) continue;
    const id = await createApplication({ company: job.company, role: job.title, url: job.url, location: job.location || null, source: "jev", applied_at: job.appliedAt!.slice(0, 10), jev_id: job.id });
    await addEvent(id, { kind: "applied", at: job.appliedAt!, detail });
    n++;
  }
  return n;
}

/**
 * Applications with nobody reviewing them: jev's own `daily` run, which fills, answers and sends one
 * form at a time inside the person's standing policy (data/policy.json) and jev's daily limits, and
 * stops at the first sign a site is asking for a person. A form jev is not sure of is not sent: it is
 * left for review. New jobs are not searched for here; the queue is used as it is.
 */
export function autoApply(target: number): Task {
  if (!existsSync(path.join(root, "data", "policy.json"))) throw new Error("jev has no standing policy yet (data/policy.json). Run /daily in Claude Code inside jev-job-search once to write it; jev will not send unattended without one.");
  const n = Math.max(1, Math.min(JEV.autoMax, Math.round(target)));
  const minutes = Math.min(JEV.autoMaxMinutes, n * JEV.autoMinutesEach);
  const since = new Date().toISOString();
  return runJev("auto", "auto", ["daily", "--target", String(n), "--max-minutes", String(minutes), "--no-discover"], (minutes + 10) * 60_000, async () => {
    const recorded = await recordApplied(since, "sent by jev's unattended run, inside your standing policy");
    const now = queue();
    return { applied: now.filter((j) => j.status === "applied" && !!j.appliedAt && j.appliedAt >= since).length, recorded, forYou: now.filter((j) => j.prepared && j.status !== "applied").length };
  });
}

/** Asks a running unattended run to stop after the application it is on. */
export function stopAuto(): Promise<{ asked: boolean }> {
  const st = jevState();
  const tsx = path.join(st.path, "node_modules", ".bin", process.platform === "win32" ? "tsx.cmd" : "tsx");
  if (activeTask()?.step !== "auto" || !existsSync(tsx)) return Promise.resolve({ asked: false });
  return new Promise((resolve) => {
    const child = spawn(tsx, ["src/cli.ts", "daily", "--stop"], { cwd: st.path, env: process.env, stdio: "ignore" });
    child.on("close", (code) => resolve({ asked: code === 0 }));
    child.on("error", () => resolve({ asked: false }));
  });
}

export const Edit = z.object({ selector: z.string().min(1), value: z.string() });

/** Writes the person's answers through jev. Each value is checked against the field's own options first. */
export async function amend(jobId: string, edits: z.infer<typeof Edit>[]): Promise<Task> {
  if (!jevState().amend) throw new Error("This jev checkout has no amend command (src/browser/amend.ts). Update jev-job-search to a version that has it.");
  const r = await review(safeId(jobId));
  const values = edits.map((e) => {
    const f = r.fields.find((x) => x.selector === e.selector);
    if (!f) throw new Error("A field you changed is no longer on the form. Prepare it again.");
    if (f.locked) throw new Error(`${f.label}: ${f.locked}`);
    if (f.options.length && (f.kind === "select" || f.kind === "radio" || f.kind === "combobox")) {
      const o = f.options.find((x) => x.value === e.value) ?? f.options.find((x) => x.label === e.value);
      if (!o) throw new Error(`${f.label}: "${e.value}" is not one of its options.`);
      return { selector: f.selector, kind: f.kind, value: o.value, optionLabel: o.label };
    }
    if (f.maxLength && e.value.length > f.maxLength) throw new Error(`${f.label}: at most ${f.maxLength} characters.`);
    return { selector: f.selector, kind: f.kind, value: e.value, optionLabel: null };
  });
  const dir = path.join(DATA_DIR, "tmp");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `amend-${jobId}-${Date.now()}.json`);
  writeFileSync(file, JSON.stringify(values), { mode: 0o600 });
  return runJev(jobId, "amend", ["amend", jobId, "--values", file, "--json"], JEV.stepTimeoutMs, (t) => {
    rmSync(file, { force: true });
    const json = t.output.slice(t.output.indexOf("{"), t.output.lastIndexOf("}") + 1);
    return json ? JSON.parse(json) : null;
  });
}

/**
 * Sends a form through jev's own submit, which refuses unless the form is ready. The application goes
 * on Lookly's record only once jev's queue says it was applied: a click is not an application.
 */
export async function send(jobId: string, confirmed: string[]): Promise<Task> {
  const job = queue().find((j) => j.id === safeId(jobId));
  if (!job) throw new Error("That job is not in jev's queue.");
  const r = await review(jobId);
  // The review screen's own rule, checked again here: every sensitive or doubtful field was looked at by the person.
  const unseen = r.fields.filter((f) => r.mustConfirm.includes(f.selector) && !confirmed.includes(f.selector));
  if (unseen.length) throw new Error(`Confirm these first: ${unseen.map((f) => f.label.slice(0, 40)).join("; ")}`);
  if (!r.ready) throw new Error(`jev does not consider this form ready: ${r.reason ?? "fields are still open"}. Fix them first.`);
  return runJev(jobId, "send", ["submit", jobId], JEV.stepTimeoutMs, async () => {
    const now = queue().find((j) => j.id === jobId);
    if (now?.status !== "applied") return { applied: false, status: now?.status ?? "unknown" };
    const at = new Date().toISOString();
    const existing = await one<{ id: number }>("SELECT id FROM applications WHERE jev_id = ?", [jobId]);
    const id = existing?.id ?? (await createApplication({ company: job.company, role: job.title, url: job.url, location: job.location || null, source: "jev", applied_at: at.slice(0, 10), jev_id: jobId }));
    await addEvent(id, { kind: "applied", at, detail: "sent through jev after your review" });
    return { applied: true, applicationId: id };
  });
}

/** Takes a job out of jev's queue through jev's own `mark`: a posting that closed, or one the person does not want. */
export function skip(jobId: string, reason: string): Task {
  return runJev(safeId(jobId), "skip", ["mark", jobId, "--status", "skipped", "--reason", reason.slice(0, 200)], 30_000);
}

export function closeTab(jobId: string): Task {
  return runJev(safeId(jobId), "close", ["close", jobId], 30_000);
}

/* ── today: the run, and what waits for the person ──────────────── */

export type TodoCard = { id: string; company: string; title: string; url: string; ats: string; kind: TodoKind; todo: string; detail: string | null; openInChrome: boolean; prepared: boolean; since: string; evidence: string | null };
export type RunState = { by: "lookly" | "elsewhere"; command: string; startedAt: string; task: Task | null } | null;
export type Today = { run: RunState; counts: { sentToday: number; needsYou: number; inQueue: number }; cost: { jev: number; writer: number }; todos: TodoCard[]; queueTop: QueueJob[]; policyTarget: number | null };

const localDay = (iso: string) => new Date(iso).toLocaleDateString("en-CA");

/** What jev and its Claude writer spent today, from jev's own usage logs. */
export function costToday(now = new Date()): { jev: number; writer: number } {
  const day = now.toLocaleDateString("en-CA");
  const sum = (file: string, key: "cost" | "costUsd") => {
    const f = path.join(runs(), file);
    if (!existsSync(f)) return 0;
    let total = 0;
    for (const line of readFileSync(f, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const d = JSON.parse(line) as { at?: string; cost?: number; costUsd?: number };
        if (d.at && localDay(d.at) === day) total += Number(d[key] ?? 0) || 0;
      } catch {
        /* a torn last line while jev writes */
      }
    }
    return Math.round(total * 100) / 100;
  };
  return { jev: sum("jev-usage.jsonl", "cost"), writer: sum("writer-usage.jsonl", "costUsd") };
}

/** A jev run that holds the browser, Lookly's or one started elsewhere (the schedule, a terminal). */
function runNow(): RunState {
  const mine = activeTask();
  if (mine && mine.step !== "close" && mine.step !== "skip") return { by: "lookly", command: mine.step, startedAt: mine.startedAt, task: mine };
  const lock = path.join(runs(), "run.lock");
  if (!existsSync(lock)) return null;
  try {
    const r = JSON.parse(readFileSync(lock, "utf8")) as { pid: number; command: string; startedAt: string };
    process.kill(r.pid, 0);
    return { by: "elsewhere", command: r.command, startedAt: r.startedAt, task: null };
  } catch {
    return null;
  }
}

/**
 * Forms that are open in jev's Chrome now, by job: the ones jev has on record, and ones it stopped
 * watching (it timed out waiting) whose tab is still there, found by the posting's address. Chrome's
 * tab list is only read here; showing a tab is jev's own `show`.
 */
async function openTabs(jobs: QueueJob[]): Promise<Set<string>> {
  const open = new Set<string>();
  try {
    for (const id of Object.keys(JSON.parse(readFileSync(path.join(runs(), "browser-session.json"), "utf8")) as Record<string, unknown>)) open.add(id);
  } catch {
    /* no forms on record */
  }
  try {
    const tabs = ((await (await fetch(`http://127.0.0.1:${CDP_PORT}/json`, { signal: AbortSignal.timeout(1000) })).json()) as { type: string; url: string }[]).filter((t) => t.type === "page");
    for (const j of jobs) if (!open.has(j.id) && tabs.some((t) => samePosting(j.url, t.url))) open.add(j.id);
  } catch {
    /* jev's Chrome is not running */
  }
  return open;
}

/** An email on Lookly's record from the company since the submit: the best sign an unconfirmed application went. */
async function evidenceFor(company: string, since: string): Promise<string | null> {
  const row = await one<{ subject: string | null; at: string; kind: string }>(
    `SELECT e.subject, e.at, e.kind FROM events e JOIN applications a ON a.id = e.application_id
     WHERE e.gmail_id IS NOT NULL AND e.at >= ? AND (lower(a.company) = lower(?) OR lower(?) LIKE lower(a.company) || ' %' OR lower(a.company) LIKE lower(?) || ' %')
     ORDER BY e.at LIMIT 1`,
    [since.slice(0, 10), company, company, company],
  );
  return row ? `Lookly has an email from ${company} on ${new Date(row.at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}${row.subject ? `: "${row.subject.slice(0, 80)}"` : ""}` : null;
}

let recordedAt = 0;

export async function today(): Promise<Today> {
  const jobs = queue();
  // Applications a run sent, wherever it was started, go on the record. One already there is left alone.
  if (Date.now() - recordedAt > 60_000) {
    recordedAt = Date.now();
    await recordApplied(new Date(Date.now() - 30 * 86_400_000).toISOString(), "sent by jev");
  }
  const tabs = await openTabs(jobs.filter((j) => WAITING.has(j.status)));
  const todos: TodoCard[] = [];
  for (const j of jobs) {
    const t = todoOf({ status: j.status, statusReason: j.statusReason, waitingFor: j.waitingFor, company: j.company, ats: j.ats });
    if (t.kind === "none") continue;
    todos.push({ id: j.id, company: j.company, title: j.title, url: j.url, ats: j.ats, kind: t.kind, todo: t.title, detail: t.detail, openInChrome: (t.openInChrome || t.kind === "by_hand") && tabs.has(j.id), prepared: j.prepared, since: j.updatedAt, evidence: t.kind === "unconfirmed" ? await evidenceFor(j.company, j.updatedAt || new Date().toISOString()) : null });
  }
  todos.sort((a, b) => TODO_ORDER.indexOf(a.kind) - TODO_ORDER.indexOf(b.kind) || b.since.localeCompare(a.since));
  const day = new Date().toLocaleDateString("en-CA");
  const queued = jobs.filter((j) => j.status === "queued").sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  let policyTarget: number | null = null;
  try {
    policyTarget = (info().policy as { target?: number } | null)?.target ?? null;
  } catch {
    policyTarget = null;
  }
  return {
    run: runNow(),
    counts: { sentToday: jobs.filter((j) => j.status === "applied" && j.appliedAt && localDay(j.appliedAt) === day).length, needsYou: todos.length, inQueue: queued.length },
    cost: costToday(),
    todos,
    queueTop: queued.slice(0, 25),
    policyTarget,
  };
}

/** The questions one set-aside job's form left open, from jev's own `needs`. */
export async function questions(jobId: string): Promise<{ question: string; kind: "ask" | "profile" | "sign"; options: string[]; canRemember: boolean; note: string }[]> {
  const { code, output } = await jevQuick(["needs"], 60_000);
  if (code !== 0) throw new Error(/unknown command/i.test(output) ? "This jev checkout has no needs command. Update jev-job-search." : "jev could not list the open questions.");
  const needs = JSON.parse(output.slice(output.indexOf("{"))) as { questions: { id: string; items: { question: string; kind: "ask" | "profile" | "sign"; options: string[]; canRemember: boolean; note: string }[] }[] };
  return needs.questions.find((x) => x.id === safeId(jobId))?.items ?? [];
}

export const Answer = z.object({ question: z.string().min(1).max(700), answer: z.string().min(1).max(4000), remember: z.boolean() });

/** Saves answers through jev's `answer`: kept ones become standing answers, and the job goes back in the queue. */
export function answer(jobId: string, answers: z.infer<typeof Answer>[]): Task {
  const dir = path.join(DATA_DIR, "tmp");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `answer-${safeId(jobId)}-${Date.now()}.json`);
  writeFileSync(file, JSON.stringify(answers), { mode: 0o600 });
  return runJev(jobId, "answer", ["answer", jobId, "--file", file], 60_000, (t) => {
    rmSync(file, { force: true });
    if (t.state !== "done") throw new Error(t.output.trim().split("\n").pop() || "jev did not take the answers");
    return lastJson(t.output);
  });
}

/** After the person did the step on the page: jev watches the form, records it when it is sent, and sends a signed-in form when ready. */
export function resume(jobId: string): Task {
  return runJev(safeId(jobId), "resume", ["resume", jobId, "--submit"], JEV.fillTimeoutMs * 2, async () => {
    const recorded = await recordApplied(new Date(Date.now() - 86_400_000).toISOString(), "sent by jev after you finished the page");
    return { applied: queue().find((j) => j.id === jobId)?.status === "applied", recorded };
  });
}

/**
 * Settles a form whose Submit was never confirmed, or one jev gave up on: the person says it went
 * (it is recorded as applied), or that it did not (it goes back in the queue to be filled again).
 */
export function settle(jobId: string, outcome: "sent" | "retry"): Task {
  const args = outcome === "sent" ? ["mark", safeId(jobId), "--status", "applied", "--reason", "you confirmed it went through"] : ["mark", safeId(jobId), "--status", "queued", "--reason", "back in the queue: you said it was not sent"];
  return runJev(jobId, "settle", args, 30_000, async () => (outcome === "sent" ? { recorded: await recordApplied(new Date(Date.now() - 60_000).toISOString(), "you confirmed it went through") } : { requeued: true }));
}
