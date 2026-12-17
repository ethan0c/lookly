/**
 * What a job in jev's queue needs from the person, in plain words. jev records a status, what an
 * open form waits for, and a free-text reason; this turns the three into one kind of to-do with
 * one obvious next step. Pure, so it is tested on the reasons jev really writes.
 */

export type TodoKind =
  /** A form open in jev's Chrome, waiting for the person to do one thing on the page. */
  | "code"
  | "captcha"
  | "email_link"
  | "signin"
  | "page"
  /** Questions jev could not answer; answering them puts the job back in the queue. */
  | "questions"
  /** Submit was clicked and no confirmation was seen: it may or may not have gone. */
  | "unconfirmed"
  /** jev gave up on the form and closed it: finish it by hand, or let jev try again. */
  | "by_hand"
  /** A form jev filled for the person to look over and send (Prepare in Lookly). */
  | "ready_to_send"
  | "none";

export type TodoInput = { status: string; statusReason: string | null; waitingFor: string | null; company: string; ats: string };

export type Todo = {
  kind: TodoKind;
  /** One line, in the person's words: what to do. */
  title: string;
  /** Why, when it adds something: jev's own reason, shortened. */
  detail: string | null;
  /** True when the form is open in jev's Chrome right now and can be shown. */
  openInChrome: boolean;
};

const has = (re: RegExp, s: string | null) => !!s && re.test(s);

/** A reason with jev's closing boilerplate taken off, and short enough for one card. */
export function plainReason(reason: string | null): string | null {
  if (!reason) return null;
  const s = reason
    .replace(/\s*It was left open too long and is closed now: apply by hand\.?/i, "")
    .replace(/\s*Then run: npx jev resume( --submit)?\.?/i, "")
    .replace(/\s*Look at it in the tool's window\.?/i, "")
    .replace(/\s*The filled form is open in the tool's window\.?/i, "")
    .replace(/^the page is not a sign-in the tool knows\.?$/i, "It landed on a page jev doesn't recognise, maybe a sign-in or an extra step.")
    .replace(/^the site asks you to confirm you are not a robot\.?$/i, "The site wanted a robot check.")
    .replace(/\s+/g, " ")
    .trim();
  if (!s) return null;
  const t = s[0]!.toUpperCase() + s.slice(1);
  return t.length > 220 ? `${t.slice(0, 217)}…` : t;
}

const ON_PAGE: Record<string, Exclude<TodoKind, "questions" | "unconfirmed" | "by_hand" | "ready_to_send" | "none">> = {
  human_code: "code",
  robot_check: "captcha",
  email_link: "email_link",
  login: "signin",
  sso: "signin",
  passkey: "signin",
  phone: "page",
  agreement: "page",
  unknown: "page",
};

function onPageTitle(kind: TodoKind, company: string, ats: string): string {
  const board = ats && ats !== "other" ? `${company}'s ${ats[0]!.toUpperCase()}${ats.slice(1)}` : company;
  switch (kind) {
    case "code":
      return `Type the code ${company} emailed you`;
    case "captcha":
      return "Show you're not a robot";
    case "email_link":
      return `Click the link ${company} emailed you`;
    case "signin":
      return `Sign in to ${board}`;
    default:
      return "Finish what the page asks for";
  }
}

export function todoOf(j: TodoInput): Todo {
  const r = j.statusReason;
  const none: Todo = { kind: "none", title: "", detail: null, openInChrome: false };

  if (j.status === "awaiting_user_action" || j.status === "awaiting_email_verification") {
    const w = j.waitingFor ?? (j.status === "awaiting_email_verification" ? "email_link" : null);
    // jev's reason names the thing more surely than a missing waitingFor does.
    const kind: TodoKind = w && ON_PAGE[w] ? ON_PAGE[w]! : has(/emailed you a code/i, r) ? "code" : has(/not a robot|robot check|captcha/i, r) ? "captcha" : has(/verification link|link in the board's email/i, r) ? "email_link" : has(/sign.?in|log.?in|account/i, r) ? "signin" : "page";
    return { kind, title: onPageTitle(kind, j.company, j.ats), detail: kind === "page" ? plainReason(r) : null, openInChrome: true };
  }

  if (j.status === "login_required") return { kind: "by_hand", title: `${j.company} wants you to sign in or make an account`, detail: plainReason(r), openInChrome: false };

  if (j.status === "submission_unknown" || (j.status === "needs_review" && has(/after Submit|no confirmation/i, r)))
    return { kind: "unconfirmed", title: `Did ${j.company} get your application?`, detail: "Submit was clicked, but no confirmation page was seen.", openInChrome: false };

  if (j.status === "needs_review") {
    // A form jev handed over and then closed: the person finishes it on the site, or jev tries again later.
    if (has(/closed now: apply by hand|is closed now/i, r)) {
      const why = has(/account is locked/i, r) ? `Your ${j.company} account is locked` : has(/tried to sign in/i, r) ? `jev couldn't sign in to ${j.company}` : has(/not a robot/i, r) ? "A robot check stopped it" : has(/verification (link|email)/i, r) ? "An email verification stopped it" : has(/emailed you a code/i, r) ? "An emailed code stopped it" : "The page needed you and timed out";
      return { kind: "by_hand", title: why, detail: plainReason(r), openInChrome: false };
    }
    return { kind: "questions", title: `${j.company} asked questions jev couldn't answer`, detail: plainReason(r), openInChrome: false };
  }

  if (j.status === "in_progress") return { kind: "ready_to_send", title: "Filled and waiting for you to send", detail: null, openInChrome: true };

  return none;
}

/** The order cards are shown in: what is open in Chrome right now first, then what is quick. */
export const TODO_ORDER: TodoKind[] = ["code", "email_link", "captcha", "signin", "page", "unconfirmed", "ready_to_send", "questions", "by_hand"];
