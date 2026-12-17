/*
 * 大老二牌桌的音效（WebAudio 即時合成）與語音報牌。音效、語音的開關和麻將共用。
 */
import type { BigTwoCard, BigTwoHandType } from '../types';
import { getAudio, noiseHit, tone } from './gameAudio';
import { rankLabel } from './bigTwoEngine';

export { isMuted, isVoiceOn, setMuted, setVoiceOn, speak, unlockAudio } from './gameAudio';

export type BigTwoSound =
    | 'deal' | 'select' | 'play' | 'bigPlay' | 'bomb' | 'dragon' | 'pass' | 'turn' | 'tick' | 'lastCard' | 'newTrick' | 'win' | 'lose';

export function playCardSound(kind: BigTwoSound) {
    const audio = getAudio();
    if (!audio) return;
    const { ac, out } = audio;
    const t = ac.currentTime + 0.005;
    switch (kind) {
        case 'deal':
            // 發牌：一連串紙牌滑過桌面的「刷」聲
            for (let i = 0; i < 10; i++) noiseHit(ac, out, t + i * 0.055, 0.05, 0.16, 5200 - i * 120, 'highpass', 0.7);
            break;
        case 'select':
            tone(ac, out, 1320, t, 0.04, 'triangle', 0.08);
            break;
        case 'play':
            // 紙牌拍在桌上：短促的中高頻雜訊加一點低頻
            noiseHit(ac, out, t, 0.08, 0.5, 1700, 'bandpass', 0.9);
            noiseHit(ac, out, t, 0.05, 0.25, 4200, 'highpass', 0.7);
            tone(ac, out, 150, t, 0.08, 'sine', 0.25, 90);
            break;
        case 'bigPlay':
            // 五張的牌型：拍桌聲加上一個亮一點的和弦
            noiseHit(ac, out, t, 0.1, 0.55, 1500, 'bandpass', 0.8);
            tone(ac, out, 160, t, 0.1, 'sine', 0.3, 90);
            tone(ac, out, 659, t + 0.03, 0.25, 'triangle', 0.14);
            tone(ac, out, 988, t + 0.09, 0.3, 'triangle', 0.12);
            break;
        case 'bomb':
            // 鐵支、同花順：低頻重擊、爆裂聲、上升和弦
            tone(ac, out, 110, t, 0.5, 'sine', 0.55, 38);
            noiseHit(ac, out, t, 0.35, 0.6, 600, 'lowpass', 0.7);
            noiseHit(ac, out, t + 0.02, 0.2, 0.35, 2600, 'bandpass', 0.6);
            [392, 523, 659, 784].forEach((f, i) => tone(ac, out, f, t + 0.12 + i * 0.07, 0.45, 'sawtooth', 0.05));
            [523, 784].forEach((f, i) => tone(ac, out, f, t + 0.12 + i * 0.07, 0.5, 'triangle', 0.12));
            break;
        case 'dragon':
            tone(ac, out, 98, t, 0.7, 'sine', 0.45, 55);
            [523, 587, 659, 784, 880, 1047, 1175, 1319].forEach((f, i) => tone(ac, out, f, t + i * 0.06, 0.5, 'triangle', 0.14));
            [1568, 2093].forEach((f, i) => tone(ac, out, f, t + 0.55 + i * 0.12, 0.9, 'sine', 0.08));
            break;
        case 'pass':
            tone(ac, out, 330, t, 0.12, 'sine', 0.12);
            tone(ac, out, 262, t + 0.08, 0.16, 'sine', 0.1);
            break;
        case 'turn':
            tone(ac, out, 740, t, 0.12, 'sine', 0.12);
            tone(ac, out, 988, t + 0.09, 0.18, 'sine', 0.1);
            break;
        case 'tick':
            tone(ac, out, 1250, t, 0.035, 'square', 0.05);
            break;
        case 'lastCard':
            // 有人只剩一張：兩聲提醒
            tone(ac, out, 1047, t, 0.14, 'square', 0.07);
            tone(ac, out, 1047, t + 0.18, 0.2, 'square', 0.07);
            tone(ac, out, 1568, t + 0.18, 0.2, 'triangle', 0.06);
            break;
        case 'newTrick':
            // 清桌：一陣往上掃的風聲
            noiseHit(ac, out, t, 0.25, 0.12, 900, 'bandpass', 0.5);
            noiseHit(ac, out, t + 0.06, 0.22, 0.1, 2400, 'bandpass', 0.5);
            break;
        case 'win':
            [523, 659, 784, 1047, 1319].forEach((f, i) => tone(ac, out, f, t + i * 0.09, 0.6, 'triangle', 0.18));
            [1568, 2093].forEach((f, i) => tone(ac, out, f, t + 0.5 + i * 0.12, 0.8, 'sine', 0.08));
            break;
        case 'lose':
            tone(ac, out, 392, t, 0.3, 'triangle', 0.14);
            tone(ac, out, 330, t + 0.18, 0.45, 'triangle', 0.12);
            break;
    }
}

const SPOKEN_RANK: Record<number, string> = { 3: '三', 4: '四', 5: '五', 6: '六', 7: '七', 8: '八', 9: '九', 10: '十', 11: 'J', 12: 'Q', 13: 'K', 14: 'A', 15: '二' };

/** 報牌要唸的話，例如「一對K」「順子」「鐵支」 */
export function playVoice(cards: BigTwoCard[], handType: BigTwoHandType): string {
    const rank = cards[0] ? SPOKEN_RANK[cards[0].rank] ?? rankLabel(cards[0].rank) : '';
    switch (handType) {
        case 'single':
            return rank;
        case 'pair':
            return `一對${rank}`;
        case 'triple':
            return `三條${rank}`;
        case 'straight':
            return '順子';
        case 'full_house':
            return '葫蘆';
        case 'four_of_a_kind':
            return '鐵支';
        case 'straight_flush':
            return '同花順';
        case 'dragon':
            return '一條龍';
    }
}
