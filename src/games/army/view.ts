/*
 * 陸軍棋的資訊模型：每個角色能看到什麼（第 7.3 節）。
 *
 * - 所有人：每枚棋子的位置與顏色、每次戰鬥的結果類型（攻方勝／守方勝／同歸於盡）、司令陣亡後公開的軍旗、
 *   雙方剩餘子數、逾時次數與無碰子計數。
 * - 自己：自己全部棋子的身份（含陣亡的）。
 * - 看不到：對方未公開棋子的身份（含陣亡的），也看不到參戰敵子是什麼。
 * - 明棋：開戰後全部公開；交戰亮子：碰過的子公開；對局結束：全部公開。
 *
 * 棋子編號 id = 方 × 25 + 佈陣位置 k：同一枚棋子整局編號不變（開局時每個點都有子，所以從公開戰報就能追蹤），
 * 編號本身不含任何種類資訊。畫面做動畫、玩家的敵子標記、電腦的推理都用這個編號。
 */
import { HQ, KIND, pointName } from './board';
import { SETUP_POINTS, setupType } from './setup';
import { legalMoves, targetsFrom, whyIllegal, type Move } from './moves';
import {
    BOTH, CAPTURE, CAPTURE_BOMB, FLAG, LOSE, MARSHAL, MOVED, PIECES_PER_SIDE, SIDE_NAME, TYPE_NAME, UNKNOWN, WIN, boardToString,
    codeOf, parseBoard, sideOf, typeOf, type ArmyRules,
} from './pieces';
import type { ArmyEnd, ArmyGame, ArmyRecord } from './referee';

/** 某個角色看到的對局（可以直接交給畫面或電腦；裡面沒有他不該知道的東西） */
export interface ArmyView {
    /** 誰的視角：0 紅、1 黑、-1 觀戰 */
    viewer: number;
    rules: ArmyRules;
    /** 60 字元盤面：看得到的棋子寫種類（紅大寫、黑小寫），看不到的敵子是 'X'／'x'，空點 '.' */
    board: string;
    /** 每個點上的棋子編號（方 × 25 + 佈陣位置），空點 -1 */
    ids: number[];
    turn: number;
    /** 公開戰報 */
    log: ArmyRecord[];
    /** 看得到的佈陣：自己的（明棋、對局結束後雙方都有）；看不到的是 '' */
    setups: string[];
    quiet: number;
    timeouts: number[];
    /** 已公開的軍旗位置（各方；-1 還沒公開） */
    flagAt: number[];
    /** 雙方剩下幾枚棋子 */
    alive: number[];
    /** 自己陣亡的棋子種類（依位階由大到小）；觀戰者是空的 */
    lost: number[];
    end: ArmyEnd | null;
}

export interface PublicTrack {
    /** 每個點上的棋子編號，空點 -1 */
    ids: Int8Array;
    /** 各枚棋子（編號 0～49）是否動過 */
    moved: Uint8Array;
    /** 各枚棋子公開的種類（0 是還沒公開）：亮旗、亮旗那一戰陣亡的司令、交戰亮子 */
    known: Int8Array;
    /** 各枚棋子是否已陣亡 */
    dead: Uint8Array;
}

/** 開局時每個點的棋子編號 */
export function startIds(): Int8Array {
    const ids = new Int8Array(60).fill(-1);
    for (let side = 0; side < 2; side++) SETUP_POINTS[side].forEach((p, k) => (ids[p] = side * PIECES_PER_SIDE + k));
    return ids;
}

/** 依公開戰報更新一步（ids 等直接改）；只用公開資訊 */
export function trackStep(t: PublicTrack, rec: ArmyRecord): void {
    if (rec.f < 0) return;
    const a = t.ids[rec.f];
    const d = t.ids[rec.t];
    if (a >= 0) t.moved[a] = 1;
    if (a >= 0 && rec.a) t.known[a] = rec.a;
    if (d >= 0 && rec.d) t.known[d] = rec.d;
    const r = rec.r;
    t.ids[rec.f] = -1;
    if (r === MOVED || r === WIN || r === CAPTURE) {
        if (d >= 0) t.dead[d] = 1;
        t.ids[rec.t] = a;
    } else if (r === LOSE) {
        if (a >= 0) t.dead[a] = 1;
    } else if (r === BOTH || r === CAPTURE_BOMB) {
        if (a >= 0) t.dead[a] = 1;
        if (d >= 0) t.dead[d] = 1;
        t.ids[rec.t] = -1;
    }
    // 亮旗：軍旗公開；這一戰陣亡的那一方的子就是司令
    for (const side of [0, 1]) {
        const at = side === 0 ? rec.v0 : rec.v1;
        if (at === undefined || at < 0) continue;
        const flagId = t.ids[at];
        if (flagId >= 0) t.known[flagId] = FLAG;
        for (const id of [a, d]) if (id >= 0 && t.dead[id] && Math.floor(id / PIECES_PER_SIDE) === side) t.known[id] = MARSHAL;
    }
}

