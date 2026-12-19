/*
 * 終局盤面的靜態死子判斷：「浮在對方地域裡、做不出兩眼的棋」。
 *
 * 隨機對局（playout）的防守方常常讓入侵者活下來，所以對方空裡的孤子單靠歸屬估計常常判不死。
 * 這裡先用盤面結構找出明顯的死子：
 *   1. 空點上下左右連成「區域」；只碰到同一色棋子的區域是那一色的「純」區域（眼或空）。
 *   2. 棋串 X 的氣扣掉自己的純區域後只落在同一個區域 R，而且碰到的對方棋串都也有氣在 R 裡
 *      （X 沒有跨到 R 外面），X 就是「浮」在 R 裡的子。
 *   3. 同色棋串共用氣或共用純區域就連成一組；整組都浮在 R 裡才算浮子組。
 *      眼的數目：相鄰的純區域，7 點以上的大空算兩個，其他算一個；兩個以上就能活。
 *   4. R 周圍的牆（不是浮在 R 裡的棋，或浮著但已有兩眼的活棋）全部是同一色 C，R 就是 C 的地域：
 *      裡面另一色、眼不到兩個的浮子組都是死子（C 自己的浮子是空裡的子，算活）。
 *   5. 被對方完全包住、只剩一個 3 點以下小眼（沒有其他的氣）的組也做不出兩眼；
 *      旁邊的對方棋串都比它多氣、或本身有兩眼（對殺贏不了）時判死。
 *   6. 拿掉死子後重算（處理少見的巢狀情形），最多三輪。
 * secureStones 用同樣的分組與眼數，找出拿掉死子後有兩眼（或大空）的組。
 * 雙活的公氣兩邊都碰到對方的牆、邊界沒封閉的區域兩色都有牆，都不會判死。
 */
import { BLACK, EMPTY, WHITE, boardFromString, neighbors } from './rules';

/** 純區域達到這個大小就算能做兩眼的大空 */
const BIG_REGION = 7;

interface Layout {
    regionOf: Int32Array;
    regionSize: number[];
    /** 區域碰到的顏色（位元：1 黑、2 白） */
    regionColors: number[];
    chainOf: Int32Array;
    chainColor: number[];
    chainStones: number[][];
    /** 棋串的氣所在的區域 */
    chainRegions: Set<number>[];
    chainLibs: Set<number>[];
    /** 相鄰（碰到）的對方棋串 */
    chainEnemies: Set<number>[];
}

function layout(cells: Uint8Array, n: number): Layout {
    const N = n * n;
    const regionOf = new Int32Array(N).fill(-1);
    const regionSize: number[] = [];
    const regionColors: number[] = [];
    for (let p = 0; p < N; p++) {
        if (cells[p] !== EMPTY || regionOf[p] >= 0) continue;
        const id = regionSize.length;
        const pts = [p];
        regionOf[p] = id;
        let colors = 0;
        for (let i = 0; i < pts.length; i++) {
            for (const q of neighbors(n, pts[i])) {
                if (cells[q] === EMPTY) {
                    if (regionOf[q] < 0) {
                        regionOf[q] = id;
                        pts.push(q);
                    }
                } else colors |= cells[q];
            }
        }
        regionSize.push(pts.length);
        regionColors.push(colors);
    }
    const chainOf = new Int32Array(N).fill(-1);
    const chainColor: number[] = [];
    const chainStones: number[][] = [];
    for (let p = 0; p < N; p++) {
        if (cells[p] === EMPTY || chainOf[p] >= 0) continue;
        const id = chainStones.length;
        const stones = [p];
        chainOf[p] = id;
        for (let i = 0; i < stones.length; i++) {
            for (const q of neighbors(n, stones[i])) {
                if (cells[q] === cells[p] && chainOf[q] < 0) {
                    chainOf[q] = id;
                    stones.push(q);
                }
            }
        }
        chainColor.push(cells[p]);
        chainStones.push(stones);
    }
    const chainRegions = chainStones.map(() => new Set<number>());
    const chainLibs = chainStones.map(() => new Set<number>());
    const chainEnemies = chainStones.map(() => new Set<number>());
    chainStones.forEach((stones, id) => {
        for (const s of stones) {
            for (const q of neighbors(n, s)) {
                if (cells[q] === EMPTY) {
                    chainLibs[id].add(q);
                    chainRegions[id].add(regionOf[q]);
                } else if (cells[q] !== cells[s]) chainEnemies[id].add(chainOf[q]);
            }
        }
    });
    return { regionOf, regionSize, regionColors, chainOf, chainColor, chainStones, chainRegions, chainLibs, chainEnemies };
}

function find(parent: number[], a: number): number {
    while (parent[a] !== a) {
        parent[a] = parent[parent[a]];
        a = parent[a];
    }
    return a;
}

interface Groups {
    parent: number[];
    members: Map<number, number[]>;
    /** 每組的眼數（7 點以上的純區域算兩個） */
    eyes: Map<number, number>;
}

