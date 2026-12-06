import { test } from "node:test";
import assert from "node:assert/strict";
import { getSetting, setSetting, useMemoryDb } from "./db.js";
import { standing, createApplication, recordMail, getApplication, updateApplication, known, stats, saveInbox, pendingInbox } from "./tracker.js";
import { claimLock, releaseLock, seal, unseal } from "./db.js";
import { importRows, mapStatus, readCsv } from "./importer.js";
import { place, prunePendingInbox, sync, syncQuery } from "./sync.js";
import type { MailClient } from "./gmail.js";
import { SYNC } from "./config.js";

test("the latest reply counts, and the stage never goes back", () => {
  assert.deepEqual(standing([{ kind: "applied", at: "2026-10-01" }, { kind: "assessment", at: "2026-10-05" }, { kind: "rejection", at: "2026-10-20" }]), { status: "rejected", stage: "assessment" });
  // An old rejection read late does not undo a newer interview.
  assert.deepEqual(standing([{ kind: "interview", at: "2026-10-10" }, { kind: "rejection", at: "2026-10-02" }]), { status: "interview", stage: "interview" });
  assert.deepEqual(standing([{ kind: "confirmation", at: "2026-10-01" }]), { status: "applied", stage: "application" });
});

test("a status set by hand is not moved by email", async () => {
  await useMemoryDb();
  const id = await createApplication({ company: "Ramp", role: "SWE Intern" });
  await updateApplication(id, { status: "withdrawn" });
  await recordMail(id, "rejection", { id: "g1", subject: "Unfortunately", from: "x@ramp.com", receivedAt: Date.now() });
  assert.equal((await getApplication(id))?.status, "withdrawn");
});

test("maps the OCE tracker's statuses", () => {
  assert.deepEqual(mapStatus("Rejected after interview", "Interview"), { status: "rejected", stage: "interview", event: "rejection" });
  assert.deepEqual(mapStatus("Assessment invited", "Assessment"), { status: "assessment", stage: "assessment", event: "assessment" });
  assert.deepEqual(mapStatus("Offer expired", "Offer"), { status: "closed", stage: "offer", event: null });
  assert.deepEqual(mapStatus("Additional form required", "Application"), { status: "action", stage: "application", event: "action" });
});

test("imports a CSV once, and a second import adds nothing", async () => {
  await useMemoryDb();
  const csv = 'Company,Role,Application date,Status,Furthest evidenced stage,Update date,Job ID\nAirbnb,SWE Intern,2026-11-25,Rejected after assessment invitation,Assessment,2026-12-02,\n"Acme, Inc",Data Intern,,Applied,Application,,R123\n';
  assert.deepEqual(await importRows(readCsv(csv)), { added: 2, skipped: 0 });
  assert.deepEqual(await importRows(readCsv(csv)), { added: 0, skipped: 2 });
  const airbnb = (await known()).find((k) => k.company === "Airbnb");
  const a = await getApplication(airbnb!.id);
  assert.equal(a?.status, "rejected");
  assert.equal(a?.stage, "assessment");
});

test("a sync places a confirmation, then the rejection that follows it", async () => {
  await useMemoryDb();
  const out = { scanned: 0, added: 0, updated: 0, pending: 0, ignored: 0, failures: 0, more: false };
  await place({ id: "a", from: "no-reply@ramp.com", fromName: "Ramp", subject: "Thank you for applying to Ramp", snippet: "We received your application for the Software Engineer Intern role.", receivedAt: Date.parse("2026-11-01") }, out);
  await place({ id: "b", from: "no-reply@ramp.com", fromName: "Ramp", subject: "Your application to Ramp", snippet: "Unfortunately, we have decided not to move forward.", receivedAt: Date.parse("2026-11-20") }, out);
  assert.deepEqual([out.added, out.updated], [1, 1]);
  const app = (await getApplication((await known())[0]!.id))!;
  assert.equal(app.status, "rejected");
  assert.equal(app.timeline.length, 2);
});

