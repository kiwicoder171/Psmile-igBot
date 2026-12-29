// Browser Web Audio API synthesizer for distinct non-intrusive studio alerts

let sharedCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedCtx) {
    sharedCtx = new AudioCtx();
  }
  if (sharedCtx.state === 'suspended') {
    void sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

function scheduleTone(
  ctx: AudioContext,
  freq: number,
  startOffsetSec: number,
  durationSec: number,
  gainPeak: number,
  type: OscillatorType = 'sine',
): void {
  const now = ctx.currentTime + startOffsetSec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + durationSec + 0.02);
}

/** Crisp two-note porcelain harmonic chime on Reservation Comment sent */
export function playCfSentChime(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  scheduleTone(ctx, 1046.5, 0, 0.14, 0.14, 'sine'); // C6
  scheduleTone(ctx, 1318.5, 0.09, 0.22, 0.16, 'sine'); // E6
}

/** Subtle confirmation chime when a Drop Window is armed */
export function playArmedChime(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  scheduleTone(ctx, 783.99, 0, 0.16, 0.1, 'triangle'); // G5
}

/** Urgent double-tone alert chime on Safety Halt / Checkpoint / 429 */
export function playSafetyHaltChime(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  scheduleTone(ctx, 880, 0, 0.16, 0.2, 'sawtooth'); // A5
  scheduleTone(ctx, 698.46, 0.18, 0.18, 0.2, 'sawtooth'); // F5
  scheduleTone(ctx, 880, 0.42, 0.16, 0.22, 'sawtooth'); // A5
  scheduleTone(ctx, 698.46, 0.6, 0.24, 0.22, 'sawtooth'); // F5
}
