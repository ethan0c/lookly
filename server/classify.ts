/**
 * What an email says about a job application, from the sender, the subject and Gmail's own short
 * preview. The body is never read. An email's words are data: matched and shown, never followed.
 *
 * The reply rules are adapted from jev-job-search (src/mail/status.ts), so both tools read mail
 * the same way. Lookly adds what jev does not need: it also finds applications it has never heard
 * of, so it has to pull a company and a role out of the email itself.
 */

export type Kind = "confirmation" | "rejection" | "assessment" | "interview" | "offer" | "action";

export type Mail = { id: string; from: string; fromName: string; subject: string; snippet: string; receivedAt: number };

const RULES: [Kind, RegExp][] = [
  ["rejection", /unfortunately|regret to inform|\bnot (?:be )?(?:moving|proceeding|going) forward|decided (?:not to|to not|against) (?:mov|proceed|continu|go|pursu)|(?:move|moving|proceed|proceeding|go|going) (?:forward|ahead) with (?:an)?other (?:candidate|applicant)s?|pursu(?:e|ing) other (?:candidate|applicant)s|\b(?:not|n['’]t) (?:been )?selected\b|will not be (?:moving|proceeding|continuing)|no longer (?:under consideration|being considered)|position has been filled|unable to offer|not able to offer you/i],
  ["offer", /(pleased|delighted|excited|happy) to (offer|extend)|offer letter|your offer\b|offer of employment/i],
  ["interview", /(schedule|book|set up|arrange)\b[^.]{0,40}\b(interview|call|chat|conversation)|invit(e|ed|ation)\b[^.]{0,40}\binterview|interview (invitation|request|availability|confirmation)|your availability|phone screen|would like to (speak|talk|meet) with you|next round/i],
  ["assessment", /assessment|coding (challenge|test|exercise)|online (test|assessment)|hackerrank|codesignal|codility|take[- ]home|technical (test|exercise|challenge)/i],
  ["action", /(additional|supplemental) (form|information|questions)|complete your application|action required|finish your application/i],
  ["confirmation", /thank(s| you) for (applying|your (application|interest))|application (has been |was |is )?(received|submitted)|(received|got) your application|we('ve| have) received|successfully (applied|submitted)|application confirmation|we got it|your application to|thanks for applying/i],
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

/** Mail that talks about jobs without being about an application of the person's. */
const NOISE_SENDERS = /jobalerts|jobs-noreply@linkedin|messages-noreply@linkedin|@indeed\.com$|@(?:e\.)?glassdoor|joinhandshake\.com$|@ziprecruiter|@simplify\.jobs$|@wellfound|@hired\.com|newsletter|@substack|@medium\.com/i;
const NOISE_SUBJECTS = /new jobs? (?:for you|match|alert)|jobs? (?:you may|you might) (?:like|be interested)|recommended jobs|job alert|is hiring|\bhiring now\b|webinar|newsletter|career fair|info session|\bevent\b.*\bregist|your (?:weekly|daily) digest|people viewed your profile/i;
const REDDIT_MAIL = /@(?:[a-z0-9-]+\.)*(?:reddit\.com|redditmail\.com)$/i;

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

/** A phrase that could be an employer's name, and not a scrap of the sentence around it. */
const plausibleCompany = (name: string) => !/^(the|a|an|this|us|you)$/i.test(name) && !/\b(your|our|we|we've|you|thank|thanks|got|received|regarding|update on|position|role|team|internship|program|re|fwd?)\b/i.test(name);

/** The employer an email is from, or null when nothing in it names one. */
export function companyOf(m: Pick<Mail, "from" | "fromName" | "subject" | "snippet">): string | null {
  for (const re of COMPANY_PATTERNS) {
    for (const text of [m.subject, m.snippet]) {
      const hit = re.exec(text)?.[1];
      const name = hit ? tidy(hit) : "";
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

const ROLE_WORDS = /intern|engineer|developer|analyst|scientist|program|co-?op|associate|graduate|sde|swe|software|research|product|design|data/i;

/** The role an email names, or null. Only a phrase that looks like a job title counts. */
export function roleOf(m: Pick<Mail, "subject" | "snippet">, company: string | null): string | null {
  for (const re of ROLE_PATTERNS) {
    for (const text of [m.subject, m.snippet]) {
      const hit = re.exec(text)?.[1];
      if (!hit) continue;
      let role = tidy(hit.replace(/^(?:(?:applying|applied|application|your application|interest)\s+(?:to|for|in)\s+)+(?:the\s+|our\s+)?/i, ""));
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

export type Known = { id: number; company: string; role: string; job_id: string | null; applied_at: string | null };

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
  | { action: "create"; kind: Kind; company: string; role: string; jobId: string | null }
  | { action: "update"; kind: Kind; app: Known }
  | { action: "review"; kind: Kind | null; company: string | null; role: string | null; candidates: Known[]; reason: string };

/**
 * What to do with one email. Sure cases go straight on the record; anything doubtful waits for the
 * person in the inbox, with the best guess filled in. A guess is never written as fact.
 */
export function decide(m: Mail, apps: Known[]): Decision {
  if (REDDIT_MAIL.test(m.from)) return { action: "ignore", reason: "a Reddit post or notification" };
  const kind = kindOf(m.subject, m.snippet);
  if (NOISE_SUBJECTS.test(m.subject) || (NOISE_SENDERS.test(m.from) && kind === null))
    return { action: "ignore", reason: "a job alert or newsletter" };
  const company = companyOf(m);
  const role = roleOf(m, company);
  const jobId = jobIdOf(m);
  const candidates = candidatesFor(m, company, apps).filter((a) => !jobId || !a.job_id || a.job_id.toLowerCase() === jobId.toLowerCase());
  if (kind === null) {
    if (!candidates.length) return { action: "ignore", reason: "not about an application" };
    return { action: "review", kind: null, company, role, candidates, reason: "it mentions a company you applied to, but not what happened" };
  }
  if (kind === "unclear") return { action: "review", kind: null, company, role, candidates, reason: "it reads as more than one thing (for example an interview and a rejection)" };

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