test("a capped Gmail search keeps the sync checkpoint back until older mail is read", async () => {
  await useMemoryDb();
  const messages = [
    { id: "new", from: "jobs@ramp.com", fromName: "Ramp", subject: "Thank you for applying to Ramp", snippet: "We received your application for the Software Engineer Intern role.", receivedAt: Date.parse("2026-12-01") },
    { id: "old", from: "jobs@notion.so", fromName: "Notion", subject: "Thank you for applying to Notion", snippet: "We received your application for the Data Analyst Intern role.", receivedAt: Date.parse("2026-11-01") },
  ];
  const mail: MailClient = {
    email: "owner@example.com",
    async search(query, _max, seen) {
      // The sync searches in several passes; this mailbox answers the general one only.
      if (!query.includes("-category:promotions")) return { ids: [], more: false };
      const remaining = messages.filter((m) => !seen.has(m.id));
      return { ids: remaining.slice(0, 1).map((m) => m.id), more: remaining.length > 1 };
    },
    async brief(id) { return messages.find((m) => m.id === id)!; },
  };
  const first = await sync("manual", mail);
  assert.deepEqual([first.added, first.more], [1, true]);
  assert.equal(await getSetting("lastGoodSync", null), null);
  const second = await sync("manual", mail);
  assert.deepEqual([second.added, second.more], [1, false]);
  assert.ok(await getSetting("lastGoodSync", null));
  assert.equal((await known()).length, 2);
});

test("Gmail sync reads only mail from June 15, 2026 in New York onward", async () => {
  await useMemoryDb();
  const floor = Date.parse("2026-06-15T04:00:00.000Z");
  assert.equal(SYNC.earliestMailAt, floor);
  assert.ok(syncQuery(new Date(floor)).startsWith(`after:${floor / 1000} `));
  assert.match(syncQuery(new Date(floor)), /-from:reddit\.com -from:redditmail\.com/);
  let query = "";
  const mail: MailClient = {
    email: "owner@example.com",
    async search(q) { query = q; return { ids: ["before", "at"], more: false }; },
    async brief(id) {
      return { id, from: "jobs@acme.com", fromName: "Acme", subject: "Thank you for applying to Acme", snippet: "We received your application for the Software Engineer Intern role.", receivedAt: id === "before" ? floor - 1 : floor };
    },
  };
  const result = await sync("manual", mail);
  assert.ok(query.startsWith(`after:${floor / 1000} `));
  assert.deepEqual([result.scanned, result.added], [1, 1]);
  assert.equal((await known()).length, 1);
});

test("an old sync checkpoint does not skip the June 15 backfill", async () => {
  await useMemoryDb();
  await setSetting("lastGoodSync", "2026-12-01T12:00:00.000Z");
  const queries: string[] = [];
  const mail: MailClient = {
    email: "owner@example.com",
    async search(query) { if (query.includes("-category:promotions")) queries.push(query); return { ids: [], more: false }; },
    async brief() { throw new Error("No messages expected"); },
  };
  await sync("manual", mail);
  assert.ok(queries[0]?.startsWith(`after:${SYNC.earliestMailAt / 1000} `));
  assert.equal(await getSetting("syncWindowStart", ""), String(SYNC.earliestMailAt));
  await sync("manual", mail);
  assert.ok(queries[1]?.startsWith("after:"));
  assert.notEqual(queries[1], queries[0]);
});

test("new rules clear old banking mail from the review inbox", async () => {
  await useMemoryDb();
  await createApplication({ company: "Capital One", role: "Technology Internship Program" });
  const base = { sender_name: "Capital One", snippet: "Open for full details.", received_at: "2026-08-28T12:00:00.000Z", kind: null, company: "Capital One", role: null, application_id: null, state: "pending" as const, reason: "it mentions a company you applied to" };
  await saveInbox({ ...base, gmail_id: "bank", sender: "capitalone@notification.capitalone.com", subject: "You sent money with Zelle" });
  await saveInbox({ ...base, gmail_id: "career", sender: "careers@careers.capitalone.com", subject: "Action Required: Complete next steps for your Capital One application", snippet: "A pending assessment needs your attention." });
  assert.equal(await prunePendingInbox(), 1);
  assert.deepEqual((await pendingInbox()).map((m) => m.gmail_id), ["career"]);
  assert.equal(await prunePendingInbox(), 0);
});

test("weekly counts start on Monday, and a lock is held by one run at a time", async () => {
  await useMemoryDb();
  for (const d of ["2026-11-30", "2026-12-02", "2026-12-06", "2026-12-07"]) await createApplication({ company: "A", role: "B", applied_at: d });
  const s = await stats();
  assert.deepEqual(s.weekly, [{ start: "2026-11-30", n: 3 }, { start: "2026-12-07", n: 1 }]);
  const first = await claimLock("t");
  assert.ok(first);
  assert.equal(await claimLock("t"), null);
  await releaseLock("t", first!);
  assert.ok(await claimLock("t"));
});

test("a sealed secret opens again, and a tampered one does not", () => {
  const s = seal("refresh-token");
  assert.equal(unseal(s), "refresh-token");
  assert.throws(() => unseal(s.slice(0, -2) + (s.endsWith("A") ? "B" : "A")));
});
