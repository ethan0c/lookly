import { useState } from "react";
import { Briefcase, PenLine, Plus, Trash2, Trophy } from "../icons";
import { api, useData, type CompareData, type CompareItem, type Housing, type WhatIf } from "../api";
import { fmtGap, keepTitle, Skel, useToast } from "../ui";
import { CoLogo } from "../art";

type Kind = "internship" | "full_time";
const BLANK = { id: "", kind: "internship" as Kind, company: "", role: "", amount: "", location: "", housing: "" as Housing | "", housing_value: "", signing: "", perks: "" };
type Draft = typeof BLANK;

const money = (n: number, unit: "hour" | "year") => (unit === "hour" ? `$${n % 1 ? n.toFixed(2) : n}/hr` : `$${Math.round(n / 1000)}k/yr`);
const num = (s: string) => (s.trim() && Number.isFinite(Number(s.replace(/[$,]/g, ""))) ? Number(s.replace(/[$,]/g, "")) : null);

/**
 * Offers side by side, real and hypothetical, on what each leaves after rent, everyday costs and perks
 * where the job is. Anything that beats the best real offer is green. Full-time choices are judged at
 * the level a new graduate is hired at.
 */
export function ComparePanel() {
  const { data, setData } = useData<CompareData>("/api/compare");
  const toast = useToast();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editingPath, setEditingPath] = useState(false);

  const save = async (hypotheticals: WhatIf[], path = data!.path) => {
    try {
      setData(await api<CompareData>("/api/compare", { method: "PUT", body: { hypotheticals, path } }));
      return true;
    } catch (e) {
      toast((e as Error).message, true);
      return false;
    }
  };

  const submit = async () => {
    if (!data || !draft) return;
    const amount = num(draft.amount);
    if (!draft.company.trim() || !amount) return toast("Give a company and the pay.", true);
    const w: WhatIf = {
      id: draft.id || Math.random().toString(36).slice(2, 10),
      kind: draft.kind,
      company: draft.company.trim(),
      role: draft.role.trim() || null,
      amount,
      location: draft.location.trim() || null,
      housing: draft.housing || null,
      housing_value: draft.housing === "stipend" ? num(draft.housing_value) : null,
      signing: num(draft.signing),
      perks: draft.perks.trim() || null,
    };
    const list = draft.id ? data.hypotheticals.map((h) => (h.id === draft.id ? w : h)) : [...data.hypotheticals, w];
    if (await save(list)) setDraft(null);
  };

  const remove = (id: string) => data && void save(data.hypotheticals.filter((h) => h.id !== id));
  const edit = (i: CompareItem) =>
    setDraft({ id: i.id, kind: i.kind, company: i.company, role: i.role ?? "", amount: String(i.amount), location: i.location ?? "", housing: i.housing ?? "", housing_value: i.housing_value ? String(i.housing_value) : "", signing: i.signing ? String(i.signing) : "", perks: i.perks ?? "" });

  return (
    <div>

      <PathCard data={data} editing={editingPath} setEditing={setEditingPath} onSave={(path) => data && save(data.hypotheticals, path).then((ok) => ok && setEditingPath(false))} />

      {draft && data && <Editor draft={draft} setDraft={setDraft} data={data} onSave={submit} />}

      {(["internship", "full_time"] as Kind[]).map((kind) => (
        <Section key={kind} kind={kind} data={data} onEdit={edit} onRemove={remove} onAdd={() => setDraft({ ...BLANK, kind })} />
      ))}
    </div>
  );
}

/** Where the person is headed: the current job, the summer internship, graduation, then full-time. */
function PathCard({ data, editing, setEditing, onSave }: { data: CompareData | null; editing: boolean; setEditing: (on: boolean) => void; onSave: (p: CompareData["path"]) => void }) {
  const [p, setP] = useState({ job: "", jobUntil: "", graduation: "" });
  if (!data)
    return (
      <div className="card soft path-card">
        <Skel w="60%" h={14} />
      </div>
    );
  const path = data.path;
  const steps = [
    { when: path.jobUntil ? `Until ${path.jobUntil}` : "Now", what: path.job ?? "Your current job" },
    { when: `Summer ${data.summer}`, what: "Internship" },
    { when: path.graduation ?? "Graduation", what: "Graduate" },
    { when: "After", what: "Full-time, entry level" },
  ];
  return (
    <div className="card soft path-card">
      <div className="path">
        {steps.map((s, i) => (
          <div key={i} className={`path-step${i === 1 || i === 3 ? " hot" : ""}`}>
            <span className="path-dot" />
            <span className="path-when">{s.when}</span>
            <span className="path-what">{s.what}</span>
          </div>
        ))}
      </div>
      {editing ? (
        <div className="row" style={{ gap: 8, flexWrap: "wrap", marginTop: 14 }}>
          <input className="input" style={{ width: 200 }} placeholder="Current job" value={p.job} onChange={(e) => setP({ ...p, job: e.target.value })} />
          <input className="input" style={{ width: 140 }} placeholder="Until (May 2027)" value={p.jobUntil} onChange={(e) => setP({ ...p, jobUntil: e.target.value })} />
          <input className="input" style={{ width: 170 }} placeholder="Graduating (May 2028)" value={p.graduation} onChange={(e) => setP({ ...p, graduation: e.target.value })} />
          <button className="btn primary" onClick={() => onSave({ job: p.job.trim() || null, jobUntil: p.jobUntil.trim() || null, graduation: p.graduation.trim() || null })}>
            Save
          </button>
          <button className="btn ghost" onClick={() => setEditing(false)}>
            Cancel
          </button>
        </div>
      ) : (
        <div className="path-note">
          Full-time pay is compared at the new-graduate entry level (Google L3, Meta E3, Amazon SDE I or the equivalent): with a year of work{path.job ? ` at ${path.job}` : ""} and a Summer {data.summer} internship by graduation, that is the level you would be hired at. Figures for higher levels are left out.{" "}
          <button
            className="link-btn"
            onClick={() => {
              setP({ job: path.job ?? "", jobUntil: path.jobUntil ?? "", graduation: path.graduation ?? "" });
              setEditing(true);
            }}
          >
            {path.job || path.graduation ? "Edit your path" : "Add your path"}
          </button>
        </div>
      )}
    </div>
  );
}