/** 同色棋串共用氣或共用純區域就連成一組，並算每組的眼數 */
function groupsOf(L: Layout): Groups {
    const chains = L.chainStones.length;
    const pure = (r: number, color: number) => L.regionColors[r] === color;
    const parent = Array.from({ length: chains }, (_, i) => i);
    const byLib = new Map<number, number>();
    const byEye = new Map<number, number>();
    for (let x = 0; x < chains; x++) {
        const link = (y: number | undefined) => {
            if (y !== undefined) parent[find(parent, x)] = find(parent, y);
        };
        for (const lib of L.chainLibs[x]) {
            const key = lib * 4 + L.chainColor[x];
            link(byLib.get(key));
            byLib.set(key, x);
        }
        for (const r of L.chainRegions[x]) {
            if (!pure(r, L.chainColor[x])) continue;
            link(byEye.get(r));
            byEye.set(r, x);
        }
    }
    const members = new Map<number, number[]>();
    for (let x = 0; x < chains; x++) {
        const root = find(parent, x);
        const list = members.get(root);
        if (list) list.push(x);
        else members.set(root, [x]);
    }
    const eyes = new Map<number, number>();
    for (const [root, list] of members) {
        const seen = new Set<number>();
        for (const x of list) for (const r of L.chainRegions[x]) if (pure(r, L.chainColor[x])) seen.add(r);
        let count = 0;
        for (const r of seen) count += L.regionSize[r] >= BIG_REGION ? 2 : 1;
        eyes.set(root, count);
    }
    return { parent, members, eyes };
}

/** 一輪判斷：回傳這一輪找到的死子 */
function pass1(cells: Uint8Array, n: number): number[] {
    const L = layout(cells, n);
    const chains = L.chainStones.length;
    const pure = (r: number, color: number) => L.regionColors[r] === color;
    // 浮子：氣扣掉自己的純區域後只在一個區域，碰到的對方棋串也都有氣在那裡
    const floatIn = new Array<number>(chains).fill(-1);
    for (let x = 0; x < chains; x++) {
        const open = [...L.chainRegions[x]].filter(r => !pure(r, L.chainColor[x]));
        if (open.length !== 1) continue;
        const r = open[0];
        if ([...L.chainEnemies[x]].every(y => L.chainRegions[y].has(r))) floatIn[x] = r;
    }
    const { parent, members, eyes } = groupsOf(L);
    // 整組都浮在同一個區域才是浮子組
    const groupRegion = new Map<number, number>();
    for (const [root, list] of members) {
        const r = floatIn[list[0]];
        if (r >= 0 && list.every(x => floatIn[x] === r)) groupRegion.set(root, r);
    }
    // 圍住區域的牆的顏色：不是浮在這個區域裡的棋，或是浮著但已經有兩眼的活棋
    const walls = new Array<number>(L.regionSize.length).fill(0);
    for (let x = 0; x < chains; x++) {
        const root = find(parent, x);
        const alive = (eyes.get(root) ?? 0) >= 2;
        for (const r of L.chainRegions[x]) if (groupRegion.get(root) !== r || alive) walls[r] |= L.chainColor[x];
    }
    const dead: number[] = [];
    // 被對方完全包住、只剩一個 3 點以下小眼的組：做不出兩眼。旁邊的對方棋串都比它多氣或有兩眼時（對殺也贏不了）判死
    for (const [root, list] of members) {
        if (groupRegion.has(root)) continue;
        const color = L.chainColor[list[0]];
        const eyeRegions = new Set<number>();
        let open = false;
        for (const x of list) {
            for (const r of L.chainRegions[x]) {
                if (pure(r, color)) eyeRegions.add(r);
                else open = true;
            }
        }
        if (open || eyeRegions.size !== 1 || L.regionSize[[...eyeRegions][0]] > 3) continue;
        const libs = new Set<number>();
        const enemies = new Set<number>();
        for (const x of list) {
            for (const q of L.chainLibs[x]) libs.add(q);
            for (const y of L.chainEnemies[x]) enemies.add(y);
        }
        const stronger = (y: number) => L.chainLibs[y].size > libs.size || (eyes.get(find(parent, y)) ?? 0) >= 2;
        if (enemies.size && [...enemies].every(stronger)) {
            for (const x of list) dead.push(...L.chainStones[x]);
        }
    }
    for (const [root, r] of groupRegion) {
        const list = members.get(root) ?? [];
        const wall = walls[r];
        if ((wall === BLACK || wall === WHITE) && wall !== L.chainColor[list[0]] && (eyes.get(root) ?? 0) < 2) {
            for (const x of list) dead.push(...L.chainStones[x]);
        }
    }
    return dead;
}

/** 靜態判斷的死子（每顆子的點，由小到大） */
export function floatingDead(board: string, size: number): number[] {
    const cells = boardFromString(board, size);
    const out: number[] = [];
    for (let round = 0; round < 3; round++) {
        const dead = pass1(cells, size);
        if (!dead.length) break;
        for (const p of dead) {
            cells[p] = EMPTY;
            out.push(p);
        }
    }
    return out.sort((a, b) => a - b);
}

/**
 * 拿掉 dead 之後，所屬的組有兩眼以上（7 點以上的純區域算兩眼）的子：1 是。
 * 只看形狀（假眼也會算進去），要搭配歸屬估計使用。
 */
export function secureStones(board: string, size: number, dead: Iterable<number>): Uint8Array {
    const cells = boardFromString(board, size);
    for (const p of dead) if (p >= 0 && p < size * size) cells[p] = EMPTY;
    const L = layout(cells, size);
    const { members, eyes } = groupsOf(L);
    const out = new Uint8Array(size * size);
    for (const [root, list] of members) {
        if ((eyes.get(root) ?? 0) < 2) continue;
        for (const x of list) for (const s of L.chainStones[x]) out[s] = 1;
    }
    return out;
}
