/*
 * 電腦想一步：先查開局庫，再用搜尋。Web Worker 和 Node 測試都呼叫這裡。
 * 循環規則不准走的著法一定不走；會讓自己變成長將、長捉的一方的著法，有別的棋可走時也不走。
 */
import { applyMove, inCheck, legalMoves, parseFen, sameMove, toFen, type Move } from './board';
import { XQ_LEVELS, hashOf, searchBest } from './ai';
import { bookMove } from './book';
import { bannedMoves, repetitionContext, wouldViolate } from './repetition';

export function think(start: string, moves: [number, number][], level: number, random: () => number = Math.random): Move | null {
    let p = parseFen(start);
    const history = [{ lo: hashOf(p.board, p.side)[0], check: inCheck(p.board, p.side) }];
    const played: Move[] = [];
    for (const [from, to] of moves) {
        p = applyMove(p, { from, to });
        played.push({ from, to });
        history.push({ lo: hashOf(p.board, p.side)[0], check: inCheck(p.board, p.side) });
    }
    const legal = legalMoves(p);
    if (legal.length === 0) return null;
    const ctx = repetitionContext(start, moves.map(([f, t]) => ({ f, t })));
    const banned = bannedMoves(ctx, legal);
    const allowed = legal.filter(m => !banned.has(m.from * 90 + m.to));
    if (allowed.length === 0) return null; // 不會發生：這種局面在對手走完時就已經判負
    if (level >= 2) {
        const book = bookMove(played, random);
        if (book && allowed.some(m => sameMove(m, book))) return book;
    }
    const safe = allowed.filter(m => !wouldViolate(ctx, m));
    const options = XQ_LEVELS[level] ?? XQ_LEVELS[2];
    return searchBest(toFen(p), { ...options, history, random, only: safe.length ? safe : allowed }).move;
}
