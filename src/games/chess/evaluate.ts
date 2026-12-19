/*
 * 西洋棋電腦的局面評估（單位約是兵 = 100）。
 * 子力＋位置分（中局、殘局兩套，依剩餘子力漸變），加上兵形（孤兵、疊兵、通路兵）、機動性、
 * 國王安全（兵盾、王區受攻擊）、主教對、城堡開放線，殘局時把落單的國王逼到邊角（mop-up），
 * 子力不足以取勝時把分數往和棋縮。
 */
import {
    BISHOP, BLACK, KING, KNIGHT, KNIGHT_STEPS, PAWN, PAWN_ATTACKS, QUEEN, RAYS, ROOK, WHITE, fileOf, isLightSquare, pieceCode, rankOf,
    type Position
} from './board';

/** 子力（中局、殘局） */
export const MG_VALUE = [0, 100, 320, 335, 480, 960, 0];
export const EG_VALUE = [0, 120, 300, 320, 520, 950, 0];
/** 判斷中局、殘局的子力權重（滿分 24） */
const PHASE_WEIGHT = [0, 0, 1, 1, 2, 4, 0];
const MAX_PHASE = 24;

// ---------- 位置分（白方視角；表格第一列是第 8 橫線，和棋盤圖一樣） ----------

const PST_MG: number[][] = [];
const PST_EG: number[][] = [];
PST_MG[PAWN] = [
    0, 0, 0, 0, 0, 0, 0, 0,
    50, 50, 50, 55, 55, 50, 50, 50,
    15, 18, 22, 30, 30, 22, 18, 15,
    4, 6, 10, 22, 22, 10, 6, 4,
    0, 0, 6, 18, 18, 4, 0, 0,
    2, 2, 2, 6, 6, -4, 2, 2,
    0, 2, 2, -12, -12, 6, 6, 2,
    0, 0, 0, 0, 0, 0, 0, 0,
];
PST_EG[PAWN] = [
    0, 0, 0, 0, 0, 0, 0, 0,
    30, 30, 30, 30, 30, 30, 30, 30,
    20, 20, 20, 20, 20, 20, 20, 20,
    12, 12, 12, 12, 12, 12, 12, 12,
    6, 6, 6, 6, 6, 6, 6, 6,
    2, 2, 2, 2, 2, 2, 2, 2,
    0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0,
];
PST_MG[KNIGHT] = [
    -50, -30, -20, -20, -20, -20, -30, -50,
    -30, -15, 0, 5, 5, 0, -15, -30,
    -20, 5, 15, 20, 20, 15, 5, -20,
    -15, 8, 18, 24, 24, 18, 8, -15,
    -15, 2, 15, 20, 20, 15, 2, -15,
    -20, 2, 12, 10, 10, 12, 2, -20,
    -30, -15, 0, 5, 5, 0, -15, -30,
    -50, -30, -20, -20, -20, -20, -30, -50,
];
PST_EG[KNIGHT] = [
    -40, -25, -20, -15, -15, -20, -25, -40,
    -25, -10, 0, 5, 5, 0, -10, -25,
    -20, 0, 10, 15, 15, 10, 0, -20,
    -15, 5, 15, 20, 20, 15, 5, -15,
    -15, 5, 15, 20, 20, 15, 5, -15,
    -20, 0, 10, 15, 15, 10, 0, -20,
    -25, -10, 0, 5, 5, 0, -10, -25,
    -40, -25, -20, -15, -15, -20, -25, -40,
];
PST_MG[BISHOP] = [
    -15, -10, -10, -10, -10, -10, -10, -15,
    -10, 0, 0, 0, 0, 0, 0, -10,
    -10, 0, 5, 10, 10, 5, 0, -10,
    -10, 5, 5, 10, 10, 5, 5, -10,
    -10, 0, 10, 10, 10, 10, 0, -10,
    -10, 10, 10, 10, 10, 10, 10, -10,
    -10, 8, 0, 5, 5, 0, 8, -10,
    -15, -10, -12, -10, -10, -12, -10, -15,
];
PST_EG[BISHOP] = [
    -15, -10, -8, -5, -5, -8, -10, -15,
    -10, -3, 0, 2, 2, 0, -3, -10,
    -8, 0, 5, 6, 6, 5, 0, -8,
    -5, 2, 6, 10, 10, 6, 2, -5,
    -5, 2, 6, 10, 10, 6, 2, -5,
    -8, 0, 5, 6, 6, 5, 0, -8,
    -10, -3, 0, 2, 2, 0, -3, -10,
    -15, -10, -8, -5, -5, -8, -10, -15,
];
PST_MG[ROOK] = [
    5, 8, 8, 10, 10, 8, 8, 5,
    15, 20, 20, 20, 20, 20, 20, 15,
    -2, 0, 0, 2, 2, 0, 0, -2,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -8, -4, 0, 0, 0, 0, -4, -8,
    -4, -2, 2, 8, 8, 4, -2, -4,
];
PST_EG[ROOK] = [
    5, 5, 5, 5, 5, 5, 5, 5,
    12, 12, 12, 12, 12, 12, 12, 12,
    0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0,
];
PST_MG[QUEEN] = [
    -20, -10, -10, -5, -5, -10, -10, -20,
    -10, 0, 0, 0, 0, 0, 0, -10,
    -10, 0, 5, 5, 5, 5, 0, -10,
    -5, 0, 5, 5, 5, 5, 0, -5,
    -5, 0, 5, 5, 5, 5, 0, -5,
    -10, 2, 5, 5, 5, 5, 0, -10,
    -10, 0, 2, 0, 0, 0, 0, -10,
    -20, -10, -10, -2, -5, -10, -10, -20,
];
PST_EG[QUEEN] = [
    -20, -12, -10, -5, -5, -10, -12, -20,
    -12, -5, 0, 2, 2, 0, -5, -12,
    -10, 0, 8, 10, 10, 8, 0, -10,
    -5, 2, 10, 15, 15, 10, 2, -5,
    -5, 2, 10, 15, 15, 10, 2, -5,
    -10, 0, 8, 10, 10, 8, 0, -10,
    -12, -5, 0, 2, 2, 0, -5, -12,
    -20, -12, -10, -5, -5, -10, -12, -20,
];
PST_MG[KING] = [
    -60, -70, -70, -80, -80, -70, -70, -60,
    -50, -60, -60, -70, -70, -60, -60, -50,
    -40, -50, -50, -60, -60, -50, -50, -40,
    -30, -40, -40, -50, -50, -40, -40, -30,
    -25, -30, -30, -40, -40, -30, -30, -25,
    -15, -20, -20, -25, -25, -20, -20, -15,
    5, 5, -10, -20, -20, -10, 5, 5,
    15, 30, 8, -5, 0, 5, 35, 20,
];
PST_EG[KING] = [
    -50, -35, -25, -20, -20, -25, -35, -50,
    -30, -15, -5, 0, 0, -5, -15, -30,
    -25, -5, 10, 15, 15, 10, -5, -25,
    -20, 0, 15, 25, 25, 15, 0, -20,
    -20, 0, 15, 25, 25, 15, 0, -20,
    -25, -5, 10, 15, 15, 10, -5, -25,
    -30, -15, -5, 0, 0, -5, -15, -30,
    -50, -35, -25, -20, -20, -25, -35, -50,
];

