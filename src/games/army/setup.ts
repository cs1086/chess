/*
 * 佈陣：佈陣字串、硬性規則檢查、互換、隨機合法佈陣、推薦陣型。
 *
 * 佈陣字串是 25 個字元（大寫字母，見 pieces.ts 的 TYPE_CHAR），依「己方視角」排列：
 * 從己方底排往前、每排由左至右，跳過行營。第 k 個字元放在 SETUP_POINTS[方][k]。
 * 紅方直接用座標；黑方整個轉 180°（(c,r) → (6−c,13−r)），所以同一個字串在雙方畫面上看起來一樣。
 *
 *   k:  0  1  2  3  4  │ r1 底排：(1,1) (2,1)大本營 (3,1) (4,1)大本營 (5,1)
 *       5  6  7  8  9  │ r2
 *      10    11    12  │ r3（(2,3)(4,3) 是行營）
 *      13 14    15 16  │ r4（(3,4) 是行營）
 *      17    18    19  │ r5（(2,5)(4,5) 是行營）
 *      20 21 22 23 24  │ r6 第一排
 */
import { CAMP, HQ, KIND, colOf, halfOf, pointAt, rotate, rowOf } from './board';
import {
    BOMB, FLAG, MINE, PIECES_PER_SIDE, TYPE_CHAR, TYPE_COUNT, TYPE_NAME, codeOf, parseBoard, sideOf, typeOf, typeOfChar,
} from './pieces';

/** 各方佈陣字串第 k 個字元對應的點 */
export const SETUP_POINTS: number[][] = [[], []];
for (let r = 1; r <= 6; r++) {
    for (let c = 1; c <= 5; c++) {
        const p = pointAt(c, r);
        if (KIND[p] === CAMP) continue;
        SETUP_POINTS[0].push(p);
        SETUP_POINTS[1].push(rotate(p));
    }
}

/** 佈陣位置 k 在己方視角的第幾排（1 底排～6 第一排） */
export const setupRow = (k: number) => rowOf(SETUP_POINTS[0][k]);
/** 佈陣位置 k 在己方視角的第幾欄（1 在左） */
export const setupCol = (k: number) => colOf(SETUP_POINTS[0][k]);
/** 佈陣位置 k 是大本營（k = 1、3） */
export const setupIsHq = (k: number) => KIND[SETUP_POINTS[0][k]] === HQ;

const SETUP_INDEX: Int8Array[] = [new Int8Array(60).fill(-1), new Int8Array(60).fill(-1)];
SETUP_POINTS.forEach((list, side) => list.forEach((p, k) => (SETUP_INDEX[side][p] = k)));
/** 某一方的點 p 是佈陣字串的第幾個字元；不是該方的佈陣點回傳 -1 */
export const setupIndexOf = (side: number, p: number) => SETUP_INDEX[side][p];

/** 左右對調（己方視角）：佈陣位置 k ↔ FLIP_INDEX[k] */
export const FLIP_INDEX: number[] = SETUP_POINTS[0].map(p => SETUP_INDEX[0][pointAt(6 - colOf(p), rowOf(p))]);

/** 這種棋子放在佈陣位置 k 合不合規定；不合回傳原因 */
export function placementProblem(type: number, k: number): string | null {
    const row = setupRow(k);
    if (type === FLAG && !setupIsHq(k)) return '軍旗必須放在大本營';
    if (type === MINE && row > 2) return '地雷只能放在最後兩排';
    if (type === BOMB && row === 6) return '炸彈不能放在第一排';
    return null;
}

/** 佈陣的所有問題（空陣列表示合法） */
export function setupProblems(setup: string): string[] {
    if (typeof setup !== 'string' || setup.length !== PIECES_PER_SIDE) return ['佈陣資料不完整'];
    const counts = new Array<number>(13).fill(0);
    for (const ch of setup) {
        const t = typeOfChar(ch);
        if (!t || t > FLAG || ch !== ch.toUpperCase()) return ['佈陣裡有看不懂的棋子'];
        counts[t]++;
    }
    const problems: string[] = [];
    for (let t = 1; t <= FLAG; t++) {
        if (counts[t] !== TYPE_COUNT[t]) problems.push(`${TYPE_NAME[t]}應該有 ${TYPE_COUNT[t]} 枚，現在有 ${counts[t]} 枚`);
    }
    const seen = new Set<string>();
    for (let k = 0; k < PIECES_PER_SIDE; k++) {
        const reason = placementProblem(typeOfChar(setup[k]), k);
        if (reason && !seen.has(reason)) {
            seen.add(reason);
            problems.push(reason);
        }
    }
    return problems;
}

/** 合法回傳 null，否則回傳第一個問題 */
export function validateSetup(setup: string): string | null {
    return setupProblems(setup)[0] ?? null;
}

export const isValidSetup = (setup: string) => setupProblems(setup).length === 0;

/** 佈陣字串第 k 個字元的棋子種類 */
export const setupType = (setup: string, k: number) => typeOfChar(setup[k]);

/** 互換佈陣位置 i、j 的棋子（不檢查） */
export function swapSetup(setup: string, i: number, j: number): string {
    const a = setup.split('');
    [a[i], a[j]] = [a[j], a[i]];
    return a.join('');
}

