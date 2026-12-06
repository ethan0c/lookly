import { test } from "node:test";
import assert from "node:assert/strict";
import { checked, stated } from "./ai.js";

const fig = (over: Record<string, unknown>) =>
  ({ found: true, role: "Software Engineer Intern", level: "Intern", hourly: null, monthly: null, base: null, stock: null, bonus: null, total: null, currency: "USD", location: "New York", year: 2026, source_url: "https://www.levels.fyi/internships/Ramp/", source_name: "Levels.fyi", confidence: "medium", note: null, ...over }) as Parameters<typeof checked>[0];
const seen = new Set(["https://www.levels.fyi/internships/Ramp/", "https://jobs.example.com/posting/1"]);

test("a number counts only when the notes write it", () => {
  assert.ok(stated(62.5, "Interns earn $62.50/hr"));
  assert.ok(stated(62.5, "about 62.5 an hour"));
  assert.ok(stated(120000, "base of $120,000 a year"));
  assert.ok(stated(120000, "base around $120K"));
  assert.ok(stated(9500, "$9,500 per month"));
  assert.ok(!stated(62, "Interns earn $62.50/hr"));
  assert.ok(!stated(65, "Interns earn $62.50/hr"));
  assert.ok(!stated(2026, "pay was $50 in 2025"));
});

test("a figure the notes never state is dropped", () => {
  assert.equal(checked(fig({ hourly: 70 }), "internship", "Ramp interns: $67.50/hr [from: https://www.levels.fyi/internships/Ramp/]", seen), null);
  assert.equal(checked(fig({ hourly: 67.5 }), "internship", "Ramp interns: $67.50/hr", seen)?.hourly, 67.5);
});

test("pay given per month or per year becomes hourly for an internship, and says so", () => {
  const m = checked(fig({ monthly: 9500 }), "internship", "Interns are paid $9,500 per month.", seen)!;
  assert.equal(m.hourly, 54.81);
  assert.match(m.note ?? "", /9,500 a month/);
  const y = checked(fig({ base: 104000, source_url: "https://jobs.example.com/posting/1" }), "internship", "Salary range: $104,000 annually", seen)!;
  assert.equal(y.hourly, 50);
  assert.match(y.note ?? "", /104,000 a year/);
});

test("a source the search never returned, or a number out of range, is not a figure", () => {
  assert.equal(checked(fig({ hourly: 67.5, source_url: "https://made-up.example/pay" }), "internship", "$67.50/hr", seen), null);
  // A monthly figure misread as hourly.
  assert.equal(checked(fig({ hourly: 9500 }), "internship", "$9,500 per month", seen), null);
  const ft = checked(fig({ base: 150000, total: 120000 }), "full_time", "base $150,000, total $120,000", seen)!;
  assert.deepEqual([ft.base, ft.total], [150000, null]);
});
