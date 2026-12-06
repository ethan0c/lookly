/**
 * Bring in a tracker you already keep: the OCE Job Tracker workbook (.xlsx), or any CSV with
 * Company and Role columns. Rows that are already on file (same company, role and job id) are skipped,
 * so importing the same file twice changes nothing.
 */
import { unzipSync, strFromU8 } from "fflate";
import { tx, type EventKind, type Stage, type Status } from "./db.js";
import { addEvent, createApplication, restand } from "./tracker.js";

export type Row = Record<string, string>;

const xmlText = (s: string) => s.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** An attribute's value inside a tag's attribute text. */
const attr = (attrs: string, name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs)?.[1];
/** Any element by local name, whatever namespace prefix the writer used (Excel writes none, some libraries write x:). */
const els = (xml: string, name: string) => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${name}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${name}>)`, "g"))].map((m) => ({ attrs: m[1] ?? "", body: m[2] ?? "" }));

/** Reads one sheet of an .xlsx into rows keyed by the header row. A minimal reader: values, not formulas or styles. */
export function readXlsx(buf: Uint8Array, sheetName = "Applications"): Row[] {
  const files = unzipSync(buf);
  const file = (p: string) => (files[p] ? strFromU8(files[p] as Uint8Array) : "");
  const text = (body: string) => els(body, "t").map((t) => xmlText(t.body)).join("");
  const shared = els(file("xl/sharedStrings.xml"), "si").map((si) => text(si.body.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, "")));
  const sheets = els(file("xl/workbook.xml"), "sheet").map((s) => ({ name: attr(s.attrs, "name") ?? "", rid: attr(s.attrs, "r:id") ?? "" }));
  const rels = Object.fromEntries(els(file("xl/_rels/workbook.xml.rels"), "Relationship").map((r) => [attr(r.attrs, "Id"), attr(r.attrs, "Target")]));
  const sheet = sheets.find((s) => s.name.toLowerCase() === sheetName.toLowerCase()) ?? sheets[0];
  if (!sheet) throw new Error("The workbook has no sheets.");
  const target = String(rels[sheet.rid] ?? "").replace(/^\/?xl\//, "");
  const xml = file(`xl/${target}`);
  const grid: string[][] = [];
  for (const row of els(xml, "row")) {
    const cells: string[] = [];
    let next = 0;
    for (const c of els(row.body, "c")) {
      const ref = /^([A-Z]+)/.exec(attr(c.attrs, "r") ?? "")?.[1];
      const col = ref ? [...ref].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : next;
      next = col + 1;
      const type = attr(c.attrs, "t");
      const v = els(c.body, "v")[0]?.body;
      let value = "";
      if (type === "s" && v !== undefined) value = shared[Number(v)] ?? "";
      else if (type === "inlineStr") value = text(els(c.body, "is")[0]?.body ?? "");
      else if (v !== undefined) value = xmlText(v);
      cells[col] = value;
    }
    grid.push(cells);
  }
  const [header = [], ...rows] = grid;
  return rows.filter((r) => r.some((x) => x && x.trim())).map((r) => Object.fromEntries(header.map((h, i) => [(h ?? "").trim(), (r[i] ?? "").trim()])));
}

/** A small RFC 4180 reader: quoted fields, doubled quotes, CRLF. */
export function readCsv(text: string): Row[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const [header = [], ...body] = rows;
  return body.filter((r) => r.some((x) => x.trim())).map((r) => Object.fromEntries(header.map((h, i) => [h.trim(), (r[i] ?? "").trim()])));
}

/** Excel keeps dates as days since 1899-12-30. A text date is taken as it is. */
export function toDate(v: string): string | null {
  if (!v) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  if (/^\d{5}(\.\d+)?$/.test(v)) return new Date(Date.UTC(1899, 11, 30) + Number(v) * 86_400_000).toISOString().slice(0, 10);
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : new Date(t).toISOString().slice(0, 10);
}

/** The tracker's own status words, mapped to Lookly's status, furthest stage, and the event that says so. */
export function mapStatus(status: string, stage: string): { status: Status; stage: Stage; event: EventKind | null } {
  const s = status.toLowerCase();
  const st: Stage = /offer/i.test(stage) ? "offer" : /interview/i.test(stage) ? "interview" : /assess/i.test(stage) ? "assessment" : "application";
  if (/offer expired|closed|not selected/.test(s)) return { status: "closed", stage: s.includes("offer") ? "offer" : st, event: null };
  if (/reject/.test(s)) return { status: "rejected", stage: /interview/.test(s) ? "interview" : /assessment/.test(s) ? "assessment" : st, event: "rejection" };
  if (/offer/.test(s)) return { status: "offer", stage: "offer", event: "offer" };
  if (/interview/.test(s)) return { status: "interview", stage: "interview", event: "interview" };
  if (/assessment/.test(s)) return { status: "assessment", stage: "assessment", event: "assessment" };
  if (/additional|form required|action/.test(s)) return { status: "action", stage: st, event: "action" };
  if (/withdr/.test(s)) return { status: "withdrawn", stage: st, event: null };
  return { status: "applied", stage: st, event: null };
}

const pick = (r: Row, ...names: string[]) => {
  for (const n of names) {
    const k = Object.keys(r).find((x) => x.toLowerCase() === n.toLowerCase());
    if (k && r[k]) return r[k] as string;
  }
  return "";
};

const gmailId = (url: string) => /#(?:all|inbox|search\/[^/]+)\/([0-9a-f]{10,})/i.exec(url)?.[1] ?? null;

export async function importRows(rows: Row[]): Promise<{ added: number; skipped: number }> {
  return tx(async (d) => {
    let added = 0;
    let skipped = 0;
    for (const r of rows) {
      const company = pick(r, "Company");
      const role = pick(r, "Role", "Role / Title", "Title", "Position");
      // The OCE tracker keeps a matched offer as its own row: it is not an application.
      if (!company || !role || /matched offer/i.test(pick(r, "Record type"))) {
        skipped++;
        continue;
      }
      const jobId = pick(r, "Job ID") || null;
      const exists = await d.query("SELECT id FROM applications WHERE lower(company) = lower(?) AND lower(role) = lower(?) AND COALESCE(job_id, '') = ?", [company, role, jobId ?? ""]);
      if (exists.length) {
        skipped++;
        continue;
      }
      const m = mapStatus(pick(r, "Status", "App. Status"), pick(r, "Furthest evidenced stage", "Stage"));
      const applied = toDate(pick(r, "Application date", "Applied On", "Date applied"));
      const updated = toDate(pick(r, "Update date", "Updated"));
      const pay = Number(pick(r, "Historical SWE intern median USD/hr", "Pay"));
      const id = await createApplication(
        {
          company,
          role,
          job_id: jobId,
          location: pick(r, "Location") || null,
          url: pick(r, "Job Link", "URL") || null,
          source: "import",
          status: m.status,
          stage: m.stage,
          applied_at: applied,
          updated_at: updated ?? applied,
          notes: pick(r, "Notes") || null,
          pay_hourly: Number.isFinite(pay) && pay > 0 ? pay : null,
        },
        d,
      );
      const source = pick(r, "Source email");
      if (applied || source) await addEvent(id, { kind: "applied", at: applied ?? updated ?? new Date().toISOString().slice(0, 10), gmail_id: gmailId(source), detail: "imported" }, d);
      if (m.event && updated) await addEvent(id, { kind: m.event, at: updated, gmail_id: gmailId(pick(r, "Update email")), detail: `imported: ${pick(r, "Status")}` }, d);
      await restand(id, d);
      added++;
    }
    return { added, skipped };
  });
}
