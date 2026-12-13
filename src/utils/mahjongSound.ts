/*
 * 麻將牌桌的音效（WebAudio 即時合成，不需要音檔）與語音報牌（瀏覽器內建的語音合成）。
 * 設定存在 localStorage，重新整理後保留。
 */

export type MahjongSound =
    | 'select' | 'discard' | 'draw' | 'call' | 'kong' | 'win' | 'turn' | 'tick' | 'flower' | 'drawGame' | 'lose';

const MUTE_KEY = 'mj_sound_muted';
const VOICE_KEY = 'mj_voice_on';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuffer: AudioBuffer | null = null;

const read = (key: string, fallback: boolean) => {
    try {
        const v = localStorage.getItem(key);
        return v === null ? fallback : v === '1';
    } catch {
        return fallback;
    }
};
const write = (key: string, on: boolean) => {
    try {
        localStorage.setItem(key, on ? '1' : '0');
    } catch {
        // 無痕模式等情況存不了，沒關係
    }
};

let muted = read(MUTE_KEY, false);
let voiceOn = read(VOICE_KEY, true);

export const isMuted = () => muted;
export const isVoiceOn = () => voiceOn;
export function setMuted(on: boolean) {
    muted = on;
    write(MUTE_KEY, on);
    if (on && typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
}
export function setVoiceOn(on: boolean) {
    voiceOn = on;
    write(VOICE_KEY, on);
    if (!on && typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
}

function audio(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    if (!ctx) {
        ctx = new Ctor();
        master = ctx.createGain();
        master.gain.value = 0.55;
        master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => undefined);
    return ctx;
}

function noise(ac: AudioContext): AudioBuffer {
    if (!noiseBuffer) {
        noiseBuffer = ac.createBuffer(1, Math.floor(ac.sampleRate * 0.25), ac.sampleRate);
        const data = noiseBuffer.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    return noiseBuffer;
}

function tone(ac: AudioContext, freq: number, start: number, dur: number, type: OscillatorType, peak: number, endFreq?: number) {
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, start + dur);
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(peak, start + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    osc.connect(g).connect(master as GainNode);
    osc.start(start);
    osc.stop(start + dur + 0.02);
}

/** 牌碰到桌面的「喀」聲：一小段濾波後的雜訊加上低頻 */
function clack(ac: AudioContext, start: number, loud: number, pitch = 1) {
    const src = ac.createBufferSource();
    src.buffer = noise(ac);
    const bp = ac.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2300 * pitch;
    bp.Q.value = 1.4;
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(loud, start + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, start + 0.07);
    src.connect(bp).connect(g).connect(master as GainNode);
    src.start(start);
    src.stop(start + 0.09);
    tone(ac, 190 * pitch, start, 0.09, 'sine', loud * 0.6, 120 * pitch);
}

export function playSound(kind: MahjongSound) {
    if (muted) return;
    const ac = audio();
    if (!ac || !master) return;
    const t = ac.currentTime + 0.005;
    switch (kind) {
        case 'select':
            tone(ac, 880, t, 0.05, 'triangle', 0.12);
            break;
        case 'discard':
            clack(ac, t, 0.6);
            break;
        case 'draw':
            clack(ac, t, 0.18, 1.35);
            break;
        case 'flower':
            tone(ac, 988, t, 0.12, 'sine', 0.12);
            tone(ac, 1319, t + 0.07, 0.16, 'sine', 0.1);
            break;
        case 'call':
            clack(ac, t, 0.45);
            tone(ac, 659, t + 0.02, 0.22, 'triangle', 0.2);
            tone(ac, 988, t + 0.1, 0.3, 'triangle', 0.18);
            break;
        case 'kong':
            clack(ac, t, 0.5);
            clack(ac, t + 0.08, 0.4, 0.9);
            tone(ac, 523, t + 0.03, 0.25, 'triangle', 0.2);
            tone(ac, 784, t + 0.12, 0.25, 'triangle', 0.18);
            tone(ac, 1047, t + 0.21, 0.4, 'triangle', 0.16);
            break;
        case 'win':
            [523, 659, 784, 1047, 1319].forEach((f, i) => tone(ac, f, t + i * 0.09, 0.6, 'triangle', 0.18));
            [1568, 2093].forEach((f, i) => tone(ac, f, t + 0.5 + i * 0.12, 0.8, 'sine', 0.08));
            break;
        case 'lose':
            tone(ac, 392, t, 0.3, 'triangle', 0.14);
            tone(ac, 330, t + 0.18, 0.45, 'triangle', 0.12);
            break;
        case 'drawGame':
            tone(ac, 440, t, 0.3, 'sine', 0.14);
            tone(ac, 349, t + 0.22, 0.5, 'sine', 0.12);
            break;
        case 'turn':
            tone(ac, 740, t, 0.12, 'sine', 0.12);
            tone(ac, 988, t + 0.09, 0.18, 'sine', 0.1);
            break;
        case 'tick':
            tone(ac, 1250, t, 0.035, 'square', 0.05);
            break;
    }
}

let voices: SpeechSynthesisVoice[] = [];
function pickVoice(): SpeechSynthesisVoice | undefined {
    if (typeof speechSynthesis === 'undefined') return undefined;
    if (voices.length === 0) voices = speechSynthesis.getVoices();
    return voices.find(v => v.lang === 'zh-TW') ?? voices.find(v => v.lang.startsWith('zh-Hant')) ?? voices.find(v => v.lang.startsWith('zh'));
}
if (typeof speechSynthesis !== 'undefined') {
    speechSynthesis.onvoiceschanged = () => { voices = speechSynthesis.getVoices(); };
}

/** 用語音唸出喊牌（碰、槓、胡……）；沒有中文語音的瀏覽器就不唸 */
export function speak(text: string) {
    if (muted || !voiceOn || typeof speechSynthesis === 'undefined') return;
    const voice = pickVoice();
    if (!voice) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.voice = voice;
    u.lang = voice.lang;
    u.rate = 1.15;
    u.pitch = 1.05;
    speechSynthesis.speak(u);
}

/** 第一次點擊頁面時啟動音效（瀏覽器規定要使用者操作後才能出聲） */
export function unlockAudio() {
    if (!muted) audio();
}
