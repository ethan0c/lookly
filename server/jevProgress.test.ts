import { test } from "node:test";
import assert from "node:assert/strict";
import { progressOf } from "../web/src/jevProgress.js";

// The shape of a real `jev daily` run's output.
const running = `1. GreenLancer | Software Engineer Intern - Summer 2027 Internship (rippling)
2. Camping World | Junior AI Engineer Intern (workday)
  left open for you: finish what the page asks for. Then run: npx jev resume
3. NinjaHoldings | Software Engineer Intern (breezy.hr)
12dd42ad5f562957  needs your code (1.00)  https://job-boards.greenhouse.io/embed/job_app?for=x
  page: Submit Application Powered by Privacy Policy
`;

test("a running jev daily says how many forms it has opened and which one it is on", () => {
  const p = progressOf(running);
  assert.equal(p.opened, 3);
  assert.deepEqual(p.current, { company: "NinjaHoldings", title: "Software Engineer Intern" });
  assert.equal(p.finished, null);
});

test("a finished run gives its own last word and no current form", () => {
  const p = progressOf(`${running}15. Steelhead Technologies | Software Engineer Co-op (rippling)\n\nRan 15 forms.\nSent 2 (3 more earlier today) of 25. Stopped because 2 boards asked for a human check, so the run stopped for today.\n  Waiting for you (9), each open in the tool's window.`);
  assert.equal(p.opened, 15);
  assert.equal(p.current, null);
  assert.match(p.finished ?? "", /^Sent 2 .*of 25\. Stopped because 2 boards/);
});

test("a title with its own bar, and no board in brackets, still reads", () => {
  assert.deepEqual(progressOf("7. Acme | Intern | Platform\n").current, { company: "Acme", title: "Intern | Platform" });
  assert.equal(progressOf("").opened, 0);
});
