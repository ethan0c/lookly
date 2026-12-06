/**
 * What a figure is worth where the job is: pay over a summer (or a year), plus perks with a cash value,
 * less rent and everyday spending in that city. This makes $28 an hour in Lancaster comparable with $60
 * an hour in San Francisco, and is what "better than your offer" is measured on.
 *
 * Sources, both public:
 * - Rent: Zumper National Rent Report, November 2026, median asking rent for a one-bedroom in each of the
 *   100 largest US cities (zumper.com/rent-research/national-rent-report).
 * - Prices: BEA Regional Price Parities by metropolitan area, 2023 (released December 12, 2024): the
 *   all-items level, and the housing level for a city Zumper does not cover, both against a US average of 100.
 * Taxes are not counted: they differ by state and city and would need the person's whole year.
 */
import type { Compensation, Employment } from "./db.js";

/** A summer internship: 12 weeks at 40 hours. */
export const SUMMER = { weeks: 12, hours: 480, months: (12 * 7) / (365.25 / 12) };
/** National median one-bedroom asking rent (Zumper, November 2026): the base for a city without its own figure. */
export const US_RENT = 1526;
/** Everyday spending a month besides rent (food, transit, phone, the rest) at US-average prices. An assumption, scaled by each area's price level. */
export const EVERYDAY = 1200;

export type Place = {
  /** The city the figure is placed in, as shown to the person. */
  name: string;
  /** One-bedroom rent a month. */
  rent: number;
  /** Whether the rent is Zumper's figure for the city, or estimated from the metro's BEA housing price level. */
  rentFrom: "zumper" | "estimate";
  /** BEA all-items price level, US = 100. */
  prices: number;
};

