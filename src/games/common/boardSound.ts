/*
 * 棋類共用的音效：即時合成（不需要音檔）。開關和麻將、大老二共用（gameAudio）。
 */
import { getAudio, noiseHit, tone } from '../../utils/gameAudio';

export type BoardSound =
    | 'select' // 拿起棋子
    | 'move' // 木頭棋子落在棋盤上
    | 'capture' // 吃子
    | 'place' // 下棋石（圍棋、五子棋）
    | 'flip' // 翻開暗棋
    | 'check' // 將軍
    | 'turn' // 輪到你
    | 'illegal' // 不能這樣走
    | 'offer' // 對方提議（和棋、悔棋）
    | 'tick' // 時間快到了
    | 'start' // 開局
    | 'win'
    | 'lose'
    | 'draw';

export function playBoardSound(kind: BoardSound) {
    const a = getAudio();
    if (!a) return;
    const { ac, out } = a;
    const t = ac.currentTime + 0.01;
    switch (kind) {
        case 'select':
            noiseHit(ac, out, t, 0.035, 0.22, 2600, 'bandpass', 3);
            tone(ac, out, 1250, t, 0.05, 'sine', 0.05);
            break;
        case 'move':
            noiseHit(ac, out, t, 0.07, 0.85, 1500, 'bandpass', 2.2);
            tone(ac, out, 240, t, 0.1, 'triangle', 0.32, 170);
            break;
        case 'capture':
            noiseHit(ac, out, t, 0.08, 1.0, 1900, 'bandpass', 2);
            tone(ac, out, 200, t, 0.16, 'triangle', 0.42, 120);
            noiseHit(ac, out, t + 0.055, 0.11, 0.55, 950, 'bandpass', 1.6);
            break;
        case 'place':
            noiseHit(ac, out, t, 0.045, 0.95, 3200, 'bandpass', 4);
            tone(ac, out, 1150, t, 0.06, 'sine', 0.12, 880);
            break;
        case 'flip':
            // 棋子在桌面上翻面：輕輕一擦，再落下
            noiseHit(ac, out, t, 0.07, 0.3, 4600, 'highpass', 0.8);
            noiseHit(ac, out, t + 0.09, 0.06, 0.75, 1700, 'bandpass', 2.4);
            tone(ac, out, 330, t + 0.09, 0.1, 'triangle', 0.26, 240);
            break;
        case 'check':
            tone(ac, out, 220, t, 0.7, 'sine', 0.22, 200);
            tone(ac, out, 660, t, 0.12, 'square', 0.07);
            tone(ac, out, 880, t + 0.13, 0.2, 'square', 0.07);
            break;
        case 'turn':
            tone(ac, out, 1046, t, 0.14, 'sine', 0.1);
            tone(ac, out, 1568, t + 0.07, 0.16, 'sine', 0.06);
            break;
        case 'illegal':
            tone(ac, out, 150, t, 0.13, 'sawtooth', 0.06, 120);
            break;
        case 'offer':
            tone(ac, out, 988, t, 0.16, 'sine', 0.12);
            tone(ac, out, 1318, t + 0.12, 0.22, 'sine', 0.1);
            break;
        case 'tick':
            tone(ac, out, 1700, t, 0.03, 'square', 0.04);
            break;
        case 'start':
            tone(ac, out, 196, t, 1.3, 'sine', 0.28, 190);
            tone(ac, out, 392, t, 0.9, 'sine', 0.08);
            noiseHit(ac, out, t, 0.25, 0.12, 5000, 'highpass', 0.7);
            break;
        case 'win':
            [523, 659, 784, 1046].forEach((f, i) => tone(ac, out, f, t + i * 0.09, 0.32, 'triangle', 0.16));
            tone(ac, out, 1568, t + 0.4, 0.5, 'sine', 0.08);
            break;
        case 'lose':
            [392, 311, 262].forEach((f, i) => tone(ac, out, f, t + i * 0.18, 0.45, 'sine', 0.14));
            break;
        case 'draw':
            tone(ac, out, 523, t, 0.35, 'sine', 0.12);
            tone(ac, out, 523, t + 0.22, 0.4, 'sine', 0.1);
            break;
    }
}
