import { test } from "node:test";
import assert from "node:assert/strict";
import { companyOf, decide, kindOf, roleOf, type Mail } from "./classify.js";

const mail = (over: Partial<Mail>): Mail => ({ id: "m1", from: "no-reply@us.greenhouse-mail.io", fromName: "", subject: "", snippet: "", receivedAt: Date.parse("2026-11-01"), ...over });

test("reads the kind of reply from its words", () => {
  assert.equal(kindOf("Thank you for applying to Stripe", "We have received your application"), "confirmation");
  assert.equal(kindOf("Your application to Airbnb", "Unfortunately, we will not be moving forward with your application"), "rejection");
  assert.equal(kindOf("Next steps: Online Assessment", "Please complete the HackerRank assessment within 7 days"), "assessment");
  assert.equal(kindOf("Interview invitation", "We would like to schedule an interview with you"), "interview");
  assert.equal(kindOf("Weekly update", "Here is what happened this week"), null);
});

test("a rejection that thanks you for applying is still a rejection", () => {
  assert.equal(kindOf("Thank you for your interest in Datadog", "Unfortunately, we have decided to move forward with other candidates"), "rejection");
});

test("finds the company in the subject, then the sender's name, then a non-ATS domain", () => {
  assert.equal(companyOf(mail({ subject: "Thank you for applying to Ramp!" })), "Ramp");
  assert.equal(companyOf(mail({ fromName: "Stripe Recruiting", subject: "We got your application" })), "Stripe");
  assert.equal(companyOf(mail({ from: "careers@datadoghq.com", subject: "We got your application" })), "Datadoghq");
  assert.equal(companyOf(mail({ subject: "We got your application" })), null);
});

test("finds a role only when it looks like a job title", () => {
  assert.equal(roleOf({ subject: "Thanks for applying to the Software Engineer Intern position", snippet: "" }, null), "Software Engineer Intern");
  assert.equal(roleOf({ subject: "Your application for Software Engineering Intern, Summer 2027 at Notion", snippet: "" }, "Notion"), "Software Engineering Intern");
  assert.equal(roleOf({ subject: "Thanks for applying to the Big Opportunity", snippet: "" }, null), null);
});

test("a confirmation with company and role makes a new application", () => {
  const d = decide(mail({ fromName: "Ramp", subject: "Thank you for applying to Ramp", snippet: "We received your application for the Software Engineer Intern role." }), []);
  assert.equal(d.action, "create");
  if (d.action === "create") assert.deepEqual([d.company, d.role], ["Ramp", "Software Engineer Intern"]);
});

test("a rejection goes to the one application at that company", () => {
  const apps = [{ id: 7, company: "Airbnb", role: "SWE Intern", job_id: null, applied_at: "2026-10-01" }];
  const d = decide(mail({ fromName: "Airbnb", subject: "Update on your Airbnb application", snippet: "Unfortunately we are not moving forward" }), apps);
  assert.equal(d.action, "update");
  if (d.action === "update") assert.equal(d.app.id, 7);
});

test("with several applications at one company and no role named, the email waits for you", () => {
  const apps = [
    { id: 1, company: "Amazon", role: "SDE Intern AWS Database", job_id: "10565667", applied_at: null },
    { id: 2, company: "Amazon", role: "SDE Intern Embedded Systems", job_id: "10567914", applied_at: null },
  ];
  const d = decide(mail({ fromName: "Amazon", subject: "Your Amazon application", snippet: "Unfortunately, we are not able to offer you a position at this time." }), apps);
  assert.equal(d.action, "review");
  const byId = decide(mail({ fromName: "Amazon", subject: "Your Amazon application (Job ID: 10567914)", snippet: "Unfortunately, we are not able to offer you a position." }), apps);
  assert.equal(byId.action, "update");
  if (byId.action === "update") assert.equal(byId.app.id, 2);
});

test("a different requisition ID does not overwrite an application with the same title", () => {
  const apps = [{ id: 1, company: "Acme", role: "Software Engineer Intern", job_id: "REQ-12345", applied_at: null }];
  const receipt = decide(mail({ fromName: "Acme", subject: "Thank you for applying to Acme (REQ-67890)", snippet: "We received your application for the Software Engineer Intern role." }), apps);
  assert.equal(receipt.action, "create");
  if (receipt.action === "create") assert.equal(receipt.jobId, "REQ-67890");
  const rejection = decide(mail({ fromName: "Acme", subject: "Update on your Acme application (REQ-67890)", snippet: "Unfortunately, we are not moving forward." }), apps);
  assert.equal(rejection.action, "review");
});