/** [pattern, city shown, Zumper rent or null, BEA all items, BEA housing]. The first pattern found in the location wins. */
const PLACES: [RegExp, string, number | null, number, number][] = [
  [/jersey city|hoboken/i, "Jersey City, NJ", 2730, 112.5, 149.3],
  [/newark,?\s*nj/i, "Newark, NJ", 1670, 112.5, 149.3],
  [/new york|\bnyc\b|manhattan|brooklyn|queens/i, "New York, NY", 4610, 112.5, 149.3],
  [/oakland|berkeley|emeryville/i, "Oakland, CA", 2120, 118.2, 200.2],
  [/san francisco|\bsf\b|bay area/i, "San Francisco, CA", 4410, 118.2, 200.2],
  [/san jose|mountain view|palo alto|sunnyvale|cupertino|menlo park|santa clara|los gatos|milpitas|redwood city|san mateo/i, "San Jose, CA", 2880, 112.9, 213.0],
  [/boston|cambridge,?\s*ma|somerville/i, "Boston, MA", 2960, 111.6, 148.2],
  [/seattle|bellevue|redmond|kirkland/i, "Seattle, WA", 1890, 113.0, 151.5],
  [/irvine|santa ana|costa mesa/i, "Santa Ana, CA", 2240, 115.5, 173.0],
  [/anaheim/i, "Anaheim, CA", 2010, 115.5, 173.0],
  [/long beach/i, "Long Beach, CA", 1800, 115.5, 173.0],
  [/los angeles|santa monica|culver city|playa vista|el segundo|pasadena|burbank|\bla\b,/i, "Los Angeles, CA", 2300, 115.5, 173.0],
  [/san diego/i, "San Diego, CA", 2200, 111.5, 185.8],
  [/arlington,?\s*va|mclean|tysons|reston|herndon|vienna,?\s*va|alexandria|falls church/i, "Arlington, VA", 2390, 108.6, 151.3],
  [/washington,?\s*d\.?c|\bdc\b|bethesda|rockville/i, "Washington, DC", 2230, 108.6, 151.3],
  [/baltimore|columbia,?\s*md/i, "Baltimore, MD", 1230, 102.7, 116.9],
  [/miami/i, "Miami, FL", 2490, 111.8, 156.4],
  [/fort lauderdale/i, "Fort Lauderdale, FL", 1860, 111.8, 156.4],
  [/honolulu/i, "Honolulu, HI", 2380, 110.2, 143.7],
  [/chicago/i, "Chicago, IL", 2170, 102.6, 110.7],
  [/charleston,?\s*sc/i, "Charleston, SC", 2040, 100.6, 123.3],
  [/new haven/i, "New Haven, CT", 1890, 103.5, 113.5],
  [/stamford|greenwich|norwalk|bridgeport/i, "Stamford, CT", null, 106.5, 143.5],
  [/hartford/i, "Hartford, CT", null, 102.6, 108.5],
  [/providence/i, "Providence, RI", 1850, 100.9, 98.9],
  [/scottsdale/i, "Scottsdale, AZ", 1860, 105.5, 124.3],
  [/phoenix|tempe|chandler|mesa,?\s*az/i, "Phoenix, AZ", 1220, 105.5, 124.3],
  [/virginia beach|norfolk/i, "Virginia Beach, VA", 1770, 97.4, 97.5],
  [/atlanta|alpharetta/i, "Atlanta, GA", 1640, 100.9, 110.9],
  [/austin/i, "Austin, TX", 1530, 97.6, 126.4],
  [/tampa|st\.? petersburg/i, "Tampa, FL", 1520, 103.4, 123.3],
  [/orlando/i, "Orlando, FL", 1430, 101.1, 121.0],
  [/jacksonville,?\s*fl|jacksonville$/i, "Jacksonville, FL", 1110, 99.2, 108.0],
  [/madison,?\s*wi/i, "Madison, WI", 1510, 95.8, 96.0],
  [/milwaukee/i, "Milwaukee, WI", 1090, 95.5, 94.1],
  [/boulder/i, "Boulder, CO", null, 99.9, 148.7],
  [/denver|aurora,?\s*co/i, "Denver, CO", 1500, 105.5, 146.1],
  [/sacramento/i, "Sacramento, CA", 1490, 108.9, 133.5],
  [/nashville|franklin,?\s*tn/i, "Nashville, TN", 1490, 97.4, 107.3],
  [/plano/i, "Plano, TX", 1400, 103.3, 117.8],
  [/irving/i, "Irving, TX", 1290, 103.3, 117.8],
  [/fort worth/i, "Fort Worth, TX", 1240, 103.3, 117.8],
  [/dallas/i, "Dallas, TX", 1480, 103.3, 117.8],
  [/houston/i, "Houston, TX", 1220, 100.2, 106.5],
  [/san antonio/i, "San Antonio, TX", 960, 93.7, 94.2],
  [/boise/i, "Boise, ID", 1460, 93.4, 98.0],
  [/philadelphia|wilmington,?\s*de/i, "Philadelphia, PA", 1460, 103.5, 117.8],
  [/pittsburgh/i, "Pittsburgh, PA", 1370, 94.4, 73.5],
  [/lancaster,?\s*pa|lititz|\blancaster\b/i, "Lancaster, PA", null, 96.3, 84.9],
  [/harrisburg|mechanicsburg|camp hill|carlisle/i, "Harrisburg, PA", null, 96.5, 85.6],
  [/reading,?\s*pa/i, "Reading, PA", null, 96.0, 82.7],
  [/york,?\s*pa|hanover,?\s*pa/i, "York, PA", null, 96.6, 86.8],
  [/allentown|bethlehem,?\s*pa/i, "Allentown, PA", null, 98.4, 98.8],
  [/state college/i, "State College, PA", null, 93.2, 72.4],
  [/holmdel|red bank|basking ridge|bridgewater,?\s*nj|morristown/i, "Central New Jersey", null, 112.5, 149.3],
  [/princeton|trenton/i, "Princeton, NJ", null, 102.1, 128.1],
  [/charlotte/i, "Charlotte, NC", 1410, 97.0, 97.0],
  [/durham|chapel hill/i, "Durham, NC", 1320, 96.6, 94.0],
  [/raleigh|cary,?\s*nc|research triangle/i, "Raleigh, NC", 1280, 98.0, 104.0],
  [/new orleans/i, "New Orleans, LA", 1410, 91.1, 79.7],
  [/reno/i, "Reno, NV", 1390, 97.4, 118.7],
  [/las vegas|henderson,?\s*nv/i, "Las Vegas, NV", 1150, 97.4, 116.1],
  [/richmond,?\s*va|glen allen|\brichmond\b(?!,?\s*ca)/i, "Richmond, VA", 1390, 98.0, 101.0],
  [/portland,?\s*or|beaverton|hillsboro/i, "Portland, OR", 1380, 106.6, 124.6],
  [/buffalo/i, "Buffalo, NY", 1340, 94.4, 75.9],
  [/syracuse/i, "Syracuse, NY", 1330, 95.2, 79.6],
  [/rochester,?\s*ny/i, "Rochester, NY", 1250, 97.7, 93.5],
  [/albany|schenectady|troy,?\s*ny/i, "Albany, NY", null, 97.6, 92.8],
  [/ithaca/i, "Ithaca, NY", null, 98.9, 101.3],
  [/minneapolis|st\.? paul/i, "Minneapolis, MN", 1300, 104.5, 110.3],
  [/ann arbor/i, "Ann Arbor, MI", null, 98.0, 112.0],
  [/detroit|dearborn/i, "Detroit, MI", 920, 98.0, 93.0],
  [/salt lake/i, "Salt Lake City, UT", 1190, 96.4, 118.6],
  [/provo|orem|lehi/i, "Provo, UT", null, 95.0, 107.4],
  [/knoxville/i, "Knoxville, TN", 1190, 92.8, 79.1],
  [/memphis/i, "Memphis, TN", 910, 92.4, 77.5],
  [/cleveland,?\s*oh|cleveland$/i, "Cleveland, OH", 1180, 93.0, 79.5],
  [/columbus,?\s*oh/i, "Columbus, OH", 1180, 94.5, 87.1],
  [/cincinnati/i, "Cincinnati, OH", 1050, 94.1, 83.8],
  [/kansas city|overland park|leawood/i, "Kansas City, MO", 1150, 93.3, 88.1],
  [/st\.? louis/i, "St. Louis, MO", 990, 96.3, 80.3],
  [/indianapolis|carmel,?\s*in/i, "Indianapolis, IN", 1060, 94.6, 86.9],
  [/louisville/i, "Louisville, KY", 1070, 94.0, 81.1],
  [/lexington,?\s*ky/i, "Lexington, KY", 1000, 93.1, 74.4],
  [/omaha/i, "Omaha, NE", 1010, 92.5, 87.3],
  [/des moines/i, "Des Moines, IA", 820, 92.7, 86.1],
  [/oklahoma city/i, "Oklahoma City, OK", 890, 91.0, 78.1],
  [/tulsa/i, "Tulsa, OK", 940, 89.5, 69.4],
  [/albuquerque/i, "Albuquerque, NM", 1010, 93.0, 88.8],
  [/tucson/i, "Tucson, AZ", 850, 94.3, 98.0],
  [/el paso/i, "El Paso, TX", 870, 90.2, 75.5],
  [/spokane/i, "Spokane, WA", 1060, 101.0, 93.6],
  [/huntsville/i, "Huntsville, AL", null, 94.4, 81.1],
  [/birmingham,?\s*al/i, "Birmingham, AL", null, 92.6, 72.1],
  [/greenville,?\s*sc/i, "Greenville, SC", null, 92.8, 76.9],
  [/worcester/i, "Worcester, MA", null, 102.0, 106.8],
  [/manchester,?\s*nh|nashua/i, "Manchester, NH", null, 105.1, 127.8],
];

