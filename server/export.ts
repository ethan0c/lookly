/**
 * The tracker as a workbook: nine tabs, built once and written two ways, as an .xlsx file and as a
 * native Google Sheet in the person's Drive.
 *
 * Text that came out of an email is always written as a string cell, never as a formula, so a subject
 * line that starts with "=" stays a subject line. The only formulas are the ones built here.
 */
import { strToU8, zipSync } from "fflate";
import { SHEETS } from "./config.js";
import { q, type Compensation, type Event, type EventKind, type Stage, type Status } from "./db.js";
import { accessTo } from "./gmail.js";
import { audit } from "./sync.js";
import { listApplications, type Listed } from "./tracker.js";

export type Cell = string | number | null | { f: string; shows?: string | number };
export type Sheet = { name: string; header: string[]; rows: Cell[][]; widths?: number[]; filter?: boolean };

export const STATUS_LABEL: Record<Status, string> = {
  applied: "Applied",
  review: "Under review",
  action: "Action needed",
  assessment: "Assessment invited",
  assessment_done: "Assessment completed",
  assessment_expired: "Assessment expired",
  recruiter: "Recruiter contact",
  interview: "Interview invited",
  interview_scheduled: "Interview scheduled",
  interview_done: "Interview completed",
  final_round: "Final round",
  offer: "Offer received",
  offer_accepted: "Offer accepted",
  offer_declined: "Offer declined",
  offer_expired: "Offer expired",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
  closed: "Position closed",
};
export const STAGE_LABEL: Record<Stage, string> = { application: "Applied", assessment: "Assessment", interview: "Interview", final: "Final round", offer: "Offer" };
const TYPE_LABEL: Record<string, string> = { internship: "Internship", full_time: "Full-time", contract: "Contract", part_time: "Part-time", other: "Other" };

