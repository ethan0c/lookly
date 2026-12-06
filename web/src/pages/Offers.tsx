import { useRef, useState } from "react";
import { Briefcase, FileUp, PenLine, Plus, Trash2 } from "../icons";
import { api, useData, type CompareData, type CompData, type Compensation, type Employment, type Housing } from "../api";
import { Skel, TYPE_LABEL, useToast } from "../ui";
import { CoLogo } from "../art";

type ReadOffer = { company: string | null; role: string | null; kind: Employment | null; hourly: number | null; base: number | null; total: number | null; signing: number | null; location: string | null; year: number | null; deadline: string | null; housing: Housing | null; housing_value: number | null; perks: string | null; notes: string[] };

const BLANK = { id: 0, company: "", role: "", kind: "internship" as Employment, hourly: "", base: "", total: "", year: "", location: "", housing: "" as Housing | "", housing_value: "", signing: "", perks: "", note: "" };
type Draft = typeof BLANK;
const num = (s: string) => (s.trim() && Number.isFinite(Number(s.replace(/[$,]/g, ""))) ? Number(s.replace(/[$,]/g, "")) : null);
const str = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n));

/**
 * Settings: the offers made to the person and where they are headed. Offers are what every figure on
 * the Pay and Compare pages is measured against; an offer letter can be read in instead of typed.
 */
