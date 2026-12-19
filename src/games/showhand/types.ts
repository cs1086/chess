/*
 * 梭哈（港式五張，Show Hand）的資料型別。
 * 牌局整份存進 Firebase Realtime Database，所以只用陣列、物件、字串、數字、布林；
 * 讀回來時交給 normalize.ts 補回被刪掉的空陣列、null 欄位、被存成物件的陣列和變成字串的數字。
 */

export type ShowHandSuit = 'clubs' | 'diamonds' | 'hearts' | 'spades';

export interface ShowHandCard {
    /** 例如 sh_spades_14 */
    id: string;
    suit: ShowHandSuit;
    /** 2～10、J＝11、Q＝12、K＝13、A＝14 */
    rank: number;
}

/** 牌組：自動（2～5 人 28 張、6 人 32 張）／一律 32 張／52 張電影版 */
export type ShowHandDeckOption = 'auto' | '32' | '52';
/** 梭哈時機：第 4 張起（預設）／僅第 5 張／不限 */
export type ShowHandTiming = 'fourth' | 'fifth' | 'any';
/** 上限制度：全梭（預設）／封頂（半梭）／固定單局上限／自由全下（有邊池） */
export type ShowHandCapMode = 'full' | 'half' | 'limit' | 'free';
/** 場次：局數制（預設）／淘汰制／休閒 */
export type ShowHandMatchMode = 'hands' | 'knockout' | 'casual';
/** 同牌型的比法：逐張比（預設）／只比主牌 */
export type ShowHandCompare = 'kicker' | 'main';
/** 花色順序：台灣 ♠>♥>♦>♣（預設）／大陸 ♠>♥>♣>♦ */
export type ShowHandSuitOrder = 'tw' | 'cn';
/** 棄牌者的明牌：保留在桌上（預設）／翻面收走 */
export type ShowHandFoldedCards = 'keep' | 'hide';

/** 一場的規則（規格 §7.3 的房間選項）；開局時決定，整場不變 */
export interface ShowHandRules {
    deck: ShowHandDeckOption;
    /** 依開場人數決定的牌數：28、32 或 52 */
    deckSize: number;
    showHandFrom: ShowHandTiming;
    cap: ShowHandCapMode;
    /** 固定單局上限 L 是底注的幾倍（cap 是 limit 時才用） */
    limitUnits: number;
    /** A 小順：A-8-9-10-J（32 張是 A-7-8-9-10）算最小的順子；52 張的 A-2-3-4-5 一律算 */
    aceLow: boolean;
    /** 同花大於葫蘆 */
    flushOverFullHouse: boolean;
    /** 自選明牌：先發兩張暗牌，各人自選一張亮出 */
    chooseUp: boolean;
    /** 首家須下注：沒人下注時不能過牌（能下注的時候） */
    mustOpen: boolean;
    /** 開場的底注 U（也是最小下注單位） */
    ante: number;
    /** 起始籌碼是開場底注的幾倍 */
    startUnits: number;
    mode: ShowHandMatchMode;
    /** 局數制打幾手 */
    totalHands: number;
    /** 淘汰制每幾手底注加倍 */
    doubleEvery: number;
    /** 每次行動的秒數 */
    turnSeconds: number;
    /** 自選明牌的秒數 */
    chooseSeconds: number;
    /** 每人每場的延時額度（秒） */
    timeBankSeconds: number;
    /** 允許觀戰 */
    spectators: boolean;
    /** 真人中途離開時由電腦接手（關閉時改為託管：能過就過，否則棄牌） */
    botTakeover: boolean;
    compare: ShowHandCompare;
    suits: ShowHandSuitOrder;
    foldedCards: ShowHandFoldedCards;
    /** 電腦難度：1 簡單、2 普通、3 困難 */
    botLevel: number;
}

export interface ShowHandPlayer {
    id: string;
    name: string;
    /** 桌上的籌碼（還沒放進彩池的） */
    chips: number;
    /** 這一手有發牌（開始時籌碼至少 1U） */
    inHand: boolean;
    /** 這一手付的底注 */
    ante: number;
    /** 這一手累計下注 T（不含底注，跨輪累加） */
    bet: number;
    folded: boolean;
    /** 底牌：只有本人看得到；看別人時是 null（沒發牌或還不能看） */
    hole: ShowHandCard | null;
    /** 自選明牌時發下的兩張暗牌（選好之前）；第二張是後發的那張 */
    pending: ShowHandCard[];
    /** 還沒選好要亮哪一張（自選明牌） */
    choosing: boolean;
    /** 明牌，依發牌順序 */
    up: ShowHandCard[];
    /** 這一輪行動過了 */
    acted: boolean;
    /** 這一輪加注過了（每人每輪最多一次） */
    raised: boolean;
    /** 最後一次行動時的「重開加注」序號（自由全下制的不足額全下不重開加注） */
    actedSeq: number;
    /** 底牌已經公開（開牌，或沒人跟時贏家自願亮牌） */
    shown: boolean;
    /** 出局：籌碼不足 1U（局數制、淘汰制），之後只能觀戰 */
    out: boolean;
    /** 第幾手出局（淘汰制排名用；沒出局是 0） */
    outHand: number;
    /** 中途離開了（排名列最後） */
    left: boolean;
    /** 離開後由電腦接手 */
    botControl: boolean;
    /** 託管：輪到時能過就過，否則棄牌 */
    auto: boolean;
    /** 連續逾時次數（連續 2 次自動託管） */
    timeouts: number;
    /** 延時額度還剩多少毫秒 */
    bankMs: number;
    /** 休閒房自動補充的籌碼總額（檢查籌碼守恆用） */
    refilled: number;
    /** 面對下注的次數、其中棄牌的次數（公開資訊，電腦估計對手用） */
    faced: number;
    foldedToBet: number;
    /** 自己做的下注動作次數（不含逾時、託管代打）、其中主動下注／加注／梭哈的次數（同上） */
    acts: number;
    aggr: number;
}

