/**
 * Lookly's sounds, made live with the Web Audio API: no audio files, nothing to license, nothing to
 * download. Short effects for presses and outcomes, and an optional ambient soundtrack that is
 * generated as it plays, so it never repeats the same way.
 *
 * Browsers allow audio only after the person has interacted with the page, so nothing plays until
 * the first click, and the soundtrack starts only when it is switched on.
 */
import { useSyncExternalStore } from "react";

type Prefs = { effects: boolean; music: boolean; volume: number };
const KEY = "lookly-sound";
let prefs: Prefs = (() => {
  try {
    return { effects: true, music: false, volume: 0.6, ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Prefs>) };
  } catch {
    return { effects: true, music: false, volume: 0.6 };
  }
})();
const listeners = new Set<() => void>();

export function useSound(): Prefs {
  return useSyncExternalStore(
    (fn) => (listeners.add(fn), () => listeners.delete(fn)),
    () => prefs,
  );
}

export function setSound(next: Partial<Prefs>) {
  prefs = { ...prefs, ...next };
  localStorage.setItem(KEY, JSON.stringify(prefs));
  listeners.forEach((l) => l());
  if (master) master.gain.setTargetAtTime(prefs.volume, ctx!.currentTime, 0.1);
  if ("music" in next) void (prefs.music ? music.start() : music.stop());
}

/* ── the audio graph ───────────────────────────────────────── */

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let fx: GainNode | null = null;
let room: ConvolverNode | null = null;

function audio(): AudioContext | null {
  if (typeof AudioContext === "undefined") return null;
  if (!ctx) {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = prefs.volume;
    // A gentle limiter so stacked sounds never clip.
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -14;
    limit.ratio.value = 8;
    master.connect(limit).connect(ctx.destination);
    fx = ctx.createGain();
    fx.gain.value = 0.5;
    fx.connect(master);
    room = ctx.createConvolver();
    room.buffer = impulse(ctx, 2.6, 2.4);
    const wet = ctx.createGain();
    wet.gain.value = 0.28;
    room.connect(wet).connect(master);
  }
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

/** A synthetic room: decaying noise, enough to make the tones sound like they are somewhere. */
function impulse(c: AudioContext, seconds: number, decay: number): AudioBuffer {
  const len = Math.floor(c.sampleRate * seconds);
  const buf = c.createBuffer(2, len, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** decay;
  }
  return buf;
}

const midi = (n: number) => 440 * 2 ** ((n - 69) / 12);

/** One soft note: an oscillator through an envelope, sent dry and into the room. */
function note(freq: number, { at = 0, dur = 0.4, type = "sine" as OscillatorType, gain = 0.2, attack = 0.005, wet = 0.4, to = undefined as number | undefined, out = undefined as AudioNode | undefined } = {}) {
  const c = audio();
  if (!c || !fx || !room) return;
  const t = c.currentTime + at;
  const o = c.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g);
  g.connect(out ?? fx);
  const send = c.createGain();
  send.gain.value = wet;
  g.connect(send).connect(room);
  o.start(t);
  o.stop(t + dur + 0.05);
}