/** The city a location names, or null for none we know (remote, a whole country, a city not listed). */
export function placeOf(location: string | null | undefined): Place | null {
  if (!location) return null;
  let best: { at: number; p: (typeof PLACES)[number] } | null = null;
  // The city named first, when a location lists several ("San Francisco, CA / New York, NY").
  for (const p of PLACES) {
    const m = p[0].exec(location);
    if (m && (!best || m.index < best.at)) best = { at: m.index, p };
  }
  if (!best) return null;
  const [, name, rent, prices, housing] = best.p;
  return rent !== null ? { name, rent, rentFrom: "zumper", prices } : { name, rent: Math.round((US_RENT * housing) / 100 / 10) * 10, rentFrom: "estimate", prices };
}

export type Housing = "provided" | "stipend" | "home" | "none";
export type Perks = { housing: Housing | null; housing_value: number | null; signing: number | null };

/** What is left of a figure after living there, per hour of a summer internship or per year of a full-time role. */
export type Keep = {
  amount: number;
  unit: "hour" | "year";
  /** The city used, or "US average" when the location is unknown. */
  place: string;
  known: boolean;
  /** What is left over the whole summer (or year), in dollars. */
  left: number;
  /** The sum, a line at a time, for the hover. */
  lines: string[];
};

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

