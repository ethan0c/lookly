import { test } from "node:test";
import assert from "node:assert/strict";
import { openMemory } from "./db.ts";
import { standing, createApplication, recordMail, getApplication, updateApplication, known } from "./tracker.ts";
import { importRows, mapStatus, readCsv } from "./importer.ts";
import { place } from "./sync.ts";

test("the latest reply counts, and the stage never goes back", () => {
  assert.deepEqual(standing([{ kind: "applied", at: "2026-10-01" }, { kind: "assessment", at: "2026-10-05" }, { kind: "rejection", at: "2026-10-20" }]), { status: "rejected", stage: "assessment" });
  // An old rejection read late does not undo a newer interview.
  assert.deepEqual(standing([{ kind: "interview", at: "2026-10-10" }, { kind: "rejection", at: "2026-10-02" }]), { status: "interview", stage: "interview" });
  assert.deepEqual(standing([{ kind: "confirmation", at: "2026-10-01" }]), { status: "applied", stage: "application" });
});

test("a status set by hand is not moved by email", () => {
  openMemory();
  const id = createApplication({ company: "Ramp", role: "SWE Intern" });
  updateApplication(id, { status: "withdrawn" });
  recordMail(id, "rejection", { id: "g1", subject: "Unfortunately", from: "x@ramp.com", receivedAt: Date.now() });
  assert.equal(getApplication(id)?.status, "withdrawn");
});

test("maps the OCE tracker's statuses", () => {
  assert.deepEqual(mapStatus("Rejected after interview", "Interview"), { status: "rejected", stage: "interview", event: "rejection" });
  assert.deepEqual(mapStatus("Assessment invited", "Assessment"), { status: "assessment", stage: "assessment", event: "assessment" });
  assert.deepEqual(mapStatus("Offer expired", "Offer"), { status: "closed", stage: "offer", event: null });
  assert.deepEqual(mapStatus("Additional form required", "Application"), { status: "action", stage: "application", event: "action" });
});

test("imports a CSV once, and a second import adds nothing", () => {
  openMemory();
  const csv = 'Company,Role,Application date,Status,Furthest evidenced stage,Update date,Job ID\nAirbnb,SWE Intern,2026-11-25,Rejected after assessment invitation,Assessment,2026-12-02,\n"Acme, Inc",Data Intern,,Applied,Application,,R123\n';
  assert.deepEqual(importRows(readCsv(csv)), { added: 2, skipped: 0 });
  assert.deepEqual(importRows(readCsv(csv)), { added: 0, skipped: 2 });
  const airbnb = known().find((k) => k.company === "Airbnb");
  assert.equal(getApplication(airbnb!.id)?.status, "rejected");
  assert.equal(getApplication(airbnb!.id)?.stage, "assessment");
});

test("a sync places a confirmation, then the rejection that follows it", () => {
  openMemory();
  const out = { scanned: 0, added: 0, updated: 0, pending: 0, ignored: 0 };
  place({ id: "a", from: "no-reply@ramp.com", fromName: "Ramp", subject: "Thank you for applying to Ramp", snippet: "We received your application for the Software Engineer Intern role.", receivedAt: Date.parse("2026-11-01") }, out);
  place({ id: "b", from: "no-reply@ramp.com", fromName: "Ramp", subject: "Your application to Ramp", snippet: "Unfortunately, we have decided not to move forward.", receivedAt: Date.parse("2026-11-20") }, out);
  assert.deepEqual([out.added, out.updated], [1, 1]);
  const app = getApplication(known()[0]!.id)!;
  assert.equal(app.status, "rejected");
  assert.equal(app.timeline.length, 2);
});
