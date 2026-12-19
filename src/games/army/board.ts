/*
 * 陸軍棋棋盤（純資料與純函式，Node 也能用）：60 個停靠點、公路、鐵路、斜線、行營、大本營。
 *
 * 點的編號 p = (排 − 1) × 5 + (欄 − 1)。欄 c = 1～5（紅方視角由左至右），排 r = 1～12（從紅方底線往黑方數），
 * 座標寫成 (c,r)。紅方半場是 p = 0～29（r1～r6），黑方半場是 p = 30～59（r7～r12）。
 * 棋盤對 180° 旋轉對稱：旋轉後的點是 59 − p（黑方的畫面就是整個轉 180°，讓自己的半場在下方）。
 * 兩個半場之間的界線不是停靠點：c1、c3、c5 是前線（只能沿鐵路通過），c2、c4 是山界（不能通過）。
 */

export const POINT_COUNT = 60;

export const pointAt = (c: number, r: number) => (r - 1) * 5 + (c - 1);
export const colOf = (p: number) => (p % 5) + 1;
export const rowOf = (p: number) => ((p / 5) | 0) + 1;
/** 旋轉 180°：(c,r) → (6−c,13−r)；黑方畫面、黑方佈陣都用這個對應 */
export const rotate = (p: number) => 59 - p;
/** 鏡射到另一個半場：(c,r) → (c,13−r) */
export const mirror = (p: number) => pointAt(colOf(p), 13 - rowOf(p));
/** 這個點在哪一方的半場：0 紅、1 黑 */
export const halfOf = (p: number) => (p < 30 ? 0 : 1);
/** 從某一方自己的視角看是第幾排：1 是己方底排、6 是己方第一排、7～12 是對方半場（12 是對方底排） */
export const rankFor = (p: number, side: number) => (side === 0 ? rowOf(p) : 13 - rowOf(p));
/** 從某一方自己的視角看是第幾欄（1 在左） */
export const fileFor = (p: number, side: number) => (side === 0 ? colOf(p) : 6 - colOf(p));

// ---------- 點的種類 ----------

export const STATION = 0; // 兵站
export const CAMP = 1; // 行營
export const HQ = 2; // 大本營
export const POINT_KIND_NAME = ['兵站', '行營', '大本營'];

/** 每個點的種類 */
export const KIND = new Int8Array(60);
for (const [c, r] of [[2, 3], [4, 3], [3, 4], [2, 5], [4, 5]]) {
    KIND[pointAt(c, r)] = CAMP;
    KIND[pointAt(c, 13 - r)] = CAMP;
}
for (const c of [2, 4]) {
    KIND[pointAt(c, 1)] = HQ;
    KIND[pointAt(c, 12)] = HQ;
}

/** 各方的大本營（紅方 (2,1)(4,1)；黑方 (2,12)(4,12)） */
export const HQS: number[][] = [[pointAt(2, 1), pointAt(4, 1)], [pointAt(2, 12), pointAt(4, 12)]];

// ---------- 連線 ----------

export interface Edge {
    a: number;
    b: number;
    /** 鐵路（可以多步移動）；否則是公路 */
    rail: boolean;
    /** 斜線（一定是公路，一端是行營） */
    diag: boolean;
}

/** 全盤 133 條連線（鐵路 35、公路 98，其中斜線 32） */
export const EDGES: Edge[] = [];
/** 每個點的所有相鄰點（公路、斜線、鐵路） */
export const ADJ: number[][] = Array.from({ length: 60 }, () => []);
/** 每個點沿鐵路相鄰的點 */
export const RAIL_ADJ: number[][] = Array.from({ length: 60 }, () => []);
/** 鐵路上的點（每方 16 個） */
export const IS_RAIL = new Uint8Array(60);

const edgeKeys = new Set<number>();
function addEdge(a: number, b: number, rail: boolean, diag: boolean) {
    const key = Math.min(a, b) * 60 + Math.max(a, b);
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    EDGES.push({ a, b, rail, diag });
    ADJ[a].push(b);
    ADJ[b].push(a);
    if (rail) {
        RAIL_ADJ[a].push(b);
        RAIL_ADJ[b].push(a);
        IS_RAIL[a] = 1;
        IS_RAIL[b] = 1;
    }
}

