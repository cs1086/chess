/*
 * 梭哈牌桌的音效（WebAudio 即時合成）：籌碼、發牌、翻牌、梭哈。音效、語音的開關和其他牌桌共用。
 */
import { getAudio, noiseHit, tone } from '../../../utils/gameAudio';

export { isMuted, isVoiceOn, setMuted, setVoiceOn, speak, unlockAudio } from '../../../utils/gameAudio';

export type ShSound = 'deal' | 'flip' | 'check' | 'chips' | 'bigChips' | 'allIn' | 'fold' | 'turn' | 'tick' | 'collect' | 'win' | 'lose' | 'select';

export function playShSound(kind: ShSound) {
    const audio = getAudio();
    if (!audio) return;
    const { ac, out } = audio;
    const t = ac.currentTime + 0.005;
    switch (kind) {
        case 'deal':
            // 發牌：紙牌滑過桌面
            for (let i = 0; i < 6; i++) noiseHit(ac, out, t + i * 0.06, 0.05, 0.15, 5000 - i * 150, 'highpass', 0.7);
            break;
        case 'flip':
            noiseHit(ac, out, t, 0.06, 0.32, 3200, 'bandpass', 0.8);
            tone(ac, out, 520, t + 0.02, 0.08, 'triangle', 0.08, 680);
            break;
        case 'check':
            // 過牌：手指敲桌兩下
            tone(ac, out, 180, t, 0.07, 'sine', 0.35, 110);
            tone(ac, out, 180, t + 0.12, 0.07, 'sine', 0.3, 110);
            noiseHit(ac, out, t, 0.04, 0.2, 900, 'bandpass', 1);
            noiseHit(ac, out, t + 0.12, 0.04, 0.18, 900, 'bandpass', 1);
            break;
        case 'chips':
            // 幾枚籌碼互碰
            [0, 0.045, 0.085].forEach((d, i) => {
                tone(ac, out, 2400 + i * 310, t + d, 0.06, 'sine', 0.09);
                noiseHit(ac, out, t + d, 0.03, 0.18, 6200, 'highpass', 1.2);
            });
            break;
        case 'bigChips':
            // 一疊籌碼推出去
            for (let i = 0; i < 7; i++) {
                tone(ac, out, 2100 + ((i * 397) % 900), t + i * 0.035, 0.06, 'sine', 0.07);
                noiseHit(ac, out, t + i * 0.035, 0.03, 0.14, 6000, 'highpass', 1.2);
            }
            noiseHit(ac, out, t, 0.18, 0.18, 700, 'lowpass', 0.6);
            break;
        case 'allIn':
            // 梭哈：低頻重擊、籌碼山崩、上升和弦
            tone(ac, out, 98, t, 0.6, 'sine', 0.55, 40);
            noiseHit(ac, out, t, 0.4, 0.55, 520, 'lowpass', 0.7);
            for (let i = 0; i < 12; i++) tone(ac, out, 1800 + ((i * 523) % 1400), t + 0.05 + i * 0.03, 0.07, 'sine', 0.06);
            [392, 523, 659, 784, 1047].forEach((f, i) => tone(ac, out, f, t + 0.18 + i * 0.07, 0.55, 'triangle', 0.12));
            [262, 392].forEach((f, i) => tone(ac, out, f, t + 0.18 + i * 0.07, 0.6, 'sawtooth', 0.04));
            break;
        case 'fold':
            // 棄牌：把牌推開
            noiseHit(ac, out, t, 0.16, 0.16, 1400, 'bandpass', 0.6);
            tone(ac, out, 300, t + 0.04, 0.14, 'sine', 0.08, 220);
            break;
        case 'turn':
            tone(ac, out, 740, t, 0.12, 'sine', 0.12);
            tone(ac, out, 988, t + 0.09, 0.18, 'sine', 0.1);
            break;
        case 'tick':
            tone(ac, out, 1250, t, 0.035, 'square', 0.05);
            break;
        case 'collect':
            // 收彩池
            for (let i = 0; i < 10; i++) {
                tone(ac, out, 1900 + ((i * 271) % 1100), t + i * 0.04, 0.07, 'sine', 0.07);
                noiseHit(ac, out, t + i * 0.04, 0.03, 0.12, 6400, 'highpass', 1.1);
            }
            break;
        case 'win':
            [523, 659, 784, 1047, 1319].forEach((f, i) => tone(ac, out, f, t + i * 0.09, 0.6, 'triangle', 0.18));
            [1568, 2093].forEach((f, i) => tone(ac, out, f, t + 0.5 + i * 0.12, 0.8, 'sine', 0.08));
            break;
        case 'lose':
            tone(ac, out, 392, t, 0.3, 'triangle', 0.14);
            tone(ac, out, 330, t + 0.18, 0.45, 'triangle', 0.12);
            break;
        case 'select':
            tone(ac, out, 1320, t, 0.04, 'triangle', 0.08);
            break;
    }
}
