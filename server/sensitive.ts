/**
 * The questions on a form where a wrong answer does real harm: who you are (gender, race, disability,
 * veteran status, orientation, pronouns, age) and whether you may work. These are the ones jev got
 * wrong, so each one is shown to the person and must be confirmed before the form can be sent.
 *
 * Pinned answers are the person's own canonical answers ("Gender: Man"). When the option a form was
 * given does not agree with the pinned answer, the field is flagged as a mismatch and the closest
 * option that does agree is suggested. The person still decides.
 */

export type Category = "gender" | "pronouns" | "race" | "hispanic" | "veteran" | "disability" | "orientation" | "transgender" | "age" | "work_auth";

export const CATEGORY_LABEL: Record<Category, string> = {
  gender: "Gender",
  pronouns: "Pronouns",
  race: "Race / ethnicity",
  hispanic: "Hispanic or Latino",
  veteran: "Veteran status",
  disability: "Disability",
  orientation: "Sexual orientation",
  transgender: "Transgender",
  age: "Age / date of birth",
  work_auth: "Work authorization",
};

const PATTERNS: [Category, RegExp][] = [
  ["work_auth", /authori[sz]ed to work|work authori[sz]ation|right to work|sponsor|\bvisa\b|immigration|citizenship/i],
  ["orientation", /sexual orientation|\bsexuality\b|\blgbt/i],
  ["transgender", /transgender|\btrans\b/i],
  ["pronouns", /pronoun/i],
  ["hispanic", /hispanic|latin[oax]/i],
  ["race", /\brace\b|ethnic/i],
  ["veteran", /veteran|military|armed forces/i],
  ["disability", /disabilit|impairment|accommodation/i],
  ["gender", /\bgender\b|\bsex\b(?!ual)/i],
  ["age", /\bage\b|date of birth|\bdob\b|birth ?date|over (?:the age of )?18/i],
];

const KEY_CATEGORY: Record<string, Category> = {
  gender: "gender",
  pronouns: "pronouns",
  race: "race",
  ethnicity: "race",
  hispanic_latino: "hispanic",
  veteran_status: "veteran",
  disability_status: "disability",
  sexual_orientation: "orientation",
  transgender: "transgender",
  authorized_to_work: "work_auth",
  requires_sponsorship: "work_auth",
  work_authorization_country: "work_auth",
  work_authorization_statement: "work_auth",
};

/** The sensitive category of a field, from jev's profile key first and the question's words second. */
export function categoryOf(f: { key?: string; label: string; section?: string }): Category | null {
  if (f.key && KEY_CATEGORY[f.key]) return KEY_CATEGORY[f.key] ?? null;
  for (const [c, re] of PATTERNS) if (re.test(f.label)) return c;
  // A bare "Yes/No" under a "Voluntary self-identification" heading still counts, through its section.
  if (f.section && /self[- ]identif|demographic|eeo|equal (employment )?opportunity/i.test(f.section)) {
    for (const [c, re] of PATTERNS) if (re.test(f.section)) return c;
  }
  return null;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

/** Words that mean the same answer on different forms. Each group is one answer. */
const SAME: string[][] = [
  ["man", "male", "cisgender man", "cis man"],
  ["woman", "female", "cisgender woman", "cis woman"],
  ["non binary", "nonbinary", "genderqueer", "gender non conforming"],
  ["decline", "prefer not", "do not wish", "don t wish", "choose not", "not to answer", "not to disclose", "not to say", "decline to self identify", "do not want to answer", "don t want to answer", "not want to", "rather not"],
  // "No" before "yes": "I am not a veteran" holds "I am".
  ["no", "i am not", "i do not", "not a"],
  ["yes", "i am", "i identify as", "i have"],
  ["he him", "he him his"],
  ["she her", "she her hers"],
  ["they them", "they them theirs"],
];

const group = (s: string) => {
  // Whole words only: "female" holds "male".
  const n = ` ${norm(s)} `;
  return SAME.findIndex((g) => g.some((w) => n.includes(` ${w} `)));
};

/** True when an option's words say the same thing as the pinned answer. */
export function agrees(option: string, pinned: string): boolean {
  const a = norm(option);
  const b = norm(pinned);
  if (!a || !b) return false;
  // Whole words only: "unknown" holds "no".
  if (a === b || ` ${a} `.includes(` ${b} `) || ` ${b} `.includes(` ${a} `)) {
    // "Female" contains "male": the containment test alone would let these agree.
    const ga = group(option);
    const gb = group(pinned);
    return ga === -1 || gb === -1 || ga === gb;
  }
  const ga = group(option);
  return ga !== -1 && ga === group(pinned);
}

/** The option that agrees with the pinned answer, when exactly one does. */
export function suggestion(options: { value: string; label: string }[], pinned: string): { value: string; label: string } | null {
  const hits = options.filter((o) => agrees(o.label, pinned));
  return hits.length === 1 ? (hits[0] ?? null) : null;
}