/** 互換位置 i、j 會不會違規；可以換回傳 null，不行回傳原因（佈陣畫面直接拒絕並顯示） */
export function whySwapIllegal(setup: string, i: number, j: number): string | null {
    if (i < 0 || j < 0 || i >= PIECES_PER_SIDE || j >= PIECES_PER_SIDE) return '請選擇自己半場的棋子';
    if (i === j) return null;
    return placementProblem(setupType(setup, i), j) ?? placementProblem(setupType(setup, j), i);
}

/** 佈陣字串擺到某一方的半場（棋子代碼，其他點是空的） */
export function setupToBoard(setup: string, side: number, into: Int8Array = new Int8Array(60)): Int8Array {
    for (let k = 0; k < PIECES_PER_SIDE; k++) into[SETUP_POINTS[side][k]] = codeOf(side, setupType(setup, k));
    return into;
}

/** 雙方佈陣 → 開局盤面（棋子代碼陣列；要存字串用 boardToString） */
export function startBoard(setups: string[]): Int8Array {
    const b = new Int8Array(60);
    setupToBoard(setups[0], 0, b);
    setupToBoard(setups[1], 1, b);
    return b;
}

/**
 * 從擺在棋盤上的棋子（60 字元盤面，只放該方的子）讀出佈陣字串，順便檢查行營、空點、半場。
 * 給「拖曳擺子」式的佈陣畫面用；回傳 { setup } 或 { error }。
 */
export function setupFromBoard(board: string, side: number): { setup: string } | { error: string } {
    let b: Int8Array;
    try {
        b = parseBoard(board);
    } catch {
        return { error: '佈陣資料不完整' };
    }
    let setup = '';
    for (let p = 0; p < 60; p++) {
        const code = b[p];
        if (!code) continue;
        if (sideOf(code) !== side) return { error: '只能擺自己的棋子' };
        if (halfOf(p) !== side) return { error: '棋子只能放在自己的半場' };
        if (KIND[p] === CAMP) return { error: '行營必須空著' };
    }
    for (const p of SETUP_POINTS[side]) {
        if (!b[p]) return { error: '己方 25 個非行營點都要放一枚棋子' };
        setup += TYPE_CHAR[typeOf(b[p])];
    }
    const problem = validateSetup(setup);
    return problem ? { error: problem } : { setup };
}

/** 左右對調的佈陣（己方視角左右翻轉） */
export function flipSetup(setup: string): string {
    let s = '';
    for (let k = 0; k < PIECES_PER_SIDE; k++) s += setup[FLIP_INDEX[k]];
    return s;
}

const shuffleInPlace = <T>(a: T[], random: () => number) => {
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
};

/**
 * 隨機合法佈陣（在所有合法佈陣中均勻抽一個）：
 * 軍旗 2 選 1 → 地雷在後兩排剩下的 9 點選 3 → 炸彈在非第一排剩下的 16 點選 2 → 其餘 19 枚隨機排。
 * 每一步的選法數都固定，所以整體是均勻的。
 */
export function randomSetup(random: () => number = Math.random): string {
    const slots = new Array<string>(PIECES_PER_SIDE).fill('');
    const place = (type: number, candidates: number[], n: number) => {
        const free = shuffleInPlace(candidates.filter(k => !slots[k]), random);
        for (let i = 0; i < n; i++) slots[free[i]] = TYPE_CHAR[type];
    };
    place(FLAG, [1, 3], 1);
    place(MINE, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], TYPE_COUNT[MINE]);
    place(BOMB, Array.from({ length: 20 }, (_, k) => k), TYPE_COUNT[BOMB]);
    const rest: string[] = [];
    for (let t = 1; t <= 9; t++) for (let i = 0; i < TYPE_COUNT[t]; i++) rest.push(TYPE_CHAR[t]);
    shuffleInPlace(rest, random);
    for (let k = 0; k < PIECES_PER_SIDE; k++) if (!slots[k]) slots[k] = rest.pop() ?? '';
    return slots.join('');
}

export interface Preset {
    id: string;
    name: string;
    setup: string;
}

/** 推薦陣型（佈陣畫面「推薦陣型」、逾時自動套用用） */
export const PRESETS: Preset[] = [
    // 規格書模板 A：軍旗 (2,1)，三角雷（旗台、同側底、中底），另一個大本營放排長
    { id: 'triangle', name: '三角雷・左旗', setup: 'MFMPCEMBTEYDLTBJEDSPCPLYC' },
    // 規格書模板 B：軍旗 (4,1)，另一個大本營放地雷當誘餌
    { id: 'decoy', name: '假營雷・右旗', setup: 'CMDFMEPBMYTELYSBTLJEPCDPC' },
    // 直角雷（旗台、同側角、同側底），中底由團長守，炸彈靠近行營
    { id: 'defence', name: '防守型平均陣', setup: 'PCTFMEBYMMLETCJBDYSEPCDPL' },
    // 三角雷，司令、軍長分在兩路，前排用中小子試探
    { id: 'attack', name: '進攻型平均陣', setup: 'MFMPECMTBYDBELSTDEYJCPLCP' },
];

/**
 * 佈陣時間到還沒佈好：依序套用上次使用的合法佈陣 → 推薦陣型 → 隨機合法佈陣。
 */
export function fallbackSetup(last: string | null | undefined, random: () => number = Math.random): string {
    if (last && isValidSetup(last)) return last;
    const preset = PRESETS[Math.floor(random() * PRESETS.length)];
    if (preset && isValidSetup(preset.setup)) return preset.setup;
    return randomSetup(random);
}
