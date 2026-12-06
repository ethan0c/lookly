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
