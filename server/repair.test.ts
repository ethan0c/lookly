import { test } from "node:test";
import assert from "node:assert/strict";
import { claimLock, getSetting, one, q, releaseLock, renewLock, useMemoryDb } from "./db.js";
import { bareCompany, cleanRole, decide, isReply, reconcile, roleOf, type Extraction, type Mail } from "./classify.js";
import { createApplication, getApplication, known, listApplications, recordMail, saveInbox } from "./tracker.js";
import { place, recoverAfterRestart, repairRecords, sync, syncQuery } from "./sync.js";
import type { MailClient } from "./gmail.js";
import { modelName, SYNC } from "./config.js";

const read = (over: Partial<Extraction>): Extraction => ({ classification: "application_confirmation", company: null, via: null, job_title: null, job_id: null, employment_type: null, location: null, application_date: null, event_date: null, assessment_platform: null, interview_round: null, rejection_reason: null, offered_compensation: null, recruiter_name: null, recruiter_email: null, confidence: 0.95, evidence: null, ...over });
const mail = (over: Partial<Mail>): Mail => ({ id: "m1", from: "jane.doe@capitalone.com", fromName: "Jane Doe", subject: "", snippet: "", receivedAt: Date.parse("2026-11-02"), ...over });
const tally = () => ({ scanned: 0, added: 0, updated: 0, pending: 0, ignored: 0, failures: 0, more: false });

test("a role is the title alone, not the sentence that led into it", () => {
  assert.equal(cleanRole("your interest in the Software Engineering Intern"), "Software Engineering Intern");
  assert.equal(cleanRole("your interest in and for applying to the Forward Deployed Engineer, New Grad 2027"), "Forward Deployed Engineer, New Grad 2027");
  assert.equal(cleanRole("Technology Internship Program"), "Technology Internship Program");
  assert.equal(roleOf({ subject: "Thank you for applying to Appian!", snippet: "Thank you for your interest in the Software Engineering Intern position." }, "Appian"), "Software Engineering Intern");
  assert.equal(bareCompany("at Intuit"), "Intuit");
  assert.equal(bareCompany("Atlassian"), "Atlassian");
});

test("a reply in a conversation is never a receipt and never a new application", () => {
  assert.ok(isReply({ subject: "Re: [External Sender] Follow-Up: Summer 2027 Technology Internship Application" }));
  assert.ok(isReply({ subject: "RE: your application" }));
  assert.ok(!isReply({ subject: "Thank you for applying to Ramp" }));
  const reply = mail({ subject: "Re: Follow-Up: Summer 2027 Technology Internship Application", snippet: "Thank you for your application. We are still reviewing applications for the Technology Internship Program." });
  // By the rules: nothing on file, so it waits for the person, as a recruiter writing.
  const byRules = decide(reply, []);
  assert.equal(byRules.action, "review");
  assert.equal(byRules.action === "review" && byRules.kind, "recruiter");
  // By the AI reader's answer, even one that calls it a confirmation and names the role.
  const byAi = reconcile(read({ company: "Capital One", job_title: "Technology Internship Program" }), reply, [], null, 0.7);
  assert.equal(byAi.action, "review");
  // With the application on file it is filed there, as a recruiter's reply.
  const app = { id: 5, company: "Capital One", role: "Technology Internship Program - Summer 2027", job_id: null, applied_at: "2026-08-04" };
  const filed = reconcile(read({ company: "Capital One", job_title: "Technology Internship Program" }), reply, [app], null, 0.7);
  assert.deepEqual(filed.action === "update" && [filed.kind, filed.app.id], ["recruiter", 5]);
});

test("a recruiter writing about a named role is not an application", () => {
  const d = reconcile(read({ classification: "recruiter_outreach", company: "Stripe", job_title: "Software Engineer Intern" }), mail({ from: "sam@stripe.com", subject: "Software Engineer Intern at Stripe" }), [], null, 0.7);
  assert.equal(d.action, "review");
});

test("the person's own mail is left out of the search and set aside if it turns up", async () => {
  assert.match(syncQuery(new Date(0)), /-from:me /);
  await useMemoryDb();
  const out = tally();
  await place(mail({ id: "own", from: "me@example.com", subject: "Follow-Up: Summer 2027 Technology Internship Application", snippet: "I submitted my application and wanted to follow up." }), out, { mine: true });
  assert.equal(out.added, 0);
  assert.equal((await one<{ state: string; reason: string }>("SELECT state, reason FROM inbox WHERE gmail_id = 'own'"))?.reason, "sent by you");
  assert.equal((await known()).length, 0);
});

