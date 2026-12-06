import { useEffect, useRef, useState } from "react";
import { CircleAlert, Plus, X } from "../icons";
import { api, useData } from "../api";
import { useToast } from "../ui";

type J = string | number | boolean | null | J[] | { [k: string]: J };
type Obj = { [k: string]: J };
type Info = { profile: Obj | null; policy: Obj | null };

const isObj = (v: J | undefined): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
/** "gradYear" → "Grad year". */
const label = (k: string) => {
  const s = k.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]/g, " ").toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1).replace(/\busd\b/g, "USD").replace(/\bgpa\b/g, "GPA");
};
/** The same shape with nothing in it, for a new row in a list. */
const blank = (v: J): J => (Array.isArray(v) ? [] : isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, blank(x)])) : typeof v === "number" ? 0 : typeof v === "boolean" ? false : "");
const LONG = /summary|statement|cover|answer|question|availability|references|bullets|facts/i;

/** What a setting means, where its name does not say. From jev's own schema notes. */
const HELP: Record<string, string> = {
  target: "Applications a day for the unattended run (1 to 25).",
  where: "Where a job may be, one per line: us, remote, canada, international, unclear. Empty means anywhere.",
  levels: "One per line: internship, new_grad. Empty means both.",
  minScore: "The lowest fit a job may have, from 0 to 1.",
  minPay: 'The lowest stated pay, as in "30/h", "60k" or "CAD 35/h". Empty means no floor.',
  boards: "Job boards to use, one per line (greenhouse, lever, ashby, workday…). Empty means all.",
  excludeEmployers: "Employers the unattended run never applies to, one per line.",
  jevBudgetUsd: "The most jev may spend in a day. The run stops when it is reached.",
  facts: "Short facts jev may use when it writes free text. It claims nothing outside this list.",
  answers: "How you want a recurring question answered.",
  summary: "Three or four sentences about you, used to rate each job.",
  workAuthorization: "Used for every right-to-work question. These answers cannot be changed on a form.",
};

function Field({ name, value, onChange }: { name: string; value: J; onChange: (v: J) => void }) {
  const id = useRef(`jf-${Math.random().toString(36).slice(2)}`).current;
  const help = HELP[name];
  const head = (
    <label htmlFor={id} className="row" style={{ gap: 6 }}>
      {label(name)}
      {help && (
        <span className="hint" title={help} aria-label={help}>
          ?
        </span>
      )}
    </label>
  );
  if (typeof value === "boolean")
    return (
      <div className="field">
        {head}
        <button id={id} type="button" role="switch" aria-checked={value} className={`switch ${value ? "on" : ""}`} onClick={() => onChange(!value)} />
      </div>
    );
  if (typeof value === "number")
    return (
      <div className="field">
        {head}
        <input id={id} className="input num" type="number" step="any" value={Number.isFinite(value) ? value : ""} onChange={(e) => onChange(e.target.value === "" ? 0 : Number(e.target.value))} />
      </div>
    );
  if (Array.isArray(value) && !value.some(isObj))
    return (
      <div className="field wide">
        {head}
        <textarea id={id} className="textarea" rows={Math.min(10, Math.max(2, value.length + 1))} placeholder="One per line" value={value.join("\n")} onChange={(e) => onChange(e.target.value.split("\n").map((s) => s.trimStart()).filter((s, i, all) => s || i === all.length - 1))} />
      </div>
    );
  const text = value === null ? "" : String(value);
  const long = LONG.test(name) || text.length > 70;
  return (
    <div className={`field ${long ? "wide" : ""}`}>
      {head}
      {long ? <textarea id={id} className="textarea" rows={Math.min(8, Math.max(2, Math.ceil(text.length / 90)))} value={text} onChange={(e) => onChange(e.target.value)} /> : <input id={id} className="input" value={text} onChange={(e) => onChange(e.target.value)} />}
    </div>
  );
}

