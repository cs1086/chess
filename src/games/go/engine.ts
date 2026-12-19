/*
 * 電腦用的快速棋盤（可以改動；規則的權威版本是 position.ts）。
 *
 * 一維陣列加一圈外框（邊長 n + 2），棋串用環狀串列，每串記「假氣」的個數、編號和、編號平方和：
 * 假氣個數 × 平方和 = 和的平方，表示所有假氣都是同一點，也就是只剩一口氣（叫吃），O(1) 就能判斷。
 * 這裡只處理單劫；全局同形由搜尋樹用雜湊另外檢查。雜湊和 position.ts 用同一張 Zobrist 表。
 */
import { BLACK, EMPTY, WHITE } from './rules';
import { joinHash, zobrist } from './zobrist';

/** 外框 */
export const OFF = 3;
/** 引擎裡的虛手（0 是外框的角，永遠不是盤上的點） */
export const F_PASS = 0;

interface Geometry {
    S: number;
    N: number;
    /** 外框索引 → 盤上的點（外框是 -1） */
    toPoint: Int16Array;
    /** 盤上的點 → 外框索引 */
    toIdx: Int16Array;
    zHi: Uint32Array;
    zLo: Uint32Array;
    /** 每點離最近邊線第幾線（1 起算；外框 0） */
    line: Uint8Array;
}

const geometries = new Map<number, Geometry>();

function geometry(n: number): Geometry {
    let g = geometries.get(n);
    if (g) return g;
    const S = n + 2;
    const N = S * S;
    const toPoint = new Int16Array(N).fill(-1);
    const toIdx = new Int16Array(n * n);
    const zHi = new Uint32Array(N * 2);
    const zLo = new Uint32Array(N * 2);
    const line = new Uint8Array(N);
    const z = zobrist(n);
    for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
            const p = y * n + x;
            const idx = (y + 1) * S + x + 1;
            toPoint[idx] = p;
            toIdx[p] = idx;
            for (let c = 0; c < 2; c++) {
                zHi[idx * 2 + c] = z.hi[p * 2 + c];
                zLo[idx * 2 + c] = z.lo[p * 2 + c];
            }
            line[idx] = Math.min(x, y, n - 1 - x, n - 1 - y) + 1;
        }
    }
    g = { S, N, toPoint, toIdx, zHi, zLo, line };
    geometries.set(n, g);
    return g;
}

export class FastBoard {
    readonly n: number;
    readonly S: number;
    readonly N: number;
    readonly geo: Geometry;
    /** 上、左、右、下 */
    readonly dirs: Int16Array;
    /** 四個斜角 */
    readonly diags: Int16Array;
    readonly color: Uint8Array;
    /** 棋串的代表點（只在有子的點有意義） */
    readonly head: Int16Array;
    /** 同一串的下一顆子（環狀） */
    readonly nxt: Int16Array;
    /** 以下只在代表點有意義：假氣個數、編號和、編號平方和、子數 */
    readonly libs: Int16Array;
    readonly lsum: Int32Array;
    readonly lsq: Int32Array;
    readonly stones: Int16Array;
    /** 空點清單（順序不拘）與每個點在清單中的位置 */
    readonly empties: Int16Array;
    readonly emptyAt: Int16Array;
    nEmpty = 0;
    /** 單劫：不能立刻提回的點（0 = 沒有） */
    ko = 0;
    toMove: number = BLACK;
    /** 上一手、上上一手（F_PASS 也表示還沒有） */
    last = 0;
    last2 = 0;
    hashHi = 0;
    hashLo = 0;
    /**
     * 可能叫吃中的棋串代表點：下子時記錄新被叫吃的串，用的時候再過濾掉已經不是的（提子、接上、長氣）。
     * 隨機對局找「被放著不管的叫吃」用，不必每手掃整個棋盤。
     */
    readonly ataris: Int16Array;
    nAtari = 0;
    /** 計數用的暫存標記 */
    readonly mark: Int32Array;
    gen = 0;
    private readonly seenHeads = new Int16Array(4);

