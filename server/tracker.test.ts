import { test } from "node:test";
import assert from "node:assert/strict";
import { getSetting, setSetting, useMemoryDb } from "./db.js";
import { standing, createApplication, recordMail, getApplication, updateApplication, known, stats, saveInbox, pendingInbox } from "./tracker.js";
import { claimLock, releaseLock, seal, unseal } from "./db.js";
import { importRows, mapStatus, readCsv } from "./importer.js";
import { place, prunePendingInbox, sync, syncQuery } from "./sync.js";
import type { MailClient } from "./gmail.js";
import { SYNC } from "./config.js";
import { strFromU8, unzipSync } from "fflate";
import { canonicalCompany, roleKey, roleLikeness, type Extraction } from "./classify.js";
import { q } from "./db.js";
import { readXlsx } from "./importer.js";
import { toXlsx, workbook } from "./export.js";
import { audit, PASSES, resortInbox } from "./sync.js";
import { deleteData, ignoreEmployer, listApplications, mergeApplications, mergeDuplicates, sweepExpired } from "./tracker.js";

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

/* ── the AI reader's answers, reconciled ───────────────────────── */

const read = (over: Partial<Extraction>): Extraction => ({ classification: "application_confirmation", company: null, via: null, job_title: null, job_id: null, employment_type: null, location: null, application_date: null, event_date: null, assessment_platform: null, interview_round: null, rejection_reason: null, offered_compensation: null, recruiter_name: null, recruiter_email: null, confidence: 0.95, evidence: null, ...over });
const letter = (id: string, day: string, threadId: string | null = null) => ({ id, from: "no-reply@myworkday.com", fromName: "Workday", subject: `mail ${id}`, snippet: "", receivedAt: Date.parse(day), threadId });
const tally = () => ({ scanned: 0, added: 0, updated: 0, pending: 0, ignored: 0, failures: 0, more: false });

test("company aliases are one company, and titles are compared without season or year", () => {
  for (const [given, want] of [["Amazon.jobs", "Amazon"], ["IBM Careers", "IBM"], ["Microsoft Recruiting", "Microsoft"], ["Google Careers", "Google"]] as const) assert.equal(canonicalCompany(given), want);
  assert.equal(roleKey("Software Engineering Internship, Summer 2027 (US)"), roleKey("Software Engineering Intern"));
  assert.ok(roleLikeness("Software Engineering Intern", "Product Manager Intern") < 0.5);
});

test("a rejection after an interview keeps the interview as the furthest stage", async () => {
  await useMemoryDb();
  const out = tally();
  const x = { company: "Stripe", job_title: "Software Engineer Intern" };
  await place(letter("a", "2026-09-01"), out, { x: read({ ...x, location: "New York", employment_type: "internship" }) });
  await place(letter("b", "2026-09-10"), out, { x: read({ ...x, classification: "assessment_invitation", assessment_platform: "HackerRank" }) });
  await place(letter("c", "2026-09-20"), out, { x: read({ ...x, classification: "interview_scheduled", interview_round: "technical", event_date: "2026-09-25" }) });
  await place(letter("d", "2026-10-01"), out, { x: read({ ...x, classification: "rejection" }) });
  assert.deepEqual([out.added, out.updated, out.pending], [1, 3, 0]);
  const app = (await getApplication((await known())[0]!.id))!;
  assert.deepEqual([app.status, app.stage, app.location, app.employment_type, app.applied_at], ["rejected", "interview", "New York", "internship", "2026-09-01"]);
  const s = await stats();
  assert.deepEqual([s.total, s.metrics.interviewInvites, s.metrics.rejections, s.metrics.postInterviewRejectionRate], [1, 1, 1, 1]);
  const listed = (await listApplications())[0]!;
  assert.deepEqual([listed.interview_at, listed.kind, listed.cycle], ["2026-09-25", "internship", "2026–27"]);
});

