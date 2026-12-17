/**
 * Auto-apply's doors, checked through the real handler against a stand-in jev checkout: a temp folder
 * with a queue, run files and a small fake cli.ts, so no real browser, queue or profile is touched.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const jevDir = mkdtempSync(path.join(tmpdir(), "lookly-jev-"));
const lookData = mkdtempSync(path.join(tmpdir(), "lookly-data-"));
process.env.JEV_PATH = jevDir;
process.env.LOOKLY_DATA = lookData;
// Nothing listens here, so the bridge never reaches the person's real jev Chrome on 9333.
process.env.JEV_CDP_PORT = "1";
delete process.env.LOOKLY_HOSTED;

const now = new Date().toISOString();
const job = (id: string, company: string, status: string, over: Record<string, unknown> = {}) => ({
  job: { id, company, title: "Software Engineer Intern", url: `https://jobs.example/${id}`, ats: "greenhouse", locations: ["Remote"], postedAt: null },
  fit: { score: 80, reasons: [] },
  status,
  statusReason: null,
  appliedAt: null,
  waitingFor: null,
  updatedAt: now,
  ...over,
});

mkdirSync(path.join(jevDir, "data", "runs"), { recursive: true });
mkdirSync(path.join(jevDir, "src"), { recursive: true });
mkdirSync(path.join(jevDir, "node_modules", ".bin"), { recursive: true });
symlinkSync(path.resolve("node_modules", ".bin", "tsx"), path.join(jevDir, "node_modules", ".bin", "tsx"));
writeFileSync(path.join(jevDir, "package.json"), JSON.stringify({ name: "jev-stand-in", type: "module" }));
writeFileSync(path.join(jevDir, "data", "policy.json"), JSON.stringify({ target: 25, minPay: "35/h" }));
writeFileSync(
  path.join(jevDir, "data", "queue.json"),
  JSON.stringify({
    entries: [
      job("q1", "Acme", "queued"),
      job("q2", "Globex", "queued", { fit: { score: 95, reasons: [] } }),
      job("sent1", "Initech", "applied", { appliedAt: now }),
      job("code1", "Anduril", "awaiting_user_action", { waitingFor: "human_code", statusReason: "The site emailed you a code." }),
      job("unc1", "Handshake", "submission_unknown", { statusReason: "Submit clicked, no confirmation" }),
      job("ask1", "Ninja", "needs_review", { statusReason: "empty: How many hours a week can you work?" }),
      job("skip1", "GreenLancer", "skipped", { statusReason: "pay below your floor" }),
    ],
  }),
);
writeFileSync(path.join(jevDir, "data", "runs", "browser-session.json"), JSON.stringify({ code1: { targetId: "T1" } }));
writeFileSync(path.join(jevDir, "data", "runs", "jev-usage.jsonl"), [JSON.stringify({ at: now, cost: 0.1 }), JSON.stringify({ at: "2020-01-01T12:00:00Z", cost: 9 }), '{"at":"torn'].join("\n"));
writeFileSync(path.join(jevDir, "data", "runs", "writer-usage.jsonl"), JSON.stringify({ at: now, costUsd: 0.25 }) + "\n");
// The stand-in jev: just the commands Lookly calls, each a plain change to queue.json.
writeFileSync(
  path.join(jevDir, "src", "cli.ts"),
  `import { readFileSync, writeFileSync } from "node:fs";
const [cmd, id, ...rest] = process.argv.slice(2);
const flag = (n: string) => { const i = rest.indexOf(n); return i < 0 ? undefined : rest[i + 1]; };
const file = "data/queue.json";
const q = JSON.parse(readFileSync(file, "utf8"));
const set = (status: string, reason: string | null) => {
  const e = q.entries.find((x: any) => x.job.id === id);
  if (!e) { console.error("No such job " + id); process.exit(1); }
  Object.assign(e, { status, statusReason: reason, updatedAt: new Date().toISOString(), appliedAt: status === "applied" ? new Date().toISOString() : e.appliedAt });
  writeFileSync(file, JSON.stringify(q));
};
if (cmd === "mark") { set(flag("--status")!, flag("--reason") ?? null); console.log("ok"); }
else if (cmd === "answer") {
  const answers = JSON.parse(readFileSync(flag("--file")!, "utf8"));
  writeFileSync("data/answered.json", JSON.stringify(answers));
  set("queued", "answered in Lookly");
  console.log(JSON.stringify({ saved: answers.length, requeued: true }));
} else if (cmd === "needs") console.log(JSON.stringify({ questions: [{ id: "ask1", items: [{ question: "How many hours a week can you work?", kind: "ask", options: [], canRemember: true, note: "" }] }] }));
else if (cmd === "show") { console.log(JSON.stringify({ shown: false, why: "jev's Chrome is not running." })); process.exit(1); }
else { console.error("unknown command " + cmd); process.exit(1); }
`,
);

const { useMemoryDb } = await import("./db.js");
const { handle } = await import("./app.js");
const { SERVER } = await import("./config.js");
await useMemoryDb();

const server = createServer(async (req, res) => {
  if (!(await handle(req, res))) {
    res.writeHead(404);
    res.end();
  }
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const port = (server.address() as AddressInfo).port;
// The local app answers only to its own host names, so the Host header is set by hand.
const own = `localhost:${SERVER.port}`;

function call(method: string, p: string, body?: unknown, origin: string | null = `http://${own}`): Promise<{ status: number; json: any }> {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const headers: Record<string, string> = { host: own };
    if (data) headers["content-type"] = "application/json";
    if (origin) headers.origin = origin;
    const req = request({ host: "127.0.0.1", port, path: p, method, headers }, (res) => {
      let text = "";
      res.on("data", (b: Buffer) => (text += b.toString()));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, json: text ? JSON.parse(text) : null }));
    });
    req.on("error", reject);
    req.end(data);
  });
}

/** Starts a jev step and waits for it to finish. */
async function step(p: string, body: unknown = {}) {
  const r = await call("POST", p, body);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  for (let i = 0; i < 200; i++) {
    const t = await call("GET", `/api/jev/task/${r.json.id}`);
    if (t.json.state !== "running") return t.json as { state: string; output: string; result: unknown };
    await new Promise((s) => setTimeout(s, 100));
  }
  throw new Error("the jev step never finished");
}

