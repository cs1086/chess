import type {
    ShowHandCapMode, ShowHandCompare, ShowHandDeckOption, ShowHandFoldedCards, ShowHandMatchMode, ShowHandRules,
    ShowHandSuitOrder, ShowHandTiming
} from './types';
import { deckSizeFor } from './cards';

/*
 * 規則選項（規格 §7.3）與各輪上限的計算（§3.2–3.3）。
 * - 開局時傳 Partial<ShowHandRules>（缺的用預設值），或用 rulesFromRoom 把房間設定的字串轉過來。
 * - 預設就是規格 §0.1 的台灣常見 28 張版。
 */

export const DEFAULT_RULES: Omit<ShowHandRules, 'deckSize'> = {
    deck: 'auto',
    showHandFrom: 'fourth',
    cap: 'full',
    limitUnits: 20,
    aceLow: false,
    flushOverFullHouse: false,
    chooseUp: false,
    mustOpen: false,
    ante: 100,
    startUnits: 100,
    mode: 'hands',
    totalHands: 20,
    doubleEvery: 10,
    turnSeconds: 0,
    chooseSeconds: 10,
    timeBankSeconds: 60,
    spectators: false,
    botTakeover: true,
    compare: 'kicker',
    suits: 'tw',
    foldedCards: 'keep',
    botLevel: 2,
};

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 6;
export const ANTE_CHOICES = [10, 50, 100, 500];
export const HAND_CHOICES = [10, 20, 30];
export const TURN_SECONDS_CHOICES = [0, 10, 15, 20, 30];
export const LIMIT_UNIT_CHOICES = [10, 20, 50];

const DECKS: ShowHandDeckOption[] = ['auto', '32', '52'];
const TIMINGS: ShowHandTiming[] = ['fourth', 'fifth', 'any'];
const CAPS: ShowHandCapMode[] = ['full', 'half', 'limit', 'free'];
const MODES: ShowHandMatchMode[] = ['hands', 'knockout', 'casual'];
const COMPARES: ShowHandCompare[] = ['kicker', 'main'];
const SUIT_ORDERS: ShowHandSuitOrder[] = ['tw', 'cn'];
const FOLDED: ShowHandFoldedCards[] = ['keep', 'hide'];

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

function pick<T extends string>(v: unknown, allowed: T[], fallback: T): T {
    return typeof v === 'string' && (allowed as string[]).includes(v) ? (v as T) : fallback;
}

function intIn(v: unknown, fallback: number, min: number, max: number): number {
    const n = Math.round(toNumber(v, fallback));
    return n >= min && n <= max ? n : fallback;
}

/** 補齊、檢查規則；牌數依開場人數決定（自動：6 人 32 張，其他 28 張） */
export function makeRules(partial: Partial<ShowHandRules> | Record<string, unknown> | undefined, seats: number): ShowHandRules {
    const r = (partial ?? {}) as Record<string, unknown>;
    const d = DEFAULT_RULES;
    const turnSeconds = intIn(r.turnSeconds, d.turnSeconds, 3, 600);
    const deck = pick(r.deck, DECKS, d.deck);
    return {
        deck,
        deckSize: deckSizeFor(deck, seats),
        showHandFrom: pick(r.showHandFrom, TIMINGS, d.showHandFrom),
        cap: pick(r.cap, CAPS, d.cap),
        limitUnits: intIn(r.limitUnits, d.limitUnits, 1, 10000),
        aceLow: toFlag(r.aceLow, d.aceLow),
        flushOverFullHouse: toFlag(r.flushOverFullHouse, d.flushOverFullHouse),
        chooseUp: toFlag(r.chooseUp, d.chooseUp),
        mustOpen: toFlag(r.mustOpen, d.mustOpen),
        ante: intIn(r.ante, d.ante, 1, 1_000_000),
        startUnits: intIn(r.startUnits, d.startUnits, 1, 100_000),
        mode: pick(r.mode, MODES, d.mode),
        totalHands: intIn(r.totalHands, d.totalHands, 1, 1000),
        doubleEvery: intIn(r.doubleEvery, d.doubleEvery, 1, 1000),
        turnSeconds,
        chooseSeconds: turnSeconds ? intIn(r.chooseSeconds, d.chooseSeconds, 3, 600) : 0,
        timeBankSeconds: turnSeconds ? intIn(r.timeBankSeconds, d.timeBankSeconds, 0, 3600) : 0,
        spectators: toFlag(r.spectators, d.spectators),
        botTakeover: toFlag(r.botTakeover, d.botTakeover),
        compare: pick(r.compare, COMPARES, d.compare),
        suits: pick(r.suits, SUIT_ORDERS, d.suits),
        foldedCards: pick(r.foldedCards, FOLDED, d.foldedCards),
        botLevel: intIn(r.botLevel, d.botLevel, 1, 3),
    };
}

