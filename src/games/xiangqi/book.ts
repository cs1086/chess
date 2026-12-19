/*
 * 小型開局庫：前兩三步從常見的開局裡隨機挑，電腦每盤的開局才會有變化。
 * 走法用 ICCS 座標（a～i 路、0～9 列，從紅方底線算起）。
 */
import { squareAt, type Move } from './board';

const toSquare = (iccs: string) => squareAt('abcdefghi'.indexOf(iccs[0]), 9 - Number(iccs[1]));
export const iccsMove = (text: string): Move => ({ from: toSquare(text.slice(0, 2)), to: toSquare(text.slice(2, 4)) });
export const toIccs = (m: Move) => {
    const name = (sq: number) => 'abcdefghi'[sq % 9] + (9 - Math.floor(sq / 9));
    return name(m.from) + name(m.to);
};

/** 前面的走法（空白分隔）→ 可選的下一步與權重 */
const BOOK: Record<string, [string, number][]> = {
    '': [['h2e2', 34], ['b2e2', 14], ['c3c4', 16], ['g0e2', 14], ['h0g2', 11], ['b0c2', 11]],
    // 中炮
    h2e2: [['h9g7', 40], ['b9c7', 28], ['h7e7', 14], ['c6c5', 10], ['b7e7', 8]],
    b2e2: [['b9c7', 40], ['h9g7', 28], ['b7e7', 14], ['g6g5', 10], ['h7e7', 8]],
    // 仙人指路
    c3c4: [['g6g5', 40], ['h9g7', 30], ['b9c7', 30]],
    g3g4: [['c6c5', 40], ['b9c7', 30], ['h9g7', 30]],
    // 飛相
    g0e2: [['h7e7', 22], ['h9g7', 34], ['b9c7', 26], ['c6c5', 18]],
    c0e2: [['b7e7', 22], ['b9c7', 34], ['h9g7', 26], ['g6g5', 18]],
    // 起馬
    h0g2: [['h9g7', 40], ['b9c7', 30], ['g6g5', 30]],
    b0c2: [['b9c7', 40], ['h9g7', 30], ['c6c5', 30]],
    'h2e2 h9g7': [['h0g2', 70], ['b0c2', 30]],
    'h2e2 b9c7': [['h0g2', 60], ['b0c2', 40]],
    'h2e2 h7e7': [['h0g2', 70], ['b0c2', 30]],
    'h2e2 b7e7': [['h0g2', 70], ['b0c2', 30]],
    'h2e2 h9g7 h0g2': [['i9h9', 55], ['b9c7', 45]],
    'h2e2 b9c7 h0g2': [['h9g7', 60], ['b7e7', 40]],
    'c3c4 g6g5': [['b0c2', 50], ['h2e2', 50]],
    'g0e2 h7e7': [['h0g2', 60], ['b0c2', 40]],
};

/** 開局庫裡有的下一步（依權重隨機）；沒有就回傳 null */
export function bookMove(played: Move[], random: () => number): Move | null {
    const key = played.map(toIccs).join(' ');
    const choices = BOOK[key];
    if (!choices) return null;
    const total = choices.reduce((sum, [, w]) => sum + w, 0);
    let roll = random() * total;
    for (const [text, w] of choices) {
        roll -= w;
        if (roll <= 0) return iccsMove(text);
    }
    return iccsMove(choices[0][0]);
}
