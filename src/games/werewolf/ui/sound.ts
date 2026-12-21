import { getAudio, tone } from '../../../utils/gameAudio';

/** 狼人殺的提示音：天黑、天亮、輪到自己、有人出局（音效開關和其他牌桌共用） */
export type WwSound = 'night' | 'day' | 'turn' | 'death' | 'vote';

export function playWwSound(kind: WwSound) {
    const audio = getAudio();
    if (!audio) return;
    const { ac, out } = audio;
    const t = ac.currentTime + 0.02;
    switch (kind) {
        case 'night':
            tone(ac, out, 392, t, 0.9, 'sine', 0.22, 196);
            tone(ac, out, 294, t + 0.25, 1.1, 'sine', 0.16, 147);
            break;
        case 'day':
            tone(ac, out, 523, t, 0.35, 'triangle', 0.2);
            tone(ac, out, 659, t + 0.16, 0.35, 'triangle', 0.2);
            tone(ac, out, 784, t + 0.32, 0.6, 'triangle', 0.22);
            break;
        case 'turn':
            tone(ac, out, 880, t, 0.18, 'sine', 0.25);
            tone(ac, out, 1175, t + 0.14, 0.3, 'sine', 0.22);
            break;
        case 'death':
            tone(ac, out, 160, t, 0.7, 'sawtooth', 0.12, 70);
            break;
        case 'vote':
            tone(ac, out, 620, t, 0.14, 'square', 0.08);
            break;
    }
}
