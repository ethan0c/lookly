import { useEffect, useState } from "react";
import { Check, CircleAlert, Fingerprint, Wand2 } from "../icons";
import { api, type AppState } from "../api";
import { useToast } from "../ui";
import { JevInfo } from "./JevInfo";

const PIN_FIELDS: { key: string; label: string; hint: string }[] = [
  { key: "gender", label: "Gender", hint: "Man, Woman, Non-binary, Decline" },
  { key: "pronouns", label: "Pronouns", hint: "he/him, she/her, they/them" },
  { key: "race", label: "Race / ethnicity", hint: "Black or African American" },
  { key: "hispanic", label: "Hispanic or Latino", hint: "Yes, No, Decline" },
  { key: "veteran", label: "Veteran status", hint: "No, Decline" },
  { key: "disability", label: "Disability", hint: "No, Yes, Decline" },
  { key: "orientation", label: "Sexual orientation", hint: "Decline" },
  { key: "transgender", label: "Transgender", hint: "No, Decline" },
];

/**
 * Auto-apply's own setup, on its own page: the jev checkout Lookly drives, the identity answers it
 * holds jev to, and jev's profile and rules.
 */
export function JevSetup({ state, reload }: { state: AppState | null; reload: () => void }) {
  const toast = useToast();
  const [pinned, setPinned] = useState<Record<string, string>>({});
  const [jevPath, setJevPath] = useState("");
  useEffect(() => {
    if (!state) return;
    setPinned(state.settings.pinned);
    if (state.jev) setJevPath(state.jev.path);
  }, [state]);

  const save = async (body: Record<string, unknown>, msg: string) => {
    try {
      await api("/api/settings", { method: "POST", body });
      toast(msg);
      reload();
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  const pinDirty = !!state && JSON.stringify(pinned) !== JSON.stringify(state.settings.pinned);
  const jev = state?.jev;

  return (
    <div className="setup-grid">
      <div className="stack" style={{ gap: 16 }}>
        {jev && (
          <div className="card">
            <div className="card-head">
              <div className="card-title row" style={{ gap: 8 }}>
                <Wand2 size={17} /> jev checkout
              </div>
            </div>
            <div className="card-body stack" style={{ gap: 10 }}>
              <div className="row">
                <input className="input num" value={jevPath} onChange={(e) => setJevPath(e.target.value)} aria-label="Where jev-job-search is" />
                {jevPath !== jev.path && (
                  <button className="btn" onClick={() => save({ jevPath }, "Path saved")}>
                    Save
                  </button>
                )}
              </div>
              <div className="row wrap" style={{ gap: 6 }}>
                <Status ok={jev.found} label="Found" />
                <Status ok={jev.profile} label="Profile" />
                <Status ok={jev.queue} label="Queue" />
                <Status ok={jev.amend} label="Edits" />
              </div>
            </div>
          </div>
        )}
        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title row" style={{ gap: 8 }}>
                <Fingerprint size={17} /> Pinned answers
                <span className="hint" title="On every form, Lookly compares jev's choice with these and stops you when they disagree. Leave one blank to only flag the question. Work authorization comes from your profile, one answer per country.">
                  ?
                </span>
              </div>
              <div className="card-sub">Identity questions jev must answer your way.</div>
            </div>
          </div>
          <div className="card-body stack" style={{ gap: 10 }}>
            <div className="form-grid">
              {PIN_FIELDS.map((p) => (
                <div key={p.key} className="field">
                  <label htmlFor={`pin-${p.key}`}>{p.label}</label>
                  <input id={`pin-${p.key}`} className="input" placeholder={p.hint} value={pinned[p.key] ?? ""} onChange={(e) => setPinned({ ...pinned, [p.key]: e.target.value })} />
                </div>
              ))}
            </div>
            {pinDirty && (
              <div className="row" style={{ justifyContent: "flex-end" }}>
                <button className="btn primary" onClick={() => save({ pinned }, "Pinned answers saved")}>
                  Save answers
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
      <div>{jev?.found ? <JevInfo /> : <div className="card"><div className="card-body faint">Set the jev checkout's path to see and change your details and rules.</div></div>}</div>
    </div>
  );
}

function Status({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span className={`tag ${ok ? "good" : "warn"}`}>
      {ok ? <Check /> : <CircleAlert />}
      {label}
    </span>
  );
}
