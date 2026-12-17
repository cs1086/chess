/*
 * 牌桌共用的聲音：WebAudio 即時合成（不需要音檔）與瀏覽器內建的語音合成。
 * 音效、語音的開關存在 localStorage，各個遊戲共用，重新整理後保留。
 */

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

/** 取得 AudioContext 與總音量；靜音或瀏覽器不支援時回傳 null */
export function getAudio(): { ac: AudioContext; out: GainNode } | null {
    if (muted || typeof window === 'undefined') return null;
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    if (!ctx) {
        ctx = new Ctor();
        master = ctx.createGain();
        master.gain.value = 0.55;
        master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => undefined);
    return master ? { ac: ctx, out: master } : null;
}

/** 0.25 秒的白雜訊（拿來做牌碰桌面、洗牌的聲音） */
export function noise(ac: AudioContext): AudioBuffer {
    if (!noiseBuffer) {
        noiseBuffer = ac.createBuffer(1, Math.floor(ac.sampleRate * 0.25), ac.sampleRate);
        const data = noiseBuffer.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    return noiseBuffer;
}

/** 一個音：起音很快、指數衰減；endFreq 可以做滑音 */
export function tone(ac: AudioContext, out: AudioNode, freq: number, start: number, dur: number, type: OscillatorType, peak: number, endFreq?: number) {
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, start + dur);
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(peak, start + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    osc.connect(g).connect(out);
    osc.start(start);
    osc.stop(start + dur + 0.02);
}

/** 一小段濾波後的雜訊：type 決定是「喀」（bandpass）還是「刷」（highpass） */
export function noiseHit(ac: AudioContext, out: AudioNode, start: number, dur: number, loud: number, freq: number, type: BiquadFilterType = 'bandpass', q = 1.4) {
    const src = ac.createBufferSource();
    src.buffer = noise(ac);
    const filter = ac.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    filter.Q.value = q;
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(loud, start + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    src.connect(filter).connect(g).connect(out);
    src.start(start);
    src.stop(start + Math.min(0.25, dur + 0.02));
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

/** 用語音唸出喊牌；沒有中文語音的瀏覽器就不唸 */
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
    getAudio();
}