const day = (s: string | null | undefined) => (s ? s.slice(0, 10) : null);
const web = (u: string | null | undefined) => (u && /^https?:\/\//i.test(u) ? u : null);
const link = (url: string | null | undefined, text: string): Cell => (web(url) ? { f: `HYPERLINK("${web(url)!.replace(/"/g, '""')}","${text.replace(/"/g, '""')}")`, shows: text } : null);
const mail = (id: string | null | undefined): Cell => (id && /^[0-9a-f]+$/i.test(id) ? link(`https://mail.google.com/mail/u/0/#all/${id}`, "Open email") : null);
const money = (a: Listed) => (a.pay ? `${a.pay.currency === "USD" ? "$" : `${a.pay.currency} `}${Math.round(a.pay.amount).toLocaleString("en-US")}${a.pay.unit === "hour" ? "/hr" : "/yr"}${a.pay.year ? ` (${a.pay.year})` : ""}` : "Not available");

const col = (i: number) => {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};

/** Builds the nine tabs. With ids, only those applications (the table as the person has it filtered). */
export async function workbook(ids?: number[]): Promise<Sheet[]> {
  const all = await listApplications();
  const apps = ids ? all.filter((a) => ids.includes(a.id)) : all;
  const keep = new Set(apps.map((a) => a.id));
  const byId = new Map(apps.map((a) => [a.id, a]));
  const events = (await q<Event>("SELECT * FROM events ORDER BY at")).filter((e) => keep.has(e.application_id));
  const comp = await q<Compensation>("SELECT * FROM compensation ORDER BY lower(company)");
  const has = new Set(apps.map((a) => a.company.toLowerCase()));
  const a11 = await audit();

  const APP = "'All Applications'";
  const last = Math.max(2, apps.length + 1);
  const range = (c: string) => `${APP}!${c}2:${c}${last}`;
  const count = (c: string, ...labels: string[]) => labels.map((l) => `COUNTIF(${range(c)},"${l}")`).join("+");
  const overview: Cell[][] = [
    ["Total applications", { f: `COUNTA(${range("A")})`, shows: apps.length }],
    ["Unique companies", new Set(apps.map((a) => a.company.toLowerCase())).size],
    ["Reached an assessment or further", { f: count("H", "Assessment", "Interview", "Final round", "Offer") }],
    ["Reached an interview or further", { f: count("H", "Interview", "Final round", "Offer") }],
    ["Reached a final round or further", { f: count("H", "Final round", "Offer") }],
    ["Offers received", { f: count("H", "Offer") }],
    ["Confirmed rejections", { f: count("G", "Rejected") }],
    ["Still waiting (applied, nothing further)", { f: count("G", "Applied", "Under review") }],
    ["Interview conversion rate", { f: "IF(B2=0,0,B5/B2)" }],
    ["Assessment conversion rate", { f: "IF(B2=0,0,B4/B2)" }],
    ["Offer conversion rate", { f: "IF(B2=0,0,B7/B2)" }],
    ["Interview to offer", { f: "IF(B5=0,0,B7/B5)" }],
    ["Exported on", new Date().toISOString().slice(0, 10)],
    ["Mail read from", day(a11.range.from) ?? "the start of the mailbox"],
    ["Mailbox coverage", a11.complete ? "Complete as of the last sync" : `Incomplete: ${a11.gaps.join(" ")}`],
  ];

  const appRow = (a: Listed): Cell[] => [a.company, a.role, a.job_id, a.kind ? (TYPE_LABEL[a.kind] ?? a.kind) : null, a.location, day(a.applied_at), STATUS_LABEL[a.status] ?? a.status, STAGE_LABEL[a.stage] ?? a.stage, day(a.assessment_at), day(a.interview_at), day(a.rejection_at), money(a), link(a.pay?.source_url, a.pay?.source_name ?? "Source") ?? a.pay?.source_name ?? null, [a.recruiter_name, a.recruiter_email].filter(Boolean).join(" · ") || null, day(a.last_event ?? a.updated_at), mail(a.last_gmail), a.notes];
  const eventRows = (kinds: EventKind[], extra: (e: Event) => Cell[]) =>
    events.filter((e) => kinds.includes(e.kind)).map((e): Cell[] => {
      const a = byId.get(e.application_id)!;
      return [a.company, a.role, day(e.at), ...extra(e), e.evidence, mail(e.gmail_id)];
    });
  const compRows = (type: string, cols: (c: Compensation) => Cell[]) =>
    comp.filter((c) => c.employment_type === type).sort((x, y) => (y.total ?? y.base ?? y.hourly ?? 0) - (x.total ?? x.base ?? x.hourly ?? 0)).map((c): Cell[] => [c.company, c.role, c.level, ...cols(c), c.currency, c.location, c.year, c.confidence, link(c.source_url, c.source_name ?? "Source") ?? c.source_name, day(c.retrieved_at), has.has(c.company.toLowerCase()) ? "Yes" : "No"]);
  const KIND: Partial<Record<EventKind, string>> = { assessment: "Invited", assessment_reminder: "Reminder", assessment_done: "Completed", assessment_expired: "Expired", interview: "Invited", interview_scheduled: "Scheduled", interview_rescheduled: "Rescheduled", interview_done: "Completed", final_round: "Final round", offer: "Received", offer_accepted: "Accepted", offer_declined: "Declined", offer_expired: "Expired" };

  return [
    { name: "Overview", header: ["Metric", "Value"], rows: overview, widths: [44, 60] },
    { name: "All Applications", header: ["Company", "Job title", "Job ID", "Employment type", "Location", "Application date", "Current status", "Furthest stage", "Assessment date", "Interview date", "Rejection date", "Historical compensation", "Compensation source", "Recruiter", "Last updated", "Source email", "Notes"], rows: apps.map(appRow), widths: [24, 40, 14, 16, 20, 16, 22, 16, 16, 16, 16, 24, 24, 28, 14, 14, 40], filter: true },
    { name: "Internship Compensation", header: ["Company", "Role", "Level", "Hourly pay", "Currency", "Location", "Year", "Confidence", "Source", "Retrieved", "Applied here"], rows: compRows("internship", (c) => [c.hourly]), widths: [24, 34, 14, 12, 10, 20, 8, 12, 24, 12, 12], filter: true },
    { name: "Full-Time Compensation", header: ["Company", "Role", "Level", "Base salary", "Stock per year", "Bonus per year", "Total per year", "Currency", "Location", "Year", "Confidence", "Source", "Retrieved", "Applied here"], rows: compRows("full_time", (c) => [c.base, c.stock, c.bonus, c.total]), widths: [24, 34, 14, 14, 14, 14, 14, 10, 20, 8, 12, 24, 12, 12], filter: true },
    { name: "Interviews", header: ["Company", "Job title", "Email date", "What", "Round", "Interview date", "Evidence", "Source email"], rows: eventRows(["interview", "interview_scheduled", "interview_rescheduled", "interview_done", "final_round"], (e) => [KIND[e.kind] ?? e.kind, e.round, day(e.occurs_at)]), widths: [24, 40, 12, 14, 18, 14, 60, 14], filter: true },
    { name: "Assessments", header: ["Company", "Job title", "Email date", "What", "Platform", "Due or taken", "Evidence", "Source email"], rows: eventRows(["assessment", "assessment_reminder", "assessment_done", "assessment_expired"], (e) => [KIND[e.kind] ?? e.kind, e.platform, day(e.occurs_at)]), widths: [24, 40, 12, 14, 18, 14, 60, 14], filter: true },
    { name: "Rejections", header: ["Company", "Job title", "Email date", "Furthest stage", "Reason given", "Evidence", "Source email"], rows: eventRows(["rejection"], (e) => [STAGE_LABEL[byId.get(e.application_id)!.stage], e.detail]), widths: [24, 40, 12, 16, 40, 60, 14], filter: true },
    { name: "Offers", header: ["Company", "Job title", "Email date", "What", "Offered pay (as written)", "Respond by", "Evidence", "Source email"], rows: eventRows(["offer", "offer_accepted", "offer_declined", "offer_expired"], (e) => [KIND[e.kind] ?? e.kind, byId.get(e.application_id)!.offer_comp ?? e.detail, day(e.occurs_at)]), widths: [24, 40, 12, 12, 30, 12, 60, 14], filter: true },
    {
      name: "Email Audit",
      header: ["Measure", "Value"],
      rows: [
        ["Emails retrieved (unique)", a11.retrieved],
        ["About an application", a11.relevant],
        ["Excluded as unrelated", a11.excluded],
        ["Filed on an application", a11.filed],
        ["Waiting for you to decide", a11.uncertain],
        ["Read by the AI reader", a11.readByAi],
        ["AI reader failures", a11.failures],
        ["Applications on record", a11.applications],
        ["Applications found in email", a11.applicationsFromEmail],
        ["Duplicates merged", a11.merged],
        ["Mail read from", day(a11.range.from) ?? "the start of the mailbox"],
        ["Mail read to", day(a11.range.to) ?? "the present"],
        ["Last complete sync", day(a11.lastGoodSync) ?? "never"],
        ["Last verification run", day(a11.verifiedAt) ?? "never"],
        ["Coverage", a11.complete ? "Complete" : `Incomplete: ${a11.gaps.join(" ")}`],
      ],
      widths: [36, 70],
    },
  ];
}

/* ── .xlsx ─────────────────────────────────────────────────── */

const xml = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function cellXml(v: Cell, ref: string, style: number): string {
  const s = style ? ` s="${style}"` : "";
  if (v === null || v === "") return "";
  if (typeof v === "number") return Number.isFinite(v) ? `<c r="${ref}"${s}><v>${v}</v></c>` : "";
  if (typeof v === "string") return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
  if (typeof v.shows === "string") return `<c r="${ref}"${s} t="str"><f>${xml(v.f)}</f><v>${xml(v.shows)}</v></c>`;
  return `<c r="${ref}"${s}><f>${xml(v.f)}</f>${v.shows !== undefined ? `<v>${v.shows}</v>` : ""}</c>`;
}

function sheetXml(sh: Sheet): string {
  const rows = [sh.header as Cell[], ...sh.rows].map((r, i) => `<row r="${i + 1}">${r.map((v, j) => cellXml(v, `${col(j)}${i + 1}`, i === 0 ? 1 : 0)).join("")}</row>`).join("");
  const cols = sh.widths?.length ? `<cols>${sh.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>` : "";
  const filter = sh.filter ? `<autoFilter ref="A1:${col(sh.header.length - 1)}${sh.rows.length + 1}"/>` : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${cols}<sheetData>${rows}</sheetData>${filter}</worksheet>`;
}

/** An .xlsx file: frozen bold header rows, filters on the tables, formulas computed when it is opened. */
export function toXlsx(sheets: Sheet[]): Uint8Array {
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const ns = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(`${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`),
    "_rels/.rels": strToU8(`${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    "xl/workbook.xml": strToU8(`${head}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${ns}"><sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets><calcPr fullCalcOnLoad="1"/></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${ns}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="${ns}/styles" Target="styles.xml"/></Relationships>`),
    "xl/styles.xml": strToU8(`${head}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>`),
  };
  sheets.forEach((s, i) => (files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheetXml(s))));
  return zipSync(files);
}

/* ── Google Sheets ─────────────────────────────────────────── */

const value = (v: Cell) => (v === null || v === "" ? {} : typeof v === "number" ? { userEnteredValue: { numberValue: v } } : typeof v === "string" ? { userEnteredValue: { stringValue: v } } : { userEnteredValue: { formulaValue: `=${v.f}` } });

/**
 * Creates the workbook as a Google Sheet in the connected Drive and returns its address, but only
 * after reading the new spreadsheet back and finding every tab in it.
 */
export async function toSheets(sheets: Sheet[], title: string): Promise<{ url: string; email: string | null }> {
  const auth = await accessTo("sheets");
  if (!auth) throw new Error("Google Sheets is not connected. Connect it in Settings.");
  const call = async (url: string, init?: { method: string; body: unknown }) => {
    const res = await fetch(url, { method: init?.method ?? "GET", headers: { authorization: `Bearer ${await auth()}`, ...(init ? { "content-type": "application/json" } : {}) }, body: init ? JSON.stringify(init.body) : undefined });
    if (!res.ok) throw new Error(`Google Sheets answered ${res.status}${/"message":\s*"([^"]+)"/.exec(await res.text().catch(() => ""))?.[1]?.replace(/^/, ": ") ?? "."}`);
    return res.json() as Promise<Record<string, unknown>>;
  };
  const made = await call(SHEETS.api, {
    method: "POST",
    body: {
      properties: { title },
      sheets: sheets.map((s, i) => ({
        properties: { sheetId: i + 1, title: s.name, gridProperties: { frozenRowCount: 1, rowCount: Math.max(s.rows.length + 50, 100), columnCount: Math.max(s.header.length, 8) } },
        data: [{ startRow: 0, startColumn: 0, rowData: [{ values: s.header.map((h) => ({ userEnteredValue: { stringValue: h }, userEnteredFormat: { textFormat: { bold: true } } })) }, ...s.rows.map((r) => ({ values: r.map(value) }))] }],
      })),
    },
  });
  const id = String(made.spreadsheetId ?? "");
  if (!id) throw new Error("Google Sheets did not return a spreadsheet.");
  const filters = sheets.flatMap((s, i) => (s.filter ? [{ setBasicFilter: { filter: { range: { sheetId: i + 1, startRowIndex: 0, endRowIndex: s.rows.length + 1, startColumnIndex: 0, endColumnIndex: s.header.length } } } }] : []));
  if (filters.length) await call(`${SHEETS.api}/${id}:batchUpdate`, { method: "POST", body: { requests: filters } });
  const back = (await call(`${SHEETS.api}/${id}?fields=spreadsheetUrl,sheets.properties.title`)) as { spreadsheetUrl?: string; sheets?: { properties: { title: string } }[] };
  const titles = new Set((back.sheets ?? []).map((s) => s.properties.title));
  if (!back.spreadsheetUrl || sheets.some((s) => !titles.has(s.name))) throw new Error("The spreadsheet was created but could not be read back with every tab.");
  return { url: back.spreadsheetUrl, email: null };
}
