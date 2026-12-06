/**
 * Lookly's sounds, through the Web Audio API. Short effects for presses and outcomes are made live,
 * with no audio files; the optional soundtrack is one recorded track, looped.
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

// One recorded track, looped. It is fetched only when the music is first switched on.
const TRACK = "/music/lounge.mp3";
const LEVEL = 0.22;

const music = (() => {
  let buf: AudioBuffer | null = null;
  let loading: Promise<AudioBuffer> | null = null;
  let src: AudioBufferSourceNode | null = null;
  let bus: GainNode | null = null;

  return {
    async start() {
      const c = audio();
      if (!c || !master || src) return;
      try {
        loading ??= fetch(TRACK)
          .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`music: ${r.status}`))))
          .then((a) => c.decodeAudioData(a));
        buf ??= await loading;
        // Switched off, or started twice, while the track was loading.
        if (!prefs.music || src) return;
        bus = c.createGain();
        bus.gain.value = 0.0001;
        bus.connect(master);
        src = c.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        src.connect(bus);
        src.start();
        bus.gain.exponentialRampToValueAtTime(LEVEL, c.currentTime + 1.5);
      } catch {
        loading = null;
      }
    },
    stop() {
      if (!src || !bus || !ctx) return;
      const s = src;
      const b = bus;
      src = bus = null;
      b.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.15);
      setTimeout(() => {
        try {
          s.stop();
        } catch {
          /* already stopped */
        }
        b.disconnect();
      }, 800);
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
