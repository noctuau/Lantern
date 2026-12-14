/** Play the built-in trigger alert tones (shared/sounds.ts) through the Web Audio API. */
import { soundDef, type SoundStep } from '../../shared/sounds';

let ctx: AudioContext | null = null;
let volume = 0.6; // 0..1, from the Alert volume setting; scales the peak gain below

/** Set the alert volume (0..1). Used by the store's channel blip too, so one knob covers both. */
export function setSoundVolume(v: number) { volume = Math.max(0, Math.min(1, v)); }
export function soundVolume() { return volume; }

/** Get a live, running context, creating or reviving one as needed. Null if Web Audio is unavailable. */
function audio(): AudioContext | null {
  if (typeof AudioContext === 'undefined') return null;
  try {
    if (!ctx || ctx.state === 'closed') ctx = new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume(); // best-effort wake; play() also resumes-then-schedules
    return ctx;
  } catch { return null; }
}

/** Schedule the tone steps on an already-running context. `loud` is the peak-gain scale at full volume. */
function schedule(c: AudioContext, steps: readonly SoundStep[], vol: number, loud: number) {
  // Full volume is loud but short. Peak is kept below the clip ceiling so layered steps don't distort.
  const peak = Math.max(0.0001, Math.min(0.98, loud * vol));
  let t = c.currentTime + 0.02; // a hair in the future so the first step isn't clipped at the attack
  for (const step of steps) {
    if (step.freq > 0) {
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = 'sine';
      osc.frequency.value = step.freq;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(peak, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + step.dur);
      osc.connect(gain).connect(c.destination);
      osc.start(t);
      osc.stop(t + step.dur + 0.02);
    }
    t += step.dur;
  }
}

function play(steps: readonly SoundStep[], vol: number, loud: number) {
  if (vol <= 0) return;
  const c = audio();
  if (!c) return;
  try {
    // Scheduling on a suspended context silently drops the sound (its clock is frozen), so when the
    // context isn't running yet we resume first and schedule only once it actually starts.
    if (c.state === 'running') schedule(c, steps, vol, loud);
    else void c.resume().then(() => { if (c.state === 'running') schedule(c, steps, vol, loud); }).catch(() => { /* no device / blocked */ });
  } catch { /* no audio device */ }
}

/** Play a built-in alert sound by id; unknown or null ids are ignored. `vol` overrides the set volume (preview). */
export function playSound(id: string | null | undefined, vol?: number) {
  const def = soundDef(id);
  if (def) play(def.steps, vol ?? volume, 0.9); // alerts play loud
}

/** The channel-activity blip: one short, deliberately quieter 880 Hz tone (tab badge+sound). */
export function playBlip(vol?: number) {
  play([{ freq: 880, dur: 0.18 }], vol ?? volume, 0.5);
}

// Pre-warm the audio context on the first user interaction so it's already running before the first
// trigger fires. The autoplay-policy switch in electron/main.ts should keep it running regardless, but
// this is a cheap belt-and-braces for any platform that still starts the context suspended.
if (typeof window !== 'undefined') {
  const warm = () => { audio(); };
  window.addEventListener('pointerdown', warm, { capture: true, passive: true });
  window.addEventListener('keydown', warm, { capture: true, passive: true });
}
