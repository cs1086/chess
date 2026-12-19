/*
 * 電腦的佈陣（第 8.2 節）：軍旗左右各半，2～3 顆地雷圍住軍旗（三角雷、直角雷，第三顆可以放在另一個大本營當誘餌），
 * 另一個大本營放小子當假旗，炸彈放在第二～四排中路靠近行營，司令、軍長在中前段而且不相鄰，
 * 工兵不放第一排、至少留一枚在後方，第一排放中小子加一枚旅長或師長，左中右三路兵力大致平均。
 * 位置都用佈陣位置 k（見 setup.ts，己方視角，左旗的模式左右對調就是右旗）。
 */
import { ADJ } from './board';
import { FLIP_INDEX, PRESETS, SETUP_POINTS, isValidSetup, placementProblem, randomSetup, setupCol, swapSetup } from './setup';
import {
    BATTALION, BOMB, BRIGADE, COMPANY, CORPS, DIVISION, ENGINEER, FLAG, MARSHAL, MINE, PIECES_PER_SIDE, PLATOON, REGIMENT, TYPE_CHAR,
    TYPE_COUNT, typeOfChar,
} from './pieces';
import { pickWeighted, shuffle } from './rng';

/** 左旗（軍旗在 k = 1）的地雷模式：[地雷位置..., 權重] */
const MINE_PATTERNS: { mines: number[]; weight: number }[] = [
    { mines: [6, 0, 2], weight: 30 }, // 三角雷：旗台、同側底、中底
    { mines: [6, 5, 0], weight: 22 }, // 直角雷：旗台、同側角、同側底
    { mines: [6, 2, 3], weight: 14 }, // 旗台、中底，另一個大本營放雷當誘餌
    { mines: [6, 0, 3], weight: 12 }, // 旗台、同側底，另一個大本營放雷
    { mines: [6, 0, 8], weight: 8 }, // 旗台、同側底，另一邊旗台放雷
    { mines: [6, 2, 9], weight: 8 }, // 旗台、中底，右角放雷
    { mines: [0, 2, 7], weight: 6 }, // 同側底、中底、台中（旗台留給強子）
];

const power = (t: number) => (t === BOMB ? 6 : t >= ENGINEER && t <= MARSHAL ? t : 0);

/** 左右兩路（欄 1–2、欄 4–5）的兵力差，用來挑比較平均的佈陣 */
function laneImbalance(slots: number[]): number {
    let left = 0;
    let right = 0;
    for (let k = 0; k < PIECES_PER_SIDE; k++) {
        const c = setupCol(k);
        const v = power(slots[k]) * (k >= 10 ? 1 : 0.4);
        if (c <= 2) left += v;
        else if (c >= 4) right += v;
    }
    return Math.abs(left - right);
}

const adjacentSlots = (a: number, b: number) => ADJ[SETUP_POINTS[0][a]].includes(SETUP_POINTS[0][b]);

/** 一個「像樣」的佈陣（左旗或右旗各半），random 決定所有變化 */
export function generateSetup(random: () => number): string {
    let best: number[] | null = null;
    let bestScore = Infinity;
    for (let attempt = 0; attempt < 6; attempt++) {
        const slots = buildLeftFlag(random);
        if (!slots) continue;
        const score = laneImbalance(slots);
        if (score < bestScore) {
            best = slots;
            bestScore = score;
        }
        if (score < 6) break;
    }
    if (!best) return randomSetup(random);
    let setup = best.map(t => TYPE_CHAR[t]).join('');
    if (random() < 0.5) setup = setup.split('').map((_, k) => setup[FLIP_INDEX[k]]).join('');
    return isValidSetup(setup) ? setup : randomSetup(random);
}