function Section({ kind, data, onEdit, onRemove, onAdd }: { kind: Kind; data: CompareData | null; onEdit: (i: CompareItem) => void; onRemove: (id: string) => void; onAdd: () => void }) {
  const items = (data?.items ?? []).filter((i) => i.kind === kind).sort((a, b) => b.keep.amount - a.keep.amount);
  const max = Math.max(1, ...items.map((i) => i.keep.amount));
  const best = data?.best[kind];
  const title = kind === "internship" ? `Summer ${data?.summer ?? ""} internship` : "Full-time after graduating";
  const sub = kind === "internship" ? "Left per hour over a 12-week summer" : "Left per year, at the new-graduate level";
  return (
    <section className="block">
      <div className="block-head">
        <div>
          <h2 className="block-title">{title}</h2>
          <div className="block-sub">
            {sub}
            {best ? ". Green beats your offer." : "."}
          </div>
        </div>
        <button className="btn sm" onClick={onAdd} disabled={!data}>
          <Plus /> What-if
        </button>
      </div>
      {!data ? (
        <div className="cmp-grid">
          {[0, 1, 2].map((i) => (
            <div key={i} className="cmp-card">
              <div className="cmp-visual">
                <Skel w="40%" h={36} r={10} />
              </div>
              <div className="cmp-content">
                <Skel w="50%" h={18} />
                <Skel w="90%" h={12} style={{ marginTop: 12 }} />
              </div>
            </div>
          ))}
        </div>
      ) : !items.length ? (
        <div className="card soft block-empty">Nothing here yet. Add an offer made to you in Settings, or a what-if, to see how it would compare.</div>
      ) : (
        <div className="cmp-grid">
          {items.map((i, n) => (
            <Card key={i.id} i={i} top={n === 0 && items.length > 1} max={max} baseline={i.id === best} onEdit={onEdit} onRemove={onRemove} />
          ))}
        </div>
      )}
    </section>
  );
}