test("two roles at one company stay apart, and so do two requisition numbers under one title", async () => {
  await useMemoryDb();
  const out = tally();
  await place(letter("a", "2026-09-01"), out, { x: read({ company: "Microsoft", job_title: "Software Engineering Intern" }) });
  await place(letter("b", "2026-09-02"), out, { x: read({ company: "Microsoft Recruiting", job_title: "Product Manager Intern" }) });
  await place(letter("c", "2026-09-03"), out, { x: read({ company: "Acme", job_title: "Data Analyst", job_id: "R1001" }) });
  await place(letter("d", "2026-09-04"), out, { x: read({ company: "Acme", job_title: "Data Analyst", job_id: "R2002" }) });
  // The same receipt read twice is one application, not two.
  await place(letter("a", "2026-09-01"), out, { x: read({ company: "Microsoft", job_title: "Software Engineering Internship - Summer 2027" }) });
  assert.equal(out.added, 4);
  assert.deepEqual((await known()).map((k) => `${k.company}/${k.role}/${k.job_id ?? ""}`).sort(), ["Acme/Data Analyst/R1001", "Acme/Data Analyst/R2002", "Microsoft/Product Manager Intern/", "Microsoft/Software Engineering Intern/"]);
  // A rejection that names neither role cannot be filed on its own.
  await place(letter("e", "2026-09-20"), out, { x: read({ company: "Microsoft", classification: "rejection" }) });
  assert.equal(out.pending, 1);
  assert.equal((await pendingInbox())[0]?.candidates.length, 2);
  // One that names the job id goes to that application alone.
  await place(letter("f", "2026-09-21"), out, { x: read({ company: "Acme", classification: "rejection", job_id: "r2002" }) });
  const acme = (await listApplications()).filter((a) => a.company === "Acme");
  assert.deepEqual(acme.map((a) => `${a.job_id}:${a.status}`).sort(), ["R1001:applied", "R2002:rejected"]);
});

test("a forwarded reply is filed by its thread, an unsure reading waits, and unrelated mail keeps no text", async () => {
  await useMemoryDb();
  const out = tally();
  await place(letter("a", "2026-09-01", "t1"), out, { x: read({ company: "Ramp", job_title: "Software Engineer Intern", via: "Simplify" }) });
  await place(letter("b", "2026-09-09", "t1"), out, { x: read({ classification: "interview_invitation" }) });
  assert.equal((await getApplication((await known())[0]!.id))?.status, "interview");
  await place(letter("c", "2026-09-10"), out, { x: read({ company: "Ramp", classification: "offer", confidence: 0.4 }) });
  assert.equal(out.pending, 1);
  assert.equal((await getApplication((await known())[0]!.id))?.status, "interview");
  await place({ ...letter("d", "2026-09-11"), subject: "Your code is 481516", snippet: "Use 481516 to sign in." }, out, { x: read({ classification: "unrelated" }) });
  const kept = await q<{ subject: string; snippet: string; state: string }>("SELECT subject, snippet, state FROM inbox WHERE gmail_id = 'd'");
  assert.deepEqual(kept, [{ subject: "", snippet: "", state: "ignored" }]);
  // An email that names a role with no receipt on file is still an application, with no invented date.
  await place(letter("e", "2026-09-12"), out, { x: read({ company: "Figma", job_title: "Design Engineer", classification: "rejection" }) });
  const figma = (await listApplications()).find((a) => a.company === "Figma")!;
  assert.deepEqual([figma.status, figma.applied_at], ["rejected", null]);
});

test("an AI failure falls back to the rules and is counted; what the person typed survives later mail", async () => {
  await useMemoryDb();
  const out = tally();
  await place({ id: "a", from: "no-reply@ramp.com", fromName: "Ramp", subject: "Thank you for applying to Ramp", snippet: "We received your application for the Software Engineer Intern role.", receivedAt: Date.parse("2026-11-01") }, out, { failed: true });
  assert.deepEqual([out.added, out.failures], [1, 1]);
  const id = (await known())[0]!.id;
  await updateApplication(id, { location: "Remote" });
  await place(letter("b", "2026-11-05"), out, { x: read({ company: "Ramp", job_title: "Software Engineer Intern", classification: "assessment_invitation", location: "New York", recruiter_name: "Dana" }) });
  const app = (await getApplication(id))!;
  assert.deepEqual([app.location, app.recruiter_name, app.status], ["Remote", "Dana", "assessment"]);
  const a = await audit();
  assert.deepEqual([a.retrieved, a.failures, a.complete], [2, 1, false]);
});

