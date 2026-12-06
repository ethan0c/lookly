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