function Card({ i, top, max, baseline, onEdit, onRemove }: { i: CompareItem; top: boolean; max: number; baseline: boolean; onEdit: (i: CompareItem) => void; onRemove: (id: string) => void }) {
  const better = (i.vs ?? 0) > 0;
  const k = i.keep;
  const perks = [
    i.housing === "provided" && "Housing provided",
    i.housing === "home" && "Living at home",
    i.housing === "stipend" && i.housing_value && `$${Math.round(i.housing_value).toLocaleString()} housing`,
    i.signing && `$${Math.round(i.signing).toLocaleString()} signing`,
    i.perks,
  ].filter(Boolean) as string[];
  const period = i.kind === "internship" ? "over the summer" : "a year";
  const left = `$${k.left.toLocaleString()} left ${period}`;
  const place = k.known ? k.place : i.location ? `${i.location}, at US-average costs` : "No city, so US-average costs";
  // Cyera's card: a tinted block with the figure, a title and one plain sentence, then who it is in the footer.
  return (
    <article className={`cmp-card${better ? " better" : ""}${baseline ? " baseline" : ""}`} title={keepTitle(k, i.vs)}>
      <div className="cmp-visual">
        <div className="cmp-pills">
          <span className="cmp-pill">{i.source === "offer" ? "Your offer" : "What-if"}</span>
          {top && (
            <span className="cmp-pill">
              <Trophy size={13} /> Most left over
            </span>
          )}
        </div>
        <div className="cmp-amount">{money(i.amount, i.unit)}</div>
        <div className="cmp-keep">
          <span>{money(Math.round(k.amount * 100) / 100, k.unit)} after living costs</span>
          <div className="cmp-bar" aria-hidden>
            <i style={{ width: `${Math.max(3, (Math.max(0, k.amount) / max) * 100)}%` }} />
          </div>
        </div>
      </div>

      <div className="cmp-content">
        <h3 className="cmp-title">{i.company}</h3>
        <p className="cmp-desc">
          {baseline ? (
            <>The offer the others are measured against. {left}.</>
          ) : i.vs !== null ? (
            <>
              <span className={better ? "pay-better" : ""}>
                {fmtGap(Math.abs(i.vs), k.unit).replace("+", "")} {i.vs >= 0 ? "more" : "less"}
              </span>{" "}
              than your offer. {left}.
            </>
          ) : (
            <>{left}.</>
          )}
        </p>
        {perks.length > 0 && (
          <div className="cmp-perks">
            {perks.map((p) => (
              <span key={p} className="cmp-perk" title={p}>
                {p}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="cmp-foot">
        <CoLogo name={i.company} size={40} />
        <div className="cmp-who">
          <div className="cmp-name">{i.role ?? (i.kind === "internship" ? "Internship" : "Full-time")}</div>
          <div className="cmp-place">{place}</div>
        </div>
        {i.source === "hypothetical" && (
          <div className="cmp-actions">
            <button className="btn sm icon ghost" aria-label={`Edit ${i.company}`} onClick={() => onEdit(i)}>
              <PenLine />
            </button>
            <button className="btn sm icon ghost" aria-label={`Remove ${i.company}`} onClick={() => onRemove(i.id)}>
              <Trash2 />
            </button>
          </div>
        )}
      </div>
    </article>
  );
}

function Editor({ draft, setDraft, data, onSave }: { draft: Draft; setDraft: (d: Draft | null) => void; data: CompareData; onSave: () => void }) {
  const set = (k: keyof Draft, v: string) => setDraft({ ...draft, [k]: v });
  const figures = data.figures.filter((f) => f.kind === draft.kind);
  const start = (id: string) => {
    const f = data.figures.find((x) => String(x.id) === id);
    if (!f) return;
    setDraft({ ...draft, company: f.company, role: [f.role, f.level].filter(Boolean).join(" · "), amount: String(f.amount), location: f.location ?? "", housing: f.housing ?? "", housing_value: f.housing_value ? String(Math.round(f.housing_value)) : "", signing: f.signing ? String(f.signing) : "", perks: f.perks ?? "" });
  };
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="card-head">
        <div>
          <div className="card-title">{draft.id ? "Edit what-if" : "A what-if offer"}</div>
          <div className="card-sub">Kept here only: it never changes the pay on file.</div>
        </div>
      </div>
      <div className="card-body">
        <div className="form-grid">
          <div className="field">
            <label htmlFor="c-kind">Kind</label>
            <select id="c-kind" className="select" value={draft.kind} onChange={(e) => set("kind", e.target.value)}>
              <option value="internship">Summer {data.summer} internship</option>
              <option value="full_time">Full-time, entry level</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="c-from">Start from a figure on file</label>
            <select id="c-from" className="select" value="" onChange={(e) => start(e.target.value)}>
              <option value="">Choose a company…</option>
              {figures.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.company} · {money(f.amount, draft.kind === "internship" ? "hour" : "year")}
                  {f.location ? ` · ${f.location.slice(0, 30)}` : ""}
                </option>
              ))}
            </select>
          </div>
          <In label="Company" value={draft.company} on={(v) => set("company", v)} />
          <In label="Role" value={draft.role} on={(v) => set("role", v)} />
          <In label={draft.kind === "internship" ? "Hourly pay" : "Total a year"} value={draft.amount} on={(v) => set("amount", v)} />
          <In label="Location" value={draft.location} on={(v) => set("location", v)} hint="City, ST" />
          <div className="field">
            <label htmlFor="c-housing">Housing</label>
            <select id="c-housing" className="select" value={draft.housing} onChange={(e) => set("housing", e.target.value)}>
              <option value="">Not known: you pay rent</option>
              <option value="provided">Provided by the company</option>
              <option value="stipend">A housing stipend</option>
              <option value="home">You would live at home</option>
            </select>
          </div>
          {draft.housing === "stipend" && <In label="Stipend for the whole summer" value={draft.housing_value} on={(v) => set("housing_value", v)} />}
          <In label="Signing or relocation bonus" value={draft.signing} on={(v) => set("signing", v)} />
          <In label="Other perks" value={draft.perks} on={(v) => set("perks", v)} hint="Meals, transit, return offer…" />
        </div>
        <div className="row" style={{ marginTop: 12, justifyContent: "flex-end" }}>
          <button className="btn" onClick={() => setDraft(null)}>
            Cancel
          </button>
          <button className="btn primary" onClick={onSave}>
            <Briefcase /> {draft.id ? "Save" : "Add to the comparison"}
          </button>
        </div>
      </div>
    </div>
  );
}

function In({ label, value, on, hint }: { label: string; value: string; on: (v: string) => void; hint?: string }) {
  const id = `c-${label.replace(/\W+/g, "-").toLowerCase()}`;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} className="input" value={value} placeholder={hint} onChange={(e) => on(e.target.value)} />
    </div>
  );
}