const statusOf = (id: string) => (JSON.parse(readFileSync(path.join(jevDir, "data", "queue.json"), "utf8")).entries as { job: { id: string }; status: string }[]).find((e) => e.job.id === id)?.status;

test.after(() => {
  server.close();
  rmSync(jevDir, { recursive: true, force: true });
  rmSync(lookData, { recursive: true, force: true });
});

test("today counts what was sent, what waits on the person, and the queue", async () => {
  const r = await call("GET", "/api/jev/today");
  assert.equal(r.status, 200);
  const t = r.json;
  assert.deepEqual(t.counts, { sentToday: 1, needsYou: 3, inQueue: 2 });
  assert.deepEqual(t.cost, { jev: 0.1, writer: 0.25 });
  assert.equal(t.policyTarget, 25);
  assert.equal(t.run, null);
  assert.deepEqual(t.queueTop.map((j: { id: string }) => j.id), ["q2", "q1"], "best fit first");
  const kinds = Object.fromEntries(t.todos.map((x: { id: string; kind: string }) => [x.id, x.kind]));
  assert.deepEqual(kinds, { code1: "code", unc1: "unconfirmed", ask1: "questions" });
  assert.equal(t.todos.find((x: { id: string }) => x.id === "code1").openInChrome, true, "its tab is still open");
  assert.ok(!t.todos.some((x: { id: string }) => x.id === "skip1"), "a skipped job is not a to-do");
});

test("a sent job from any run goes on Lookly's record once", async () => {
  const apps = await call("GET", "/api/applications");
  const jevApps = (apps.json.items ?? apps.json).filter((a: { jev_id?: string | null }) => a.jev_id === "sent1");
  assert.equal(jevApps.length, 1);
});

test("changes are refused from another page, and without JSON", async () => {
  assert.equal((await call("POST", "/api/jev/settle/unc1", { outcome: "sent" }, "http://evil.example")).status, 403);
  assert.equal((await call("POST", "/api/jev/settle/unc1", { outcome: "sent" }, null)).status, 403);
  assert.equal((await call("POST", "/api/jev/settle/unc1", { outcome: "maybe" })).status, 400);
  assert.equal(statusOf("unc1"), "submission_unknown");
});

test("open questions come from jev, and answers put the job back in the queue", async () => {
  const qs = await call("GET", "/api/jev/questions/ask1");
  assert.equal(qs.status, 200);
  assert.equal(qs.json[0].question, "How many hours a week can you work?");
  const t = await step("/api/jev/answer/ask1", { answers: [{ question: "How many hours a week can you work?", answer: "40", remember: true }] });
  assert.equal(t.state, "done", t.output);
  assert.equal(statusOf("ask1"), "queued");
  assert.deepEqual(JSON.parse(readFileSync(path.join(jevDir, "data", "answered.json"), "utf8")), [{ question: "How many hours a week can you work?", answer: "40", remember: true }]);
  assert.equal((await call("POST", "/api/jev/answer/ask1", { answers: [] })).status, 400);
});

test("an unconfirmed submission is settled as sent and recorded", async () => {
  const t = await step("/api/jev/settle/unc1", { outcome: "sent" });
  assert.equal(t.state, "done", t.output);
  assert.equal(statusOf("unc1"), "applied");
  assert.deepEqual(t.result, { recorded: 1 });
  const today = await call("GET", "/api/jev/today");
  assert.equal(today.json.counts.sentToday, 2);
  assert.ok(!today.json.todos.some((x: { id: string }) => x.id === "unc1"));
});

test("Not sent puts a job back in the queue", async () => {
  const t = await step("/api/jev/settle/code1", { outcome: "retry" });
  assert.equal(t.state, "done", t.output);
  assert.equal(statusOf("code1"), "queued");
});

test("showing a form when jev's Chrome is closed says why instead of failing", async () => {
  const r = await call("POST", "/api/jev/show/code1", {});
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { shown: false, why: "jev's Chrome is not running." });
});
