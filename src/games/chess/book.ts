/*
 * 自行整理的小型開局庫：常見開局的主線各 10～16 個半步（標準開局理論，英文 SAN）。
 * 第一次查詢時從初始局面逐步走一遍，用重複局面鍵建表，所以不同走法順序轉換到同一局面也查得到。
 * 同一局面有好幾條路線經過時權重相加，依權重隨機選，讓電腦每盤的開局有變化。
 */
import { START_FEN, applyMove, parseFen, repetitionKey, sameMove, type Move, type Position } from './board';
import { parseSan } from './notation';

/** [路線, 權重] */
export const BOOK_LINES: [string, number][] = [
    // 義大利開局
    ['e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O', 6],
    ['e4 e5 Nf3 Nc6 Bc4 Bc5 O-O Nf6 d3 d6 c3 O-O', 3],
    ['e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Be7 O-O O-O Re1 d6', 4],
    // 西班牙開局
    ['e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O', 7],
    ['e4 e5 Nf3 Nc6 Bb5 Nf6 O-O Nxe4 d4 Nd6 Bxc6 dxc6 dxe5 Nf5', 3],
    ['e4 e5 Nf3 Nc6 Bb5 a6 Bxc6 dxc6 O-O f6 d4 exd4 Nxd4 c5', 1],
    // 蘇格蘭、俄羅斯（彼得羅夫）、四騎士、菲利多爾、維也納
    ['e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6 Nxc6 bxc6 e5 Qe7 Qe2 Nd5', 3],
    ['e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4 d4 d5 Bd3 Nc6 O-O Be7', 2],
    ['e4 e5 Nf3 Nc6 Nc3 Nf6 Bb5 Bb4 O-O O-O d3 d6', 2],
    ['e4 e5 Nf3 d6 d4 Nf6 Nc3 Nbd7 Bc4 Be7 O-O O-O', 1],
    ['e4 e5 Nc3 Nf6 f4 d5 fxe5 Nxe4 Nf3 Be7', 1],
    // 西西里防禦
    ['e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5 Nb3 Be6 f3 Be7', 5],
    ['e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be2 e5 Nb3 Be7 O-O O-O', 2],
    ['e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be3 Bg7 f3 O-O Qd2 Nc6', 3],
    ['e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 e5 Ndb5 d6 Bg5 a6 Na3 b5', 3],
    ['e4 c5 Nf3 e6 d4 cxd4 Nxd4 Nc6 Nc3 Qc7 Be2 a6 O-O Nf6', 2],
    ['e4 c5 Nf3 e6 d4 cxd4 Nxd4 a6 Bd3 Nf6 O-O Qc7', 1],
    ['e4 c5 c3 Nf6 e5 Nd5 d4 cxd4 Nf3 Nc6 cxd4 d6', 2],
    ['e4 c5 Nf3 Nc6 Bb5 g6 O-O Bg7 Re1 Nf6 c3 O-O', 2],
    ['e4 c5 Nf3 d6 Bb5+ Bd7 Bxd7+ Qxd7 O-O Nc6 c3 Nf6', 1],
    // 法蘭西防禦
    ['e4 e6 d4 d5 Nc3 Bb4 e5 c5 a3 Bxc3+ bxc3 Ne7', 2],
    ['e4 e6 d4 d5 Nc3 Nf6 Bg5 Be7 e5 Nfd7 Bxe7 Qxe7 f4 O-O', 2],
    ['e4 e6 d4 d5 Nd2 c5 exd5 Qxd5 Ngf3 cxd4 Bc4 Qd6 O-O Nf6', 2],
    ['e4 e6 d4 d5 e5 c5 c3 Nc6 Nf3 Qb6 a3 c4', 2],
    // 卡羅-卡恩防禦
    ['e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7 h5 Bh7', 3],
    ['e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2 c5 Be3 Nd7', 2],
    ['e4 c6 d4 d5 exd5 cxd5 Bd3 Nc6 c3 Nf6 Bf4 Bg4', 1],
    // 斯堪地那維亞、皮爾茨、阿廖欣
    ['e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6 Nf3 c6 Bc4 Bf5', 2],
    ['e4 d6 d4 Nf6 Nc3 g6 Nf3 Bg7 Be2 O-O O-O c6', 1],
    ['e4 Nf6 e5 Nd5 d4 d6 Nf3 Bg4 Be2 e6 O-O Be7', 1],
    // 后翼棄兵、斯拉夫、倫敦系統
    ['d4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 h6 Bh4 b6', 5],
    ['d4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 Be7 e3 c6 Bd3 O-O', 2],
    ['d4 d5 c4 dxc4 Nf3 Nf6 e3 e6 Bxc4 c5 O-O a6', 3],
    ['d4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5 e3 e6 Bxc4 Bb4 O-O O-O', 4],
    ['d4 d5 c4 c6 Nf3 Nf6 Nc3 e6 e3 Nbd7 Bd3 dxc4 Bxc4 b5', 3],
    ['d4 d5 Nf3 Nf6 Bf4 e6 e3 c5 c3 Nc6 Nbd2 Bd6', 3],
    ['d4 Nf6 Nf3 g6 Bf4 Bg7 e3 O-O Be2 d6 h3 c5', 1],
    // 印度防禦系列（古印度、尼姆佐印度、新印度、格林菲爾德、卡塔蘭、別諾尼）與荷蘭防禦
    ['d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 O-O Nc6 d5 Ne7', 5],
    ['d4 Nf6 c4 e6 Nc3 Bb4 e3 O-O Bd3 d5 Nf3 c5 O-O Nc6', 4],
    ['d4 Nf6 c4 e6 Nc3 Bb4 Qc2 O-O a3 Bxc3+ Qxc3 d5', 3],
    ['d4 Nf6 c4 e6 Nf3 b6 g3 Bb7 Bg2 Be7 O-O O-O Nc3 Ne4', 3],
    ['d4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4 Nxc3 bxc3 Bg7 Nf3 c5', 3],
    ['d4 Nf6 c4 e6 g3 d5 Bg2 Be7 Nf3 O-O O-O dxc4 Qc2 a6', 3],
    ['d4 Nf6 c4 c5 d5 e6 Nc3 exd5 cxd5 d6 e4 g6 Nf3 Bg7', 1],
    ['d4 f5 g3 Nf6 Bg2 e6 Nf3 Be7 O-O O-O c4 d6', 1],
    // 英國式開局、列蒂開局
    ['c4 e5 Nc3 Nf6 Nf3 Nc6 g3 d5 cxd5 Nxd5 Bg2 Nb6 O-O Be7', 3],
    ['c4 c5 Nc3 Nc6 g3 g6 Bg2 Bg7 Nf3 e6 O-O Nge7', 2],
    ['c4 Nf6 Nc3 e6 Nf3 d5 d4 Be7 Bg5 O-O e3 h6', 2],
    ['Nf3 d5 g3 Nf6 Bg2 e6 O-O Be7 d3 O-O Nbd2 c5', 2],
    ['Nf3 Nf6 c4 g6 Nc3 Bg7 e4 d6 d4 O-O Be2 e5', 2],
    ['Nf3 d5 g3 c5 Bg2 Nc6 O-O e6 d3 Nf6 Nbd2 Be7', 1],
];