    constructor(n: number) {
        this.n = n;
        const g = geometry(n);
        this.geo = g;
        this.S = g.S;
        this.N = g.N;
        const S = g.S;
        this.dirs = Int16Array.from([-S, -1, 1, S]);
        this.diags = Int16Array.from([-S - 1, -S + 1, S - 1, S + 1]);
        this.color = new Uint8Array(g.N).fill(OFF);
        this.head = new Int16Array(g.N);
        this.nxt = new Int16Array(g.N);
        this.libs = new Int16Array(g.N);
        this.lsum = new Int32Array(g.N);
        this.lsq = new Int32Array(g.N);
        this.stones = new Int16Array(g.N);
        this.empties = new Int16Array(n * n);
        this.emptyAt = new Int16Array(g.N).fill(-1);
        this.mark = new Int32Array(g.N);
        this.ataris = new Int16Array(n * n);
        for (let p = 0; p < n * n; p++) {
            const idx = g.toIdx[p];
            this.color[idx] = EMPTY;
            this.addEmpty(idx);
        }
    }

    /** 從盤面字串（或 0/1/2 陣列）建立局面；toMove 下一手 */
    static from(n: number, board: string | ArrayLike<number>, toMove: number): FastBoard {
        const b = new FastBoard(n);
        for (let p = 0; p < n * n; p++) {
            const v = typeof board === 'string' ? (board[p] === 'b' ? BLACK : board[p] === 'w' ? WHITE : EMPTY) : board[p];
            if (v === BLACK || v === WHITE) b.place(b.geo.toIdx[p], v);
        }
        for (let idx = b.S; idx < b.N - b.S; idx++) {
            const c = b.color[idx];
            if ((c === BLACK || c === WHITE) && b.head[idx] === idx && b.inAtari(idx)) b.noteAtari(idx);
        }
        b.toMove = toMove;
        return b;
    }

    copyFrom(o: FastBoard): void {
        this.color.set(o.color);
        this.head.set(o.head);
        this.nxt.set(o.nxt);
        this.libs.set(o.libs);
        this.lsum.set(o.lsum);
        this.lsq.set(o.lsq);
        this.stones.set(o.stones);
        this.empties.set(o.empties);
        this.emptyAt.set(o.emptyAt);
        this.nEmpty = o.nEmpty;
        this.ko = o.ko;
        this.toMove = o.toMove;
        this.last = o.last;
        this.last2 = o.last2;
        this.hashHi = o.hashHi;
        this.hashLo = o.hashLo;
        this.ataris.set(o.ataris.subarray(0, o.nAtari));
        this.nAtari = o.nAtari;
    }

    hash(): number {
        return joinHash(this.hashHi, this.hashLo);
    }

    private addEmpty(idx: number) {
        this.empties[this.nEmpty] = idx;
        this.emptyAt[idx] = this.nEmpty++;
    }

    private removeEmpty(idx: number) {
        const i = this.emptyAt[idx];
        const lastIdx = this.empties[--this.nEmpty];
        this.empties[i] = lastIdx;
        this.emptyAt[lastIdx] = i;
        this.emptyAt[idx] = -1;
    }

    /** 交換空點清單裡兩個位置（隨機選點時把不能下的點移到後面） */
    swapEmpty(i: number, j: number): void {
        const a = this.empties[i];
        const b = this.empties[j];
        this.empties[i] = b;
        this.empties[j] = a;
        this.emptyAt[b] = i;
        this.emptyAt[a] = j;
    }

    /** 這串只剩一口氣（含 0 口氣） */
    inAtari(h: number): boolean {
        const l = this.libs[h];
        const s = this.lsum[h];
        return l * this.lsq[h] === s * s;
    }

    /** 記下一串新被叫吃的棋（清單滿了先整理） */
    private noteAtari(h: number) {
        if (this.nAtari >= this.ataris.length) this.compactAtaris();
        if (this.nAtari < this.ataris.length) this.ataris[this.nAtari++] = h;
    }