test("merging folds a duplicate in, and later mail for its title finds the kept application", async () => {
  await useMemoryDb();
  const out = tally();
  await place(letter("a", "2026-09-01"), out, { x: read({ company: "Notion", job_title: "Software Engineer, New Grad" }) });
  await place(letter("b", "2026-09-02"), out, { x: read({ company: "Notion", job_title: "Early Career Engineer" }) });
  const [keep, drop] = (await known()).sort((x, y) => x.id - y.id);
  assert.deepEqual(await mergeApplications(keep!.id, drop!.id), { ok: true });
  assert.equal((await known()).length, 1);
  await place(letter("c", "2026-09-20"), out, { x: read({ company: "Notion", job_title: "Early Career Engineer", classification: "rejection" }) });
  assert.equal((await known()).length, 1);
  assert.equal((await getApplication(keep!.id))?.status, "rejected");
  assert.equal((await audit()).merged, 1);
});

test("the workbook has nine tabs, reads back, and keeps email text out of formulas", async () => {
  await useMemoryDb();
  const out = tally();
  await place({ ...letter("abc123", "2026-09-01"), subject: "=HYPERLINK(\"http://evil\")" }, out, { x: read({ company: "=cmd|calc", job_title: "Software Engineer Intern", evidence: "+1 for you" }) });
  const book = await workbook();
  assert.deepEqual(book.map((s) => s.name), ["Overview", "All Applications", "Internship Compensation", "Full-Time Compensation", "Interviews", "Assessments", "Rejections", "Offers", "Email Audit"]);
  const bytes = toXlsx(book);
  const rows = readXlsx(bytes, "All Applications");
  assert.equal(rows[0]?.Company, "=cmd|calc");
  assert.equal(rows[0]?.["Historical compensation"], "Not available");
  const sheet = strFromU8(unzipSync(bytes)["xl/worksheets/sheet2.xml"]!);
  assert.match(sheet, /state="frozen"/);
  assert.match(sheet, /<autoFilter ref="A1:Q2"\/>/);
  assert.match(sheet, /t="inlineStr"><is><t xml:space="preserve">=cmd\|calc/);
  assert.equal((sheet.match(/<f>/g) ?? []).length, 1);
});

test("deleting email-derived data keeps what the person added by hand", async () => {
  await useMemoryDb();
  const out = tally();
  await createApplication({ company: "Handmade", role: "Engineer", source: "manual" });
  await place(letter("a", "2026-09-01"), out, { x: read({ company: "Ramp", job_title: "Software Engineer Intern" }) });
  await deleteData("email");
  assert.deepEqual((await known()).map((k) => k.company), ["Handmade"]);
  assert.equal((await audit()).retrieved, 0);
});

test("the search runs one pass per kind of news, over the chosen range", async () => {
  await useMemoryDb();
  assert.deepEqual(PASSES.map((p) => p.key), ["general", "application", "assessment", "interview", "rejection", "offer"]);
  assert.match(syncQuery(new Date(0), PASSES[4]), /^-in:chats .*"not moving forward"/);
  await setSetting("scanFrom", "2026-01-01");
  await setSetting("scanTo", "2026-03-31");
  const queries: string[] = [];
  const mail: MailClient = { email: "o@example.com", async search(query) { queries.push(query); return { ids: ["x"], more: false }; }, async brief(id) { return { id, from: "jobs@acme.com", fromName: "Acme", subject: "Thank you for applying to Acme", snippet: "We received your application for the Software Engineer Intern role.", receivedAt: Date.parse("2026-02-01") }; } };
  const r = await sync("manual", mail);
  assert.equal(queries.length, 6);
  assert.ok(queries.every((x) => x.startsWith(`after:${Date.parse("2026-01-01T00:00:00Z") / 1000} before:${Date.parse("2026-04-01T00:00:00Z") / 1000} `)));
  // The same message found by all six passes is read once.
  assert.deepEqual([r.scanned, r.added], [1, 1]);
  const v = await sync("manual", mail, "verify");
  assert.equal(queries.length, 9);
  assert.equal(v.scanned, 0);
});

