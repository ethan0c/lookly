import { test } from "node:test";
import assert from "node:assert/strict";
import { agrees, categoryOf, suggestion } from "./sensitive.ts";

test("names the sensitive category of a question", () => {
  assert.equal(categoryOf({ label: "Gender" }), "gender");
  assert.equal(categoryOf({ label: "What is your sexual orientation?" }), "orientation");
  assert.equal(categoryOf({ label: "Are you Hispanic/Latino?" }), "hispanic");
  assert.equal(categoryOf({ label: "Will you now or in the future require sponsorship?" }), "work_auth");
  assert.equal(categoryOf({ label: "Yes / No", section: "Veteran status" }), null);
  assert.equal(categoryOf({ label: "Please select", section: "Voluntary Self-Identification: Veteran status" }), "veteran");
  assert.equal(categoryOf({ label: "LinkedIn profile" }), null);
});

test("female is not male", () => {
  assert.equal(agrees("Female", "Male"), false);
  assert.equal(agrees("Male", "Man"), true);
  assert.equal(agrees("Woman", "Female"), true);
  assert.equal(agrees("Man", "Woman"), false);
});

test("'I am not a protected veteran' does not agree with yes", () => {
  assert.equal(agrees("I am not a protected veteran", "No"), true);
  assert.equal(agrees("I am not a protected veteran", "Yes"), false);
  assert.equal(agrees("I don't wish to answer", "Decline"), true);
});

test("suggests the one option that agrees with the pinned answer", () => {
  const options = [{ value: "1", label: "Female" }, { value: "2", label: "Male" }, { value: "3", label: "Decline to self-identify" }];
  assert.deepEqual(suggestion(options, "Man"), { value: "2", label: "Male" });
  assert.deepEqual(suggestion(options, "Prefer not to say"), { value: "3", label: "Decline to self-identify" });
});

test("a 'no' pinned answer picks the no option, not the decline one", () => {
  const options = [{ value: "y", label: "Yes, I have a disability" }, { value: "n", label: "No, I do not have a disability" }, { value: "d", label: "I do not want to answer" }];
  assert.deepEqual(suggestion(options, "No"), { value: "n", label: "No, I do not have a disability" });
  assert.equal(agrees("Unknown", "No"), false);
});
