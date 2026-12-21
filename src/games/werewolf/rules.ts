import type { WwRules, WwWinMode, WwWitchSelf } from './types';
import { MAX_PLAYERS, MIN_PLAYERS, boardName, boardRoles, boardSummary, type FourthGod } from './roles';

/*
 * 狼人殺的開房選項。房間裡存的是字串（見 games/options.ts），開局時用 rulesFromRoom 轉成這一局的規則。
 * 預設不計時：發言、夜晚、投票都等玩家自己按；玩家離線太久時由系統代為行動。
 */

/** 計時：每人發言秒數；夜晚、投票等其他步驟跟著固定秒數 */
export const SPEECH_CHOICES = [0, 60, 90, 120];
const TIMED = { nightSeconds: 30, witchSeconds: 20, voteSeconds: 15, choiceSeconds: 15, wordsSeconds: 60 };

export interface WwOptionDef {
    key: string;
    label: string;
    choices: { value: string; label: string }[];
    default: string;
    /** 只在某些設定下顯示 */
    visible?: (values: Record<string, string>) => boolean;
}

const playersLabel = (n: number) => `${n} 人局（${boardName(boardRoles(n))}）`;

export const WEREWOLF_OPTIONS: WwOptionDef[] = [
    {
        key: 'players', label: '人數',
        choices: [
            { value: 'auto', label: `${MIN_PLAYERS}～${MAX_PLAYERS} 人（電腦補到 ${MAX_PLAYERS} 人）` },
            ...Array.from({ length: MAX_PLAYERS - MIN_PLAYERS + 1 }, (_, i) => MIN_PLAYERS + i)
                .map(n => ({ value: String(n), label: playersLabel(n) })),
        ],
        default: 'auto',
    },
    {
        key: 'fourth', label: '第四位神職',
        choices: [
            { value: 'idiot', label: '白痴（預女獵白）' },
            { value: 'guard', label: '守衛（預女獵守）' },
        ],
        default: 'idiot',
        // 10 人以上才有第四位神職
        visible: v => v.players === 'auto' || Number(v.players) >= 10,
    },
    {
        key: 'sheriff', label: '警長',
        choices: [
            { value: 'auto', label: '10 人以上競選警長' },
            { value: 'on', label: '一律競選警長' },
            { value: 'off', label: '不競選警長' },
        ],
        default: 'auto',
    },
    {
        key: 'witch', label: '女巫自救',
        choices: [
            { value: 'never', label: '不能自救' },
            { value: 'first', label: '只有第一夜可以自救' },
            { value: 'always', label: '可以自救' },
        ],
        default: 'never',
    },
    {
        key: 'win', label: '勝負',
        choices: [
            { value: 'side', label: '屠邊（殺光平民或殺光神職）' },
            { value: 'all', label: '屠城（殺光所有好人）' },
        ],
        default: 'side',
    },
    {
        key: 'clock', label: '發言時間',
        choices: SPEECH_CHOICES.map(s => ({ value: s ? String(s) : 'none', label: s ? `每人 ${s} 秒（夜晚 ${TIMED.nightSeconds} 秒、投票 ${TIMED.voteSeconds} 秒）` : '不計時' })),
        default: 'none',
    },
];

const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
    typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;

/** 依開局人數與房間設定決定這一局的規則 */
export function rulesFromRoom(options: Record<string, string> | undefined, players: number): Omit<WwRules, 'spectators'> {
    const o = options ?? {};
    const fourth = pick<FourthGod>(o.fourth, ['idiot', 'guard'], 'idiot');
    const roles = boardRoles(players, fourth);
    const sheriffMode = pick(o.sheriff, ['auto', 'on', 'off'], 'auto');
    const speech = Number(o.clock);
    const speechSeconds = SPEECH_CHOICES.includes(speech) ? speech : 0;
    return {
        roles,
        board: boardName(roles),
        sheriff: sheriffMode === 'on' || (sheriffMode === 'auto' && players >= 10),
        witchSelf: pick<WwWitchSelf>(o.witch, ['never', 'first', 'always'], 'never'),
        win: pick<WwWinMode>(o.win, ['side', 'all'], 'side'),
        speechSeconds,
        ...(speechSeconds ? TIMED : { nightSeconds: 0, witchSeconds: 0, voteSeconds: 0, choiceSeconds: 0, wordsSeconds: 0 }),
    };
}

/** 規則畫面的摘要 */
export function rulesSummary(rules: WwRules): string[] {
    const witch = { never: '女巫不能自救', first: '女巫只有第一夜可以自救', always: '女巫可以自救' }[rules.witchSelf];
    return [
        `${rules.roles.length} 人局 · ${rules.board} · ${boardSummary(rules.roles)}`,
        rules.win === 'side' ? '屠邊：狼人殺光所有平民或所有神職就獲勝' : '屠城：狼人要殺光所有好人才獲勝',
        rules.sheriff ? '第一天先競選警長，警長投票算 1.5 票' : '不競選警長',
        witch,
        rules.speechSeconds ? `每人發言 ${rules.speechSeconds} 秒、夜晚行動 ${rules.nightSeconds} 秒、投票 ${rules.voteSeconds} 秒` : '不計時：等玩家自己完成；離線太久由系統代為行動',
    ];
}

/** 從 Firebase 讀回來的規則：補齊、修正不合法的值 */
export function normalizeRules(raw: Record<string, unknown>, roles: WwRules['roles']): WwRules {
    const num = (v: unknown, fallback: number) => {
        const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
        return Number.isFinite(n) && n >= 0 ? n : fallback;
    };
    return {
        roles,
        board: typeof raw.board === 'string' ? raw.board : boardName(roles),
        sheriff: raw.sheriff === true || raw.sheriff === 'true',
        witchSelf: pick<WwWitchSelf>(raw.witchSelf, ['never', 'first', 'always'], 'never'),
        win: pick<WwWinMode>(raw.win, ['side', 'all'], 'side'),
        speechSeconds: num(raw.speechSeconds, 0),
        nightSeconds: num(raw.nightSeconds, 0),
        witchSeconds: num(raw.witchSeconds, 0),
        voteSeconds: num(raw.voteSeconds, 0),
        choiceSeconds: num(raw.choiceSeconds, 0),
        wordsSeconds: num(raw.wordsSeconds, 0),
        spectators: raw.spectators === true || raw.spectators === 'true',
    };
}