/** 牌數也要合法：讀回來的牌局用（人數已經不一定等於開場人數，所以沿用存下來的牌數） */
export function normalizeRules(raw: Record<string, unknown>, seats: number): ShowHandRules {
    const rules = makeRules(raw, seats);
    const size = toNumber(raw.deckSize, rules.deckSize);
    return { ...rules, deckSize: size === 28 || size === 32 || size === 52 ? size : rules.deckSize };
}

// ---------- 房間設定（大廳的選項） ----------

type Values = Record<string, string>;

/** 跟 games/options.ts 的 OptionDef 同樣的形狀，可以直接放進 GAME_OPTIONS */
export interface ShowHandOptionDef {
    key: string;
    label: string;
    choices: { value: string; label: string; when?: (values: Values, withBots: boolean) => boolean }[];
    default: string;
    botOnly?: boolean;
    visible?: (values: Values, withBots: boolean) => boolean;
}

const onOff = (on: string, off: string) => [
    { value: 'off', label: off },
    { value: 'on', label: on },
];

/** 開房選項：粗體預設值依規格 §7.3 */
export const SHOW_HAND_OPTIONS: ShowHandOptionDef[] = [
    {
        key: 'deck',
        label: '牌組',
        choices: [
            { value: 'auto', label: '自動（2～5 人 28 張、6 人 32 張）' },
            { value: '32', label: '32 張（7～A）' },
            { value: '52', label: '52 張電影版' },
        ],
        default: 'auto',
    },
    {
        key: 'showHandFrom',
        label: '梭哈時機',
        choices: [
            { value: 'fourth', label: '第 4 張起' },
            { value: 'fifth', label: '僅第 5 張' },
            { value: 'any', label: '不限' },
        ],
        default: 'fourth',
    },
    {
        key: 'cap',
        label: '上限制度',
        choices: [
            { value: 'full', label: '全梭（籌碼最少者為上限）' },
            { value: 'half', label: '封頂（半梭）' },
            { value: 'limit', label: '固定單局上限' },
            { value: 'free', label: '自由全下（有邊池）' },
        ],
        default: 'full',
    },
    {
        key: 'limitUnits',
        label: '單局上限',
        choices: LIMIT_UNIT_CHOICES.map(n => ({ value: String(n), label: `${n} 倍底注` })),
        default: '20',
        visible: v => v.cap === 'limit',
    },
    { key: 'aceLow', label: 'A 小順', choices: onOff('開（A 可接最小點數）', '關'), default: 'off', visible: v => v.deck !== '52' },
    { key: 'flushOverFullHouse', label: '同花大於葫蘆', choices: onOff('開', '關（葫蘆大）'), default: 'off' },
    { key: 'chooseUp', label: '自選明牌', choices: onOff('開（先發兩張暗牌，自選一張亮）', '關'), default: 'off' },
    { key: 'mustOpen', label: '首家須下注', choices: onOff('開（不可過牌）', '關'), default: 'off' },
    {
        key: 'ante',
        label: '底注',
        choices: ANTE_CHOICES.map(n => ({ value: String(n), label: `${n}（起始 ${n * 100}）` })),
        default: '100',
    },
    {
        key: 'mode',
        label: '場次',
        choices: [
            { value: 'hands', label: '局數制' },
            { value: 'knockout', label: '淘汰制（每 10 手底注加倍）' },
            { value: 'casual', label: '休閒（不限手數、自動補籌碼）' },
        ],
        default: 'hands',
    },
    {
        key: 'totalHands',
        label: '手數',
        choices: HAND_CHOICES.map(n => ({ value: String(n), label: `${n} 手` })),
        default: '20',
        visible: v => v.mode === 'hands',
    },
    {
        key: 'turnSeconds',
        label: '行動時間',
        choices: TURN_SECONDS_CHOICES.map(n => ({ value: String(n), label: n ? `${n} 秒` : '不計時' })),
        default: String(DEFAULT_RULES.turnSeconds),
    },
    { key: 'spectators', label: '觀戰', choices: [{ value: 'on', label: '允許' }, { value: 'off', label: '禁止' }], default: 'off' },
    { key: 'botTakeover', label: '中途離開', choices: [{ value: 'on', label: '電腦接手' }, { value: 'off', label: '託管（能過就過）' }], default: 'on' },
    {
        key: 'compare',
        label: '比牌方式',
        choices: [
            { value: 'kicker', label: '逐張比（含踢腳）' },
            { value: 'main', label: '只比主牌' },
        ],
        default: 'kicker',
    },
    {
        key: 'suits',
        label: '花色順序',
        choices: [
            { value: 'tw', label: '台灣 ♠>♥>♦>♣' },
            { value: 'cn', label: '大陸 ♠>♥>♣>♦' },
        ],
        default: 'tw',
    },
    {
        key: 'foldedCards',
        label: '棄牌者明牌',
        choices: [
            { value: 'keep', label: '保留（變暗）' },
            { value: 'hide', label: '翻面收走' },
        ],
        default: 'keep',
    },
    {
        key: 'level',
        label: '電腦棋力',
        choices: [
            { value: '1', label: '簡單' },
            { value: '2', label: '普通' },
            { value: '3', label: '困難' },
        ],
        default: '2',
        botOnly: true,
    },
];

