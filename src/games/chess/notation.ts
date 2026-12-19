/*
 * 西洋棋記譜與介面用語。
 * 內部、PGN 與英文模式一律用 PGN 的 SAN 寫法（O-O、e8=Q、+、#，吃過路兵不加 e.p.）；
 * 介面可以切換成圖形記譜（♘f3）或中文字（馬f3、e8=后）。網路協定用 UCI 長代數（e2e4、e7e8q）。
 */
import {
    BISHOP, EMPTY, KING, KNIGHT, PAWN, QUEEN, ROOK, applyMove, capturedPiece, colorOf, fileOf, hasLegalMove, inCheck, isCastling,
    isEnPassant, legalMoves, parseSquare, rankOf, squareName, typeOf, type ChessEndReason, type Move, type Position
} from './board';

/** 全名（教學、提示、無障礙朗讀）：國王、皇后、城堡、主教、騎士、兵 */
export const PIECE_NAMES = ['', '兵', '騎士', '主教', '城堡', '皇后', '國王'];
/** 單字（棋譜與空間有限的介面）：王、后、車、象、馬、兵 */
export const PIECE_CHARS = ['', '兵', '馬', '象', '車', '后', '王'];
export const SIDE_NAMES = ['白方', '黑方'];

/** 介面用語（規格 §1.4 術語表；座標一律用直線／橫線，不單用「行」「列」） */
export const TERMS = {
    check: '將軍',
    respondCheck: '應將',
    checkmate: '將死',
    stalemate: '逼和',
    castling: '入堡',
    castleShort: '短易位',
    castleLong: '長易位',
    enPassant: '吃過路兵',
    promotion: '升變',
    underpromotion: '低升變',
    draw: '和棋',
    deadPosition: '死局',
    insufficient: '子力不足',
    threefold: '三次重複局面',
    fiftyMove: '五十步規則',
    agreement: '雙方同意和棋',
    drawOffer: '提和',
    resign: '認輸',
    timeout: '超時',
    clock: '棋鐘',
    baseTime: '基本時間',
    increment: '每步加秒',
    takeback: '悔棋',
    premove: '預走',
    abort: '中止',
    abandon: '棄賽',
    pin: '牽制',
    doubleCheck: '雙將',
    file: '直線',
    rank: '橫線',
    diagonal: '斜線',
} as const;

const SAN_LETTER = ['', '', 'N', 'B', 'R', 'Q', 'K'];
const LETTER_TYPE: Record<string, number> = { N: KNIGHT, B: BISHOP, R: ROOK, Q: QUEEN, K: KING };
const UCI_PROMO = ['', '', 'n', 'b', 'r', 'q'];
const FILES = 'abcdefgh';

/** 消歧義（只看合法走法）：先試出發直線，再試出發橫線，都不行就寫完整出發格 */
function disambiguation(p: Position, m: Move, legal: Move[]): string {
    const type = typeOf(p.board[m.from]);
    const others = legal.filter(x => x.to === m.to && x.from !== m.from && typeOf(p.board[x.from]) === type);
    if (others.length === 0) return '';
    if (!others.some(x => fileOf(x.from) === fileOf(m.from))) return FILES[fileOf(m.from)];
    if (!others.some(x => rankOf(x.from) === rankOf(m.from))) return String(rankOf(m.from) + 1);
    return squareName(m.from);
}

/** 英文 SAN（PGN 寫法）。m 必須是合法走法 */
export function toSan(p: Position, m: Move, legal: Move[] = legalMoves(p)): string {
    const type = typeOf(p.board[m.from]);
    let san: string;
    if (isCastling(p, m)) san = m.to > m.from ? 'O-O' : 'O-O-O';
    else {
        const capture = capturedPiece(p, m) !== EMPTY;
        if (type === PAWN) {
            san = (capture ? `${FILES[fileOf(m.from)]}x` : '') + squareName(m.to);
            if (m.promo) san += `=${SAN_LETTER[m.promo]}`;
        } else {
            san = SAN_LETTER[type] + disambiguation(p, m, legal) + (capture ? 'x' : '') + squareName(m.to);
        }
    }
    const next = applyMove(p, m);
    if (inCheck(next)) san += hasLegalMove(next) ? '+' : '#';
    return san;
}

const CHAR_LETTER: Record<string, string> = { 王: 'K', 后: 'Q', 車: 'R', 象: 'B', 馬: 'N' };

