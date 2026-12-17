import { test } from "node:test";
import assert from "node:assert/strict";
import { samePosting } from "./tabMatch.js";

test("an open tab is matched to its posting by address or by the posting's id", () => {
  assert.equal(samePosting("https://caci.wd1.myworkdayjobs.com/external/job/VA/Dev-Intern_R1", "https://caci.wd1.myworkdayjobs.com/external/job/VA/Dev-Intern_R1/apply"), true);
  assert.equal(samePosting("https://boards.greenhouse.io/anduril/jobs/5275839007", "https://job-boards.greenhouse.io/embed/job_app?for=anduril&token=5275839007"), true);
  assert.equal(samePosting("https://cibc.wd3.myworkdayjobs.com/campus/job/IL/Scholar_R1", "https://cibc.wd3.myworkdayjobs.com/campus/job/IL/Scholar_R12/apply"), false);
  assert.equal(samePosting("nope", "chrome://settings"), false);
});