function noise({ at = 0, dur = 0.35, from = 400, to = 3000, gain = 0.12 } = {}) {
  const c = audio();
  if (!c || !fx) return;
  const t = c.currentTime + at;
  const buf = c.createBuffer(1, Math.floor(c.sampleRate * dur), c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const src = c.createBufferSource();
  src.buffer = buf;
  const bp = c.createBiquadFilter();
  bp.type = "bandpass";
  bp.Q.value = 1.4;
  bp.frequency.setValueAtTime(from, t);
  bp.frequency.exponentialRampToValueAtTime(to, t + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + dur * 0.3);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(bp).connect(g).connect(fx);
  src.start(t);
}

/* ── effects ───────────────────────────────────────────────── */

let lastTap = 0;
const on = () => prefs.effects && audio();

export const sound = {
  /** A soft, woody click for any press. */
  tap() {
    const now = performance.now();
    if (now - lastTap < 40 || !on()) return;
    lastTap = now;
    note(1200, { dur: 0.06, type: "triangle", gain: 0.09, to: 700, wet: 0.05 });
  },
  /** Two bright notes: something is done. */
  done() {
    if (!on()) return;
    note(midi(88), { dur: 0.5, type: "triangle", gain: 0.12 });
    note(midi(95), { at: 0.08, dur: 0.7, type: "sine", gain: 0.12 });
  },
  /** A rising major chord: a sync or a send went through. */
  success() {
    if (!on()) return;
    [72, 76, 79, 84].forEach((n, i) => note(midi(n), { at: i * 0.07, dur: 0.9, type: "triangle", gain: 0.09 }));
  },
  /** Air moving: something left, or slid away. */
  whoosh() {
    if (!on()) return;
    noise({ dur: 0.4, from: 300, to: 3200, gain: 0.1 });
  },
  /** Low and short: something did not work. */
  error() {
    if (!on()) return;
    note(midi(52), { dur: 0.25, type: "sine", gain: 0.18, wet: 0.1 });
    note(midi(47), { at: 0.12, dur: 0.35, type: "sine", gain: 0.16, wet: 0.1 });
  },
  /** A small blip for switches and toggles. */
  toggle(onNow: boolean) {
    if (!on()) return;
    note(onNow ? 880 : 660, { dur: 0.09, type: "sine", gain: 0.08, to: onNow ? 1320 : 440, wet: 0.1 });
  },
};

/* ── the soundtrack ────────────────────────────────────────── */

// Four slow chords (Cmaj9, Am9, Fmaj7#11, G6/9), each held about nine seconds, with sparse plucked
// notes from the pentatonic scale over them. Pads are detuned pairs through a slow, breathing filter.
const CHORDS = [
  [48, 55, 64, 71, 74],
  [45, 52, 60, 67, 71],
  [41, 48, 57, 64, 66],
  [43, 50, 59, 64, 69],
];
const PLUCKS = [72, 74, 76, 79, 81, 84, 86, 88];

const music = (() => {
  let bus: GainNode | null = null;
  let timer = 0;
  let chord = 0;
  let playing = false;

  function pad(notes: number[], dur: number) {
    const c = ctx!;
    const t = c.currentTime;
    const lp = c.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(500, t);
    lp.frequency.linearRampToValueAtTime(1400, t + dur * 0.5);
    lp.frequency.linearRampToValueAtTime(600, t + dur);
    lp.Q.value = 0.7;
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.05, t + 2.5);
    g.gain.setValueAtTime(0.05, t + dur - 2.5);
    g.gain.linearRampToValueAtTime(0, t + dur + 1.5);
    lp.connect(g);
    g.connect(bus!);
    const send = c.createGain();
    send.gain.value = 0.6;
    g.connect(send).connect(room!);
    for (const n of notes)
      for (const cents of [-6, 6]) {
        const o = c.createOscillator();
        o.type = n < 50 ? "sine" : "triangle";
        o.frequency.value = midi(n);
        o.detune.value = cents;
        o.connect(lp);
        o.start(t);
        o.stop(t + dur + 2);
      }
  }

  function step() {
    if (!playing || !ctx) return;
    const dur = 9;
    pad(CHORDS[chord % CHORDS.length]!, dur);
    // Three to five plucks scattered over the chord, never on a grid.
    const n = 3 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      const p = PLUCKS[Math.floor(Math.random() * PLUCKS.length)]!;
      note(midi(p), { at: 0.8 + Math.random() * (dur - 2), dur: 2.2, type: "sine", gain: 0.035, attack: 0.01, wet: 0.9, out: bus! });
    }
    chord++;
    timer = window.setTimeout(step, dur * 1000);
  }

  return {
    async start() {
      const c = audio();
      if (!c || playing) return;
      playing = true;
      bus = c.createGain();
      bus.gain.setValueAtTime(0, c.currentTime);
      bus.gain.linearRampToValueAtTime(1, c.currentTime + 3);
      bus.connect(master!);
      step();
    },
    stop() {
      if (!playing || !ctx || !bus) return;
      playing = false;
      clearTimeout(timer);
      const b = bus;
      b.gain.cancelScheduledValues(ctx.currentTime);
      b.gain.setTargetAtTime(0, ctx.currentTime, 0.6);
      setTimeout(() => b.disconnect(), 4000);
      bus = null;
    },
  };
})();

/**
 * Plays the click for every press on the page, wherever the button lives, and starts the soundtrack
 * on the first press if it was left on last time (browsers refuse to start it any sooner).
 */
export function installSounds() {
  const onDown = (e: PointerEvent) => {
    const el = (e.target as Element).closest("button, a, [role=switch], select, input[type=checkbox]");
    if (!el || (el as HTMLButtonElement).disabled) return;
    if (prefs.music) void music.start();
    if (el.matches("[role=switch], .switch, input[type=checkbox]")) return;
    sound.tap();
  };
  addEventListener("pointerdown", onDown, { capture: true });
  return () => removeEventListener("pointerdown", onDown, { capture: true });
}