test("job alerts are ignored", () => {
  assert.equal(decide(mail({ from: "jobalerts-noreply@linkedin.com", subject: "30 new jobs for you", snippet: "apply now" }), []).action, "ignore");
});

test("Reddit posts are ignored even when they quote an application receipt", () => {
  for (const from of ["noreply@redditmail.com", "notifications@reddit.com"]) {
    const d = decide(mail({ from, fromName: "Reddit", subject: "r/jobs: Thank you for applying to Acme", snippet: "We received your application for the Software Engineer Intern role." }), []);
    assert.equal(d.action, "ignore");
  }
});

test("an Indeed application receipt is not discarded as a job alert", () => {
  const d = decide(mail({
    from: "messages-noreply@indeed.com",
    fromName: "Indeed",
    subject: "Thank you for applying to Acme",
    snippet: "We received your application for the Data Analyst Intern role.",
  }), []);
  assert.equal(d.action, "create");
  if (d.action === "create") assert.deepEqual([d.company, d.role], ["Acme", "Data Analyst Intern"]);
});

test("banking, shopping, and account mail do not reach the review inbox", () => {
  const apps = [
    { id: 1, company: "Capital One", role: "Technology Internship Program", job_id: null, applied_at: null },
    { id: 2, company: "Amazon", role: "Front-End Engineer Internship", job_id: null, applied_at: null },
  ];
  const junk = [
    { from: "capitalone@notification.capitalone.com", fromName: "Capital One", subject: "You sent money with Zelle", snippet: "Open for full details." },
    { from: "capitalone@notification.capitalone.com", fromName: "Capital One", subject: "We've received your payment", snippet: "Your payment has posted." },
    { from: "credit-card-offers@offer.capitalone.com", fromName: "Capital One", subject: "Attention: You may have offers waiting for you", snippet: "Check for offers and credit tips." },
    { from: "applenewsplus@insideapple.apple.com", fromName: "Apple News+", subject: "Your offer ends soon", snippet: "Your device purchase includes 3 months of News+ for free." },
    { from: "no-reply@codesignal.com", fromName: "CodeSignal", subject: "Reset password link", snippet: "Click here to reset your password." },
    { from: "noreply-accounts@google.com", fromName: "Google", subject: "You shared some Google Account data with CodeSignal", snippet: "You used Sign in with Google." },
    { from: "do-not-reply@amazon.com", fromName: "Amazon", subject: "Included with your Amazon order: Free 90 days of music", snippet: "Enjoy your subscription." },
    { from: "updates-noreply@linkedin.com", fromName: "LinkedIn", subject: "Riad and others share their thoughts on LinkedIn", snippet: "I got invited to interview for the Google role." },
  ];
  for (const item of junk) assert.equal(decide(mail(item), apps).action, "ignore", item.subject);
});

test("a resume reply remains in review when its application is unclear", () => {
  const d = decide(mail({ from: "person@example.com", fromName: "", subject: "Re: Resume?", snippet: "Please find my resume attached." }), []);
  assert.equal(d.action, "review");
});

test("real Capital One and Mercor application mail stays relevant", () => {
  const apps = [{ id: 1, company: "Capital One", role: "Technology Internship Program", job_id: null, applied_at: null }];
  const action = decide(mail({ from: "careers@careers.capitalone.com", fromName: "Capital One Careers", subject: "Action Required: Complete next steps for your Capital One application", snippet: "One or more of the roles you applied for have a pending assessment." }), apps);
  assert.notEqual(action.action, "ignore");
  const receipt = decide(mail({ from: "team@mercor.com", fromName: "Mercor", subject: "Application Submitted - Generalist Expert (US/Canada) on Mercor", snippet: "We've received your application for the Generalist Expert (US/Canada) role." }), []);
  assert.equal(receipt.action, "create");
  if (receipt.action === "create") assert.deepEqual([receipt.company, receipt.role], ["Mercor", "Generalist Expert (US/Canada)"]);
});