/**
 * Pay plus perks with a cash value, less rent (unless housing is provided or the person lives at home)
 * and everyday spending at the area's prices. Hourly kinds of work are taken over a 12-week summer and
 * given back per hour; full-time over a year.
 */
export function kept(pay: { amount: number; unit: "hour" | "year" }, location: string | null | undefined, perks: Partial<Perks> = {}): Keep {
  const place = placeOf(location);
  const rent = place?.rent ?? US_RENT;
  const prices = place?.prices ?? 100;
  const summer = pay.unit === "hour";
  const months = summer ? SUMMER.months : 12;
  const gross = summer ? pay.amount * SUMMER.hours : pay.amount;
  const freeHousing = perks.housing === "provided" || perks.housing === "home";
  const rentCost = freeHousing ? 0 : rent * months;
  const everyday = EVERYDAY * (prices / 100) * months;
  const stipend = perks.housing === "stipend" && perks.housing_value ? perks.housing_value : 0;
  const signing = perks.signing ?? 0;
  const left = gross + stipend + signing - rentCost - everyday;
  const span = summer ? `${SUMMER.weeks} weeks` : "a year";
  const where = place ? place.name : "the US average (the location is not known)";
  const lines = [
    `Pay over ${span}: ${usd(gross)}`,
    ...(stipend ? [`Housing stipend: +${usd(stipend)}`] : []),
    ...(signing ? [`Signing or relocation bonus: +${usd(signing)}`] : []),
    freeHousing
      ? `Rent: none (${perks.housing === "home" ? "living at home" : "housing provided"})`
      : `Rent: −${usd(rentCost)} (one-bedroom at ${usd(rent)} a month in ${where}${place?.rentFrom === "estimate" ? ", estimated from BEA housing prices" : ", Zumper median"})`,
    `Everyday spending: −${usd(everyday)} (${usd(EVERYDAY)} a month at US prices × ${prices}% for ${place ? place.name : "the US"})`,
    `Left: ${usd(left)}${summer ? `, or $${(left / SUMMER.hours).toFixed(2)} an hour` : " a year"}. Taxes are not counted.`,
  ];
  const amount = summer ? Math.round((left / SUMMER.hours) * 100) / 100 : Math.round(left / 100) * 100;
  return { amount, unit: pay.unit, place: place?.name ?? "US average", known: !!place, left: Math.round(left), lines };
}

/** The headline figure of a row: hourly for hourly kinds of work, the yearly total (or base) for full-time. */
export function headline(c: Pick<Compensation, "employment_type" | "hourly" | "base" | "total">): { amount: number; unit: "hour" | "year" } | null {
  if (c.employment_type === "full_time") {
    const y = c.total ?? c.base;
    return y ? { amount: y, unit: "year" } : null;
  }
  return c.hourly ? { amount: c.hourly, unit: "hour" } : null;
}

export type Offer = { id: number; company: string; amount: number; keep: Keep };

/**
 * The best offer the person holds of each kind of work, measured on what it leaves after living costs.
 * Every other figure is compared with it.
 */
export function bestOffers(rows: (Compensation & { keep: Keep | null })[]): Partial<Record<Employment, Offer>> {
  const out: Partial<Record<Employment, Offer>> = {};
  for (const c of rows) {
    if (!c.offer || !c.keep) continue;
    const h = headline(c);
    const now = out[c.employment_type];
    if (h && (!now || c.keep.amount > now.keep.amount)) out[c.employment_type] = { id: c.id, company: c.company, amount: h.amount, keep: c.keep };
  }
  return out;
}