export function OffersCard() {
  const pay = useData<CompData>("/api/compensation");
  const cmp = useData<CompareData>("/api/compare");
  const toast = useToast();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [reading, setReading] = useState(false);
  const [notes, setNotes] = useState<string[]>([]);
  const [path, setPath] = useState<CompareData["path"] | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const offers = (pay.data?.rows ?? []).filter((r) => r.offer);
  const shownPath = path ?? cmp.data?.path ?? null;
  const summer = cmp.data?.summer ?? new Date().getFullYear() + 1;

  const read = async (file: File) => {
    if (file.size > 4_000_000) return toast("That file is over 4 MB. Try a smaller PDF or a screenshot.", true);
    setReading(true);
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      let bin = "";
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      const r = await api<ReadOffer>("/api/offers/read", { method: "POST", body: { name: file.name, data: btoa(bin) } });
      setDraft({
        ...BLANK,
        company: r.company ?? "",
        role: r.role ?? "",
        kind: r.kind ?? "internship",
        hourly: str(r.hourly),
        base: str(r.base),
        total: str(r.total),
        year: str(r.year ?? summer),
        location: r.location ?? "",
        housing: r.housing ?? "",
        housing_value: str(r.housing_value),
        signing: str(r.signing),
        perks: r.perks ?? "",
        note: r.deadline ? `Answer by ${r.deadline}.` : "",
      });
      setNotes([`Read from ${file.name}. Check each field before saving; the letter itself is not kept.`, ...r.notes]);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setReading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const save = async () => {
    if (!draft) return;
    const ft = draft.kind === "full_time";
    const body = {
      company: draft.company.trim(),
      role: draft.role.trim() || null,
      employment_type: draft.kind,
      hourly: ft ? null : num(draft.hourly),
      base: ft ? num(draft.base) : null,
      total: ft ? (num(draft.total) ?? num(draft.base)) : null,
      year: num(draft.year),
      location: draft.location.trim() || null,
      source_name: "Offer made to you",
      confidence: "high",
      note: draft.note.trim() || null,
      offer: true,
      housing: draft.housing || null,
      housing_value: draft.housing === "stipend" ? num(draft.housing_value) : null,
      signing: num(draft.signing),
      perks: draft.perks.trim() || null,
    };
    try {
      await api(draft.id ? `/api/compensation/${draft.id}` : "/api/compensation", { method: draft.id ? "PUT" : "POST", body });
      toast(draft.id ? "Offer saved" : "Offer added. The Pay and Compare pages now measure against it.");
      setDraft(null);
      setNotes([]);
      void pay.reload();
      void cmp.reload();
    } catch (e) {
      toast((e as Error).message, true);
    }
  };

  const edit = (c: Compensation) =>
    setDraft({ id: c.origin === "manual" ? c.id : 0, company: c.company, role: c.role ?? "", kind: c.employment_type, hourly: str(c.hourly), base: str(c.base), total: str(c.total), year: str(c.year), location: c.location ?? "", housing: c.housing ?? "", housing_value: str(c.housing_value), signing: str(c.signing), perks: c.perks ?? "", note: c.note ?? "" });

  const drop = async (c: Compensation) => {
    const mine = c.origin === "manual";
    if (!confirm(mine ? `Delete your ${c.company} offer?` : `Stop treating the ${c.company} figure as your offer? The figure stays on the Pay page.`)) return;
    try {
      await api(`/api/compensation/${c.id}`, mine ? { method: "DELETE" } : { method: "PATCH", body: { offer: false } });
      void pay.reload();
      void cmp.reload();
    } catch (e) {
      toast((e as Error).message, true);
    }
  };

  const savePath = async () => {
    if (!cmp.data || !path) return;
    try {
      cmp.setData(await api<CompareData>("/api/compare", { method: "PUT", body: { hypotheticals: cmp.data.hypotheticals, path } }));
      setPath(null);
      toast("Saved");
    } catch (e) {
      toast((e as Error).message, true);
    }
  };

  const set = (k: keyof Draft, v: string) => draft && setDraft({ ...draft, [k]: v });

  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="card-head">
        <div>
          <div className="card-title row" style={{ gap: 8 }}>
            <Briefcase size={17} /> Your offers and current job
          </div>
          <div className="card-sub">Every figure on the Pay and Compare pages is measured against your best offer, once rent, everyday costs and perks are counted.</div>
        </div>
      </div>
      <div className="card-body" style={{ padding: "8px 24px 20px" }}>
        <div className="set-row" style={{ alignItems: "flex-start" }}>
          <div>
            <div className="set-title">Where you are headed</div>
            <div className="set-desc">Your current job and graduation date. Full-time pay is compared at the level you would be hired at as a new graduate.</div>
          </div>
          {!shownPath ? (
            <Skel w={260} h={40} r={12} />
          ) : (
            <div className="stack" style={{ gap: 8 }}>
              <div className="offer-path">
                <input className="input" placeholder="Current job" value={shownPath.job ?? ""} onChange={(e) => setPath({ ...shownPath, job: e.target.value || null })} />
                <input className="input" placeholder="Until, e.g. May 2027" value={shownPath.jobUntil ?? ""} onChange={(e) => setPath({ ...shownPath, jobUntil: e.target.value || null })} />
                <input className="input" placeholder="Graduating, e.g. May 2028" value={shownPath.graduation ?? ""} onChange={(e) => setPath({ ...shownPath, graduation: e.target.value || null })} />
              </div>
              {path && (
                <div className="row" style={{ justifyContent: "flex-end", gap: 6 }}>
                  <button className="btn ghost" onClick={() => setPath(null)}>
                    Cancel
                  </button>
                  <button className="btn primary" onClick={savePath}>
                    Save
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="set-row" style={{ alignItems: "flex-start", borderBottom: 0 }}>
          <div>
            <div className="set-title">Offers made to you</div>
            <div className="set-desc">Add one by hand, or upload the offer letter (PDF, screenshot or the email as text) and Lookly fills the form in for you to check.</div>
          </div>
          <div className="row" style={{ gap: 6, justifyContent: "flex-end", flexWrap: "wrap" }}>
            <input ref={fileRef} type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.eml,.html,.htm,.md" hidden onChange={(e) => e.target.files?.[0] && void read(e.target.files[0])} />
            <button className="btn" disabled={reading} onClick={() => fileRef.current?.click()}>
              <FileUp className={reading ? "spin" : ""} /> {reading ? "Reading the letter…" : "Upload an offer letter"}
            </button>
            <button className="btn primary" onClick={() => (setDraft({ ...BLANK, year: String(summer) }), setNotes([]))}>
              <Plus /> Add an offer
            </button>
          </div>
        </div>

        {draft && (
          <div className="offer-form">
            {notes.length > 0 && (
              <div className="faint" style={{ fontSize: 12.5, marginBottom: 10 }}>
                {notes.join(" ")}
              </div>
            )}
            <div className="form-grid">
              <F label="Company" value={draft.company} on={(v) => set("company", v)} />
              <F label="Role" value={draft.role} on={(v) => set("role", v)} />
              <div className="field">
                <label htmlFor="o-kind">Kind of role</label>
                <select id="o-kind" className="select" value={draft.kind} onChange={(e) => set("kind", e.target.value)}>
                  {(["internship", "full_time", "contract"] as Employment[]).map((t) => (
                    <option key={t} value={t}>
                      {TYPE_LABEL[t]}
                    </option>
                  ))}
                </select>
              </div>
              {draft.kind === "full_time" ? (
                <>
                  <F label="Base salary a year" value={draft.base} on={(v) => set("base", v)} />
                  <F label="Total a year (with stock and bonus)" value={draft.total} on={(v) => set("total", v)} hint="Leave empty to use the base" />
                </>
              ) : (
                <F label="Hourly pay" value={draft.hourly} on={(v) => set("hourly", v)} />
              )}
              <F label="Year it is for" value={draft.year} on={(v) => set("year", v)} />
              <F label="Location" value={draft.location} on={(v) => set("location", v)} hint="City, ST" />
              <div className="field">
                <label htmlFor="o-housing">Housing</label>
                <select id="o-housing" className="select" value={draft.housing} onChange={(e) => set("housing", e.target.value)}>
                  <option value="">Not stated: you pay rent</option>
                  <option value="provided">Provided by the company</option>
                  <option value="stipend">A housing stipend</option>
                  <option value="home">You would live at home</option>
                </select>
              </div>
              {draft.housing === "stipend" && <F label="Stipend for the whole summer" value={draft.housing_value} on={(v) => set("housing_value", v)} />}
              <F label="Signing or relocation bonus" value={draft.signing} on={(v) => set("signing", v)} />
              <F label="Other perks" value={draft.perks} on={(v) => set("perks", v)} hint="Meals, transit, return offer…" />
              <div className="field wide">
                <label htmlFor="o-note">Notes</label>
                <input id="o-note" className="input" value={draft.note} placeholder="What you asked for, the deadline…" onChange={(e) => set("note", e.target.value)} />
              </div>
            </div>
            <div className="row" style={{ marginTop: 12, justifyContent: "flex-end" }}>
              <button className="btn" onClick={() => (setDraft(null), setNotes([]))}>
                Cancel
              </button>
              <button className="btn primary" disabled={!draft.company.trim()} onClick={save}>
                {draft.id ? "Save offer" : "Add offer"}
              </button>
            </div>
          </div>
        )}

        {!pay.data ? (
          <Skel w="100%" h={56} r={14} />
        ) : !offers.length ? (
          !draft && <div className="faint" style={{ fontSize: 13 }}>No offers yet.</div>
        ) : (
          <div className="stack" style={{ gap: 8 }}>
            {offers.map((c) => (
              <div key={c.id} className="offer-row">
                <CoLogo name={c.company} size={32} />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontWeight: 500 }}>
                    {c.company} <span className="faint" style={{ fontWeight: 400 }}>· {TYPE_LABEL[c.employment_type]}{c.year ? ` ${c.year}` : ""}</span>
                  </div>
                  <div className="faint" style={{ fontSize: 12.5 }}>
                    {[c.role, c.location, c.note].filter(Boolean).join(" · ")}
                  </div>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontFamily: "var(--display)", fontSize: 20 }}>{c.employment_type === "full_time" ? `$${Math.round((c.total ?? c.base ?? 0) / 1000)}k/yr` : `$${c.hourly}/hr`}</div>
                  {c.keep && (
                    <div className="faint" style={{ fontSize: 12 }} title={c.keep.lines.join("\n")}>
                      {c.keep.unit === "hour" ? `$${c.keep.amount.toFixed(2)}/hr` : `$${Math.round(c.keep.amount / 1000)}k/yr`} after living costs
                    </div>
                  )}
                </div>
                <button className="btn sm icon ghost" aria-label={`Edit ${c.company}`} onClick={() => edit(c)}>
                  <PenLine />
                </button>
                <button className="btn sm icon ghost" aria-label={`Remove ${c.company}`} onClick={() => drop(c)}>
                  <Trash2 />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function F({ label, value, on, hint }: { label: string; value: string; on: (v: string) => void; hint?: string }) {
  const id = `o-${label.replace(/\W+/g, "-").toLowerCase()}`;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} className="input" value={value} placeholder={hint} onChange={(e) => on(e.target.value)} />
    </div>
  );
}
