import { test } from "node:test";
import assert from "node:assert/strict";
import { bestOffers, kept, placeOf, SUMMER, US_RENT } from "./living.js";
import { checked } from "./ai.js";
import { useMemoryDb } from "./db.js";
import { createApplication, listApplications } from "./tracker.js";
import type { Compensation } from "./db.js";

test("a location is placed in the city it names first", () => {
  assert.equal(placeOf("New York City, NY")?.name, "New York, NY");
  assert.equal(placeOf("San Francisco, CA / New York City, NY")?.name, "San Francisco, CA");
  assert.equal(placeOf("Mountain View, CA")?.name, "San Jose, CA");
  assert.equal(placeOf("Richmond, VA")?.name, "Richmond, VA");
  assert.equal(placeOf("Richmond, CA"), null);
  assert.equal(placeOf("Arlington, TX"), null);
  assert.equal(placeOf("McLean, VA")?.name, "Arlington, VA");
  assert.equal(placeOf("United States"), null);
  assert.equal(placeOf(null), null);
  // A city Zumper does not list gets a rent estimated from its metro's BEA housing prices.
  const lancaster = placeOf("Lancaster, PA")!;
  assert.equal(lancaster.rentFrom, "estimate");
  assert.equal(lancaster.rent, Math.round((US_RENT * 84.9) / 100 / 10) * 10);
});

test("what a summer leaves: pay and perks, less rent and everyday spending where the job is", () => {
  const lancaster = kept({ amount: 28, unit: "hour" }, "Lancaster, PA");
  const nyc = kept({ amount: 60, unit: "hour" }, "New York, NY");
  // By hand: 28 × 480 − (1300 rent + 1200 × 0.963) × 2.76 months.
  const by = (28 * SUMMER.hours - (1300 + 1200 * 0.963) * SUMMER.months) / SUMMER.hours;
  assert.ok(Math.abs(lancaster.amount - by) < 0.01);
  assert.ok(nyc.amount > lancaster.amount);
  // Housing provided, or living at home, takes rent off; a stipend and a signing bonus add to the pot.
  assert.ok(kept({ amount: 28, unit: "hour" }, "Lancaster, PA", { housing: "home" }).amount > lancaster.amount);
  const perks = kept({ amount: 60, unit: "hour" }, "New York, NY", { housing: "stipend", housing_value: 6000, signing: 2000 });
  assert.ok(Math.abs(perks.amount - (nyc.amount + 8000 / SUMMER.hours)) < 0.01);
  assert.ok(perks.lines.some((l) => l.includes("Housing stipend")));
  // An unknown place uses the US average and says so.
  const anywhere = kept({ amount: 40, unit: "hour" }, "Remote");
  assert.equal(anywhere.known, false);
  // A full-time salary is taken over a year.
  const ft = kept({ amount: 150_000, unit: "year" }, "Seattle, WA");
  assert.equal(ft.unit, "year");
  assert.ok(ft.amount < 150_000 && ft.amount > 100_000);
});

test("the best offer of each kind is the one that leaves the most", () => {
  const row = (over: Partial<Compensation>) => ({ id: 1, company: "A", employment_type: "internship", hourly: 28, base: null, total: null, offer: 1, keep: kept({ amount: (over.hourly ?? 28) as number, unit: "hour" }, over.location ?? "Lancaster, PA"), ...over }) as Compensation & { keep: ReturnType<typeof kept> };
  const offers = bestOffers([row({ id: 1 }), row({ id: 2, hourly: 30, location: "New York, NY" }), row({ id: 3, hourly: 90, offer: 0 })]);
  // $30 in New York leaves less than $28 in Lancaster.
  assert.equal(offers.internship?.id, 1);
  assert.equal(offers.full_time, undefined);
});

