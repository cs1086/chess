import type { SevensOptions, SevensSettleMode } from './types';

/*
 * 牌七的開房選項（規格 §6.4）。
 * - 開局時傳 Partial<SevensOptions>（缺的用預設值），或用 optionsFromRoom 把房間設定的字串轉過來。
 * - 選了互找差額時，加倍規則和「超過 40 點加倍」一律關閉。
 */

export type PlayerCount = 3 | 4;

/** 一場打幾局：四人局 1／4／8／12（預設 8）、三人局 1／3／6／9（預設 6） */
export const ROUND_CHOICES: Record<PlayerCount, number[]> = { 4: [1, 4, 8, 12], 3: [1, 3, 6, 9] };
export const DEFAULT_ROUNDS: Record<PlayerCount, number> = { 4: 8, 3: 6 };
export const TURN_SECONDS_CHOICES = [0, 10, 15, 20, 30];
export const BASE_CHOICES = [1, 5, 10, 50];
export const BOT_LEVELS = [1, 2, 3];
const MAX_BASE = 1000;

export const DEFAULT_OPTIONS: SevensOptions = {
    base: 1,
    turnSeconds: 0,
    doubling: true,
    over40: false,
    noAceKingFirstCover: false,
    chop: false,
    settle: 'winner',
    spectators: false,
    botTakeover: true,
    botLevel: 3,
};

export interface SevensCreateOptions extends Partial<SevensOptions> {
    /** 一場打幾局；沒給或不在可選範圍內時用預設 */
    rounds?: number;
}

/** 數字（Firebase 讀回來可能變成字串） */
export function toNumber(v: unknown, fallback: number): number {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string' && v.trim() !== '') {
        const n = Number(v);
        if (Number.isFinite(n)) return n;
    }
    return fallback;
}

/** 開關（也接受 'on'／'off'、'true'／'false'） */
export function toFlag(v: unknown, fallback: boolean): boolean {
    if (typeof v === 'boolean') return v;
    if (v === 'on' || v === 'true' || v === 1 || v === '1') return true;
    if (v === 'off' || v === 'false' || v === 0 || v === '0') return false;
    return fallback;
}

const pick = (v: unknown, allowed: number[], fallback: number) => {
    const n = toNumber(v, fallback);
    return allowed.includes(n) ? n : fallback;
};

/** 補齊選項、丟掉不合法的值；互找差額時關閉兩種加倍 */
export function resolveSevensOptions(input: unknown): SevensOptions {
    const raw = (input !== null && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    const d = DEFAULT_OPTIONS;
    const base = Math.floor(toNumber(raw.base, d.base));
    const settle: SevensSettleMode = raw.settle === 'diff' ? 'diff' : 'winner';
    return {
        base: base >= 1 && base <= MAX_BASE ? base : d.base,
        turnSeconds: pick(raw.turnSeconds, TURN_SECONDS_CHOICES, d.turnSeconds),
        doubling: settle === 'winner' && toFlag(raw.doubling, d.doubling),
        over40: settle === 'winner' && toFlag(raw.over40, d.over40),
        noAceKingFirstCover: toFlag(raw.noAceKingFirstCover, d.noAceKingFirstCover),
        chop: toFlag(raw.chop, d.chop),
        settle,
        spectators: toFlag(raw.spectators, d.spectators),
        botTakeover: toFlag(raw.botTakeover, d.botTakeover),
        botLevel: pick(raw.botLevel, BOT_LEVELS, d.botLevel),
    };
}

/** 一場的局數：不在可選範圍內就用該人數的預設 */
export function resolveRounds(rounds: unknown, players: number): number {
    const count: PlayerCount = players === 3 ? 3 : 4;
    return pick(rounds, ROUND_CHOICES[count], DEFAULT_ROUNDS[count]);
}

// ---------- 房間設定畫面 ----------

type Values = Record<string, string>;

/** 與 src/games/options.ts 的 OptionDef 同樣的形狀，可以直接放進 GAME_OPTIONS */
export interface SevensOptionDef {
    key: string;
    label: string;
    choices: { value: string; label: string; when?: (values: Values, withBots: boolean) => boolean }[];
    default: string;
    botOnly?: boolean;
    visible?: (values: Values, withBots: boolean) => boolean;
}

const onOff = (on: string, off: string) => [{ value: 'on', label: on }, { value: 'off', label: off }];
const isWinnerTakesAll = (v: Values) => v.settle !== 'diff';

/** 房間設定（依序處理，後面的設定看得到前面的值） */
export const SEVENS_OPTION_DEFS: SevensOptionDef[] = [
    { key: 'players', label: '人數', choices: [{ value: '4', label: '四人' }, { value: '3', label: '三人' }], default: '4' },
    {
        key: 'rounds4',
        label: '局數',
        choices: ROUND_CHOICES[4].map(n => ({ value: String(n), label: `${n} 局` })),
        default: String(DEFAULT_ROUNDS[4]),
        visible: v => v.players !== '3',
    },
    {
        key: 'rounds3',
        label: '局數',
        choices: ROUND_CHOICES[3].map(n => ({ value: String(n), label: `${n} 局` })),
        default: String(DEFAULT_ROUNDS[3]),
        visible: v => v.players === '3',
    },
    { key: 'base', label: '底分', choices: BASE_CHOICES.map(n => ({ value: String(n), label: `底分 ${n}` })), default: String(DEFAULT_OPTIONS.base) },
    {
        key: 'turn',
        label: '出手時間',
        choices: TURN_SECONDS_CHOICES.map(n => ({ value: String(n), label: n ? `每手 ${n} 秒` : '不計時' })),
        default: String(DEFAULT_OPTIONS.turnSeconds),
    },
    { key: 'settle', label: '結算方式', choices: [{ value: 'winner', label: '贏家通吃' }, { value: 'diff', label: '互找差額' }], default: 'winner' },
    { key: 'doubling', label: '加倍規則', choices: onOff('脫手 ×2、尾張七 ×4', '不加倍'), default: 'on', visible: isWinnerTakesAll },
    { key: 'over40', label: '超過 40 點加倍', choices: onOff('超過 40 點的輸家 ×2', '不加倍'), default: 'off', visible: isWinnerTakesAll },
    { key: 'firstCover', label: '首張蓋牌', choices: onOff('不得蓋 A、K', '不限制'), default: 'off' },
    { key: 'chop', label: '斬龍', choices: onOff('斬龍模式', '一般'), default: 'off' },
    { key: 'spectate', label: '觀戰', choices: onOff('允許觀戰', '不允許觀戰'), default: 'off' },
    { key: 'takeover', label: '電腦接手', choices: onOff('斷線或離開時電腦接手', '不接手'), default: 'on' },
    {
        key: 'level',
        label: '電腦難度',
        choices: [{ value: '1', label: '簡單' }, { value: '2', label: '標準' }, { value: '3', label: '困難' }],
        default: String(DEFAULT_OPTIONS.botLevel),
        botOnly: true,
    },
];

/** 房間設定的字串 → 開局選項（局數依實際人數） */
export function optionsFromRoom(values: Values | undefined, players: number): SevensCreateOptions {
    const v = values ?? {};
    const options = resolveSevensOptions({
        base: v.base,
        turnSeconds: v.turn,
        doubling: v.doubling,
        over40: v.over40,
        noAceKingFirstCover: v.firstCover,
        chop: v.chop,
        settle: v.settle,
        spectators: v.spectate,
        botTakeover: v.takeover,
        botLevel: v.level,
    });
    return { ...options, rounds: resolveRounds(players === 3 ? v.rounds3 : v.rounds4, players) };
}