test("sorting the inbox files what can now be filed and leaves the rest", async () => {
  await useMemoryDb();
  const base = { sender: "no-reply@ramp.com", sender_name: "Ramp", received_at: "2026-11-20T12:00:00.000Z", kind: null, company: "Ramp", role: null, application_id: null, state: "pending" as const, reason: "no application to Ramp is on file yet" };
  await saveInbox({ ...base, gmail_id: "rej", subject: "Your application to Ramp", snippet: "Unfortunately, we have decided not to move forward." });
  await saveInbox({ ...base, gmail_id: "odd", sender: "hello@unknownco.com", sender_name: "Unknown Co", company: null, subject: "Interview availability", snippet: "Please share your availability for an interview." });
  // The application the rejection belongs to was added after the email was queued.
  await createApplication({ company: "Ramp", role: "Software Engineer Intern" });
  const r = await resortInbox();
  assert.deepEqual([r.scanned, r.updated, r.pending], [2, 1, 1]);
  assert.deepEqual((await pendingInbox()).map((m) => m.gmail_id), ["odd"]);
  assert.equal((await getApplication((await known())[0]!.id))?.status, "rejected");
});

test("an assessment whose stated deadline passed is marked expired and leaves the outstanding count", async () => {
  await useMemoryDb();
  const out = tally();
  const invite = (co: string, id: string, due: string | null) => place(letter(id, "2026-09-10"), out, { x: read({ company: co, job_title: "Software Engineer Intern", classification: "assessment_invitation", event_date: due }) });
  await invite("Lapsed", "a", "2026-09-17");
  await invite("Undated", "b", null);
  await invite("Finished", "c", "2026-09-17");
  await place(letter("d", "2026-09-15"), out, { x: read({ company: "Finished", job_title: "Software Engineer Intern", classification: "assessment_completed" }) });
  await invite("Upcoming", "e", "2026-09-30");
  assert.equal(await sweepExpired("2026-09-20"), 1);
  assert.equal(await sweepExpired("2026-09-20"), 0);
  const by = Object.fromEntries((await listApplications()).map((a) => [a.company, `${a.status}/${a.stage}`]));
  assert.deepEqual(by, { Lapsed: "assessment_expired/assessment", Undated: "assessment/assessment", Finished: "assessment_done/assessment", Upcoming: "assessment/assessment" });
  assert.equal((await stats()).metrics.outstanding, 3);
  // A completion email that turns up afterwards still wins.
  await place(letter("f", "2026-09-16"), out, { x: read({ company: "Lapsed", job_title: "Software Engineer Intern", classification: "assessment_completed" }) });
  assert.equal((await listApplications()).find((a) => a.company === "Lapsed")?.status, "assessment_done");
});

test("the same job at the same company and place is one application; another place, number or year is not", async () => {
  await useMemoryDb();
  const add = (company: string, role: string, over: object = {}) => createApplication({ company, role, applied_at: "2026-09-01", ...over });
  const a = await add("Stripe", "Software Engineer Intern", { location: "New York, NY" });
  await add("Stripe Careers", "Software Engineering Internship, Summer 2027", { location: "New York" });
  await add("Stripe", "Software Engineer Intern", { job_id: "R123" });
  await add("Stripe", "Software Engineer Intern", { location: "Seattle, WA" });
  await add("Stripe", "Software Engineer Intern", { location: "New York, NY", applied_at: "2025-09-01" });
  await add("Stripe", "Product Manager Intern", { location: "New York, NY" });
  await add("Block", "Software Engineer Intern", { job_id: "A1" });
  await add("Block", "Software Engineer Intern", { job_id: "B2" });
  await recordMail(a, "interview", { id: "m1", subject: "s", from: "x@stripe.com", receivedAt: Date.parse("2026-09-10") });
  assert.equal(await mergeDuplicates(), 2);
  assert.equal(await mergeDuplicates(), 0);
  const left = (await listApplications()).map((x) => `${x.company}|${x.role}|${x.location}|${x.job_id}|${x.applied_at}`).sort();
  assert.deepEqual(left, [
    "Block|Software Engineer Intern|null|A1|2026-09-01",
    "Block|Software Engineer Intern|null|B2|2026-09-01",
    "Stripe|Product Manager Intern|New York, NY|null|2026-09-01",
    "Stripe|Software Engineer Intern|New York, NY|R123|2026-09-01",
    "Stripe|Software Engineer Intern|New York, NY|null|2025-09-01",
    "Stripe|Software Engineer Intern|Seattle, WA|null|2026-09-01",
  ]);
  // An email naming the place goes to the application in that place.
  const out = tally();
  await place(letter("m2", "2026-09-20"), out, { x: read({ company: "Stripe", job_title: "Software Engineer Intern", location: "Seattle", classification: "interview_invitation" }) });
  assert.equal((await listApplications()).find((x) => x.location === "Seattle, WA")?.status, "interview");
  assert.equal(out.pending, 0);
});

