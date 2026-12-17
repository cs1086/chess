/*
 * 麻將牌桌的音效（WebAudio 即時合成，不需要音檔）與語音報牌（瀏覽器內建的語音合成）。
 * 設定存在 localStorage，重新整理後保留。
 */

import { getAudio, noiseHit, tone } from './gameAudio';

export { isMuted, isVoiceOn, setMuted, setVoiceOn, speak, unlockAudio } from './gameAudio';

export type MahjongSound =
    | 'select' | 'discard' | 'draw' | 'call' | 'kong' | 'win' | 'turn' | 'tick' | 'flower' | 'drawGame' | 'lose';

/** 牌碰到桌面的「喀」聲：一小段濾波後的雜訊加上低頻 */
function clack(ac: AudioContext, out: AudioNode, start: number, loud: number, pitch = 1) {
    noiseHit(ac, out, start, 0.07, loud, 2300 * pitch);
    tone(ac, out, 190 * pitch, start, 0.09, 'sine', loud * 0.6, 120 * pitch);
}

export function playSound(kind: MahjongSound) {
    const audio = getAudio();
    if (!audio) return;
    const { ac, out } = audio;
    const t = ac.currentTime + 0.005;
    switch (kind) {
        case 'select':
            tone(ac, out, 880, t, 0.05, 'triangle', 0.12);
            break;
        case 'discard':
            clack(ac, out, t, 0.6);
            break;
        case 'draw':
            clack(ac, out, t, 0.18, 1.35);
            break;
        case 'flower':
            tone(ac, out, 988, t, 0.12, 'sine', 0.12);
            tone(ac, out, 1319, t + 0.07, 0.16, 'sine', 0.1);
            break;
        case 'call':
            clack(ac, out, t, 0.45);
            tone(ac, out, 659, t + 0.02, 0.22, 'triangle', 0.2);
            tone(ac, out, 988, t + 0.1, 0.3, 'triangle', 0.18);
            break;
        case 'kong':
            clack(ac, out, t, 0.5);
            clack(ac, out, t + 0.08, 0.4, 0.9);
            tone(ac, out, 523, t + 0.03, 0.25, 'triangle', 0.2);
            tone(ac, out, 784, t + 0.12, 0.25, 'triangle', 0.18);
            tone(ac, out, 1047, t + 0.21, 0.4, 'triangle', 0.16);
            break;
        case 'win':
            [523, 659, 784, 1047, 1319].forEach((f, i) => tone(ac, out, f, t + i * 0.09, 0.6, 'triangle', 0.18));
            [1568, 2093].forEach((f, i) => tone(ac, out, f, t + 0.5 + i * 0.12, 0.8, 'sine', 0.08));
            break;
        case 'lose':
            tone(ac, out, 392, t, 0.3, 'triangle', 0.14);
            tone(ac, out, 330, t + 0.18, 0.45, 'triangle', 0.12);
            break;
        case 'drawGame':
            tone(ac, out, 440, t, 0.3, 'sine', 0.14);
            tone(ac, out, 349, t + 0.22, 0.5, 'sine', 0.12);
            break;
        case 'turn':
            tone(ac, out, 740, t, 0.12, 'sine', 0.12);
            tone(ac, out, 988, t + 0.09, 0.18, 'sine', 0.1);
            break;
        case 'tick':
            tone(ac, out, 1250, t, 0.035, 'square', 0.05);
            break;
    }
}
