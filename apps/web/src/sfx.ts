// Tiny synth for chunky console-style blips. No audio files needed.
let ctx: AudioContext | null = null;
let muted = localStorage.getItem('fs.muted') === '1';

function audio() {
  ctx ??= new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

function tone(freq: number, start: number, dur: number, type: OscillatorType = 'square', gain = 0.06) {
  if (muted) return;
  const a = audio();
  const t = a.currentTime + start;
  const osc = a.createOscillator();
  const g = a.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(a.destination);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

const seq = (notes: number[], step: number, type?: OscillatorType, gain?: number) =>
  notes.forEach((f, i) => tone(f, i * step, step * 1.6, type, gain));

/** Short, vowel-like crowd voices: rising for a cheer, falling for a boo. */
function crowdVoice(from: number, to: number) {
  if (muted) return;
  const a = audio();
  for (const detune of [-18, 0, 18]) {
    const t = a.currentTime;
    const voice = a.createOscillator();
    const vowel = a.createBiquadFilter();
    const gain = a.createGain();
    voice.type = 'sawtooth';
    voice.detune.value = detune;
    voice.frequency.setValueAtTime(from, t);
    voice.frequency.exponentialRampToValueAtTime(to, t + 0.45);
    vowel.type = 'bandpass';
    vowel.frequency.value = 550;
    vowel.Q.value = 2;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.035, t + 0.06);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
    voice.connect(vowel).connect(gain).connect(a.destination);
    voice.start(t);
    voice.stop(t + 0.62);
  }
}

export const sfx = {
  get muted() {
    return muted;
  },
  toggleMute() {
    muted = !muted;
    localStorage.setItem('fs.muted', muted ? '1' : '0');
    return muted;
  },
  click: () => tone(880, 0, 0.06, 'square', 0.04),
  select: () => seq([660, 990], 0.05),
  back: () => seq([520, 390], 0.05),
  join: () => seq([523, 659, 784], 0.07, 'triangle', 0.08),
  phase: () => seq([392, 523, 659], 0.09, 'triangle', 0.08),
  night: () => seq([330, 262, 196, 165], 0.14, 'triangle', 0.09),
  death: () => seq([220, 185, 147, 110], 0.16, 'sawtooth', 0.05),
  buzz: () => seq([140, 120], 0.08, 'sawtooth', 0.05),
  fanfare: () => seq([523, 523, 523, 659, 784, 1047], 0.11, 'square', 0.05),
  // French Toast
  frenchToast: () => seq([784, 659, 784, 988, 1175], 0.07, 'square', 0.05),
  closer: () => seq([660, 880, 1320], 0.05, 'triangle', 0.08),
  farther: () => seq([392, 294], 0.07, 'square', 0.04),
  same: () => seq([587, 587], 0.06, 'triangle', 0.07),
  place: () => seq([220, 440], 0.04, 'square', 0.05),
  warble: () => seq([700, 900, 650, 950], 0.035, 'sine', 0.07),
  cracked: () => seq([523, 659, 784, 1047, 784, 1047, 1319], 0.08, 'square', 0.05),
  soggy: () => seq([392, 370, 349, 330, 196], 0.14, 'triangle', 0.08),
  // Softer sine blips for the Wii-style Doodle Channel.
  hover: () => tone(1568, 0, 0.04, 'sine', 0.025),
  plink: () => seq([1319, 1760], 0.04, 'sine', 0.06),
  chime: () => seq([784, 988, 1175, 1568], 0.07, 'sine', 0.09),
  pop: () => tone(660, 0, 0.08, 'sine', 0.06),
  homeOpen: () => seq([587, 880, 1175], 0.05, 'sine', 0.07),
  homeClose: () => seq([1175, 880, 587], 0.045, 'sine', 0.06),
  /** A soft swell as a channel zooms open. */
  channelOpen: () => seq([392, 523, 659, 784, 1047], 0.06, 'sine', 0.07),
  // A slot reel slowing to a stop, then a bright landing chord. Times match .chaos-reel-strip.
  chaosReel: () => {
    let t = 0;
    for (const gap of [0.05, 0.05, 0.055, 0.06, 0.065, 0.075, 0.085, 0.1, 0.12, 0.15]) {
      tone(1400, t, 0.03, 'square', 0.025);
      t += gap;
    }
    for (const f of [784, 988, 1319]) tone(f, t + 0.02, 0.35, 'triangle', 0.06);
  },
  cheer: () => crowdVoice(180, 380),
  boo: () => crowdVoice(160, 85),
};
