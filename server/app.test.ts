/**
 * The hosted app's doors, checked through the real handler with an in-memory database.
 * HOSTED is read when config.ts loads, so the environment is set before the import.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

process.env.LOOKLY_HOSTED = "1";
process.env.OWNER_EMAIL = "owner@example.com";
process.env.CRON_SECRET = "cron-secret-for-tests";

const { useMemoryDb } = await import("./db.js");
const { handle } = await import("./app.js");
const { sessionCookie } = await import("./auth.js");
await useMemoryDb();

const server = createServer(async (req, res) => {
  if (!(await handle(req, res))) {
    res.writeHead(404);
    res.end();
  }
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const host = new URL(base).host;
const cookie = (email: string) => sessionCookie(email).split(";")[0]!;
// The handler builds its own origin from the forwarded proto, as behind Vercel's proxy.
const call = (path: string, init: RequestInit & { headers?: Record<string, string> } = {}) => fetch(base + path, { redirect: "manual", ...init, headers: { "x-forwarded-proto": "https", ...init.headers } });

test.after(() => server.close());

test("the API wants a sign-in", async () => {
  assert.equal((await call("/api/stats")).status, 401);
});

test("the owner's session opens it, anyone else's does not", async () => {
  assert.equal((await call("/api/stats", { headers: { cookie: cookie("owner@example.com") } })).status, 200);
  assert.equal((await call("/api/stats", { headers: { cookie: cookie("someone@example.com") } })).status, 401);
  assert.equal((await call("/api/stats", { headers: { cookie: "lookly_session=forged.value" } })).status, 401);
});

test("a change from another site is refused even with the owner's cookie", async () => {
  const headers = { cookie: cookie("owner@example.com"), "content-type": "application/json" };
  const body = JSON.stringify({ company: "A", role: "B" });
  assert.equal((await call("/api/applications", { method: "POST", body, headers: { ...headers, origin: "https://evil.example" } })).status, 403);
  assert.equal((await call("/api/applications", { method: "POST", body, headers: { ...headers, origin: `https://${host}` } })).status, 200);
});

test("the cron route needs the cron secret", async () => {
  assert.equal((await call("/api/cron/sync")).status, 401);
  const ok = await call("/api/cron/sync", { headers: { authorization: "Bearer cron-secret-for-tests" } });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { skipped: "Gmail is not connected" });
});

test("auto-apply is not offered by the hosted app", async () => {
  assert.equal((await call("/api/jev/queue", { headers: { cookie: cookie("owner@example.com") } })).status, 404);
});

test("Vercel's rewrite markers become the original path again", async () => {
  const { originalUrl } = await import("../api/index.js");
  assert.equal(originalUrl("/api?__api=cron/sync&path=cron/sync"), "/api/cron/sync");
  assert.equal(originalUrl("/api?__oauth=1&code=abc&state=xyz"), "/oauth/callback?code=abc&state=xyz");
  assert.equal(originalUrl("/api?__auth=login"), "/auth/login");
  assert.equal(originalUrl("/api/stats"), "/api/stats");
});

test("the new screens' routes answer: filters, pay, audit, merge, export and deletion", async () => {
  const headers = { cookie: cookie("owner@example.com"), "content-type": "application/json", origin: `https://${host}` };
  const post = async (path: string, body: unknown) => call(path, { method: "POST", body: JSON.stringify(body), headers });
  const get = async <T>(path: string) => (await call(path, { headers })).json() as Promise<T>;
  const a = (await (await post("/api/applications", { company: "Acme", role: "Software Engineer Intern", applied_at: "2026-10-01" })).json()) as { id: number };
  const b = (await (await post("/api/applications", { company: "Acme", role: "SWE Intern", applied_at: "2026-10-02", employment_type: "internship" })).json()) as { id: number };

  assert.equal((await post("/api/compensation", { company: "Acme Careers", employment_type: "internship", hourly: 52, year: 2026, source_url: "javascript:alert(1)" })).status, 400);
  assert.equal((await post("/api/compensation", { company: "Acme Careers", employment_type: "internship", hourly: 52, year: 2026, source_url: "https://example.com/pay", source_name: "Example" })).status, 200);
  const list = await get<{ company: string; pay: { amount: number; unit: string } | null }[]>("/api/applications");
  assert.deepEqual(list.filter((x) => x.company === "Acme").map((x) => x.pay && [x.pay.amount, x.pay.unit]), [[52, "hour"], [52, "hour"]]);
  // Without a key the AI research is refused, not attempted.
  assert.equal((await post("/api/compensation/research", { company: "Acme", type: "internship" })).status, 400);

  const s = await get<{ total: number; topPay: { internship: unknown[]; full_time: unknown[] }; options: { cycles: string[] } }>("/api/stats?cycle=2026%E2%80%9327&type=internship");
  assert.deepEqual([s.total, s.topPay.internship.length, s.topPay.full_time.length, s.options.cycles], [2, 1, 0, ["2026–27"]]);
  assert.equal((await get<{ total: number }>("/api/stats?from=2026-10-02&to=2026-10-31")).total, 1);

  assert.equal((await post(`/api/applications/${a.id}/merge`, { from: b.id })).status, 200);
  assert.equal((await post(`/api/applications/${a.id}/merge`, { from: b.id })).status, 409);
  const audit = await get<{ merged: number; complete: boolean; gaps: string[] }>("/api/audit");
  assert.deepEqual([audit.merged, audit.complete], [1, false]);

  const xlsx = (await (await post("/api/export", { format: "xlsx" })).json()) as { file: { name: string; data: string } };
  assert.match(xlsx.file.name, /\.xlsx$/);
  assert.equal(Buffer.from(xlsx.file.data, "base64").subarray(0, 2).toString(), "PK");
  // Sheets is not connected: the answer says why and still carries the Excel file.
  const sheet = (await (await post("/api/export", { format: "sheets", ids: [a.id] })).json()) as { file?: unknown; sheetError?: string };
  assert.ok(sheet.file && /not connected/.test(sheet.sheetError ?? ""));

  assert.equal((await post("/api/settings", { scanFrom: "all", syncEvery: "weekly", notify: false })).status, 200);
  assert.equal((await get<{ range: { from: string | null } }>("/api/state")).range.from, null);
  assert.equal((await post("/api/data/delete", { what: "all" })).status, 400);
  assert.equal((await post("/api/data/delete", { what: "all", confirm: "DELETE" })).status, 200);
  assert.equal((await get<unknown[]>("/api/applications")).length, 0);
});
