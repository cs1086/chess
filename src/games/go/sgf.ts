/*
 * SGF 棋譜（規格 §4.5）：GM[1]FF[4]SZ RU[Chinese] KM HA，讓子用 AB 放在根節點，虛手記為 B[]／W[]。
 * 貼目一律寫「目」。讓 2 子以上時 KM 寫 0.5（數子法的讓子補償 N 目由 RU[Chinese] 與 HA 表示）。
 */
import { PASS, firstColor, handicapPoints, other, sgfPoint, type Stone } from './rules';

export interface SgfInfo {
    size: number;
    handicap: number;
    /** 總貼目（rules.komiTotal） */
    komi: number;
    moves: readonly number[];
    black?: string;
    white?: string;
    /** RE 的值：B+2.5、W+R、B+T、0、Void */
    result?: string;
    /** YYYY-MM-DD */
    date?: string;
}

const escape = (s: string) => s.replace(/\\/g, '\\\\').replace(/]/g, '\\]');

/** RE 的寫法：數子結果用 scoring.resultOf().sgf；認輸 R、超時 T */
export function sgfResult(winner: Stone | null, how: 'resign' | 'timeout' | 'void'): string {
    if (how === 'void' || !winner) return 'Void';
    return `${winner === 1 ? 'B' : 'W'}+${how === 'resign' ? 'R' : 'T'}`;
}

export function toSgf(info: SgfInfo): string {
    const { size, handicap, komi } = info;
    const km = handicap >= 2 ? komi - handicap : komi;
    let root = `;GM[1]FF[4]CA[UTF-8]AP[chess:go]SZ[${size}]RU[Chinese]KM[${km}]`;
    if (handicap >= 2) root += `HA[${handicap}]AB${handicapPoints(size, handicap).map(p => `[${sgfPoint(size, p)}]`).join('')}`;
    if (info.black) root += `PB[${escape(info.black)}]`;
    if (info.white) root += `PW[${escape(info.white)}]`;
    if (info.date) root += `DT[${escape(info.date)}]`;
    if (info.result) root += `RE[${escape(info.result)}]`;
    let color = firstColor(handicap);
    let body = '';
    for (const m of info.moves) {
        body += `;${color === 1 ? 'B' : 'W'}[${m === PASS ? '' : sgfPoint(size, m)}]`;
        color = other(color);
    }
    return `(${root}${body})`;
}
