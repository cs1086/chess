/*
 * 雙人棋類（象棋、暗棋、西洋棋、五子棋、圍棋、陸軍棋）共用的牌局外框。
 * 各遊戲自己的盤面放在 pos、棋譜放在 history；其他欄位（座位、輪到誰、棋鐘、求和、悔棋、
 * 勝負、再來一盤、連續對局的比分）由 common/ 的程式統一處理。
 */

export type BoardKind = 'xiangqi' | 'gomoku' | 'chess' | 'army' | 'go' | 'darkchess';

/** 座位：索引就是「方」，0 先走（紅方、黑子、白方），1 後走 */
export interface Seat {
    id: string;
    name: string;
}

/**
 * 棋鐘：mainMs 局時（0 = 沒有局時，只有每步限時）；byoMs 局時用完後每步的讀秒（0 = 局時用完就超時）；
 * incMs 每走一步加的秒數（西洋棋的費雪制）；delayMs 每步先有的免費時間，用完才扣局時
 * （五子棋的「每步 30 秒＋備用 3 分」）。全部是 0 表示不計時。
 */
export interface ClockConfig {
    mainMs: number;
    byoMs: number;
    incMs: number;
    delayMs?: number;
    /** 步時：局時還沒用完時，每一步最多能想多久（象棋的「局時＋步時＋讀秒」） */
    stepMs?: number;
    /**
     * 讀秒次數（圍棋的「30 秒×5」）：局時用完後有幾次讀秒；在一次讀秒內走完不扣次數，
     * 超過一次就扣一次、接著下一次，全部用完才超時。沒有（或 1）就是每步都有一次讀秒。
     */
    periods?: number;
}

export type EndReason =
    | 'checkmate' // 將死、絕殺
    | 'stalemate' // 困斃（象棋判負）或逼和（西洋棋和棋）
    | 'resign'
    | 'timeout'
    | 'abandon' // 對手斷線太久，被判負
    | 'agreed' // 同意和棋
    | 'repetition' // 重複局面判和
    | 'perpetual' // 長將、長捉等禁止著法判負
    | 'move_limit' // 太久沒吃子判和
    | 'insufficient' // 雙方都不可能將死
    | 'five' // 五子連珠
    | 'forbidden' // 五子棋黑方禁手
    | 'board_full'
    | 'score' // 圍棋數子
    | 'flag' // 陸軍棋奪旗
    | 'no_moves' // 沒有棋可以動
    | 'captured_all' // 暗棋：對方的棋子全被吃光
    | 'double_pass' // 雙方連續放棄一手
    | 'cancelled'; // 開局取消，不計勝負（圍棋）

export interface GameEnd {
    /** 贏的一方；null 是和棋 */
    winner: number | null;
    reason: EndReason;
    /** 給玩家看的補充說明，例如「紅方長將」 */
    detail?: string;
    /** 和棋，但起因是某一方認輸、超時或斷線（對方已不可能取勝）：那一方 */
    loser?: number;
    at: number;
}

export type OfferType = 'draw' | 'undo';

export interface Offer {
    type: OfferType;
    by: number;
    /** 提出時的步數：走了新的一步，提議自動失效 */
    ply: number;
}

/** 音效、喊字用的事件 */
export interface BoardEvent {
    seq: number;
    type: 'start' | 'move' | 'end' | 'offer' | 'declined' | 'undo' | 'pass';
    side?: number;
    /** 這一步吃子 */
    capture?: boolean;
    /** 這一步將軍 */
    check?: boolean;
    /** 這一步是翻棋（暗棋） */
    flip?: boolean;
    /** 給喊字用的文字，例如「將軍」「絕殺」 */
    call?: string;
    offer?: OfferType;
}

/** 同一桌連續對局的紀錄（再來一盤時帶到下一盤） */
export interface Series {
    /** 這是第幾盤 */
    no: number;
    /** 玩家 id → 贏了幾盤 */
    wins: Record<string, number>;
    draws: number;
}

export interface BoardState<P, H> {
    kind: BoardKind;
    v: 1;
    seats: Seat[];
    status: 'playing' | 'ended';
    /** 輪到哪一方 */
    turn: number;
    /** 已經走了幾步（悔棋會減少） */
    ply: number;
    clock: ClockConfig;
    /** 各方剩下的局時（從 turnStartedAt 起算，輪到的那一方還在扣） */
    left: number[];
    /** 各方剩下的讀秒次數（棋鐘有 periods 時才有） */
    periods?: number[];
    /** 這一手從什麼時候開始（伺服器時間） */
    turnStartedAt: number;
    pos: P;
    history: H[];
    offer?: Offer | null;
    /** 各方這盤已經悔棋幾次 */
    undos: number[];
    /** 各方上一次求和、悔棋被拒絕時是第幾步（不能馬上又提） */
    declined?: Partial<Record<OfferType, number[]>>;
    end?: GameEnd | null;
    /** 想再來一盤的玩家 */
    rematch?: Record<string, boolean>;
    series: Series;
    /** 開房時選的設定（時間、難度、規則變體） */
    options: Record<string, string>;
    /** 電腦的棋力 1～3 */
    botLevel: number;
    events: BoardEvent[];
    eventSeq: number;
    startedAt: number;
}

export type AnyBoardState = BoardState<unknown, unknown>;

export const isBotId = (id: string | undefined | null) => !!id && id.startsWith('bot_');
