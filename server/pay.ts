/**
 * Projected pay: what a figure on file most likely means for the summer being applied to, when the
 * figure itself is old, undated or thinly sourced. A figure the person entered (their own offer, say)
 * is never projected: it is the best evidence there is.
 */

/** How fast intern and entry-level pay has been rising, a year. Old figures are carried forward at this rate. */
export const PAY_GROWTH = 0.04;

/** The summer an application made on this day is for: the recruiting season runs July to June. */
export function targetYear(day: Date = new Date()): number {
  return day.getUTCMonth() >= 6 ? day.getUTCFullYear() + 1 : day.getUTCFullYear();
}

/**
 * Whether a full-time figure is for the level a new graduate is hired at. A student graduating with a
 * year or so of software work and an internship or two is hired at the entry level (Google L3, Meta E3,
 * Amazon SDE I, which Amazon calls L4, Microsoft 59 or 60, Apple ICT2), so a figure for a higher level
 * says little about their pay. "unknown" when the level is not stated.
 */
export function levelFit(level: string | null | undefined, role: string | null | undefined, company = ""): "entry" | "above" | "unknown" {
  const text = `${level ?? ""} ${role ?? ""}`;
  if (/amazon|aws/i.test(company) && /\bL4\b/i.test(text)) return "entry";
  if (/\b(senior|sr\.?|staff|principal|lead|manager|director|mid[- ]level|L[4-9]|E[4-9]|IC[3-9]|ICT[3-6]|L6[2-9]|(SDE|SWE|Engineer) ?(II|III|IV|2|3|4))\b/i.test(text)) return "above";
  if (/\b(new ?grad(uate)?|entry|junior|jr\.?|associate|university|early[- ]career|intern|L3|E3|IC[12]|ICT2|L59|L60|L61|(SDE|SWE|Engineer) ?(I|1))\b/i.test(text)) return "entry";
  return "unknown";
}

export type Projection = {
  /** The figure on file, before projecting. */
  from: number;
  /** The year the projection is for. */
  year: number;
  /** One sentence on why this is shown as a projection. */
  why: string;
};

/**
 * Whether a figure should be shown as a projection, and the projected amount. Returns null for a figure
 * that is current, dated and from a decent source, and for anything the person entered themselves.
 */
export function projectPay(p: { amount: number; unit: "hour" | "year"; year: number | null; confidence: string; origin?: string | null }, target: number = targetYear()): { amount: number; projected: Projection } | null {
  if (p.origin === "manual") return null;
  const round = (n: number) => (p.unit === "hour" ? Math.round(n * 2) / 2 : Math.round(n / 1000) * 1000);
  if (p.year !== null && p.year < target - 1) {
    const years = target - p.year;
    const amount = round(p.amount * (1 + PAY_GROWTH) ** years);
    return { amount, projected: { from: p.amount, year: target, why: `The newest figure found is from ${p.year}. Carried forward to ${target} at ${Math.round(PAY_GROWTH * 100)}% a year, about how fast intern and entry-level pay has been rising.` } };
  }
  if (p.year === null) return { amount: p.amount, projected: { from: p.amount, year: target, why: "The source does not say what year this is from, so treat it as a rough estimate." } };
  if (p.confidence === "low") return { amount: p.amount, projected: { from: p.amount, year: target, why: "Only a weak source was found, so treat this as a rough estimate." } };
  return null;
}
