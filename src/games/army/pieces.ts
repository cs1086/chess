/*
 * 陸軍棋的棋子、戰鬥判定與房間規則選項（純函式）。
 *
 * 棋子種類 1～9 就是位階（工兵 1 … 司令 9），10 炸彈、11 地雷、12 軍旗；13 是「看不到的敵子」（只出現在視角裡）。
 * 盤面上的棋子代碼 = 方 × 16 + 種類（紅 1～13、黑 17～29），0 是空點。
 * 盤面字串一個點一個字元：紅方大寫、黑方小寫、空點 '.'，字母對照見 TYPE_CHAR。
 */

export const EMPTY = 0;
export const ENGINEER = 1; // 工兵
export const PLATOON = 2; // 排長
export const COMPANY = 3; // 連長
export const BATTALION = 4; // 營長
export const REGIMENT = 5; // 團長
export const BRIGADE = 6; // 旅長
export const DIVISION = 7; // 師長
export const CORPS = 8; // 軍長
export const MARSHAL = 9; // 司令
export const BOMB = 10; // 炸彈
export const MINE = 11; // 地雷
export const FLAG = 12; // 軍旗
export const UNKNOWN = 13; // 看不到的敵子

export const RED = 0;
export const BLACK = 1;
export const SIDE_NAME = ['紅方', '黑方'];

/** 棋子名稱（兩個字） */
export const TYPE_NAME = ['', '工兵', '排長', '連長', '營長', '團長', '旅長', '師長', '軍長', '司令', '炸彈', '地雷', '軍旗', '暗子'];
/** 單字簡稱（小螢幕用） */
export const TYPE_SHORT = ['', '工', '排', '連', '營', '團', '旅', '師', '軍', '司', '炸', '雷', '旗', '？'];
/** 盤面字串用的字母：工 E、排 P、連 C、營 Y、團 T、旅 L、師 D、軍 J、司 S、炸 B、雷 M、旗 F、暗子 X */
export const TYPE_CHAR = ['.', 'E', 'P', 'C', 'Y', 'T', 'L', 'D', 'J', 'S', 'B', 'M', 'F', 'X'];
/** 每方各種棋子的數量（共 25 枚） */
export const TYPE_COUNT = [0, 3, 3, 3, 2, 2, 2, 2, 1, 1, 2, 3, 1];
export const PIECES_PER_SIDE = 25;
/** 所有真正的棋子種類（不含暗子） */
export const ALL_TYPES = [ENGINEER, PLATOON, COMPANY, BATTALION, REGIMENT, BRIGADE, DIVISION, CORPS, MARSHAL, BOMB, MINE, FLAG];

export const codeOf = (side: number, type: number) => (side << 4) | type;
export const typeOf = (code: number) => code & 15;
export const sideOf = (code: number) => code >> 4;
/** 地雷、軍旗永遠不能動（大本營裡的子也不能動，那要看位置） */
export const isMobileType = (type: number) => type >= ENGINEER && type <= BOMB;
/** 有位階的棋子（工兵～司令） */
export const isOfficer = (type: number) => type >= ENGINEER && type <= MARSHAL;

const CHAR_TYPE: Record<string, number> = {};
TYPE_CHAR.forEach((ch, t) => {
    if (t > 0) CHAR_TYPE[ch] = t;
});
/** 字元（大小寫都可以）→ 種類；看不懂回傳 0 */
export const typeOfChar = (ch: string) => CHAR_TYPE[ch.toUpperCase()] ?? 0;

/** 盤面字串 → 棋子代碼陣列；長度不對或有看不懂的字元時丟出錯誤 */
export function parseBoard(text: string): Int8Array {
    if (text.length !== 60) throw new Error(`陸軍棋盤面應該有 60 個字元：${text}`);
    const b = new Int8Array(60);
    for (let p = 0; p < 60; p++) {
        const ch = text[p];
        if (ch === '.') continue;
        const t = typeOfChar(ch);
        if (!t) throw new Error(`陸軍棋盤面有看不懂的字元：${ch}`);
        b[p] = codeOf(ch === ch.toUpperCase() ? RED : BLACK, t);
    }
    return b;
}

export function boardToString(b: ArrayLike<number>): string {
    let s = '';
    for (let p = 0; p < 60; p++) {
        const code = b[p];
        if (!code) {
            s += '.';
            continue;
        }
        const ch = TYPE_CHAR[typeOf(code)];
        s += sideOf(code) === RED ? ch : ch.toLowerCase();
    }
    return s;
}

// ---------- 戰鬥 ----------

/** 戰鬥結果（也是戰報裡的 r）：0 沒有戰鬥 */
export const MOVED = 0;
export const WIN = 1; // 攻方勝：守方移除，攻方進駐
export const LOSE = 2; // 守方勝：攻方移除
export const BOTH = 3; // 同歸於盡
export const CAPTURE = 4; // 奪旗：軍旗移除，攻方進駐，對局結束
export const CAPTURE_BOMB = 5; // 炸彈炸到軍旗：兩者都移除，對局結束（算奪旗）