/** MG[code * 64 + sq]：子力＋位置分，白方為正、黑方為負（黑方用鏡像的格子查表） */
const MG = new Int16Array(16 * 64);
const EG = new Int16Array(16 * 64);
for (let type = PAWN; type <= KING; type++) {
    for (let sq = 0; sq < 64; sq++) {
        const whiteIdx = (7 - rankOf(sq)) * 8 + fileOf(sq);
        const blackIdx = rankOf(sq) * 8 + fileOf(sq);
        MG[pieceCode(WHITE, type) * 64 + sq] = MG_VALUE[type] + PST_MG[type][whiteIdx];
        EG[pieceCode(WHITE, type) * 64 + sq] = EG_VALUE[type] + PST_EG[type][whiteIdx];
        MG[pieceCode(BLACK, type) * 64 + sq] = -(MG_VALUE[type] + PST_MG[type][blackIdx]);
        EG[pieceCode(BLACK, type) * 64 + sq] = -(EG_VALUE[type] + PST_EG[type][blackIdx]);
    }
}

// ---------- 其他評估項目 ----------

/** 通路兵依相對橫線（1～6）的加分 */
const PASSED_MG = [0, 5, 10, 15, 25, 45, 70, 0];
const PASSED_EG = [0, 10, 15, 25, 45, 75, 110, 0];
/** 機動性：每多一格的分數與基準格數 */
const MOB_MG = [0, 0, 4, 5, 2, 1, 0];
const MOB_EG = [0, 0, 4, 5, 4, 2, 0];
const MOB_BASE = [0, 0, 4, 6, 6, 12, 0];
/** 攻擊對方王區的權重 */
const KING_ATTACK_WEIGHT = [0, 0, 2, 2, 3, 5, 0];