test("news from an employer with nothing on file becomes an application even when the role is not named", async () => {
  await useMemoryDb();
  const out = tally();
  await place(letter("a", "2026-09-01"), out, { x: read({ company: "Tesla", classification: "application_confirmation" }) });
  await place(letter("b", "2026-09-02"), out, { x: read({ company: "Palantir", classification: "recruiter_outreach" }) });
  let apps = await listApplications();
  assert.deepEqual(apps.map((a) => `${a.company}|${a.role}|${a.applied_at}`), ["Tesla|Role not stated|2026-09-01"]);
  assert.equal(out.pending, 1);
  // The first email that names the role fills it in instead of starting a second application.
  await place(letter("c", "2026-09-10"), out, { x: read({ company: "Tesla", job_title: "Software Engineering Intern", classification: "interview_invitation" }) });
  apps = await listApplications();
  assert.deepEqual(apps.map((a) => `${a.company}|${a.role}|${a.status}`), ["Tesla|Software Engineering Intern|interview"]);
});

test("an ignored employer is taken off the record and its later mail is set aside", async () => {
  await useMemoryDb();
  const out = tally();
  const gig = { ...letter("a", "2026-09-01"), from: "team@mercor.com", fromName: "Mercor" };
  await place(gig, out, { x: read({ company: "Mercor", job_title: "Generalist", classification: "application_confirmation" }) });
  await place(letter("b", "2026-09-02"), out, { x: read({ company: "Stripe", job_title: "Software Engineer Intern", classification: "application_confirmation" }) });
  const mine = await createApplication({ company: "Mercor", role: "Added by hand", source: "manual" });
  assert.deepEqual(await ignoreEmployer("Mercor"), { applications: 1, mail: 1 });
  assert.deepEqual((await listApplications()).map((a) => a.id === mine ? "mine" : a.company).sort(), ["Stripe", "mine"]);
  await setSetting("ignoreEmployers", ["mercor"]);
  // Named only in the text, from an applicant-tracking sender: still set aside.
  await place(letter("c", "2026-09-05"), out, { x: read({ company: "Mercor", job_title: "Another Project", classification: "rejection" }) });
  await place({ ...gig, id: "d" }, out, {});
  assert.equal((await listApplications()).length, 2);
  assert.deepEqual((await q<{ reason: string }>("SELECT reason FROM inbox WHERE gmail_id IN ('c', 'd')")).map((r) => r.reason), ["you chose to ignore mercor", "you chose to ignore mercor"]);
});

test("a cancelled sync stops reading, keeps what it read, and is not counted as a complete run", async () => {
  await useMemoryDb();
  const mail: MailClient = {
    email: "owner@example.com",
    async search(query) { return query.includes("-category:promotions") ? { ids: ["a"], more: false } : { ids: [], more: false }; },
    async brief(id) { return { id, from: "jobs@acme.com", fromName: "Acme", subject: "Thank you for applying to Acme", snippet: "We received your application for the Software Engineer Intern role.", receivedAt: SYNC.earliestMailAt + 1000 }; },
  };
  // A stop asked for while the run is under way: stamped ahead of the clock so it counts as after the start.
  await setSetting("syncCancel", new Date(Date.now() + 60_000).toISOString());
  const stopped = await sync("manual", mail);
  assert.deepEqual([stopped.cancelled, stopped.scanned, stopped.more], [true, 0, false]);
  assert.equal(await getSetting("lastGoodSync", null), null);
  assert.match(String((await q<{ error: string }>("SELECT error FROM sync_runs ORDER BY id DESC LIMIT 1"))[0]?.error), /^Cancelled by you/);
  // An old request does not stop the next run.
  await setSetting("syncCancel", new Date(Date.now() - 60_000).toISOString());
  const next = await sync("manual", mail);
  assert.deepEqual([next.cancelled ?? false, next.scanned], [false, 1]);
});
