/*
 * 電腦想一步：算出每個候選的分數，再依程度加一點隨機（入門程度偶爾會挑到不是最好的棋）。
 * Web Worker 和 Node 測試都呼叫這裡。輸入只有公開資訊（AiView），沒有暗子的身分。
 */
import { DC_LEVELS, scoreCandidates, type AiView } from './ai';
import type { Action } from './board';

export function think(view: AiView, levelNo: number, random: () => number = Math.random, now: () => number = Date.now): Action | null {
    const hiddenSquares: number[] = [];
    for (let sq = 0; sq < view.board.length; sq++) if (view.board[sq] === '?') hiddenSquares.push(sq);
    // 第一手還沒有顏色：隨便翻一顆
    if (view.color < 0) {
        if (!hiddenSquares.length) return null;
        const sq = hiddenSquares[Math.floor(random() * hiddenSquares.length)];
        return { from: sq, to: sq };
    }
    const level = DC_LEVELS[levelNo] ?? DC_LEVELS[2];
    const candidates = scoreCandidates(view, level, now);
    if (!candidates.length) return null;
    const noisy = candidates
        .map(c => ({ c, v: c.score + (random() * 2 - 1) * level.noise }))
        .sort((a, b) => b.v - a.v);
    let pick = noisy[0].c;
    if (level.sloppy > 0 && random() < level.sloppy) {
        const top = noisy.slice(0, Math.min(4, noisy.length));
        pick = top[Math.floor(random() * top.length)].c;
    }
    return { from: pick.from, to: pick.to };
}
