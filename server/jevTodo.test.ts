import { test } from "node:test";
import assert from "node:assert/strict";
import { plainReason, todoOf, type TodoInput } from "./jevTodo.js";

const job = (over: Partial<TodoInput>): TodoInput => ({ status: "needs_review", statusReason: null, waitingFor: null, company: "Acme", ats: "workday", ...over });

// Reasons below are the words jev wrote on real forms.

test("a form open in jev's Chrome says the one thing to do on the page", () => {
  assert.equal(todoOf(job({ status: "awaiting_user_action", waitingFor: "human_code", statusReason: "the board emailed you a code to confirm a person is applying. The filled form is open in the tool's window" })).kind, "code");
  assert.equal(todoOf(job({ status: "awaiting_user_action", waitingFor: "robot_check" })).kind, "captcha");
  assert.equal(todoOf(job({ status: "awaiting_user_action", waitingFor: "login" })).title, "Sign in to Acme's Workday");
  assert.equal(todoOf(job({ status: "awaiting_email_verification" })).kind, "email_link");
  const unknown = todoOf(job({ status: "awaiting_user_action", waitingFor: "unknown", statusReason: "the page is not a sign-in the tool knows. Look at it in the tool's window" }));
  assert.equal(unknown.kind, "page");
  assert.equal(unknown.openInChrome, true);
  assert.equal(unknown.detail, "It landed on a page jev doesn't recognise, maybe a sign-in or an extra step.");
});

test("with no waitingFor recorded, the reason still names the step", () => {
  assert.equal(todoOf(job({ status: "awaiting_user_action", statusReason: "the site asks you to confirm you are not a robot. The filled form is open in the tool's window" })).kind, "captcha");
  assert.equal(todoOf(job({ status: "awaiting_user_action", statusReason: "the board emailed you a code to confirm a person is applying" })).kind, "code");
});

test("a submission nobody saw confirmed asks whether it went", () => {
  assert.equal(todoOf(job({ status: "submission_unknown", statusReason: "Submit was clicked and no confirmation was seen" })).kind, "unconfirmed");
  assert.equal(todoOf(job({ statusReason: "not sent: the form is still open after Submit" })).kind, "unconfirmed");
});

test("a form jev handed over and then closed is one to finish by hand or retry", () => {
  const locked = todoOf(job({ statusReason: "the board says the account is locked. The tool leaves it alone until you have signed in yourself. It was left open too long and is closed now: apply by hand" }));
  assert.equal(locked.kind, "by_hand");
  assert.equal(locked.title, "Your Acme account is locked");
  assert.ok(!locked.detail?.includes("apply by hand"));
  assert.equal(todoOf(job({ statusReason: "the tool tried to sign in 3 times today and leaves the account alone until tomorrow. Sign in yourself in the tool's window. It was left open too long and is closed now: apply by hand" })).title, "jev couldn't sign in to Acme");
  assert.equal(todoOf(job({ statusReason: "the site asks you to confirm you are not a robot. The filled form is open in the tool's window. It was left open too long and is closed now: apply by hand" })).title, "A robot check stopped it");
  assert.equal(todoOf(job({ statusReason: "the email holds no verification link. Click the link in the board's email yourself, then: /resume. It was left open too long and is closed now: apply by hand" })).title, "An email verification stopped it");
  assert.equal(todoOf(job({ status: "login_required", statusReason: "the site wants a sign-in or an account" })).kind, "by_hand");
});

test("open questions are questions, whatever words jev used", () => {
  assert.equal(todoOf(job({ statusReason: "The required security clearance question cannot be settled from the facts." })).kind, "questions");
  assert.equal(todoOf(job({ statusReason: "page 2: empty: School or University; did not land: School or University" })).kind, "questions");
  assert.equal(todoOf(job({ statusReason: null })).kind, "questions");
});

test("a form Lookly prepared waits to be sent; anything else needs nothing", () => {
  assert.equal(todoOf(job({ status: "in_progress" })).kind, "ready_to_send");
  for (const status of ["queued", "applied", "skipped", "failed", "blocked"]) assert.equal(todoOf(job({ status, statusReason: "anything" })).kind, "none", status);
});

test("a reason loses jev's closing boilerplate and stays one card long", () => {
  assert.equal(plainReason("the page is not a sign-in the tool knows. Look at it in the tool's window. It was left open too long and is closed now: apply by hand"), "It landed on a page jev doesn't recognise, maybe a sign-in or an extra step.");
  assert.equal(plainReason("finish it. Then run: npx jev resume --submit"), "Finish it.");
  assert.equal(plainReason(null), null);
  assert.ok(plainReason("x".repeat(400))!.length <= 220);
});

import { contextOf, isTrap } from "./jev.js";

test("trap fields are recognised from id, name or selector", () => {
  assert.equal(isTrap({ selector: "#hp_7f2b" }), true);
  assert.equal(isTrap({ selector: "input[name='website_honeypot']" }), true);
  assert.equal(isTrap({ selector: "#x", id: "hp" }), true);
  assert.equal(isTrap({ selector: "#hpcountry" }), false);
  assert.equal(isTrap({ selector: "#phone", name: "phone" }), false);
});

test("an Other box is tied to the question before it", () => {
  const labels = ["How did you hear about us?", "Other", "Pronouns", "Please specify"];
  assert.equal(contextOf(labels, 1), "How did you hear about us?");
  assert.equal(contextOf(labels, 3), "Pronouns");
  assert.equal(contextOf(labels, 0), null);
  assert.equal(contextOf(["Other"], 0), null);
});
