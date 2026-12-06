/**
 * What an email says about a job application, from the sender, the subject and Gmail's own short
 * preview. The body is never read. An email's words are data: matched and shown, never followed.
 *
 * The reply rules are adapted from jev-job-search (src/mail/status.ts), so both tools read mail
 * the same way. Lookly adds what jev does not need: it also finds applications it has never heard
 * of, so it has to pull a company and a role out of the email itself.
 */

/** What one email says happened. The rules below find the first six; the rest need the AI reader (server/ai.ts). */
export const KINDS = [
  "confirmation", "action", "assessment", "assessment_reminder", "assessment_done", "assessment_expired", "recruiter", "interview", "interview_scheduled",
  "interview_rescheduled", "interview_done", "final_round", "offer", "offer_accepted", "offer_declined", "offer_expired", "rejection", "closed", "withdrawal",
] as const;
export type Kind = (typeof KINDS)[number];

export type Mail = { id: string; from: string; fromName: string; subject: string; snippet: string; receivedAt: number; threadId?: string | null; body?: string };

const RULES: [Kind, RegExp][] = [
  ["rejection", /unfortunately|regret to inform|\bnot (?:be )?(?:moving|proceeding|going) forward|decided (?:not to|to not|against) (?:mov|proceed|continu|go|pursu)|(?:move|moving|proceed|proceeding|go|going) (?:forward|ahead) with (?:an)?other (?:candidate|applicant)s?|pursu(?:e|ing) other (?:candidate|applicant)s|\b(?:not|n['’]t) (?:been )?selected\b|will not be (?:moving|proceeding|continuing)|no longer (?:under consideration|being considered)|position has been filled|unable to offer|not able to offer you/i],
  ["offer", /(pleased|delighted|excited|happy) to (offer|extend)|offer letter|your offer\b|offer of employment/i],
  ["interview", /(schedule|book|set up|arrange)\b[^.]{0,40}\b(interview|call|chat|conversation)|invit(e|ed|ation)\b[^.]{0,40}\binterview|interview (invitation|request|availability|confirmation)|your availability|phone screen|would like to (speak|talk|meet) with you|next round/i],
  ["assessment", /assessment|coding (challenge|test|exercise)|online (test|assessment)|hackerrank|codesignal|codility|take[- ]home|technical (test|exercise|challenge)/i],
  ["action", /(additional|supplemental) (form|information|questions)|complete your application|action required|finish your application/i],
  ["confirmation", /thank(s| you) for (applying|your (application|interest))|application (has been |was |is )?(received|submitted)|(received|got) your application|we('ve| have) received (?:your|the) application|successfully (applied|submitted)|application confirmation|we got it|your application to|thanks for applying/i],
];

/** The kind of email the words point to. Null when no rule fits, "unclear" when two kinds do. */
export function kindOf(subject: string, snippet: string): Kind | "unclear" | null {
  const words = `${subject} ${snippet}`;
  const hits = RULES.filter(([, re]) => re.test(words)).map(([k]) => k);
  if (!hits.length) return null;
  // Nearly every reply thanks the person for applying. Beside anything else that is manners.
  const real = hits.filter((k) => k !== "confirmation");
  if (!real.length) return "confirmation";
  // An assessment invitation mentions "next steps" and often the word interview later on: the assessment is the event.
  if (real.length === 2 && real.includes("assessment") && real.includes("interview")) return "assessment";
  // "Unfortunately the assessment link expired" is still a no.
  if (real.includes("rejection") && !real.includes("offer")) return "rejection";
  return real.length === 1 ? (real[0] as Kind) : "unclear";
}

/**
 * A reply in a conversation ("Re: …"): a person writing back, never the receipt an employer's system
 * sends when an application goes in. It can say "we are still reviewing applications" and still be a reply.
 */
export const isReply = (m: Pick<Mail, "subject">) => /^\s*(?:re|aw|sv|antw)\s*(?:\[\d+\])?\s*:/i.test(m.subject);

/** Mail that talks about jobs without being about an application of the person's. */
const NOISE_SENDERS = /jobalerts|jobs-noreply@linkedin|messages-noreply@linkedin|@indeed\.com$|@(?:e\.)?glassdoor|joinhandshake\.com$|@ziprecruiter|@simplify\.jobs$|@wellfound|@hired\.com|newsletter|@substack|@medium\.com/i;
const NOISE_SUBJECTS = /new jobs? (?:for you|match|alert)|jobs? (?:you may|you might) (?:like|be interested)|recommended jobs|job alert|is hiring|\bhiring now\b|webinar|newsletter|career fair|info session|\bevent\b.*\bregist|your (?:weekly|daily) digest|people viewed your profile/i;
const REDDIT_MAIL = /@(?:[a-z0-9-]+\.)*(?:reddit\.com|redditmail\.com)$/i;
const SOCIAL_MAIL = /^(?:updates-noreply|messages-noreply)@linkedin\.com$/i;
const NON_JOB_SUBJECT = /\b(?:zelle|credit cards?|debit cards?|bank statements?|payments?|transactions?|deposits?|autopay|reset password|password reset|account data|shop with points|rewards?|your order|amazon order)\b/i;
const JOB_CONTEXT = /\b(?:application|applying|applied|applicant|job|position|role|interview|assessment|recruiting|recruiter|hiring|candidate|careers?|employment|internship|offer letter|resume|résumé|cv)\b/i;
const RESUME_CONTEXT = /\b(?:resume|résumé|cv)\b/i;
const CAREER_SENDER = /\b(?:careers?|recruiting|recruitment|talent acquisition|hiring)\b/i;

const norm = (s: string) => s.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
const SUFFIX = /\b(inc|llc|ltd|corp|corporation|co|company|gmbh|ulc|plc|technologies|technology|group|holdings)\b/g;
/** A company's name as it would be recognised in an email: lower case, without the legal ending. */
export const companyKey = (name: string) => norm(name).replace(SUFFIX, " ").replace(/\s+/g, " ").trim();

/** Domains of applicant-tracking systems and mail services: they say nothing about who the employer is. */
const ATS_DOMAINS = /greenhouse|lever\.co|ashbyhq|myworkday|workday|icims|smartrecruiters|successfactors|taleo|jobvite|bamboohr|rippling|workable|recruitee|breezy|jazzhr|teamtailor|avature|eightfold|oraclecloud|phenom|gem\.com|gmail|outlook|hotmail|yahoo|hackerrank|codesignal|codility|hirevue|modernhire|sendgrid|mailgun|amazonses|mandrill|indeed|linkedin|handshake|simplify\.jobs|ziprecruiter|glassdoor|wellfound|hired\.com/i;
const NAME_NOISE = /\b(recruiting|recruitment|recruiter|careers?|talent( acquisition)?|hiring( team)?|university|campus|early (careers|talent)|people( team)?|hr|jobs?|team|notifications?|no[- ]?reply|do not reply|via workday|workday|greenhouse|lever|ashby|indeed|linkedin|handshake|simplify|ziprecruiter|glassdoor|wellfound|the)\b/gi;

const tidy = (s: string) =>
  s
    .replace(/["“”]/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–—:|,.!]+|[\s\-–—:|,.!]+$/g, "")
    .trim();

/** Patterns for the company in a subject or a preview, most specific first. */
const COMPANY_PATTERNS: RegExp[] = [
  /(?:applying|application|applied|interest) (?:to|at|with) ([A-Z0-9][\w&.'’ -]{1,40}?)(?: for | - | – | \| |[!.,:]|$)/,
  /(?:thank you|thanks) from ([A-Z0-9][\w&.'’ -]{1,40}?)(?:[!.,:]|$)/,
  /(?:^|\s)(?:at|with) ([A-Z][\w&.'’-]+(?: [A-Z][\w&.'’-]+){0,3})(?:[!.,:]| - | – | \| |$)/,
  /^([A-Z0-9][\w&.'’ -]{1,40}?) (?:application|careers|recruiting|update|interview|assessment)\b/,
];

/** A captured name without the word that introduced it: "at Intuit" is Intuit. */
export const bareCompany = (s: string) => tidy(tidy(s).replace(/^(?:at|with|from)\s+/i, ""));

/** A phrase that could be an employer's name, and not a scrap of the sentence around it. */
const plausibleCompany = (name: string) => !/^(the|a|an|this|us|you)$/i.test(name) && !/\b(your|our|we|we've|you|thank|thanks|got|received|regarding|update on|position|role|team|internship|program|re|fwd?)\b/i.test(name);

/** The employer an email is from, or null when nothing in it names one. */
export function companyOf(m: Pick<Mail, "from" | "fromName" | "subject" | "snippet">): string | null {
  for (const re of COMPANY_PATTERNS) {
    for (const text of [m.subject, m.snippet]) {
      const hit = re.exec(text)?.[1];
      const name = hit ? bareCompany(hit) : "";
      if (name && name.length >= 2 && plausibleCompany(name)) return name;
    }
  }
  const fromName = tidy(m.fromName.replace(NAME_NOISE, " ").replace(/@.*/, ""));
  if (fromName.length >= 2) return fromName;
  const domain = m.from.split("@")[1] ?? "";
  if (domain && !ATS_DOMAINS.test(domain)) {
    const parts = domain.split(".");
    const root = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
    if (root && root.length >= 3) return root.charAt(0).toUpperCase() + root.slice(1);
  }
  return null;
}

const ROLE_PATTERNS: RegExp[] = [
  /(?:for|to) (?:the |our )?(?:position of )?["“]?([^"”.!?]{3,90}?)["”]? (?:position|role|opening|job|posting|opportunity)\b/i,
  /(?:application|applying|applied) (?:for|to) (?:the |our )?["“]?([^"”!?]{3,90}?)["”]?(?: at | with | \(|[.!,]| - |$)/i,
  /["“]([^"”]{3,90})["”]/,
  / [-–|] ([^-–|]{3,90}(?:intern|internship|engineer|developer|analyst|scientist|program|co-?op)[^-–|]{0,40})$/i,
];

/**
 * A role as captured, without the sentence that led into it: "your interest in the Software Engineering
 * Intern" and "your interest in and for applying to the Forward Deployed Engineer" become the title alone.
 */
export function cleanRole(s: string): string {
  return tidy(s.replace(/^(?:\s*(?:your|our|the)?\s*(?:interest|application|applying|applied|candidacy)(?:\s+(?:in|to|for|with))?(?:\s+and(?:\s+for)?)?\s+)+(?:the\s+|our\s+|this\s+)?/i, ""));
}

const ROLE_WORDS = /intern|engineer|developer|analyst|scientist|program|co-?op|associate|graduate|sde|swe|software|research|product|design|data/i;

/** The role an email names, or null. Only a phrase that looks like a job title counts. */
export function roleOf(m: Pick<Mail, "subject" | "snippet">, company: string | null): string | null {
  const submittedTitle = /^Application Submitted\s*[-–:]\s*(.+?)\s+on\s+[\w .&'-]+$/i.exec(m.subject)?.[1];
  if (submittedTitle) {
    const role = tidy(submittedTitle);
    if (role.length >= 3 && role.split(" ").length <= 14) return role;
  }
  for (const re of ROLE_PATTERNS) {
    for (const text of [m.subject, m.snippet]) {
      const hit = re.exec(text)?.[1];
      if (!hit) continue;
      let role = cleanRole(hit);
      if (company) role = tidy(role.replace(new RegExp(`\\b(?:at|with)?\\s*${escape(company)}\\b`, "i"), ""));
      if (role.length >= 3 && ROLE_WORDS.test(role) && role.split(" ").length <= 14) return role;
    }
  }
  return null;
}

/** A job requisition number, when the email gives one: R12345, JR-1234, or a long run of digits. */
export function jobIdOf(m: Pick<Mail, "subject" | "snippet">): string | null {
  const text = `${m.subject} ${m.snippet}`;
  return /\b((?:R|JR|REQ)[-_]?\d{4,})\b/i.exec(text)?.[1] ?? /(?:job|req(?:uisition)?|posting)\s*(?:id|#|number)?[:#\s]*(\d{5,})/i.exec(text)?.[1] ?? null;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export type Known = { id: number; company: string; role: string; job_id: string | null; applied_at: string | null; also_known?: string | null; location?: string | null };

/**
 * The applications an email could be about: the company is named by the sender, the sender's domain,
 * or the text. A short company name is matched only as a whole word.
 */
export function candidatesFor(m: Mail, company: string | null, apps: Known[]): Known[] {
  const said = ` ${norm(`${m.fromName} ${m.subject} ${m.snippet}`)} `;
  const domain = (m.from.split("@")[1] ?? "").split(".").slice(-2, -1)[0] ?? "";
  const named = company ? companyKey(company) : "";
  return apps.filter((a) => {
    const key = companyKey(a.company);
    if (key.length < 3) return false;
    return key === named || said.includes(` ${key} `) || (domain.length >= 4 && key.replace(/ /g, "") === domain);
  });
}

/** The one application among several that the email names by job id or by title. */
export function pickByRole(m: Mail, role: string | null, jobId: string | null, apps: Known[]): Known | null {
  if (jobId) {
    const byId = apps.filter((a) => a.job_id && a.job_id.toLowerCase() === jobId.toLowerCase());
    if (byId.length === 1) return byId[0] ?? null;
  }
  const said = norm(`${m.subject} ${m.snippet}`);
  const named = apps.filter((a) => said.includes(norm(a.role)) || (role && norm(role) === norm(a.role)));
  return named.length === 1 ? (named[0] ?? null) : null;
}

export type Decision =
  | { action: "ignore"; reason: string }
  | { action: "create"; kind: Kind; company: string; role: string; jobId: string | null; appliedAt?: string | null }
  | { action: "update"; kind: Kind; app: Known; rename?: string }
  | { action: "review"; kind: Kind | null; company: string | null; role: string | null; candidates: Known[]; reason: string };

/**
 * Mail that is plainly not about an application, told from the sender, subject and preview alone.
 * Such mail is dropped before its body is fetched or anything is sent to the AI reader.
 */
export function noise(m: Mail): string | null {
  if (REDDIT_MAIL.test(m.from)) return "a Reddit post or notification";
  if (SOCIAL_MAIL.test(m.from)) return "a social notification";
  if (NON_JOB_SUBJECT.test(m.subject)) return "an account or shopping notification";
  if (!JOB_CONTEXT.test(`${m.subject} ${m.snippet}`) && !CAREER_SENDER.test(`${m.fromName} ${m.from}`)) return "no job application context";
  if (NOISE_SUBJECTS.test(m.subject) || (NOISE_SENDERS.test(m.from) && kindOf(m.subject, m.snippet) === null)) return "a job alert or newsletter";
  return null;
}

/**
 * What to do with one email. Sure cases go straight on the record; anything doubtful waits for the
 * person in the inbox, with the best guess filled in. A guess is never written as fact.
 */
export function decide(m: Mail, apps: Known[]): Decision {
  const junk = noise(m);
  if (junk) return { action: "ignore", reason: junk };
  const kind = kindOf(m.subject, m.snippet);
  const company = companyOf(m);
  const role = roleOf(m, company);
  const jobId = jobIdOf(m);
  const candidates = candidatesFor(m, company, apps).filter((a) => !jobId || !a.job_id || a.job_id.toLowerCase() === jobId.toLowerCase());
  if (kind === null) {
    if (!candidates.length) {
      if (RESUME_CONTEXT.test(m.subject)) return { action: "review", kind: null, company, role, candidates, reason: "resume correspondence; which application is this for?" };
      return { action: "ignore", reason: "not about an application" };
    }
    return { action: "review", kind: null, company, role, candidates, reason: "it mentions a company you applied to, but not what happened" };
  }
  if (kind === "unclear") return { action: "review", kind: null, company, role, candidates, reason: "it reads as more than one thing (for example an interview and a rejection)" };
  // Thanks for the application, written back in a conversation: someone replying, not a receipt, and never a new application.
  if (kind === "confirmation" && isReply(m)) {
    if (candidates.length === 1 && candidates[0]) return { action: "update", kind: "recruiter", app: candidates[0] };
    return { action: "review", kind: "recruiter", company, role, candidates, reason: "a reply in a conversation; which application is it about?" };
  }

  if (kind === "confirmation") {
    if (!company) return { action: "review", kind, company, role, candidates, reason: "an application confirmation, but the company is not named" };
    const same = role ? pickByRole(m, role, jobId, candidates) : null;
    if (same) return { action: "update", kind, app: same };
    if (!role) {
      // One application at that company already on file, with no role named: it is most likely that one.
      if (candidates.length === 1 && candidates[0]) return { action: "update", kind, app: candidates[0] };
      return { action: "review", kind, company, role, candidates, reason: "an application confirmation that does not name the role" };
    }
    return { action: "create", kind, company, role, jobId };
  }

  if (candidates.length === 1 && candidates[0]) return { action: "update", kind, app: candidates[0] };
  if (candidates.length > 1) {
    const one = pickByRole(m, role, jobId, candidates);
    if (one) return { action: "update", kind, app: one };
    return { action: "review", kind, company, role, candidates, reason: `you have ${candidates.length} applications at ${candidates[0]?.company ?? "this company"} and the email does not say which` };
  }
  return { action: "review", kind, company, role, candidates: [], reason: company ? `no application to ${company} is on file yet` : "the company is not named" };
}

/* ── the AI reader's answer, reconciled ─────────────────────────────
   server/ai.ts turns one email into an Extraction. Everything below is plain code: which application
   the email belongs to is decided here, by rules that can be tested, never by the model. */

export const CLASSES = [
  "application_confirmation", "application_incomplete", "assessment_invitation", "assessment_reminder", "assessment_completed", "assessment_expired", "recruiter_outreach",
  "interview_invitation", "interview_scheduled", "interview_completed", "interview_rescheduled", "rejection", "offer", "offer_accepted", "offer_declined",
  "offer_expired", "position_closed", "withdrawal", "unrelated",
] as const;
export type Class = (typeof CLASSES)[number];

export type Extraction = {
  classification: Class;
  /** The employer the application is with, not the service that sent or forwarded the email. */
  company: string | null;
  /** The sender or forwarding service as the email shows it, when that differs from the employer. */
  via: string | null;
  job_title: string | null;
  job_id: string | null;
  employment_type: "internship" | "full_time" | "contract" | "part_time" | "other" | null;
  location: string | null;
  /** YYYY-MM-DD the application was submitted, only when the email states it. */
  application_date: string | null;
  /** YYYY-MM-DD of the thing the email is about (interview day, assessment deadline, offer expiry), only when stated. */
  event_date: string | null;
  assessment_platform: string | null;
  interview_round: string | null;
  rejection_reason: string | null;
  offered_compensation: string | null;
  recruiter_name: string | null;
  recruiter_email: string | null;
  confidence: number;
  /** A short quote from the email that supports the classification. */
  evidence: string | null;
};

const KIND_OF: Record<Exclude<Class, "unrelated">, Kind> = {
  application_confirmation: "confirmation",
  application_incomplete: "action",
  assessment_invitation: "assessment",
  assessment_reminder: "assessment_reminder",
  assessment_completed: "assessment_done",
  assessment_expired: "assessment_expired",
  recruiter_outreach: "recruiter",
  interview_invitation: "interview",
  interview_scheduled: "interview_scheduled",
  interview_completed: "interview_done",
  interview_rescheduled: "interview_rescheduled",
  rejection: "rejection",
  offer: "offer",
  offer_accepted: "offer_accepted",
  offer_declined: "offer_declined",
  offer_expired: "offer_expired",
  position_closed: "closed",
  withdrawal: "withdrawal",
};

const FINAL = /\b(final|super ?day|on-?site|last round|virtual onsite)\b/i;
/** The event an extraction stands for. An interview email for a final round is a final round. */
export function kindFrom(x: Pick<Extraction, "classification" | "interview_round">): Kind | null {
  if (x.classification === "unrelated") return null;
  const k = KIND_OF[x.classification];
  return (k === "interview" || k === "interview_scheduled") && x.interview_round && FINAL.test(x.interview_round) ? "final_round" : k;
}

/** "Amazon.jobs", "IBM Careers", "Microsoft Recruiting", "Google Careers Team" → the employer's own name. */
export function canonicalCompany(name: string): string {
  const bare = name.replace(/\.(jobs|careers|com|io|ai|co)\b/gi, " ").replace(NAME_NOISE, " ").replace(/@.*/, "");
  return bareCompany(bare) || tidy(name);
}

/** A job title as it is compared: no season, year, requisition number or filler, "internship" as "intern", "engineering" as "engineer". */
export function roleKey(role: string): string {
  return norm(role)
    .replace(/\b(19|20)\d{2}\b/g, " ")
    .replace(/\b(summer|fall|autumn|winter|spring|start|starts|new grad(uate)?|us|usa|remote|hybrid|the|a|an|of|for|and|position|role|opportunity|program)\b/g, " ")
    .replace(/\binternship\b/g, "intern")
    .replace(/\bengineering\b/g, "engineer")
    .replace(/\b(?:r|jr|req)?\d{4,}\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** How alike two titles are, 0 to 1, by the words they share. */
export function roleLikeness(a: string, b: string): number {
  const x = new Set(roleKey(a).split(" ").filter(Boolean));
  const y = new Set(roleKey(b).split(" ").filter(Boolean));
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return both / (x.size + y.size - both);
}

const names = (a: Known): string[] => {
  try {
    return [a.role, ...((a.also_known ? JSON.parse(a.also_known) : []) as string[])];
  } catch {
    return [a.role];
  }
};
const sameId = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

/** A place as it is compared: the city, without state, country or punctuation. "New York, NY" and "new york" are one place. */
export function placeKey(location: string | null | undefined): string {
  return norm((location ?? "").split(/[,;(/|]/)[0] ?? "").replace(/\b(city|area|greater|metro|metropolitan|office|hq|headquarters)\b/g, " ").replace(/\s+/g, " ").trim();
}
/** The title of an application whose emails never named the role. The first email that does name it fills it in. */
export const UNNAMED = "Role not stated";
/** Titles at or above SAME are one job; between MAYBE and SAME a person decides. */
const SAME = 0.8;
const MAYBE = 0.5;

/**
 * Which application an extracted email belongs to. In order: the company and the requisition number;
 * the Gmail thread; the company and the title. Two roles at one company stay two applications, and so
 * do two requisition numbers under one title. A match that is only likely waits for the person.
 * @param threadApp the application that already holds an email from the same Gmail thread, if any
 */
export function reconcile(x: Extraction, m: Mail, apps: Known[], threadApp: Known | null, sure: number): Decision {
  const read = kindFrom(x);
  // A receipt does not arrive as "Re:": that is a person writing back, whatever words of thanks it uses.
  const kind = read === "confirmation" && isReply(m) ? "recruiter" : read;
  if (!kind) return { action: "ignore", reason: "not about an application of yours" };
  const company = x.company ? canonicalCompany(x.company) : null;
  const role = x.job_title ? tidy(x.job_title) : null;
  const jobId = x.job_id ? x.job_id.trim() : null;
  const at = company ? apps.filter((a) => companyKey(canonicalCompany(a.company)) === companyKey(company)) : [];
  const review = (reason: string, candidates: Known[] = at): Decision => ({ action: "review", kind, company, role, candidates, reason });
  if (x.confidence < sure) return review("the reading is not certain enough to file on its own", threadApp ? [threadApp] : at);

  const byId = jobId ? at.filter((a) => names(a).some((n) => sameId(n, jobId)) || sameId(a.job_id, jobId)) : [];
  if (byId.length === 1 && byId[0]) return { action: "update", kind, app: byId[0] };
  // A different requisition number is a different application, whatever the title says.
  const open = at.filter((a) => !jobId || !a.job_id || sameId(a.job_id, jobId));

  if (threadApp && (!company || companyKey(canonicalCompany(threadApp.company)) === companyKey(company)) && (!jobId || !threadApp.job_id || sameId(threadApp.job_id, jobId))) {
    const alike = role ? Math.max(...names(threadApp).map((n) => roleLikeness(n, role))) : 1;
    if (alike >= MAYBE) return { action: "update", kind, app: threadApp };
  }

  if (role) {
    const scored = open.map((a) => ({ a, s: Math.max(...names(a).map((n) => (roleKey(n) === roleKey(role) ? 1 : roleLikeness(n, role)))) })).sort((p, q) => q.s - p.s);
    const same = scored.filter((p) => p.s >= SAME);
    if (same.length === 1 && same[0]) return { action: "update", kind, app: same[0].a };
    if (same.length > 1) {
      // The same title in several places: the place the email names says which.
      const here = placeKey(x.location);
      const there = here ? same.filter((p) => placeKey(p.a.location) === here) : [];
      if (there.length === 1 && there[0]) return { action: "update", kind, app: there[0].a };
      return review(`${same.length} applications at ${company} carry this title and the email gives no job id`, same.map((p) => p.a));
    }
    const maybe = scored.filter((p) => p.s >= MAYBE);
    if (maybe.length) return review(`it may be your ${maybe[0]?.a.role} application, or a separate one`, maybe.map((p) => p.a));
    if (!company) return review("the company is not named", []);
    // The one application there whose role no email had named yet: this is its name.
    const blank = open.filter((a) => a.role === UNNAMED);
    if (blank.length === 1 && blank[0]) return { action: "update", kind, app: blank[0], rename: role };
    // A recruiter, or anyone replying in a conversation, is not an application, even when a role is named.
    if (kind === "recruiter" || isReply(m)) return review(`no ${role} application at ${company} is on file; a recruiter writing is not an application`, at);
    // A named company and role with nothing like it on file: an application Lookly had not seen yet.
    return { action: "create", kind, company, role, jobId, appliedAt: x.application_date ?? (kind === "confirmation" ? new Date(m.receivedAt).toISOString().slice(0, 10) : null) };
  }

  if (!company) return review("the company is not named", threadApp ? [threadApp] : []);
  if (open.length === 1 && open[0]) return { action: "update", kind, app: open[0] };
  if (open.length > 1) return review(`you have ${open.length} applications at ${company} and the email does not say which`, open);
  // News from an employer with nothing on file is an application Lookly had not seen, even with the role unnamed.
  // A recruiter writing first is not an application, and nor is a reply in a conversation.
  if (kind === "recruiter" || isReply(m)) return review(`no application to ${company} is on file and the email does not name the role`, []);
  return { action: "create", kind, company, role: UNNAMED, jobId, appliedAt: x.application_date ?? (kind === "confirmation" ? new Date(m.receivedAt).toISOString().slice(0, 10) : null) };
}