test("the repair takes old misfilings off the record and keeps what is real", async () => {
  await useMemoryDb();
  const keep = await createApplication({ company: "at Intuit", role: "your interest in the Technology Internship Program", source: "email" });
  const day = (d: string) => Date.parse(`2026-08-${d}T12:00:00Z`);
  const file = async (app: number, id: string, kind: "confirmation" | "assessment" | "action", from: string, subject: string, at: number) => {
    await recordMail(app, kind, { id, subject, from, receivedAt: at });
    await saveInbox({ gmail_id: id, sender: from, sender_name: "", subject, snippet: "", received_at: new Date(at).toISOString(), kind, company: "Intuit", role: null, application_id: app, state: "placed", reason: "matched" });
  };
  await file(keep, "receipt", "confirmation", "careers@intuit.com", "Thank you for applying to Intuit", day("04"));
  await file(keep, "oa", "assessment", "careers@intuit.com", "Complete your online assessment", day("07"));
  await file(keep, "pay", "confirmation", "notify@bank.com", "We've received your payment", day("09"));
  await file(keep, "returned", "action", "notify@bank.com", "Action required: Your payments returned", day("20"));
  // An application made from the person's own follow-up, with a recruiter's reply in the same thread.
  const dup = await createApplication({ company: "Intuit", role: "Technology Internship Program", source: "email" });
  await file(dup, "mine", "confirmation", "me@example.com", "Follow-Up: Technology Internship Application", day("25"));
  await file(dup, "reply", "confirmation", "jane@intuit.com", "Re: Follow-Up: Technology Internship Application", day("26"));
  // One made only from the person's own mail.
  const empty = await createApplication({ company: "Nobody", role: "Engineer", source: "email" });
  await file(empty, "mine2", "confirmation", "me@example.com", "My application to Nobody", day("27"));

  const fixed = await repairRecords("me@example.com");
  assert.deepEqual(fixed, { unfiled: 4, relabelled: 1, renamed: 1, removed: 1 });
  const k = (await getApplication(keep))!;
  assert.deepEqual([k.company, k.role, k.status], ["Intuit", "Technology Internship Program", "assessment"]);
  assert.deepEqual(k.timeline.map((e) => e.gmail_id).sort(), ["oa", "receipt"]);
  const d = (await getApplication(dup))!;
  assert.deepEqual(d.timeline.map((e) => [e.gmail_id, e.kind]), [["reply", "recruiter"]]);
  assert.equal(await getApplication(empty), null);
  assert.equal((await one<{ reason: string }>("SELECT reason FROM inbox WHERE gmail_id = 'pay'"))?.reason, "an account or shopping notification");
  // A second pass finds nothing left to do.
  assert.deepEqual(await repairRecords("me@example.com"), { unfiled: 0, relabelled: 0, renamed: 0, removed: 0 });
  assert.equal((await listApplications()).length, 2);
});

test("a long run keeps its lock, and a run a restart cut short is closed", async () => {
  await useMemoryDb();
  const token = (await claimLock("sync"))!;
  const until = (t: string) => JSON.parse(t).until as number;
  const before = until((await one<{ value: string }>("SELECT value FROM settings WHERE key = 'lock:sync'"))!.value);
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(await renewLock("sync", token));
  assert.ok(until((await one<{ value: string }>("SELECT value FROM settings WHERE key = 'lock:sync'"))!.value) > before);
  assert.equal(await renewLock("sync", "someone-else"), false);

  // A run that never finished, its lock still held by the dead process.
  await q("INSERT INTO sync_runs (started_at, trigger, mode, ai) VALUES (?, 'manual', 'sync', 0)", [new Date().toISOString()]);
  // With a shared database the lock is respected: nothing is touched while it is held.
  assert.equal(await recoverAfterRestart(false, null), null);
  assert.equal((await one<{ n: number }>("SELECT COUNT(*)::int AS n FROM sync_runs WHERE finished_at IS NULL"))?.n, 1);
  // With its own database the stale lock is cleared and the run is closed with a reason.
  assert.ok(await recoverAfterRestart(true, null));
  const run = await one<{ finished_at: string | null; error: string | null }>("SELECT finished_at, error FROM sync_runs ORDER BY id DESC LIMIT 1");
  assert.ok(run?.finished_at);
  assert.match(run?.error ?? "", /Stopped part way/);
  const again = await claimLock("sync");
  assert.ok(again, "the lock is free again");
  await releaseLock("sync", again!);
});

test("a sync closes a run an earlier process left open, and skips the person's own mail", async () => {
  await useMemoryDb();
  await q("INSERT INTO sync_runs (started_at, trigger, mode, ai) VALUES (?, 'manual', 'sync', 0)", [new Date(Date.now() - 3_600_000).toISOString()]);
  const client: MailClient = {
    email: "Me@Example.com",
    async search() {
      return { ids: ["own", "theirs"], more: false };
    },
    async brief(id) {
      const at = Math.max(Date.now() - 86_400_000, SYNC.earliestMailAt + 1);
      return id === "own"
        ? { id, from: "me@example.com", fromName: "Me", subject: "Thank you for applying to Acme", snippet: "I received your application", receivedAt: at }
        : { id, from: "jobs@acme.com", fromName: "Acme", subject: "Thank you for applying to Acme", snippet: "We received your application for the Software Engineer Intern role.", receivedAt: at };
    },
  };
  const r = await sync("manual", client);
  assert.deepEqual([r.added, r.ignored], [1, 1]);
  const runs = await q<{ finished_at: string | null }>("SELECT finished_at FROM sync_runs ORDER BY id");
  assert.ok(runs.every((x) => x.finished_at));
  assert.ok(await getSetting("lastGoodSync", null));
});

test("only the model's name is taken from LOOKLY_AI_MODEL", () => {
  assert.equal(modelName("claude-haiku-5-5 first makes that much cheaper."), "claude-haiku-5-5");
  assert.equal(modelName("  claude-haiku-5-5  "), "claude-haiku-5-5");
  assert.equal(modelName(undefined), "claude-opus-5-5");
  assert.equal(modelName("haiku please"), "claude-opus-5-5");
});