    /** 整理叫吃清單：只留下現在真的只剩一口氣的棋串（不重複）；回傳個數 */
    compactAtaris(): number {
        const list = this.ataris;
        const color = this.color;
        let k = 0;
        for (let i = 0; i < this.nAtari; i++) {
            const h = list[i];
            const c = color[h];
            if ((c !== BLACK && c !== WHITE) || this.head[h] !== h || this.libs[h] === 0 || !this.inAtari(h)) continue;
            let dup = false;
            for (let j = 0; j < k; j++) {
                if (list[j] === h) {
                    dup = true;
                    break;
                }
            }
            if (!dup) list[k++] = h;
        }
        this.nAtari = k;
        return k;
    }

    /** 叫吃中的棋串剩下的那口氣 */
    atariLib(h: number): number {
        return this.libs[h] > 0 ? this.lsum[h] / this.libs[h] : 0;
    }

    /** 放一顆子並合併棋串（不提子） */
    private place(idx: number, c: number) {
        const color = this.color;
        const head = this.head;
        const libs = this.libs;
        const lsum = this.lsum;
        const lsq = this.lsq;
        const dirs = this.dirs;
        this.removeEmpty(idx);
        color[idx] = c;
        this.hashHi ^= this.geo.zHi[idx * 2 + c - 1];
        this.hashLo ^= this.geo.zLo[idx * 2 + c - 1];
        head[idx] = idx;
        this.nxt[idx] = idx;
        this.stones[idx] = 1;
        let l = 0;
        let s = 0;
        let sq = 0;
        const idx2 = idx * idx;
        for (let k = 0; k < 4; k++) {
            const q = idx + dirs[k];
            const cq = color[q];
            if (cq === EMPTY) {
                l++;
                s += q;
                sq += q * q;
            } else if (cq !== OFF) {
                const h = head[q];
                libs[h]--;
                lsum[h] -= idx;
                lsq[h] -= idx2;
            }
        }
        libs[idx] = l;
        lsum[idx] = s;
        lsq[idx] = sq;
        for (let k = 0; k < 4; k++) {
            const q = idx + dirs[k];
            if (color[q] === c) {
                const a = head[idx];
                const b = head[q];
                if (a !== b) this.merge(a, b);
            }
        }
    }

    private merge(a: number, b: number) {
        if (this.stones[a] < this.stones[b]) {
            const t = a;
            a = b;
            b = t;
        }
        const head = this.head;
        const nxt = this.nxt;
        let s = b;
        do {
            head[s] = a;
            s = nxt[s];
        } while (s !== b);
        const t = nxt[a];
        nxt[a] = nxt[b];
        nxt[b] = t;
        this.stones[a] += this.stones[b];
        this.libs[a] += this.libs[b];
        this.lsum[a] += this.lsum[b];
        this.lsq[a] += this.lsq[b];
    }

    private removeChain(h: number) {
        const color = this.color;
        const head = this.head;
        const nxt = this.nxt;
        const dirs = this.dirs;
        const c = color[h];
        const zi = c - 1;
        let s = h;
        do {
            color[s] = EMPTY;
            this.addEmpty(s);
            this.hashHi ^= this.geo.zHi[s * 2 + zi];
            this.hashLo ^= this.geo.zLo[s * 2 + zi];
            s = nxt[s];
        } while (s !== h);
        s = h;
        do {
            const s2 = s * s;
            for (let k = 0; k < 4; k++) {
                const q = s + dirs[k];
                const cq = color[q];
                if (cq === BLACK || cq === WHITE) {
                    const hq = head[q];
                    this.libs[hq]++;
                    this.lsum[hq] += s;
                    this.lsq[hq] += s2;
                }
            }
            s = nxt[s];
        } while (s !== h);
    }