/**
 * 讀 SAN（也接受 0-0、e8Q、e8=q、多寫的消歧義、結尾的 +#!? 與 e.p.、中文棋子字）。
 * 找不到或有兩種以上解讀時回傳 null。
 */
export function parseSan(p: Position, text: string): Move | null {
    const s = text
        .trim()
        .replace(/[+#!?]+$/, '')
        .replace(/\s*e\.?p\.?$/i, '')
        .replace(/[+#!?]+$/, '')
        .replace(/[王后車象馬]/g, ch => CHAR_LETTER[ch]);
    const legal = legalMoves(p);
    if (/^(O-O|0-0)$/.test(s)) return legal.find(m => isCastling(p, m) && m.to > m.from) ?? null;
    if (/^(O-O-O|0-0-0)$/.test(s)) return legal.find(m => isCastling(p, m) && m.to < m.from) ?? null;
    const match = /^([NBRQK])?([a-h])?([1-8])?[x:]?([a-h][1-8])(?:=?([NBRQnbrq]))?$/.exec(s);
    if (!match) return null;
    const [, letter, file, rank, target, promoLetter] = match;
    const type = letter ? LETTER_TYPE[letter] : PAWN;
    const to = parseSquare(target);
    const promo = promoLetter ? LETTER_TYPE[promoLetter.toUpperCase()] : 0;
    const found = legal.filter(
        m =>
            m.to === to &&
            typeOf(p.board[m.from]) === type &&
            (!file || fileOf(m.from) === file.charCodeAt(0) - 97) &&
            (!rank || rankOf(m.from) === Number(rank) - 1) &&
            (m.promo ?? 0) === promo
    );
    return found.length === 1 ? found[0] : null;
}

/** UCI 長代數：e2e4、e7e8q；入堡寫國王的移動 e1g1 */
export const toUci = (m: Move) => squareName(m.from) + squareName(m.to) + (m.promo ? UCI_PROMO[m.promo] : '');

/** 讀 UCI 寫法（只檢查格式，合不合法另外判斷） */
export function parseUci(text: string): Move | null {
    const match = /^([a-h][1-8])([a-h][1-8])([nbrq])?$/.exec(text.trim().toLowerCase());
    if (!match) return null;
    const from = parseSquare(match[1]);
    const to = parseSquare(match[2]);
    return match[3] ? { from, to, promo: UCI_PROMO.indexOf(match[3]) } : { from, to };
}

/** 中文字記譜：K Q R B N 換成 王 后 車 象 馬（入堡仍寫 O-O） */
export const sanToChinese = (san: string) => san.replace(/[KQRBN]/g, ch => PIECE_CHARS[LETTER_TYPE[ch]]);

const FIGURINES = [
    ['', '', '♘', '♗', '♖', '♕', '♔'],
    ['', '', '♞', '♝', '♜', '♛', '♚'],
];
/** 圖形記譜（FAN）：棋子字母換成該方的棋子圖示，兵不加圖示 */
export const sanToFigurine = (san: string, color: number) => san.replace(/[KQRBN]/g, ch => FIGURINES[color][LETTER_TYPE[ch]]);

export type NotationStyle = 'figurine' | 'chinese' | 'san';

/** 棋譜面板的三種顯示（預設圖形）；color 是走這一步的一方 */
export function formatSan(san: string, color: number, style: NotationStyle = 'figurine'): string {
    if (style === 'chinese') return sanToChinese(san);
    if (style === 'figurine') return sanToFigurine(san, color);
    return san;
}

/**
 * 事件提示與無障礙朗讀的白話句子（規格 §6.4），例如「白方 騎士 g1 → f3」「黑方 主教 吃 c4 的騎士」
 * 「白方 短易位（王車易位）」「白方 兵 吃過路兵 e5 → d6」「黑方 兵 升變為皇后（e1）」。m 必須是合法走法。
 */
export function describeMove(p: Position, m: Move): string {
    const code = p.board[m.from];
    const type = typeOf(code);
    const side = SIDE_NAMES[colorOf(code)];
    const from = squareName(m.from);
    const to = squareName(m.to);
    if (isCastling(p, m)) return `${side} ${m.to > m.from ? '短易位' : '長易位'}（王車易位）`;
    if (isEnPassant(p, m)) return `${side} 兵 吃過路兵 ${from} → ${to}`;
    const captured = capturedPiece(p, m);
    if (m.promo) {
        if (captured) return `${side} 兵 吃 ${to} 的${PIECE_NAMES[typeOf(captured)]}，升變為${PIECE_NAMES[m.promo]}`;
        return `${side} 兵 升變為${PIECE_NAMES[m.promo]}（${to}）`;
    }
    if (captured) return `${side} ${PIECE_NAMES[type]} 吃 ${to} 的${PIECE_NAMES[typeOf(captured)]}`;
    return `${side} ${PIECE_NAMES[type]} ${from} → ${to}`;
}

/** 語音報棋：箭頭念成「到」，將軍、將死接在後面 */
export function spokenMove(p: Position, m: Move): string {
    const next = applyMove(p, m);
    const suffix = inCheck(next) ? (hasLegalMove(next) ? '，將軍' : '，將死') : '';
    return describeMove(p, m).replace(' → ', ' 到 ') + suffix;
}

/** 對局結果的原因代碼（規格 §3.12） */
export type ChessResultCode =
    | ChessEndReason
    | 'resign'
    | 'resign_draw'
    | 'timeout'
    | 'timeout_draw'
    | 'abandon'
    | 'abandon_draw'
    | 'agreement'
    | 'aborted';

/**
 * 結果的介面文字（規格 §3.12），例如「將死，白方勝」「黑方認輸，白方勝」「白方超時，但黑方子力不足，和棋」。
 * side：將死時是勝方；認輸、超時、棄賽（含判和的情況）是認輸／超時／斷線的那一方；和棋不用傳。
 */
export function resultText(code: ChessResultCode, side = 0): string {
    const me = SIDE_NAMES[side];
    const other = SIDE_NAMES[side ^ 1];
    switch (code) {
        case 'checkmate':
            return `將死，${me}勝`;
        case 'resign':
            return `${me}認輸，${other}勝`;
        case 'resign_draw':
            return `${me}認輸，但${other}無法將死，和棋`;
        case 'timeout':
            return `${me}超時，${other}勝`;
        case 'timeout_draw':
            return `${me}超時，但${other}子力不足，和棋`;
        case 'abandon':
            return `${me}棄賽（斷線），${other}勝`;
        case 'abandon_draw':
            return `${me}斷線，但${other}子力不足，和棋`;
        case 'stalemate':
            return '逼和';
        case 'insufficient':
            return '子力不足，和棋';
        case 'agreement':
            return '雙方同意和棋';
        case 'threefold':
            return '三次重複局面，和棋';
        case 'fifty':
            return '五十步規則，和棋';
        case 'fivefold':
            return '五次重複局面，和棋';
        case 'seventyfive':
            return '七十五步規則，和棋';
        case 'aborted':
            return '本局已中止';
    }
}

/** 對局結束時的事件提示（規格 §6.4 的白話模板）；side 的意思和 resultText 相同 */
export function endAnnouncement(code: ChessResultCode, side = 0): string {
    const me = SIDE_NAMES[side];
    const other = SIDE_NAMES[side ^ 1];
    switch (code) {
        case 'checkmate':
            return `將死！${me}勝`;
        case 'stalemate':
            return '逼和，和棋';
        case 'insufficient':
            return '雙方子力不足，和棋';
        case 'threefold':
            return '同一局面第三次出現，和棋';
        case 'fifty':
            return '雙方各 50 步沒有動兵或吃子，和棋';
        case 'fivefold':
            return '同一局面第五次出現，和棋';
        case 'seventyfive':
            return '雙方各 75 步沒有動兵或吃子，和棋';
        case 'timeout_draw':
            return `${me}超時，但${other}子力不足以將死，和棋`;
        case 'aborted':
            return '本局已中止，不計勝負';
        default:
            return resultText(code, side);
    }
}

/** PGN 的 Result 與 Termination 標籤（規格 §3.12）；winner 是勝方，和棋或中止傳 null */
export function pgnResult(code: ChessResultCode, winner: number | null): { result: string; termination: string } {
    const result = code === 'aborted' ? '*' : winner === null ? '1/2-1/2' : winner === 0 ? '1-0' : '0-1';
    const termination = code.startsWith('timeout') ? 'time forfeit' : code.startsWith('abandon') ? 'abandoned' : code === 'aborted' ? 'unterminated' : 'normal';
    return { result, termination };
}