const chebyshev = (a: number, b: number) => Math.max(Math.abs(fileOf(a) - fileOf(b)), Math.abs(rankOf(a) - rankOf(b)));
const manhattan = (a: number, b: number) => Math.abs(fileOf(a) - fileOf(b)) + Math.abs(rankOf(a) - rankOf(b));
/** 離中央四格的距離（0～6），收官時把對方國王往邊上趕 */
const centerDistance = (sq: number) => Math.max(3 - fileOf(sq), fileOf(sq) - 4, 0) + Math.max(3 - rankOf(sq), rankOf(sq) - 4, 0);

/** ZONE[color * 4096 + king * 64 + sq]：color 方國王附近的格子（周圍一圈＋往對方那邊再一排） */
const ZONE = new Uint8Array(2 * 64 * 64);
for (let color = 0; color < 2; color++) {
    for (let k = 0; k < 64; k++) {
        const front = rankOf(k) + (color === WHITE ? 2 : -2);
        for (let sq = 0; sq < 64; sq++) {
            const near = chebyshev(k, sq) <= 1 || (rankOf(sq) === front && Math.abs(fileOf(sq) - fileOf(k)) <= 1);
            if (near) ZONE[color * 4096 + k * 64 + sq] = 1;
        }
    }
}

// 評估只在單一執行緒裡跑，暫存陣列重複使用
const count = new Int8Array(16);
const pawnsOnFile = new Int8Array(16);
const pawnMinRank = new Int8Array(16);
const pawnMaxRank = new Int8Array(16);
const pawnAttacked = new Uint8Array(128);
const pieceSquares = new Int8Array(32);
const pawnSquares = new Int8Array(16);