const RAIL_ROWS = [2, 6, 7, 11];
/** (c,r)–(c,r+1) 是不是鐵路：只有 c1、c5 的 r2–r6、r7–r11；底排那一段（r1–r2、r11–r12）是公路，c3 在半場內是公路 */
const railColumn = (c: number, r: number) => (c === 1 || c === 5) && ((r >= 2 && r <= 5) || (r >= 7 && r <= 10));
for (const [lo, hi] of [[1, 6], [7, 12]]) {
    // 半場內上下左右相鄰的點都相連
    for (let r = lo; r <= hi; r++) {
        for (let c = 1; c <= 5; c++) {
            if (c < 5) addEdge(pointAt(c, r), pointAt(c + 1, r), RAIL_ROWS.includes(r), false);
            if (r < hi) addEdge(pointAt(c, r), pointAt(c, r + 1), railColumn(c, r), false);
        }
    }
}
// 過界：只有 c1、c3、c5 經過前線，三段都是鐵路
for (const c of [1, 3, 5]) addEdge(pointAt(c, 6), pointAt(c, 7), true, false);
// 斜線只在行營周圍：每個行營連到 4 個斜角鄰點
for (let p = 0; p < 60; p++) {
    if (KIND[p] !== CAMP) continue;
    const c = colOf(p);
    const r = rowOf(p);
    for (const [dc, dr] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) addEdge(p, pointAt(c + dc, r + dr), false, true);
}
for (const list of ADJ) list.sort((x, y) => x - y);
for (const list of RAIL_ADJ) list.sort((x, y) => x - y);

/** 兩點之間有沒有連線 */
export const connected = (a: number, b: number) => ADJ[a].includes(b);

/** 空盤上兩點之間最少要走幾條連線（DIST[a * 60 + b]；電腦估計遠近用） */
export const DIST = new Int8Array(60 * 60).fill(-1);
for (let a = 0; a < 60; a++) {
    const queue = [a];
    DIST[a * 60 + a] = 0;
    for (let i = 0; i < queue.length; i++) {
        const u = queue[i];
        for (const v of ADJ[u]) {
            if (DIST[a * 60 + v] >= 0) continue;
            DIST[a * 60 + v] = DIST[a * 60 + u] + 1;
            queue.push(v);
        }
    }
}

// ---------- 鐵路直線（「直線不限格」規則用） ----------

const H = (r: number) => [1, 2, 3, 4, 5].map(c => pointAt(c, r));
const V = (c: number) => [2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(r => pointAt(c, r));

/** 鐵路直線：H2、H6、H7、H11（各 5 點）、V1、V5（各 10 點，貫穿兩個半場）、V3（只有過界的 2 點） */
export const RAIL_LINES: number[][] = [H(2), H(6), H(7), H(11), V(1), V(5), [pointAt(3, 6), pointAt(3, 7)]];
export const RAIL_LINE_NAMES = ['H2', 'H6', 'H7', 'H11', 'V1', 'V5', 'V3'];

/** 從每個鐵路點沿各條直線往兩個方向依序經過的點 */
export const RAYS: number[][][] = Array.from({ length: 60 }, () => []);
for (const line of RAIL_LINES) {
    line.forEach((p, i) => {
        if (i < line.length - 1) RAYS[p].push(line.slice(i + 1));
        if (i > 0) RAYS[p].push(line.slice(0, i).reverse());
    });
}

/** 兩個點在同一條鐵路直線上 */
export const onSameLine = (a: number, b: number) => RAIL_LINES.some(line => line.includes(a) && line.includes(b));

// ---------- 名稱 ----------

/** 座標文字，例如 (1,6) */
export const pointName = (p: number) => `(${colOf(p)},${rowOf(p)})`;

/** 位置俗稱（由己方視角看，index 0 是底排 r1） */
const NICKNAMES = [
    ['左底', '左旗', '中底', '右旗', '右底'],
    ['左角', '左旗台', '台中', '右旗台', '右角'],
    ['左四線', '左底營', '臍部', '右底營', '右四線'],
    ['左三線', '左腹', '中營', '右腹', '右三線'],
    ['左二線', '左前營', '咽部', '右前營', '右二線'],
    ['左鋒', '左眉', '中鋒', '右眉', '右鋒'],
];

/** 位置俗稱，從該點所在半場那一方的視角，例如紅方的 (1,6) 是「左鋒」、黑方的 (5,7) 也是「左鋒」 */
export function pointNickname(p: number): string {
    const q = halfOf(p) === 0 ? p : rotate(p);
    return NICKNAMES[rowOf(q) - 1][colOf(q) - 1];
}