export interface BookChoice {
    move: Move;
    weight: number;
}

let book: Map<string, BookChoice[]> | null = null;

function buildBook(): Map<string, BookChoice[]> {
    const map = new Map<string, BookChoice[]>();
    for (const [line, weight] of BOOK_LINES) {
        let p = parseFen(START_FEN);
        for (const san of line.split(' ')) {
            const m = parseSan(p, san);
            if (!m) throw new Error(`開局庫的走法看不懂：${line}（${san}）`);
            const key = repetitionKey(p);
            const list = map.get(key) ?? [];
            const same = list.find(c => sameMove(c.move, m));
            if (same) same.weight += weight;
            else list.push({ move: m, weight });
            map.set(key, list);
            p = applyMove(p, m);
        }
    }
    return map;
}

/** 這個局面在開局庫裡的候選著法與權重 */
export function bookChoices(p: Position): BookChoice[] {
    book ??= buildBook();
    return book.get(repetitionKey(p)) ?? [];
}

/** 開局庫裡的下一步（依權重隨機）；查不到回傳 null */
export function bookMove(p: Position, random: () => number): Move | null {
    const choices = bookChoices(p);
    if (choices.length === 0) return null;
    const total = choices.reduce((sum, c) => sum + c.weight, 0);
    let roll = random() * total;
    for (const c of choices) {
        roll -= c.weight;
        if (roll < 0) return c.move;
    }
    return choices[0].move;
}