/** 評估（白方視角） */
export function evaluateWhite(p: Position): number {
    const b = p.board;
    count.fill(0);
    pawnsOnFile.fill(0);
    pawnMinRank.fill(8);
    pawnMaxRank.fill(-1);
    pawnAttacked.fill(0);
    let mg = 0;
    let eg = 0;
    let phase = 0;
    let pieces = 0;
    let pawns = 0;
    let lightBishops = 0;
    let darkBishops = 0;

    for (let sq = 0; sq < 64; sq++) {
        const code = b[sq];
        if (!code) continue;
        mg += MG[code * 64 + sq];
        eg += EG[code * 64 + sq];
        count[code]++;
        const type = code & 7;
        if (type === PAWN) {
            const c = code >> 3;
            const i = c * 8 + (sq & 7);
            const r = sq >> 3;
            pawnsOnFile[i]++;
            if (r < pawnMinRank[i]) pawnMinRank[i] = r;
            if (r > pawnMaxRank[i]) pawnMaxRank[i] = r;
            const att = PAWN_ATTACKS[c * 64 + sq];
            for (let j = 0; j < att.length; j++) pawnAttacked[c * 64 + att[j]] = 1;
            pawnSquares[pawns++] = sq;
        } else if (type !== KING) {
            phase += PHASE_WEIGHT[type];
            pieceSquares[pieces++] = sq;
            if (type === BISHOP) {
                if (isLightSquare(sq)) lightBishops++;
                else darkBishops++;
            }
        }
    }

    const W = (type: number) => count[pieceCode(WHITE, type)];
    const Bk = (type: number) => count[pieceCode(BLACK, type)];
    const minors = W(KNIGHT) + W(BISHOP) + Bk(KNIGHT) + Bk(BISHOP);
    const heavy = W(ROOK) + W(QUEEN) + Bk(ROOK) + Bk(QUEEN);
    // 死局（規格 §4.6）：不可能將死
    if (pawns === 0 && heavy === 0 && (minors <= 1 || (W(KNIGHT) + Bk(KNIGHT) === 0 && (lightBishops === 0 || darkBishops === 0)))) return 0;

    const kings = p.kings;
    const npm = [
        W(KNIGHT) * 300 + W(BISHOP) * 300 + W(ROOK) * 500 + W(QUEEN) * 900,
        Bk(KNIGHT) * 300 + Bk(BISHOP) * 300 + Bk(ROOK) * 500 + Bk(QUEEN) * 900,
    ];
    let bonus = 0; // 不分中局殘局的加分（無法阻擋的通路兵、收官）

    // ----- 兵形 -----
    for (let i = 0; i < pawns; i++) {
        const sq = pawnSquares[i];
        const c = b[sq] >> 3;
        const them = c ^ 1;
        const sign = c === WHITE ? 1 : -1;
        const f = sq & 7;
        const r = sq >> 3;
        const rel = c === WHITE ? r : 7 - r;
        const left = f > 0 ? pawnsOnFile[c * 8 + f - 1] : 0;
        const right = f < 7 ? pawnsOnFile[c * 8 + f + 1] : 0;
        if (!left && !right) {
            mg -= sign * 10;
            eg -= sign * 15;
        }
        if (pawnAttacked[c * 64 + sq]) {
            mg += sign * 6;
            eg += sign * 8;
        }
        let passed = true;
        for (let ff = Math.max(0, f - 1); ff <= Math.min(7, f + 1) && passed; ff++) {
            if (c === WHITE ? pawnMaxRank[them * 8 + ff] > r : pawnMinRank[them * 8 + ff] < r) passed = false;
        }
        if (!passed) continue;
        const front = sq + (c === WHITE ? 8 : -8);
        let pm = PASSED_MG[rel];
        let pe = PASSED_EG[rel];
        if (b[front]) {
            pm >>= 1;
            pe >>= 1;
        }
        if (rel >= 3) pe += (rel - 2) * (5 * chebyshev(kings[them], front) - 2 * chebyshev(kings[c], front));
        mg += sign * pm;
        eg += sign * pe;
        // 兵殘局：對方國王追不上（正方形法則），而且前面沒有東西擋
        if (npm[them] === 0) {
            const promoSq = c === WHITE ? 56 + f : f;
            let clear = true;
            for (let s = front; clear && s !== promoSq + (c === WHITE ? 8 : -8); s += c === WHITE ? 8 : -8) if (b[s]) clear = false;
            const pawnDist = 7 - rel - (rel === 1 ? 1 : 0);
            const kingDist = chebyshev(kings[them], promoSq) - (p.side === them ? 1 : 0);
            if (clear && pawnDist < kingDist) bonus += sign * 300;
        }
    }
    for (let i = 0; i < 16; i++) {
        if (pawnsOnFile[i] > 1) {
            const sign = i < 8 ? 1 : -1;
            mg -= sign * 10 * (pawnsOnFile[i] - 1);
            eg -= sign * 20 * (pawnsOnFile[i] - 1);
        }
    }

    // ----- 子力機動性、攻擊王區、城堡開放線 -----
    const attackUnits = [0, 0];
    const attackers = [0, 0];
    for (let i = 0; i < pieces; i++) {
        const sq = pieceSquares[i];
        const code = b[sq];
        const type = code & 7;
        const c = code >> 3;
        const them = c ^ 1;
        const sign = c === WHITE ? 1 : -1;
        const zone = them * 4096 + kings[them] * 64;
        let mob = 0;
        let hits = 0;
        if (type === KNIGHT) {
            const steps = KNIGHT_STEPS[sq];
            for (let j = 0; j < steps.length; j++) {
                const t = steps[j];
                const tc = b[t];
                if (tc && tc >> 3 === c) continue;
                if (ZONE[zone + t]) hits++;
                if (!pawnAttacked[them * 64 + t]) mob++;
            }
        } else {
            const d0 = type === BISHOP ? 4 : 0;
            const d1 = type === ROOK ? 4 : 8;
            for (let d = d0; d < d1; d++) {
                const ray = RAYS[sq * 8 + d];
                for (let j = 0; j < ray.length; j++) {
                    const t = ray[j];
                    const tc = b[t];
                    if (ZONE[zone + t]) hits++;
                    if (tc) {
                        if (tc >> 3 !== c && !pawnAttacked[them * 64 + t]) mob++;
                        break;
                    }
                    if (!pawnAttacked[them * 64 + t]) mob++;
                }
            }
        }
        mg += sign * MOB_MG[type] * (mob - MOB_BASE[type]);
        eg += sign * MOB_EG[type] * (mob - MOB_BASE[type]);
        if (hits) {
            attackers[c]++;
            attackUnits[c] += KING_ATTACK_WEIGHT[type] * hits;
        }
        if (type === ROOK) {
            const f = sq & 7;
            if (!pawnsOnFile[c * 8 + f]) {
                if (!pawnsOnFile[them * 8 + f]) {
                    mg += sign * 20;
                    eg += sign * 8;
                } else {
                    mg += sign * 10;
                    eg += sign * 4;
                }
            }
        }
    }

    // ----- 國王安全（只算中局） -----
    for (let c = 0; c < 2; c++) {
        const sign = c === WHITE ? 1 : -1;
        const enemy = c ^ 1;
        if (attackers[enemy] >= 2) {
            const units = attackUnits[enemy];
            let danger = Math.min(600, (units * units) >> 2);
            if (!count[pieceCode(enemy, QUEEN)]) danger >>= 1;
            mg -= sign * danger;
        }
        mg += sign * pawnShield(b, c, kings[c]);
    }

    // ----- 主教對、后太早出動 -----
    if (W(BISHOP) >= 2) {
        mg += 30;
        eg += 50;
    }
    if (Bk(BISHOP) >= 2) {
        mg -= 30;
        eg -= 50;
    }
    mg -= earlyQueen(b, WHITE) - earlyQueen(b, BLACK);
    mg += p.side === WHITE ? 10 : -10;

    if (phase > MAX_PHASE) phase = MAX_PHASE;
    let score = Math.trunc((mg * phase + eg * (MAX_PHASE - phase)) / MAX_PHASE) + bonus;

    // ----- 殘局：子力不足以取勝時往和棋縮、收官 -----
    const material = [npm[WHITE] + W(PAWN) * 100, npm[BLACK] + Bk(PAWN) * 100];
    const strong = material[WHITE] >= material[BLACK] ? WHITE : BLACK;
    const weak = strong ^ 1;
    const strongPawns = count[pieceCode(strong, PAWN)];
    const weakPawns = count[pieceCode(weak, PAWN)];
    const diff = npm[strong] - npm[weak];
    if (strongPawns === 0 && (strong === WHITE ? score > 0 : score < 0)) {
        const onlyKnights = npm[strong] === count[pieceCode(strong, KNIGHT)] * 300;
        if (diff < 400) score = Math.trunc(score / 4);
        else if (onlyKnights && npm[strong] <= 600) score = Math.trunc(score / 8);
    }
    // 異色主教殘局（雙方各只剩一個主教、顏色不同）多半是和棋
    if (npm[WHITE] === 300 && npm[BLACK] === 300 && W(BISHOP) === 1 && Bk(BISHOP) === 1 && lightBishops === 1 && darkBishops === 1) {
        score = Math.trunc(score / 2);
    }
    if (weakPawns === 0 && diff >= 400 && (strongPawns > 0 || npm[strong] >= 500)) {
        const wk = kings[weak];
        const sk = kings[strong];
        // 對方只剩國王時加重：讓淺層搜尋（入門等級）也能一路把國王趕到邊角將死
        const bare = npm[weak] === 0;
        let mop = (bare ? 10 : 4) * (14 - manhattan(wk, sk));
        const strongBishop = pieceCode(strong, BISHOP);
        if (npm[weak] === 0 && strongPawns === 0 && count[strongBishop] === 1 && count[pieceCode(strong, KNIGHT)] === 1 && npm[strong] === 600) {
            // 主教＋騎士殺單王：要逼到和主教同色的角落
            let light = false;
            for (let sq = 0; sq < 64; sq++) if (b[sq] === strongBishop) light = isLightSquare(sq);
            const corners = light ? [7, 56] : [0, 63];
            mop += 25 * (7 - Math.min(chebyshev(wk, corners[0]), chebyshev(wk, corners[1])));
        } else {
            mop += (bare ? 30 : 10) * centerDistance(wk);
        }
        score += strong === WHITE ? mop : -mop;
    }
    return score;
}

