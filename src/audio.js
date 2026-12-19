import tickUrl from './sounds/click_003.ogg';
import winUrl from './sounds/jingles_PIZZI02.ogg';

let muted = localStorage.getItem('ennroll_muted') === '1';
const Context = window.AudioContext || window.webkitAudioContext;
const ctx = Context ? new Context() : null;
const playing = new Set();

async function loadSound(url) {
  if (!ctx) return null;
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await ctx.decodeAudioData(await response.arrayBuffer());
  } catch (error) {
    console.warn('Ses yüklenemedi', url, error);
    return null;
  }
}

// Decode once before the first spin. Never queue missed ticks while loading.
let tickBuffer;
loadSound(tickUrl).then(buffer => { tickBuffer = buffer; });
const winBuffer = loadSound(winUrl);

function resumeAudio() {
  if (!muted && ctx?.state === 'suspended') ctx.resume().catch(() => {});
}

// A remote player can start a spin outside a local user gesture.
window.addEventListener('pointerdown', resumeAudio, { once: true });
window.addEventListener('keydown', resumeAudio, { once: true });

function play(buffer, volume) {
  if (muted || !buffer || ctx.state !== 'running') return;
  const source = ctx.createBufferSource();
  const gain = ctx.createGain();
  source.buffer = buffer;
  gain.gain.value = volume;
  source.connect(gain).connect(ctx.destination);
  playing.add(source);
  source.onended = () => playing.delete(source);
  source.start();
}

export function isMuted() {
  return muted;
}

export function toggleMute() {
  muted = !muted;
  localStorage.setItem('ennroll_muted', muted ? '1' : '0');
  if (muted) {
    for (const source of playing) source.stop();
    playing.clear();
  } else {
    resumeAudio();
  }
  return muted;
}

export function playTick() {
  resumeAudio();
  play(tickBuffer, 0.4);
}

export async function playWin() {
  if (muted) return;
  resumeAudio();
  play(await winBuffer, 0.44);
}