export type ShowHandActionType = 'check' | 'bet' | 'call' | 'raise' | 'showhand' | 'fold';

/**
 * 玩家的一個動作。to 是動作之後的「本手累計下注 T」（下注到、加注到），只有下注、加注要給；
 * 跟注、梭哈的金額由引擎決定。
 */
export interface ShowHandMove {
    type: ShowHandActionType;
    to?: number;
}

/** 這一手的下注紀錄（公開資訊） */
export interface ShowHandLogEntry {
    player: string;
    action: ShowHandActionType;
    street: number;
    /** 動作後的本手累計下注 T */
    to: number;
    /** 這次放進彩池的籌碼 */
    paid: number;
    /** 籌碼全部押上了 */
    allIn: boolean;
    /** 逾時或託管代為動作 */
    forced: boolean;
}

export type ShowHandEventType =
    | 'hand' // 開始新的一手（player：莊家，amount：底注）
    | 'street' // 發了一輪明牌（street：發完後是第幾輪）
    | 'choose' // 某人選好了要亮的牌
    | 'check'
    | 'bet'
    | 'call'
    | 'raise'
    | 'showhand'
    | 'fold'
    | 'lock' // 梭哈鎖定（amount：梭哈額）
    | 'showdown'
    | 'win' // 贏得彩池（amount：收回的籌碼）
    | 'reveal' // 沒人跟的贏家自願亮底牌
    | 'auto'
    | 'manual'
    | 'timeout'
    | 'out' // 出局
    | 'refill' // 休閒房補充籌碼（amount：補了多少）
    | 'double' // 淘汰制底注加倍（amount：新的底注）
    | 'leave'
    | 'seat' // 觀戰者接手空位
    | 'match'; // 一場結束

/** 音效、動畫用的事件 */
export interface ShowHandEvent {
    seq: number;
    type: ShowHandEventType;
    /** 相關的玩家 id；沒有時是空字串 */
    player: string;
    amount: number;
    street: number;
}

/** 一個彩池（主池或邊池）的結算 */
export interface ShowHandPotResult {
    amount: number;
    /** 有資格贏這個池的人 */
    eligible: string[];
    winners: string[];
    /** 只有一人有資格：沒人跟的超額，退還給他 */
    refund: boolean;
}

/** 一手結束時每位有發牌的玩家的結果 */
export interface ShowHandSeatResult {
    playerId: string;
    /** 這一手放進彩池的籌碼（含底注） */
    paid: number;
    /** 這一手收回的籌碼 */
    won: number;
    /** 淨輸贏 */
    delta: number;
    folded: boolean;
    /** 開牌時的牌型，例如「三條 Q」；沒開牌時是空字串 */
    hand: string;
}

export interface ShowHandResult {
    handNo: number;
    /** 有開牌；false 表示其餘全棄，贏家不必亮底牌 */
    showdown: boolean;
    /** 主池的贏家（其餘全棄時就是留下來的人） */
    winner: string;
    /** 由主池到最後一個邊池 */
    pots: ShowHandPotResult[];
    seats: ShowHandSeatResult[];
    /** 開牌時亮牌的順序（§4.5） */
    revealOrder: string[];
}

/** choose：自選明牌；bet：下注（或發牌、開牌之間） */
export type ShowHandPhase = 'choose' | 'bet';

export interface ShowHandGameState {
    turnStartedAt?: number;
    /** 規則版本；改版前的舊牌局不能接著打 */
    version: number;
    /** 讀資料庫時靠這個欄位認出是梭哈 */
    game: 'show_hand';
    rules: ShowHandRules;
    players: ShowHandPlayer[];
    /** playing：這一手進行中；ended：這一手已結算（結算畫面），等下一手 */
    gameStatus: 'playing' | 'ended';
    phase: ShowHandPhase;
    /** 第幾手（從 1 開始） */
    handNo: number;
    /** 這一手的底注 U（淘汰制每隔幾手加倍） */
    ante: number;
    /** 莊家（發牌位）的座位索引 */
    dealer: number;
    /** 第幾輪：1＝每人 2 張（1 暗 1 明）……4＝5 張 */
    street: number;
    /** 輪到誰；自選明牌階段、結算畫面是空字串 */
    currentTurn: string;
    /** 這一輪已經有人下注 */
    opened: boolean;
    /** 最小加注增量 Δ：本輪最近一次下注或加注的增量，本輪開始時是 U */
    minRaise: number;
    /** 「重開加注」序號：每次完整的下注、加注加一 */
    raiseSeq: number;
    /** 梭哈鎖定時的梭哈額；0 表示沒有鎖定 */
    lockAt: number;
    /** 最近一個下注輪最後下注、加注或梭哈的人（開牌順序用）；沒有是空字串 */
    aggressor: string;
    /** 還沒發的牌（依發牌順序） */
    deck: ShowHandCard[];
    /** 這一手的下注紀錄 */
    log: ShowHandLogEntry[];
    /** 這一手的結算；進行中是 null */
    result: ShowHandResult | null;
    /** 一場結束了（局數打完、只剩一人有籌碼） */
    matchOver: boolean;
    /** 結算畫面已經按「下一手」的玩家 */
    readyNext: string[];
    events: ShowHandEvent[];
    eventSeq: number;
    /** 電腦用的亂數種子（開局時決定） */
    seed: number;
}

/** 開局的座位 */
export interface ShowHandSeat {
    id: string;
    name: string;
    auto?: boolean;
}
