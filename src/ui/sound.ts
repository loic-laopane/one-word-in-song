let ctx: AudioContext | null = null;
let muted = false;
let enabled = true;

/** Coupe tous les sons (spectateurs pendant le tour d'une autre équipe, en multijoueur). */
export function setMuted(on: boolean): void {
  muted = on;
}

/** Réglage du joueur : sons activés ou non (Réglages > Général). */
export function setSoundEnabled(on: boolean): void {
  enabled = on;
}

/** Contexte audio partagé ; il doit d'abord être créé depuis un geste de l'utilisateur. */
function audio(): AudioContext | null {
  if (muted || !enabled) return null;
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    ctx = ctx ?? new AC();
    return ctx;
  } catch {
    return null;
  }
}

/** Petit bip synthétisé (aucun fichier audio). */
export function beep(freq: number, seconds: number): void {
  const a = audio();
  if (!a) return;
  const o = a.createOscillator();
  const g = a.createGain();
  o.frequency.value = freq;
  o.connect(g);
  g.connect(a.destination);
  g.gain.setValueAtTime(0.15, a.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + seconds);
  o.start();
  o.stop(a.currentTime + seconds);
}

/** Bruit blanc filtré : un frottement de carton, de `duration` secondes, qui démarre dans `delay` secondes. */
function rustle(
  a: AudioContext, delay: number, duration: number, from: number, to: number, volume: number,
  type: BiquadFilterType = 'bandpass',
): { gain: AudioParam } {
  const t = a.currentTime + delay;
  const len = Math.ceil(a.sampleRate * duration);
  const buffer = a.createBuffer(1, len, a.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const src = a.createBufferSource();
  src.buffer = buffer;
  const filter = a.createBiquadFilter();
  filter.type = type;
  filter.Q.value = type === 'bandpass' ? 0.9 : 0.7;
  filter.frequency.setValueAtTime(from, t);
  filter.frequency.exponentialRampToValueAtTime(to, t + duration);
  const g = a.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(volume, t + duration * 0.25);
  g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
  src.connect(filter);
  filter.connect(g);
  g.connect(a.destination);
  // Le volume passe par un second gain, que l'appelant peut moduler (effet de battement).
  const mod = a.createGain();
  g.disconnect();
  g.connect(mod);
  mod.connect(a.destination);
  src.start(t);
  src.stop(t + duration);
  return { gain: mod.gain };
}

/**
 * Carte jetée : une pichenette sèche, puis un souffle qui descend vers le grave et qui « bat »
 * légèrement, comme une carte qui tournoie en s'éloignant. Différent du tirage (glissement + claquement).
 */
export function tossSound(): void {
  const a = audio();
  if (!a) return;
  const t = a.currentTime;
  // Pichenette : bruit très court, aigu.
  rustle(a, 0, 0.035, 5200, 4200, 0.22, 'highpass');
  // Souffle tournoyant : passe-bas qui descend, volume modulé à ~22 Hz.
  const duration = 0.42;
  const out = rustle(a, 0.02, duration, 3800, 420, 0.16, 'lowpass');
  const lfo = a.createOscillator();
  const depth = a.createGain();
  lfo.frequency.setValueAtTime(26, t);
  lfo.frequency.linearRampToValueAtTime(14, t + duration);
  depth.gain.value = 0.5;
  lfo.connect(depth);
  depth.connect(out.gain);
  lfo.start(t);
  lfo.stop(t + duration + 0.05);
}

/** Bruit de carte tirée : glissement hors du paquet, puis claquement du retournement. */
export function cardSound(flipDelay = 0.38): void {
  const a = audio();
  if (!a) return;
  rustle(a, 0, 0.22, 1800, 5200, 0.35);
  rustle(a, flipDelay, 0.08, 3000, 1200, 0.5);
}

/** Petite réverbération synthétique (bruit qui décroît), partagée par les sons musicaux. */
let reverb: ConvolverNode | null = null;
function room(a: AudioContext): AudioNode {
  if (reverb && reverb.context === a) return reverb;
  const len = Math.floor(a.sampleRate * 1.6);
  const ir = a.createBuffer(2, len, a.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
  }
  reverb = a.createConvolver();
  reverb.buffer = ir;
  const wet = a.createGain();
  wet.gain.value = 0.22;
  reverb.connect(wet);
  wet.connect(a.destination);
  return reverb;
}

/** Une note de clochette / marimba : fondamentale + harmoniques qui s'éteignent vite. */
function bell(a: AudioContext, out: AudioNode, freq: number, t: number, volume: number, length: number): void {
  const partials: [number, number, number][] = [[1, 1, 1], [2, 0.35, 0.6], [3, 0.12, 0.35], [4.16, 0.07, 0.15]];
  for (const [ratio, amp, decay] of partials) {
    const o = a.createOscillator();
    const g = a.createGain();
    o.type = 'sine';
    o.frequency.value = freq * ratio;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(volume * amp, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + length * decay);
    o.connect(g);
    g.connect(out);
    o.start(t);
    o.stop(t + length * decay + 0.02);
  }
}

/** Carte trouvée : arpège montant de clochettes (do – mi – sol – do), un accord qui résonne. */
export function successSound(): void {
  const a = audio();
  if (!a) return;
  const t = a.currentTime + 0.01;
  const bus = a.createGain();
  bus.gain.value = 0.22;
  bus.connect(a.destination);
  bus.connect(room(a));
  const notes = [523.25, 659.25, 783.99, 1046.5];
  notes.forEach((f, i) => bell(a, bus, f, t + i * 0.075, i === 3 ? 0.9 : 0.7, i === 3 ? 1.6 : 0.9));
  // L'accord final se pose sous la dernière note.
  [523.25, 659.25, 783.99].forEach((f) => bell(a, bus, f, t + 0.225, 0.28, 1.4));
}

/**
 * Carte ratée : un « Ooh » déçu, discret. Quelques voix (scie + formants de la voyelle « o »),
 * qui glissent vers le grave avec un léger vibrato.
 */
export function oohSound(): void {
  const a = audio();
  if (!a) return;
  const t = a.currentTime + 0.01;
  const len = 1.05;
  const bus = a.createGain();
  bus.gain.value = 0.3;
  bus.connect(a.destination);
  bus.connect(room(a));
  // Formants de « o » / « ou » : la voix sonne comme une bouche, pas comme un synthé.
  const f1 = a.createBiquadFilter(); f1.type = 'bandpass'; f1.frequency.value = 420; f1.Q.value = 5;
  const f2 = a.createBiquadFilter(); f2.type = 'bandpass'; f2.frequency.value = 820; f2.Q.value = 7;
  const g2 = a.createGain(); g2.gain.value = 0.45;
  const soft = a.createBiquadFilter(); soft.type = 'lowpass'; soft.frequency.value = 1400;
  f1.connect(soft); f2.connect(g2); g2.connect(soft); soft.connect(bus);
  const voices = [150, 185, 220, 262, 300];
  voices.forEach((f, i) => {
    const o = a.createOscillator();
    o.type = 'sawtooth';
    const start = t + i * 0.025;
    o.frequency.setValueAtTime(f * 1.1, start);
    o.frequency.exponentialRampToValueAtTime(f * 0.82, start + len);
    const vib = a.createOscillator();
    const depth = a.createGain();
    vib.frequency.value = 5 + i * 0.4;
    depth.gain.value = f * 0.015;
    vib.connect(depth);
    depth.connect(o.frequency);
    const g = a.createGain();
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(0.5, start + 0.16);
    g.gain.setValueAtTime(0.5, start + len * 0.55);
    g.gain.exponentialRampToValueAtTime(0.0001, start + len);
    o.connect(g);
    g.connect(f1);
    g.connect(f2);
    o.start(start); vib.start(start);
    o.stop(start + len + 0.02); vib.stop(start + len + 0.02);
  });
}

/**
 * Toutes les cartes qui s'envolent : un souffle continu qui accompagne toute la sortie,
 * parsemé de petites pichenettes, une par carte (`count` cartes espacées de `stagger` s).
 */
export function riffleSound(count: number, stagger: number, flight: number): void {
  const a = audio();
  if (!a) return;
  const t = a.currentTime + 0.01;
  const total = Math.max(0.3, (count - 1) * stagger + flight);
  // Souffle : bruit filtré dont la couleur monte puis redescend, en fondu d'entrée et de sortie.
  const len = Math.ceil(a.sampleRate * total);
  const buffer = a.createBuffer(1, len, a.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const src = a.createBufferSource();
  src.buffer = buffer;
  const filter = a.createBiquadFilter();
  filter.type = 'bandpass';
  filter.Q.value = 0.8;
  filter.frequency.setValueAtTime(900, t);
  filter.frequency.exponentialRampToValueAtTime(3800, t + total * 0.4);
  filter.frequency.exponentialRampToValueAtTime(1300, t + total);
  const g = a.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.16, t + Math.min(0.1, total * 0.2));
  g.gain.setValueAtTime(0.16, t + total * 0.7);
  g.gain.exponentialRampToValueAtTime(0.0001, t + total);
  src.connect(filter);
  filter.connect(g);
  g.connect(a.destination);
  src.start(t);
  src.stop(t + total);
  // Une pichenette par carte, de force légèrement variable : on entend les cartes défiler.
  for (let i = 0; i < count; i++) {
    rustle(a, 0.01 + i * stagger, 0.03, 5600, 4000, 0.07 + Math.random() * 0.05, 'highpass');
  }
}

/**
 * Buzzer (sur le téléphone de celui qui buzze) : un « ding-ding » de jeu télévisé, clair et joyeux,
 * avec un petit « pop » rond dessous pour l'impact.
 */
export function buzzerSound(): void {
  const a = audio();
  if (!a) return;
  const t = a.currentTime + 0.01;
  const bus = a.createGain();
  bus.gain.value = 0.26;
  bus.connect(a.destination);
  bus.connect(room(a));
  bell(a, bus, 880, t, 0.8, 0.5);
  bell(a, bus, 1318.5, t + 0.11, 0.9, 1.1);
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = 'triangle';
  o.frequency.setValueAtTime(330, t);
  o.frequency.exponentialRampToValueAtTime(660, t + 0.08);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.25, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
  o.connect(g);
  g.connect(bus);
  o.start(t);
  o.stop(t + 0.18);
}

/** Mauvaise réponse (sur le téléphone de celui qui s'est trompé) : deux notes douces qui descendent, « bou-bouh ». */
export function wrongSound(): void {
  const a = audio();
  if (!a) return;
  const t = a.currentTime + 0.01;
  const lp = a.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 1400;
  lp.connect(a.destination);
  ([[311.1, 0, 0.18], [233.1, 0.2, 0.42]] as const).forEach(([f, at, len]) => {
    const o = a.createOscillator();
    const g = a.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(f, t + at);
    o.frequency.exponentialRampToValueAtTime(f * 0.94, t + at + len);
    g.gain.setValueAtTime(0.0001, t + at);
    g.gain.exponentialRampToValueAtTime(0.3, t + at + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, t + at + len);
    o.connect(g);
    g.connect(lp);
    o.start(t + at);
    o.stop(t + at + len + 0.02);
  });
}