/** 從公開戰報追蹤所有棋子（前 upto 筆） */
export function trackPublic(log: ArmyRecord[], upto = log.length): PublicTrack {
    const t: PublicTrack = { ids: startIds(), moved: new Uint8Array(50), known: new Int8Array(50), dead: new Uint8Array(50) };
    for (let i = 0; i < upto && i < log.length; i++) trackStep(t, log[i]);
    return t;
}

/** 棋子編號的種類（知道佈陣時） */
export const typeOfId = (setups: string[], id: number) => setupType(setups[Math.floor(id / PIECES_PER_SIDE)], id % PIECES_PER_SIDE);

/** 某個角色的視角：0 紅、1 黑、其他（-1）是觀戰者 */
export function viewFor(g: ArmyGame, viewer: number): ArmyView {
    const full = parseBoard(g.board);
    const track = trackPublic(g.log);
    const allOpen = !!g.end || g.rules.mode === 'open';
    const setups = g.setups.map((s, side) => (allOpen || side === viewer ? s : ''));
    const b = new Int8Array(60);
    const alive = [0, 0];
    for (let p = 0; p < 60; p++) {
        const code = full[p];
        if (!code) continue;
        const side = sideOf(code);
        alive[side]++;
        const id = track.ids[p];
        const visible = allOpen || side === viewer || (id >= 0 && track.known[id] === typeOf(code));
        b[p] = visible ? code : codeOf(side, UNKNOWN);
    }
    const flagAt = [-1, -1];
    for (const rec of g.log) {
        if (rec.v0 !== undefined) flagAt[0] = rec.v0;
        if (rec.v1 !== undefined) flagAt[1] = rec.v1;
    }
    if (allOpen) {
        for (let side = 0; side < 2; side++) {
            const p = SETUP_POINTS[side][g.setups[side].indexOf('F')];
            if (full[p] === codeOf(side, FLAG)) flagAt[side] = p;
        }
    }
    const lost: number[] = [];
    if (viewer === 0 || viewer === 1) {
        for (let k = 0; k < PIECES_PER_SIDE; k++) if (track.dead[viewer * PIECES_PER_SIDE + k]) lost.push(setupType(g.setups[viewer], k));
        lost.sort((x, y) => y - x);
    }
    return {
        viewer: viewer === 0 || viewer === 1 ? viewer : -1,
        rules: { ...g.rules },
        board: boardToString(b),
        ids: Array.from(track.ids),
        turn: g.turn,
        log: g.log.map(r => ({ ...r })),
        setups,
        quiet: g.quiet,
        timeouts: [...g.timeouts],
        flagAt,
        alive,
        lost,
        end: g.end ? { ...g.end } : null,
    };
}

/**
 * 貓哥透視：視角裡蓋著的棋子實際是什麼（點 → 種類）。
 * 佈陣中看對手目前的草稿（觀戰者兩邊都看），開戰後看完整盤面裡 view 蓋著的敵子。
 */
export function peekTypes(pos: { phase: 'setup' | 'play'; setups: string[]; board: string }, view: ArmyView | null, viewer: number): Record<number, number> {
    const out: Record<number, number> = {};
    if (pos.phase === 'setup') {
        for (let side = 0; side < 2; side++) {
            const setup = pos.setups[side];
            if (side === viewer || !setup || setup.length !== PIECES_PER_SIDE) continue;
            for (let k = 0; k < PIECES_PER_SIDE; k++) {
                const type = setupType(setup, k);
                if (type && type !== UNKNOWN) out[SETUP_POINTS[side][k]] = type;
            }
        }
        return out;
    }
    if (!view) return out;
    const full = parseBoard(pos.board);
    for (let p = 0; p < 60; p++) {
        const ch = view.board[p];
        if ((ch === 'X' || ch === 'x') && full[p]) out[p] = typeOf(full[p]);
    }
    return out;
}