/** 輪走方視角的評估（negamax 用） */
export function evaluate(p: Position): number {
    const score = evaluateWhite(p);
    return p.side === WHITE ? score : -score;
}

/** 已經入堡（國王在兩翼的底線附近）時，前面三條直線的兵盾；國王在中央不算（以免妨礙中心兵推進） */
function pawnShield(b: Int8Array, color: number, king: number): number {
    const kf = fileOf(king);
    const rel = color === WHITE ? rankOf(king) : 7 - rankOf(king);
    if (rel > 1 || kf === 3 || kf === 4) return 0;
    const pawn = pieceCode(color, PAWN);
    const step = color === WHITE ? 8 : -8;
    let penalty = 0;
    for (let f = Math.max(0, kf - 1); f <= Math.min(7, kf + 1); f++) {
        const base = rankOf(king) * 8 + f;
        if (b[base + step] === pawn) continue;
        if (b[base + 2 * step] === pawn) {
            penalty += 10;
            continue;
        }
        penalty += 25;
        if (!pawnsOnFile[color * 8 + f]) penalty += 10;
    }
    return -penalty;
}

/** 后已經出動，但騎士、主教還在原位：每一顆扣一點，讓電腦先出輕子 */
function earlyQueen(b: Int8Array, color: number): number {
    const back = color === WHITE ? 0 : 56;
    const queen = pieceCode(color, QUEEN);
    if (b[back + 3] === queen || !count[queen]) return 0;
    const knight = pieceCode(color, KNIGHT);
    const bishop = pieceCode(color, BISHOP);
    let idle = 0;
    if (b[back + 1] === knight) idle++;
    if (b[back + 6] === knight) idle++;
    if (b[back + 2] === bishop) idle++;
    if (b[back + 5] === bishop) idle++;
    return 8 * idle;
}