export const RESULT_TEXT = ['移動', '攻方勝', '守方勝', '同歸於盡', '奪旗', '奪旗'];

/**
 * 戰鬥判定（第 4.1 節的順序）：軍旗 → 炸彈 → 地雷 → 位階。
 * attacker 必須是會動的子（工兵～炸彈）；mineBoth 是「地雷同歸於盡」選項。
 */
export function battle(attacker: number, defender: number, mineBoth: boolean): number {
    if (defender === FLAG) return attacker === BOMB ? CAPTURE_BOMB : CAPTURE;
    if (attacker === BOMB || defender === BOMB) return BOTH;
    if (defender === MINE) return attacker === ENGINEER ? WIN : mineBoth ? BOTH : LOSE;
    if (attacker === defender) return BOTH;
    return attacker > defender ? WIN : LOSE;
}

/** 這個結果之後攻方還在 */
export const attackerSurvives = (r: number) => r === MOVED || r === WIN || r === CAPTURE;
/** 這個結果之後守方還在 */
export const defenderSurvives = (r: number) => r === LOSE;

// ---------- 規則選項 ----------

export type ArmyMode = 'dark' | 'open' | 'reveal';
export type RailRule = 'tw3' | 'line';
export type MineRule = 'stay' | 'both';

export interface ArmyRules {
    /** 對戰模式：dark 暗棋（電腦裁判，預設）、open 明棋（佈陣後全部亮出）、reveal 交戰亮子（碰過的子亮出） */
    mode: ArmyMode;
    /** 鐵路：tw3 台灣三步（預設）、line 直線不限格 */
    rail: RailRule;
    /** 工兵以外的子撞地雷：stay 地雷留下（預設）、both 同歸於盡 */
    mine: MineRule;
    /** 司令先陣亡的一方奪旗只算和局（預設關閉） */
    marshalDraw: boolean;
}

export const DEFAULT_RULES: ArmyRules = { mode: 'dark', rail: 'tw3', mine: 'stay', marshalDraw: false };

/** 開房設定（options）的鍵與選項；第一個是預設值 */
export const RULE_CHOICES: { key: string; label: string; choices: [string, string][] }[] = [
    { key: 'mode', label: '模式', choices: [['dark', '暗棋（電腦裁判）'], ['open', '明棋（佈陣後全部亮出）'], ['reveal', '交戰亮子']] },
    { key: 'rail', label: '鐵路', choices: [['tw3', '台灣三步'], ['line', '直線不限格']] },
    { key: 'mine', label: '地雷', choices: [['stay', '地雷留下'], ['both', '地雷同歸於盡']] },
    { key: 'marshal', label: '司令陣亡', choices: [['flag', '亮旗'], ['draw', '亮旗，先亡者奪旗只算和局']] },
];

/** 開房設定 → 規則（不認得的值用預設） */
export function rulesFromOptions(options: Record<string, string> | undefined): ArmyRules {
    const o = options ?? {};
    return {
        mode: o.mode === 'open' || o.mode === 'reveal' ? o.mode : 'dark',
        rail: o.rail === 'line' ? 'line' : 'tw3',
        mine: o.mine === 'both' ? 'both' : 'stay',
        marshalDraw: o.marshal === 'draw',
    };
}

/** 從資料庫讀回來的規則（不認得的值用預設） */
export function normalizeRules(raw: unknown): ArmyRules {
    const r = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    return {
        mode: r.mode === 'open' || r.mode === 'reveal' ? r.mode : 'dark',
        rail: r.rail === 'line' ? 'line' : 'tw3',
        mine: r.mine === 'both' ? 'both' : 'stay',
        marshalDraw: r.marshalDraw === true,
    };
}

/** 房間列表、對局畫面要常駐顯示的「非預設規則」標籤，例如「鐵路：直線不限格」 */
export function ruleTags(rules: ArmyRules): string[] {
    const tags: string[] = [];
    if (rules.mode === 'open') tags.push('明棋');
    if (rules.mode === 'reveal') tags.push('交戰亮子');
    if (rules.rail === 'line') tags.push('鐵路：直線不限格');
    if (rules.mine === 'both') tags.push('地雷：同歸於盡');
    if (rules.marshalDraw) tags.push('司令先亡奪旗作和');
    return tags;
}

// ---------- 時間與計數 ----------

/** 佈陣時間 */
export const SETUP_MS = 90_000;
/** 每步秒數的選項（0 為不計時） */
export const STEP_SECONDS = [0, 15, 30, 60];
export const DEFAULT_STEP_SECONDS = 0;
/** 累計逾時幾次判負 */
export const MAX_TIMEOUTS = 5;
/** 雙方合計連續幾步沒有碰子判和 */
export const QUIET_LIMIT = 60;
/** 從第幾步沒有碰子開始提示 */
export const QUIET_WARN = 50;