function buildLeftFlag(random: () => number): number[] | null {
    const slots = new Array<number>(PIECES_PER_SIDE).fill(0);
    const left = TYPE_COUNT.slice();
    const free = (k: number) => slots[k] === 0;
    const put = (k: number, t: number) => {
        slots[k] = t;
        left[t]--;
    };
    /** 從候選位置依權重挑一個空位；沒有就回傳 -1 */
    const choose = (cands: [number, number][], t: number) => {
        const ok = cands.filter(([k]) => free(k) && !placementProblem(t, k));
        const i = pickWeighted(ok.map(([, w]) => w), random);
        return i < 0 ? -1 : ok[i][0];
    };

    put(1, FLAG);
    const pattern = MINE_PATTERNS[pickWeighted(MINE_PATTERNS.map(p => p.weight), random)];
    for (const k of pattern.mines) put(k, MINE);
    // 另一個大本營：小子當假旗（已經放雷就不用）
    if (free(3)) put(3, random() < 0.5 ? PLATOON : COMPANY);
    // 軍旗旁沒放雷的點：放夠硬的子守著（團長、旅長、師長，偶爾炸彈）
    for (const k of [0, 2, 6]) {
        if (!free(k)) continue;
        const t = [REGIMENT, REGIMENT, BRIGADE, DIVISION, BOMB][Math.floor(random() * 5)];
        if (left[t] > 0) put(k, t);
    }
    // 炸彈：第二～四排中路、靠近行營
    while (left[BOMB] > 0) {
        const k = choose([[7, 5], [11, 6], [14, 5], [15, 5], [10, 2], [12, 2], [8, 3], [6, 3], [5, 1], [9, 1], [13, 2], [16, 2], [18, 1]], BOMB);
        if (k < 0) return null;
        put(k, BOMB);
    }
    // 司令、軍長：中前段或鐵路口（第三～五排；第一排留給中小子試探），不相鄰
    const bigSpots: [number, number][] = [[18, 5], [14, 4], [15, 4], [17, 3], [19, 3], [13, 3], [16, 3], [11, 3], [10, 2], [12, 2]];
    const mk = choose(bigSpots, MARSHAL);
    if (mk < 0) return null;
    put(mk, MARSHAL);
    const ck = choose(bigSpots.filter(([k]) => !adjacentSlots(k, mk)), CORPS);
    if (ck < 0) return null;
    put(ck, CORPS);
    // 工兵：一枚留在後方安全的位置，其他放在第二～五排
    const e1 = choose([[4, 4], [0, 3], [5, 2], [9, 3], [7, 2], [8, 2], [2, 2]], ENGINEER);
    if (e1 >= 0) put(e1, ENGINEER);
    while (left[ENGINEER] > 0) {
        const k = choose([[5, 2], [9, 2], [10, 2], [12, 2], [13, 2], [16, 2], [17, 2], [19, 2], [11, 1], [7, 1], [8, 1], [4, 1], [0, 1]], ENGINEER);
        if (k < 0) return null;
        put(k, ENGINEER);
    }
    // 第一排：一枚旅長或師長，其餘是中小子
    const leader = left[DIVISION] > 0 && random() < 0.5 ? DIVISION : BRIGADE;
    const fk = choose([[22, 3], [20, 2], [24, 2], [21, 1], [23, 1]], leader);
    if (fk >= 0 && left[leader] > 0) put(fk, leader);
    const smalls = [COMPANY, COMPANY, COMPANY, PLATOON, PLATOON, PLATOON, BATTALION, BATTALION];
    for (const k of shuffle([20, 21, 22, 23, 24], random)) {
        if (!free(k)) continue;
        const avail = smalls.filter(t => left[t] > 0);
        if (!avail.length) break;
        put(k, avail[Math.floor(random() * avail.length)]);
    }
    // 其餘的子隨機放進剩下的位置（地雷、炸彈的位置限制都已經處理過）
    const rest: number[] = [];
    for (let t = ENGINEER; t <= MARSHAL; t++) for (let i = 0; i < left[t]; i++) rest.push(t);
    const empty = slots.map((t, k) => (t ? -1 : k)).filter(k => k >= 0);
    if (rest.length !== empty.length) return null;
    // 大子不要擠在底排（浪費），盡量往前排：位置依「越前面越先」加一點亂數排序，大子先挑
    rest.sort((a, b) => b - a);
    const keyed = empty.map(k => ({ k, key: k + random() * 9 })).sort((a, b) => b.key - a.key);
    keyed.forEach(({ k }, i) => put(k, rest[i]));
    return slots;
}

/** 推薦陣型加上一點變化：隨機左右對調，再做幾次合法的互換（只動有位階的子） */
export function perturbPreset(random: () => number): string {
    let setup = PRESETS[Math.floor(random() * PRESETS.length)].setup;
    if (random() < 0.5) setup = setup.split('').map((_, k) => setup[FLIP_INDEX[k]]).join('');
    for (let i = 0; i < 4; i++) {
        const a = 10 + Math.floor(random() * 15);
        const b = 10 + Math.floor(random() * 15);
        const ta = typeOfChar(setup[a]);
        const tb = typeOfChar(setup[b]);
        if (ta > MARSHAL || tb > MARSHAL) continue;
        if (placementProblem(ta, b) || placementProblem(tb, a)) continue;
        setup = swapSetup(setup, a, b);
    }
    return isValidSetup(setup) ? setup : randomSetup(random);
}

/** 電腦的佈陣：入門是隨機合法佈陣，普通從推薦陣型變化，困難用佈陣產生器 */
export function aiSetup(level: number, random: () => number = Math.random): string {
    if (level <= 1) return randomSetup(random);
    if (level === 2) return random() < 0.5 ? perturbPreset(random) : generateSetup(random);
    return generateSetup(random);
}
