/*
 * 象棋中文記譜：「炮二平五」「馬８進７」。
 * 紅方路數用國字、由紅方右手邊數起；黑方用全形數字、由黑方右手邊數起。
 * 直走的棋（俥炮帥兵）進退寫步數，斜走的棋（傌相仕）進退寫到達的路數；橫走一律寫到達的路數。
 * 同一路上有兩顆同樣的棋：用前、後區分；兵卒三顆以上用前、中、後或一、二、三…。
 */
import { BISHOP, ADVISOR, KNIGHT, PAWN, RED, colorOf, fileOf, rankOf, squareAt, typeOf, type Move, type Position } from './board';

export const RED_NAMES = ['', '帥', '仕', '相', '傌', '俥', '炮', '兵'];
/** 黑方的炮寫「包」（中華民國象棋規則的寫法） */
export const BLACK_NAMES = ['', '將', '士', '象', '馬', '車', '包', '卒'];
const RED_NUM = '一二三四五六七八九';
const BLACK_NUM = '１２３４５６７８９';

export const pieceName = (code: number) => (colorOf(code) === RED ? RED_NAMES : BLACK_NAMES)[typeOf(code)];

/** 某一方看到的路數（1～9，從自己的右手邊數起） */
export const fileNumber = (color: number, file: number) => (color === RED ? 9 - file : file + 1);
const numeral = (color: number, n: number) => (color === RED ? RED_NUM : BLACK_NUM)[n - 1] ?? String(n);

/** 同一路上同樣的棋子，從最前面（最靠近對方）排到最後面 */
function sameOnFile(p: Position, color: number, code: number, file: number): number[] {
    const out: number[] = [];
    for (let r = 0; r < 10; r++) if (p.board[squareAt(file, r)] === code) out.push(squareAt(file, r));
    return color === RED ? out : out.reverse();
}

/** 兵卒有兩顆以上在同一路的路數 */
function pawnStackFiles(p: Position, code: number): number[] {
    const files: number[] = [];
    for (let f = 0; f < 9; f++) {
        let n = 0;
        for (let r = 0; r < 10; r++) if (p.board[squareAt(f, r)] === code) n++;
        if (n >= 2) files.push(f);
    }
    return files;
}

export function notate(p: Position, m: Move): string {
    const code = p.board[m.from];
    if (!code) return '';
    const color = colorOf(code);
    const type = typeOf(code);
    const name = pieceName(code);
    const f0 = fileOf(m.from);
    const r0 = rankOf(m.from);
    const f1 = fileOf(m.to);
    const r1 = rankOf(m.to);

    let head: string;
    const stack = sameOnFile(p, color, code, f0);
    if (stack.length >= 2) {
        const idx = stack.indexOf(m.from);
        let label: string;
        if (stack.length === 2) label = idx === 0 ? '前' : '後';
        else if (stack.length === 3) label = ['前', '中', '後'][idx];
        else label = idx === 0 ? '前' : idx === stack.length - 1 ? '後' : RED_NUM[idx];
        // 兵卒在兩路以上都疊著時，用路數代替兵種名稱（例如「前三進一」）
        if (type === PAWN && pawnStackFiles(p, code).length >= 2) head = label + numeral(color, fileNumber(color, f0));
        else head = label + name;
    } else {
        head = name + numeral(color, fileNumber(color, f0));
    }

    if (r0 === r1) return `${head}平${numeral(color, fileNumber(color, f1))}`;
    const forward = color === RED ? r1 < r0 : r1 > r0;
    const diagonal = type === KNIGHT || type === BISHOP || type === ADVISOR;
    const n = diagonal ? fileNumber(color, f1) : Math.abs(r1 - r0);
    return `${head}${forward ? '進' : '退'}${numeral(color, n)}`;
}

/** 用來念的文字（語音報棋）：全形數字換成國字，語音才念得順 */
export function spokenNotation(text: string): string {
    return text.replace(/[１-９]/g, ch => RED_NUM[ch.charCodeAt(0) - 0xff11]);
}