// ---------- 畫面用的小工具（只用視角裡的資訊） ----------

export interface ViewCell {
    side: number;
    /** 種類；看不到是 UNKNOWN */
    type: number;
    /** 棋子編號 */
    id: number;
    /** 在大本營裡（不能再動） */
    stuck: boolean;
}

/** 視角裡某個點上的棋子；空點回傳 null */
export function cellOf(view: ArmyView, p: number): ViewCell | null {
    const ch = view.board[p];
    if (!ch || ch === '.') return null;
    const b = parseBoard(view.board);
    return { side: sideOf(b[p]), type: typeOf(b[p]), id: view.ids[p], stuck: KIND[p] === HQ };
}

/** 輪到自己時，from 這顆棋子能走到的點（畫面亮出落點用）；不是自己的回合回傳空陣列 */
export function viewTargets(view: ArmyView, from: number): number[] {
    if (view.end || view.viewer !== view.turn) return [];
    const b = parseBoard(view.board);
    if (!b[from] || sideOf(b[from]) !== view.viewer) return [];
    return targetsFrom(b, from, view.rules.rail);
}

/** 自己所有合法著法（輪到自己時） */
export function viewLegalMoves(view: ArmyView): Move[] {
    if (view.end || view.viewer !== view.turn) return [];
    return legalMoves(parseBoard(view.board), view.viewer, view.rules.rail);
}

/** 這一步為什麼不能走（給畫面閃一下說明）；合法回傳 null */
export function viewWhyIllegal(view: ArmyView, from: number, to: number): string | null {
    if (view.end) return '對局已經結束';
    if (view.viewer !== 0 && view.viewer !== 1) return '觀戰中不能走棋';
    if (view.viewer !== view.turn) return '還沒輪到你';
    return whyIllegal(parseBoard(view.board), view.viewer, from, to, view.rules.rail);
}

const RESULT_PUBLIC = ['', '攻方勝', '守方勝', '同歸於盡'];

/**
 * 第 i 步的戰報文字。public 是所有人都看得到的；private 是只給當事人的補充（只有參戰的一方才有）。
 * 不會透露對方棋子的名稱，也不會透露是不是炸彈或地雷。
 */
export function describeRecord(view: ArmyView, i: number): { public: string; private: string | null } {
    const rec = view.log[i];
    const side = i % 2;
    if (!rec) return { public: '', private: null };
    if (rec.f < 0) return { public: `${SIDE_NAME[side]}逾時，跳過這一步`, private: null };
    const track = trackPublic(view.log, i);
    const a = track.ids[rec.f];
    const d = track.ids[rec.t];
    const head = `${SIDE_NAME[side][0]} ${pointName(rec.f)}→${pointName(rec.t)}`;
    let text: string;
    if (rec.r === CAPTURE || rec.r === CAPTURE_BOMB) text = `${head} 奪旗！${SIDE_NAME[side]}勝`;
    else if (d < 0) text = head;
    else text = `${head} 攻擊：${RESULT_PUBLIC[rec.r]}`;
    for (const s of [0, 1]) {
        const at = s === 0 ? rec.v0 : rec.v1;
        if (at !== undefined) text += `；${SIDE_NAME[s]}司令陣亡，公開${SIDE_NAME[s]}軍旗：${pointName(at)}`;
    }
    let priv: string | null = null;
    const me = view.viewer;
    const mine = (id: number) => id >= 0 && Math.floor(id / PIECES_PER_SIDE) === me && !!view.setups[me];
    if (d >= 0 && rec.r !== CAPTURE && rec.r !== CAPTURE_BOMB) {
        if (mine(a)) {
            const name = TYPE_NAME[typeOfId(view.setups, a)];
            const outcome = rec.r === WIN ? '獲勝' : rec.r === LOSE ? '陣亡' : '同歸於盡';
            priv = `你的${name}攻擊 ${pointName(rec.t)}：${outcome}`;
        } else if (mine(d)) {
            const name = TYPE_NAME[typeOfId(view.setups, d)];
            const outcome = rec.r === WIN ? '陣亡' : rec.r === LOSE ? '守住' : '同歸於盡';
            priv = `你在 ${pointName(rec.t)} 的${name}被攻擊：${outcome}`;
        }
    }
    return { public: text, private: priv };
}