    /** c 在 idx 落子是否合法（空點、不是單劫、不是自殺）；不檢查全局同形 */
    isLegal(idx: number, c: number): boolean {
        const color = this.color;
        if (color[idx] !== EMPTY || idx === this.ko) return false;
        const dirs = this.dirs;
        for (let k = 0; k < 4; k++) {
            const q = idx + dirs[k];
            const cq = color[q];
            if (cq === EMPTY) return true;
            if (cq === OFF) continue;
            const atari = this.inAtari(this.head[q]);
            if (cq === c ? !atari : atari) return true;
        }
        return false;
    }

    /** 落子（必須合法）；回傳提了幾子 */
    play(idx: number, c: number): number {
        const o = 3 - c;
        this.place(idx, c);
        const color = this.color;
        const head = this.head;
        const dirs = this.dirs;
        let captured = 0;
        let capAt = 0;
        for (let k = 0; k < 4; k++) {
            const q = idx + dirs[k];
            if (color[q] === o && this.libs[head[q]] === 0) {
                captured += this.stones[head[q]];
                capAt = q;
                this.removeChain(head[q]);
            }
        }
        const h = head[idx];
        this.ko = captured === 1 && this.stones[h] === 1 && this.libs[h] === 1 ? capAt : 0;
        // 這手棋讓哪些串只剩一口氣：自己這串、旁邊的對方棋串
        if (this.inAtari(h)) this.noteAtari(h);
        for (let k = 0; k < 4; k++) {
            const q = idx + dirs[k];
            if (color[q] === o && this.inAtari(head[q])) this.noteAtari(head[q]);
        }
        this.last2 = this.last;
        this.last = idx;
        this.toMove = o;
        return captured;
    }

    pass(): void {
        this.ko = 0;
        this.last2 = this.last;
        this.last = F_PASS;
        this.toMove = 3 - this.toMove;
    }

    /** idx 四周都是 c 的子（或棋盤外） */
    isEyeish(idx: number, c: number): boolean {
        const color = this.color;
        const dirs = this.dirs;
        for (let k = 0; k < 4; k++) {
            const cq = color[idx + dirs[k]];
            if (cq !== c && cq !== OFF) return false;
        }
        return true;
    }

    /** c 的真眼：四周都是自己的子，斜角在盤中最多一個是對方的子、在邊角不能有 */
    isEye(idx: number, c: number): boolean {
        if (!this.isEyeish(idx, c)) return false;
        const color = this.color;
        const diags = this.diags;
        const o = 3 - c;
        let bad = 0;
        let edge = 0;
        for (let k = 0; k < 4; k++) {
            const cq = color[idx + diags[k]];
            if (cq === OFF) edge = 1;
            else if (cq === o) bad++;
        }
        return bad + edge < 2;
    }

    /** c 下在 idx 是「填自己的眼」：是眼，而且不是旁邊被叫吃的己方棋串唯一的氣（那時下這裡是接回救子） */
    fillsOwnEye(idx: number, c: number): boolean {
        if (!this.isEye(idx, c)) return false;
        for (let k = 0; k < 4; k++) {
            const q = idx + this.dirs[k];
            if (this.color[q] === c && this.inAtari(this.head[q])) return false;
        }
        return true;
    }

    /** 這一串真正的氣數（數到 max 就停） */
    libertyCount(h: number, max = 1000): number {
        const color = this.color;
        const mark = this.mark;
        const dirs = this.dirs;
        const g = ++this.gen;
        let cnt = 0;
        let s = h;
        do {
            for (let k = 0; k < 4; k++) {
                const q = s + dirs[k];
                if (color[q] === EMPTY && mark[q] !== g) {
                    mark[q] = g;
                    if (++cnt >= max) return cnt;
                }
            }
            s = this.nxt[s];
        } while (s !== h);
        return cnt;
    }