test("perks from research are kept only when the notes state them", () => {
  const seen = new Set(["https://www.levels.fyi/internships/Ramp/"]);
  const base = { found: true, same_kind: true, role: "Software Engineer Intern", level: "Intern", hourly: 67.5, monthly: null, base: null, stock: null, bonus: null, total: null, currency: "USD", location: "New York", year: 2026, source_url: "https://www.levels.fyi/internships/Ramp/", source_name: "Levels.fyi", confidence: "medium" as const, note: null, perks: "Free lunch" };
  const notes = "Ramp interns: $67.50/hr, housing stipend of $3,000 per month, $5,000 signing bonus.";
  const r = checked({ ...base, housing: "stipend", housing_stipend: 3000, housing_stipend_per: "month", signing: 5000 }, "internship", notes, seen)!;
  assert.equal(r.housing, "stipend");
  assert.equal(r.housing_value, Math.round(3000 * SUMMER.months));
  assert.equal(r.signing, 5000);
  assert.equal(r.perks, "Free lunch");
  // A stipend the notes never give is not a stipend.
  const made = checked({ ...base, housing: "stipend", housing_stipend: 4000, housing_stipend_per: "month", signing: 9000 }, "internship", notes, seen)!;
  assert.deepEqual([made.housing, made.housing_value, made.signing], [null, null, null]);
});

test("figures better than the person's offer are marked on their applications", async () => {
  await useMemoryDb();
  const { q } = await import("./db.js");
  const add = (company: string, hourly: number, location: string, offer: number) =>
    q("INSERT INTO compensation (company, company_key, employment_type, hourly, location, year, retrieved_at, confidence, origin, offer) VALUES (?, ?, 'internship', ?, ?, 2027, ?, 'high', ?, ?)", [company, company.toLowerCase(), hourly, location, new Date().toISOString(), offer ? "manual" : "research", offer]);
  await add("Clark Associates", 28, "Lancaster, PA", 1);
  await add("Bigco", 60, "New York, NY", 0);
  await add("Smallco", 20, "San Francisco, CA", 0);
  for (const c of ["Clark Associates", "Bigco", "Smallco"]) await createApplication({ company: c, role: "Software Engineer Intern", source: "manual" });
  const pay = Object.fromEntries((await listApplications()).map((a) => [a.company, a.pay]));
  assert.equal(pay["Clark Associates"]?.offer, true);
  assert.equal(pay["Clark Associates"]?.vs, null);
  assert.ok((pay["Bigco"]?.vs ?? 0) > 0);
  assert.ok((pay["Smallco"]?.vs ?? 0) < 0);
});

test("full-time figures are judged at a new graduate's level", async () => {
  const { levelFit } = await import("./pay.js");
  assert.equal(levelFit("L3", "Software Engineer"), "entry");
  assert.equal(levelFit("New Grad", null), "entry");
  assert.equal(levelFit("SDE I", null, "Amazon"), "entry");
  assert.equal(levelFit("L4", null, "Amazon"), "entry");
  assert.equal(levelFit("L4", null, "Google"), "above");
  assert.equal(levelFit("Senior Software Engineer", null), "above");
  assert.equal(levelFit("Software Engineer II", null), "above");
  assert.equal(levelFit("Software Engineer I", null), "entry");
  assert.equal(levelFit(null, "Software Engineer"), "unknown");
  // Research drops a full-time figure for a higher level.
  const seen = new Set(["https://www.levels.fyi/companies/x/"]);
  const fig = { found: true, same_kind: true, role: "Software Engineer", level: "L5", hourly: null, monthly: null, base: 200000, stock: null, bonus: null, total: 300000, currency: "USD", location: "Seattle", year: 2026, source_url: "https://www.levels.fyi/companies/x/", source_name: "Levels.fyi", confidence: "medium" as const, note: null, housing: null, housing_stipend: null, housing_stipend_per: null, signing: null, perks: null };
  assert.equal(checked(fig, "full_time", "base $200,000, total $300,000", seen, "Google"), null);
  assert.equal(checked({ ...fig, level: "L3" }, "full_time", "base $200,000, total $300,000", seen, "Google")?.total, 300000);
});