/** 把房間設定的字串（SHOW_HAND_OPTIONS 的 key → value）轉成規則 */
export function rulesFromRoom(options: Values | undefined, seats: number): ShowHandRules {
    const o = options ?? {};
    const partial: Record<string, unknown> = {};
    for (const key of ['deck', 'showHandFrom', 'cap', 'mode', 'compare', 'suits', 'foldedCards']) {
        if (o[key] !== undefined) partial[key] = o[key];
    }
    for (const key of ['aceLow', 'flushOverFullHouse', 'chooseUp', 'mustOpen', 'spectators', 'botTakeover']) {
        if (o[key] !== undefined) partial[key] = toFlag(o[key], false);
    }
    for (const key of ['limitUnits', 'ante', 'totalHands', 'turnSeconds']) {
        if (o[key] !== undefined) partial[key] = toNumber(o[key], NaN);
    }
    if (o.level !== undefined) partial.botLevel = toNumber(o.level, NaN);
    if (!TURN_SECONDS_CHOICES.includes(Number(partial.turnSeconds))) delete partial.turnSeconds;
    const rules = makeRules(partial, seats);
    // 只接受選單上有的值，其他一律用預設
    if (!ANTE_CHOICES.includes(rules.ante)) rules.ante = DEFAULT_RULES.ante;
    if (!HAND_CHOICES.includes(rules.totalHands)) rules.totalHands = DEFAULT_RULES.totalHands;
    if (!LIMIT_UNIT_CHOICES.includes(rules.limitUnits)) rules.limitUnits = DEFAULT_RULES.limitUnits;
    return rules;
}

// ---------- 上限 ----------

/** 從第幾輪起可以梭哈：第 4 張起＝第三輪；僅第 5 張＝第四輪；不限＝第一輪 */
export const SHOW_HAND_STREET: Record<ShowHandTiming, number> = { fourth: 3, fifth: 4, any: 1 };

/** 各輪的累計上限是梭哈額的幾分之幾（[分子, 分母]），§3.3 */
const CAP_FRACTIONS: Record<ShowHandTiming, [number, number][]> = {
    fourth: [[1, 4], [1, 2], [1, 1], [1, 1]],
    fifth: [[1, 4], [1, 2], [3, 4], [1, 1]],
    any: [[1, 1], [1, 1], [1, 1], [1, 1]],
};

/** 向下取到 unit 的整數倍 */
export const floorTo = (x: number, unit: number) => Math.floor(x / unit) * unit;

/** 第 street 輪的累計上限 C_r：分數的部分向下取到 U 的倍數；梭哈額本身不取整 */
export function streetCapFor(timing: ShowHandTiming, street: number, handCap: number, unit: number): number {
    const [num, den] = CAP_FRACTIONS[timing][Math.min(4, Math.max(1, street)) - 1];
    if (num === den) return handCap;
    return Math.floor((handCap * num) / (den * unit)) * unit;
}

/** 第 handNo 手的底注：淘汰制每 doubleEvery 手加倍，其他固定 */
export function anteFor(rules: ShowHandRules, handNo: number): number {
    if (rules.mode !== 'knockout') return rules.ante;
    const doublings = Math.min(30, Math.floor(Math.max(0, handNo - 1) / rules.doubleEvery));
    return rules.ante * 2 ** doublings;
}

/** 起始籌碼 */
export const startChipsOf = (rules: ShowHandRules) => rules.ante * rules.startUnits;

/** 給玩家看的梭哈時機，例如「第 4 張牌發出後」 */
export function showHandTimingText(timing: ShowHandTiming): string {
    if (timing === 'fifth') return '第 5 張牌發出後';
    if (timing === 'fourth') return '第 4 張牌發出後';
    return '任何時候';
}
