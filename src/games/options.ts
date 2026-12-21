/*
 * 開房時可以選的遊戲設定（時間、電腦棋力、規則變體）。
 * 房主在建立房間或等待畫面裡選，開局時存進牌局。
 * 有些選項彼此有關（例如五子棋的 19 路只給自由規則），用 visible、when 表示。
 */
import type { GameType } from '../types';
import { XQ_CLOCKS, XQ_DEFAULT_CLOCK } from './xiangqi/game';
import { GM_CLOCKS, GM_DEFAULT_CLOCK } from './gomoku/game';
import { DC_CLOCKS, DC_DEFAULT_CLOCK } from './darkchess/game';
import { CH_CLOCKS, CH_DEFAULT_CLOCK } from './chess/game';
import { ARMY_DEFAULT_SETUP, ARMY_DEFAULT_STEP, ARMY_SETUP_TIMES, ARMY_STEPS } from './army/game';
import { RULE_CHOICES } from './army/pieces';
import { COLOR_CHOICES, GO_CLOCKS, GO_DEFAULT_CLOCK, HANDICAP_CHOICES, KOMI_CHOICES, SIZE_CHOICES, UNDO_CHOICES } from './go/game';
import { MAX_HANDICAP, isBoardSize } from './go/rules';
import { SEVENS_OPTION_DEFS } from './sevens';
import { SHOW_HAND_OPTIONS } from './showhand/rules';
import { WEREWOLF_OPTIONS } from './werewolf/rules';

type Values = Record<string, string>;

export interface OptionChoice {
    value: string;
    label: string;
    /** 只有在這個條件下才能選（依前面的設定、有沒有電腦） */
    when?: (values: Values, withBots: boolean) => boolean;
}

export interface OptionDef {
    key: string;
    label: string;
    choices: OptionChoice[];
    default: string;
    /** 只有「人數不足由電腦補足」時才有意義 */
    botOnly?: boolean;
    /** 什麼時候顯示這個設定（預設一直顯示） */
    visible?: (values: Values, withBots: boolean) => boolean;
}

export const LEVEL_OPTION: OptionDef = {
    key: 'level',
    label: '電腦棋力',
    choices: [
        { value: '1', label: '入門' },
        { value: '2', label: '普通' },
        { value: '3', label: '困難' },
    ],
    default: '2',
    botOnly: true,
};

function tableClock(timedLabel: string): OptionDef {
    return {
        key: 'clock', label: '出手時間', default: 'none',
        choices: [
            { value: 'none', label: '不計時' },
            { value: 'standard', label: timedLabel },
        ],
    };
}

export const GAME_OPTIONS: Partial<Record<GameType, OptionDef[]>> = {
    big_two: [tableClock('每手 20 秒')],
    mahjong: [tableClock('打牌 15 秒、吃碰槓胡 10 秒')],
    army_chess: [
        ...RULE_CHOICES.map(r => ({
            key: r.key,
            label: r.label,
            choices: r.choices.map(([value, label]) => ({ value, label })),
            default: r.choices[0][0],
        })),
        {
            key: 'setup',
            label: '佈陣時間',
            choices: Object.entries(ARMY_SETUP_TIMES).map(([value, c]) => ({ value, label: c.label })),
            default: ARMY_DEFAULT_SETUP,
        },
        {
            key: 'step',
            label: '每步時間',
            choices: Object.entries(ARMY_STEPS).map(([value, c]) => ({ value, label: c.label })),
            default: ARMY_DEFAULT_STEP,
        },
        LEVEL_OPTION,
    ],
    go: [
        {
            key: 'size',
            label: '棋盤',
            choices: SIZE_CHOICES.map(([value, label]) => ({ value, label })),
            default: '19',
        },
        {
            key: 'handicap',
            label: '對局',
            choices: HANDICAP_CHOICES.map(([value, label]) => ({
                value,
                label,
                when: (v: Values) => {
                    const size = Number(v.size);
                    return Number(value) <= (isBoardSize(size) ? MAX_HANDICAP[size] : 9);
                },
            })),
            default: '0',
        },
        {
            key: 'komi',
            label: '貼目',
            choices: KOMI_CHOICES.map(([value, label]) => ({
                value,
                // 台灣小棋盤慣例：19 路和標準一樣，只在 9、13 路顯示實際的勝負子數
                label: value === 'tw' ? '台灣小棋盤慣例（13 路黑 87 子勝、9 路 42 子勝）' : label,
                when: (v: Values) => value !== 'tw' || v.size !== '19',
            })),
            default: 'std',
            visible: v => v.handicap === '0',
        },
        {
            key: 'color',
            label: '執黑',
            choices: COLOR_CHOICES.map(([value, label]) => ({ value, label: value === 'random' ? '隨機（猜先）' : label })),
            default: 'random',
        },
        {
            key: 'clock',
            label: '時間',
            choices: Object.entries(GO_CLOCKS).map(([value, c]) => ({ value, label: c.label })),
            default: GO_DEFAULT_CLOCK,
        },
        {
            key: 'undo',
            label: '悔棋',
            choices: UNDO_CHOICES.map(([value, label]) => ({ value, label })),
            default: 'off',
            visible: (_v, withBots) => !withBots,
        },
        LEVEL_OPTION,
    ],
    chess: [
        {
            key: 'clock',
            label: '時間',
            choices: Object.entries(CH_CLOCKS).map(([value, c]) => ({ value, label: c.label })),
            default: CH_DEFAULT_CLOCK,
        },
        LEVEL_OPTION,
    ],
    chinese_dark_chess: [
        {
            key: 'clock',
            label: '時間',
            choices: Object.entries(DC_CLOCKS).map(([value, c]) => ({ value, label: c.label })),
            default: DC_DEFAULT_CLOCK,
        },
        LEVEL_OPTION,
    ],
    chinese_checkers_2: [
        {
            key: 'clock',
            label: '時間',
            choices: Object.entries(XQ_CLOCKS).map(([value, c]) => ({ value, label: c.label })),
            default: XQ_DEFAULT_CLOCK,
        },
        LEVEL_OPTION,
    ],
    gomoku: [
        {
            key: 'rule',
            label: '規則',
            choices: [
                { value: 'free', label: '自由（長連也算贏）' },
                { value: 'standard', label: '無禁手（恰好五子才算）' },
                { value: 'renju', label: '連珠（黑方有禁手）' },
            ],
            default: 'free',
        },
        {
            key: 'opening',
            label: '開局',
            choices: [
                { value: 'none', label: '無（黑方先下）' },
                { value: 'swap2', label: 'Swap2 交換', when: (v, withBots) => !withBots && v.rule !== 'renju' },
                { value: 'rif', label: '三手交換＋五手兩打', when: (v, withBots) => !withBots && v.rule === 'renju' },
            ],
            default: 'none',
            visible: (_v, withBots) => !withBots,
        },
        {
            key: 'size',
            label: '棋盤',
            choices: [
                { value: '15', label: '15 路' },
                { value: '19', label: '19 路', when: v => v.rule === 'free' && v.opening === 'none' },
            ],
            default: '15',
        },
        {
            key: 'hints',
            label: '禁手提示',
            choices: [
                { value: 'on', label: '顯示禁手點' },
                { value: 'off', label: '不顯示（下到禁手直接判負）' },
            ],
            default: 'on',
            visible: v => v.rule === 'renju',
        },
        {
            key: 'clock',
            label: '時間',
            choices: Object.entries(GM_CLOCKS).map(([value, c]) => ({ value, label: c.label })),
            default: GM_DEFAULT_CLOCK,
        },
        LEVEL_OPTION,
    ],
    // 牌七：觀戰用房間本身的「允許自由觀戰」，這裡不重複
    sevens: SEVENS_OPTION_DEFS.filter(d => d.key !== 'spectate'),
    show_hand: [
        {
            key: 'seats', label: '桌位',
            choices: [
                { value: 'auto', label: '2～6 人（電腦補到 6 人）' },
                ...[2, 3, 4, 5, 6].map(n => ({ value: String(n), label: `${n} 人桌` })),
            ],
            default: 'auto',
        },
        ...SHOW_HAND_OPTIONS.filter(d => d.key !== 'spectators'),
    ],
    // 狼人殺：人數決定板子（6～12 人），觀戰用房間本身的設定
    werewolf: WEREWOLF_OPTIONS,
};