    /**
     * c 下在 idx 之後（不提子的情況）自己那串的氣數，數到 max 就停；會提子時回傳 max（當作安全）。
     */
    libsAfter(idx: number, c: number, max: number): number {
        const color = this.color;
        const head = this.head;
        const mark = this.mark;
        const dirs = this.dirs;
        const o = 3 - c;
        const g = ++this.gen;
        mark[idx] = g;
        let found = 0;
        for (let k = 0; k < 4; k++) {
            const q = idx + dirs[k];
            const cq = color[q];
            if (cq === EMPTY) {
                if (mark[q] !== g) {
                    mark[q] = g;
                    if (++found >= max) return found;
                }
            } else if (cq === o && this.inAtari(head[q])) return max;
        }
        const seen = this.seenHeads;
        let nSeen = 0;
        for (let k = 0; k < 4; k++) {
            const q = idx + dirs[k];
            if (color[q] !== c) continue;
            const h = head[q];
            let dup = false;
            for (let i = 0; i < nSeen; i++) if (seen[i] === h) dup = true;
            if (dup) continue;
            seen[nSeen++] = h;
            let s = h;
            do {
                for (let j = 0; j < 4; j++) {
                    const e = s + dirs[j];
                    if (color[e] === EMPTY && mark[e] !== g) {
                        mark[e] = g;
                        if (++found >= max) return found;
                    }
                }
                s = this.nxt[s];
            } while (s !== h);
        }
        return found;
    }

    /** c 下在 idx 會不會變成自叫吃（不提子、下完只剩一口氣）：是的話回傳那串的子數，否則 0 */
    selfAtari(idx: number, c: number): number {
        if (this.libsAfter(idx, c, 2) >= 2) return 0;
        let size = 1;
        const color = this.color;
        const head = this.head;
        const dirs = this.dirs;
        const seen = this.seenHeads;
        let nSeen = 0;
        for (let k = 0; k < 4; k++) {
            const q = idx + dirs[k];
            if (color[q] !== c) continue;
            const h = head[q];
            let dup = false;
            for (let i = 0; i < nSeen; i++) if (seen[i] === h) dup = true;
            if (dup) continue;
            seen[nSeen++] = h;
            size += this.stones[h];
        }
        return size;
    }

    /** c 下在 idx 會把旁邊某塊對方棋叫吃（那塊現在剛好兩口氣） */
    putsInAtari(idx: number, c: number): boolean {
        const o = 3 - c;
        for (let k = 0; k < 4; k++) {
            const q = idx + this.dirs[k];
            if (this.color[q] === o && !this.inAtari(this.head[q]) && this.libertyCount(this.head[q], 3) === 2) return true;
        }
        return false;
    }

    /** idx 的 3×3 鄰域編碼（8 個點各 2 位元：空 0、黑 1、白 2、外 3） */
    pat3(idx: number): number {
        const color = this.color;
        const S = this.S;
        return (
            color[idx - S - 1] |
            (color[idx - S] << 2) |
            (color[idx - S + 1] << 4) |
            (color[idx - 1] << 6) |
            (color[idx + 1] << 8) |
            (color[idx + S - 1] << 10) |
            (color[idx + S] << 12) |
            (color[idx + S + 1] << 14)
        );
    }

    /**
     * 快速數子（隨機對局結束時用）：子算該方；空點只看四鄰，只碰到一方算那一方。
     * owner 有給就填每點歸屬（黑 1、白 -1、公氣 0，外框索引）。回傳黑 − 白（不含貼目）。
     */
    scoreFast(owner?: Int8Array): number {
        const color = this.color;
        const dirs = this.dirs;
        const toPoint = this.geo.toPoint;
        let score = 0;
        for (let idx = this.S; idx < this.N - this.S; idx++) {
            const c = color[idx];
            if (c === OFF) continue;
            let v = 0;
            if (c === BLACK) v = 1;
            else if (c === WHITE) v = -1;
            else {
                let near = 0;
                for (let k = 0; k < 4; k++) {
                    const cq = color[idx + dirs[k]];
                    if (cq === BLACK) near |= 1;
                    else if (cq === WHITE) near |= 2;
                }
                v = near === 1 ? 1 : near === 2 ? -1 : 0;
            }
            score += v;
            if (owner && toPoint[idx] >= 0) owner[idx] = v;
        }
        return score;
    }
}
