/*
 * 基本戰術（純函式）：蒙地卡羅的隨機對局常看不出「叫吃放著不管」的後果（對方會逃出去、斷點會連回去），
 * 電腦想完之後用這裡補強：
 *   - 對方被叫吃的棋串，不提它就能長出三口氣以上逃走（或旁邊有自己被叫吃的棋）：提掉。
 *     斷點上的子（隔開好幾塊己方棋）、順便救活自己被叫吃的棋，價值更高。
 *   - 自己被叫吃的兩子以上棋串，長出去有三口氣以上：長出去（只剩兩口氣的會被征子，交給搜尋判斷）。
 * 價值 = 子數（最多算 4）＋多隔開的己方棋塊數＋順便救活的己方子數；價值 2 以上才算急所。
 */
import { chainsOf, neighbors, other, toCells, type Stone } from './rules';
import { libertiesAfter } from './scoring';

export interface UrgentMove {
    /** 點 */
    move: number;
    value: number;
    kind: 'capture' | 'escape';
}

/** 價值至少這麼多才算急所 */
export const URGENT_MIN = 2;

/**
 * color 這一方的急所，價值由高到低。legal 是可以下的點（已排除禁著與全局同形）；
 * skip 裡的己方棋（例如判定已死的子）不救。
 */
export function urgentMoves(board: string, n: number, color: Stone, legal: ReadonlySet<number>, skip?: ReadonlySet<number>): UrgentMove[] {
    const cells = toCells(board, n);
    const opp = other(color);
    const chains = chainsOf(board, n);
    const chainOf = new Int32Array(n * n).fill(-1);
    chains.forEach((ch, i) => {
        for (const s of ch.stones) chainOf[s] = i;
    });
    const best = new Map<number, UrgentMove>();
    const add = (m: UrgentMove) => {
        const old = best.get(m.move);
        if (!old || old.value < m.value) best.set(m.move, m);
    };
    for (const ch of chains) {
        if (ch.liberties.length !== 1) continue;
        const lib = ch.liberties[0];
        if (!legal.has(lib)) continue;
        const size = Math.min(ch.stones.length, 4);
        if (ch.color === opp) {
            // 旁邊的己方棋串有幾塊、其中被叫吃的有多少子
            const around = new Set<number>();
            let rescued = 0;
            for (const s of ch.stones) {
                for (const q of neighbors(n, s)) {
                    const j = chainOf[q];
                    if (j < 0 || chains[j].color !== color || around.has(j)) continue;
                    around.add(j);
                    if (chains[j].liberties.length === 1) rescued += Math.min(chains[j].stones.length, 4);
                }
            }
            const escapes = libertiesAfter(cells, n, lib, opp) >= 3;
            if (!escapes && !rescued) continue;
            // 只提一子時，提完自己那顆要有兩口氣以上（劫、倒撲交給搜尋）
            if (ch.stones.length < 2 && libertiesAfter(cells, n, lib, color) < 2) continue;
            add({ move: lib, value: size + Math.max(0, around.size - 1) + rescued, kind: 'capture' });
        } else if (ch.stones.length >= 2 && !skip?.has(ch.stones[0])) {
            if (libertiesAfter(cells, n, lib, color) >= 3) add({ move: lib, value: size + 1, kind: 'escape' });
        }
    }
    return [...best.values()].filter(m => m.value >= URGENT_MIN).sort((a, b) => b.value - a.value || a.move - b.move);
}