const allowed = (def: OptionDef, values: Values, withBots: boolean) => def.choices.filter(c => !c.when || c.when(values, withBots));

/** 這個遊戲有沒有開房設定（只有已經做好的遊戲才有；還在開發中的遊戲不顯示） */
export const hasOptions = (gameType: GameType) => !!GAME_OPTIONS[gameType];

/** 有固定桌子人數設定的遊戲：依設定決定房間的人數上下限 */
export function tableSizeOf(gameType: GameType, options: Values | undefined): number | null {
    if (gameType === 'show_hand') {
        const seats = resolveOptions(gameType, options).seats;
        return seats === 'auto' ? null : Number(seats);
    }
    if (gameType === 'werewolf') {
        const players = resolveOptions(gameType, options).players;
        return players === 'auto' ? null : Number(players);
    }
    if (gameType !== 'sevens') return null;
    return resolveOptions(gameType, options).players === '3' ? 3 : 4;
}
const defsOf = (gameType: GameType) => (hasOptions(gameType) ? GAME_OPTIONS[gameType] ?? [] : []);

/**
 * 補上沒選的設定（用預設值），丟掉不認得或現在不能選的值。
 * 依清單順序處理，後面的設定可以看前面已經整理好的值。
 */
export function resolveOptions(gameType: GameType, picked: Values | undefined, withBots = false): Values {
    const out: Values = {};
    for (const def of defsOf(gameType)) {
        const choices = allowed(def, out, withBots);
        const v = picked?.[def.key];
        if (v && choices.some(c => c.value === v)) out[def.key] = v;
        else out[def.key] = choices.some(c => c.value === def.default) ? def.default : choices[0]?.value ?? def.default;
    }
    return out;
}

/** 畫面上要顯示的設定、各自能選的值和目前的值 */
export function visibleOptions(gameType: GameType, picked: Values | undefined, withBots: boolean) {
    const values = resolveOptions(gameType, picked, withBots);
    return defsOf(gameType)
        .filter(def => (!def.botOnly || withBots) && (!def.visible || def.visible(values, withBots)))
        .map(def => ({ def, choices: allowed(def, values, withBots), value: values[def.key] }));
}

/** 等待畫面、大廳顯示用的設定摘要，例如「局時 10 分・讀秒 30 秒・電腦普通」 */
export function describeOptions(gameType: GameType, picked: Values | undefined, withBots: boolean): string {
    return visibleOptions(gameType, picked, withBots)
        .map(({ def, choices, value }) => {
            const label = choices.find(c => c.value === value)?.label ?? '';
            return def.botOnly ? `電腦${label}` : label;
        })
        .join('・');
}