/** One object: its plain values in a grid, then its nested objects and its lists of rows. */
function Group({ value, onChange }: { value: Obj; onChange: (v: Obj) => void }) {
  const set = (k: string, v: J) => onChange({ ...value, [k]: v });
  const entries = Object.entries(value);
  const rowsOf = (v: J): v is Obj[] => Array.isArray(v) && v.length > 0 && v.every(isObj);
  const plain = entries.filter(([, v]) => !isObj(v) && !rowsOf(v));
  return (
    <div className="stack" style={{ gap: 14 }}>
      {plain.length > 0 && (
        <div className="form-grid">
          {plain.map(([k, v]) => (
            <Field key={k} name={k} value={v} onChange={(x) => set(k, x)} />
          ))}
        </div>
      )}
      {entries.filter(([, v]) => isObj(v)).map(([k, v]) => (
        <div key={k} className="stack" style={{ gap: 8 }}>
          <div className="group-title">{label(k)}</div>
          <Group value={v as Obj} onChange={(x) => set(k, x)} />
        </div>
      ))}
      {entries.filter(([, v]) => rowsOf(v)).map(([k, v]) => {
        const rows = v as Obj[];
        return (
          <div key={k} className="stack" style={{ gap: 8 }}>
            <div className="row between">
              <div className="group-title">
                {label(k)}
                {HELP[k] && (
                  <span className="hint" title={HELP[k]} aria-label={HELP[k]}>
                    ?
                  </span>
                )}
              </div>
              <button className="btn sm ghost" onClick={() => set(k, [...rows, blank(rows[0]!) as Obj])}>
                <Plus /> Add
              </button>
            </div>
            {rows.map((row, i) => (
              <div key={i} className="group-row">
                <div className="stack" style={{ gap: 10 }}>
                  <Group value={row} onChange={(x) => set(k, rows.map((r, j) => (j === i ? x : r)))} />
                  <div className="row" style={{ justifyContent: "flex-end" }}>
                    <button className="btn sm ghost" disabled={rows.length === 1} title={rows.length === 1 ? "The last one is kept so a new one can be added from it; clear its boxes instead" : undefined} onClick={() => set(k, rows.filter((_, j) => j !== i))}>
                      <X /> Remove
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

function Doc({ kind, title, sub, value, onSaved }: { kind: "profile" | "policy"; title: string; sub: string; value: Obj; onSaved: () => void }) {
  const toast = useToast();
  const [draft, setDraft] = useState<Obj>(value);
  const [open, setOpen] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  useEffect(() => setDraft(value), [value]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(value);
  const save = async () => {
    setSaving(true);
    setRefused(null);
    try {
      await api(`/api/jev/info/${kind}`, { method: "POST", body: { value: draft } });
      toast(`${title} saved`);
      onSaved();
    } catch (e) {
      setRefused((e as Error).message);
      toast("Not saved. jev did not accept it.", true);
    } finally {
      setSaving(false);
    }
  };
  // The plain values sit together under "Basics"; each object or list of rows is a section of its own,
  // the ones people change most first, and one shown at a time.
  const entries = Object.entries(draft);
  const folds = entries.filter(([, v]) => isObj(v) || (Array.isArray(v) && v.some(isObj)));
  const basics = Object.fromEntries(entries.filter(([k]) => !folds.some(([f]) => f === k)));
  const all: [string, Obj][] = [...(Object.keys(basics).length ? [["Basics", basics] as [string, Obj]] : []), ...folds.map(([k, v]) => [k, isObj(v) ? v : { [k]: v }] as [string, Obj])];
  const rank = (k: string) => {
    const i = FIRST.indexOf(k.toLowerCase());
    return i === -1 ? FIRST.length : i;
  };
  const sections = [...all].sort((a, b) => rank(a[0]) - rank(b[0]));
  const main = sections.filter(([k]) => rank(k) < FIRST.length);
  const rest = sections.filter(([k]) => rank(k) >= FIRST.length);
  const current = sections.find(([k]) => k === open) ?? sections[0];
  const item = ([k]: [string, Obj]) => (
    <button key={k} className={current?.[0] === k ? "on" : ""} onClick={() => setOpen(k)}>
      {label(k)}
    </button>
  );
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="card-head">
        <div>
          <div className="card-title">{title}</div>
          <div className="card-sub">{sub}</div>
        </div>
        <div className="row">
          {dirty && (
            <button className="btn ghost" disabled={saving} onClick={() => (setDraft(value), setRefused(null))}>
              Undo
            </button>
          )}
          <button className="btn primary" disabled={!dirty || saving} onClick={save}>
            {saving ? "Saving" : dirty ? "Save changes" : "Saved"}
          </button>
        </div>
      </div>
      {refused && (
        <div className="banner bad" style={{ margin: "12px 24px 0", whiteSpace: "pre-wrap" }}>
          <CircleAlert />
          <div className="grow">{refused}</div>
        </div>
      )}
      <div className="card-body">
        <div className={sections.length > 1 ? "doc-layout" : ""}>
          {sections.length > 1 && (
            <nav className="set-nav sm" aria-label={`${title} sections`}>
              {(main.length ? main : rest).map(item)}
              {main.length > 0 && rest.length > 0 && (
                <>
                  <div className="set-nav-label">More</div>
                  {rest.map(item)}
                </>
              )}
            </nav>
          )}
          {current && (
            <div key={current[0]} className="doc-pane">
              {sections.length > 1 && (
                <div className="group-title lg">
                  {label(current[0])}
                  {HELP[current[0]] && <span className="faint" style={{ fontSize: 13 }}>{HELP[current[0]]}</span>}
                </div>
              )}
              <Group
                value={current[1]}
                onChange={(x) => {
                  const k = current[0];
                  if (k === "Basics") setDraft({ ...draft, ...x });
                  else setDraft({ ...draft, [k]: isObj(draft[k]) ? x : (x[k] ?? null) });
                }}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Sections people change most, shown first; everything else is under "More". */
const FIRST = ["basics", "name", "contact", "phone", "email", "address", "location", "links", "education", "experience", "workauthorization", "work authorization", "skills", "projects", "target", "where", "levels", "boards", "documents"];

/** Everything jev knows about you and the rules its unattended run follows, to read and to change. */
export function JevInfo() {
  const { data, error, reload } = useData<Info>("/api/jev/info");
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (data && new URLSearchParams(location.search).has("jev")) top.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [data]);
  if (error) return <div className="banner bad" style={{ marginTop: 14 }}>{error}</div>;
  if (!data) return null;
  return (
    <div ref={top} id="jev-info">
      {data.profile ? (
        <Doc kind="profile" title="Your details" sub="What jev writes into forms. Saved to your jev checkout after jev checks it." value={data.profile} onSaved={reload} />
      ) : (
        <div className="banner info" style={{ marginTop: 14 }}>
          <CircleAlert />
          <div className="grow">jev has no profile yet. Run /setup in Claude Code inside jev-job-search once; after that it can be read and changed here.</div>
        </div>
      )}
      {data.policy ? (
        <Doc kind="policy" title="Rules for applying on its own" sub="What the unattended run may apply to, how many a day, and what it may spend." value={data.policy} onSaved={reload} />
      ) : (
        <div className="banner info" style={{ marginTop: 14 }}>
          <CircleAlert />
          <div className="grow">jev has no standing policy yet, so it will not apply unattended. Run /daily in Claude Code inside jev-job-search once to write it.</div>
        </div>
      )}
    </div>
  );
}
