/*
 * 牌七（台灣蓋牌版）的資料型別。
 * 牌局整份存進 Firebase Realtime Database，所以只用陣列、物件、字串、數字、布林；
 * 讀回來時交給 normalize.ts 補回被刪掉的空陣列、被存成物件的陣列。
 */

export type SevensSuit = 'clubs' | 'diamonds' | 'hearts' | 'spades';

export interface SevensCard {
    /** 例如 sv_hearts_7 */
    id: string;
    suit: SevensSuit;
    /** A＝1、2～10、J＝11、Q＝12、K＝13，也就是計分的點數 */
    rank: number;
}

/** 結算方式：贏家通吃（預設）／互找差額（兩兩結算） */
export type SevensSettleMode = 'winner' | 'diff';

/** 開房選項（規格 §6.4）；局數另外存在牌局的 totalRounds */
export interface SevensOptions {
    /** 底分：每 1 點蓋牌點數換算成幾分 */
    base: number;
    /** 出手秒數（出牌和蓋牌共用） */
    turnSeconds: number;
    /** 加倍規則：贏家脫手 ×2、尾張七 ×4（互找差額時一律關閉） */
    doubling: boolean;
    /** 蓋牌超過 40 點的輸家再 ×2（互找差額時一律關閉） */
    over40: boolean;
    /** 每人本局蓋的第一張牌不能是 A 或 K（手牌全是 A、K 時不受限） */
    noAceKingFirstCover: boolean;
    /** 斬龍模式：某花色出到 A 或 K 就整個封閉 */
    chop: boolean;
    settle: SevensSettleMode;
    /** 允許觀戰 */
    spectators: boolean;
    /** 斷線或離開時由電腦接手 */
    botTakeover: boolean;
    /** 電腦難度：1 簡單、2 標準、3 困難 */
    botLevel: number;
}

export interface SevensPlayer {
    id: string;
    name: string;
    hand: SevensCard[];
    /** 本局的蓋牌：牌面只有本人看得到，局末才公開 */
    covered: SevensCard[];
    /** 整場累積分數 */
    score: number;
    /** 整場蓋牌點數總和（累計同分時，少的排前面） */
    coverTotal: number;
    /** 託管：由電腦代打 */
    auto: boolean;
    /** 連續逾時次數（連續 3 次自動託管） */
    timeouts: number;
}

/** 出牌紀錄的一筆（公開資訊）：蓋牌只記「某家蓋了一張」 */
export interface SevensMove {
    seat: number;
    /** 出的牌；蓋牌時沒有這個欄位 */
    card?: string;
    /** 系統代打的（♠7 開局、逾時、託管、斷線、剩死牌自動蓋完） */
    auto?: boolean;
    /** 剩下的全是死牌，系統自動蓋完的（規格 §7.6） */
    finish?: boolean;
}

/** 一個可以做的動作 */
export interface SevensAction {
    type: 'play' | 'cover';
    cardId: string;
}

export type SevensEventType = 'deal' | 'play' | 'cover' | 'finish' | 'end' | 'auto' | 'manual';

/** 給畫面播動畫、音效用的事件（只留最近幾筆） */
export interface SevensEvent {
    seq: number;
    type: SevensEventType;
    player: string;
    /** 出的牌（只有 play 有；蓋牌永遠不帶牌面） */
    card?: SevensCard;
    /** 斬龍模式：這一手封閉了花色，被斬掉幾張 */
    chop?: number;
    /** finish：剩下的死牌一共自動蓋了幾張 */
    count?: number;
    /** 系統代打 */
    auto?: boolean;
}

/** 一局結束時每位玩家的結果（規格 §4.2、§4.4） */
export interface SevensResult {
    playerId: string;
    /** 攤開的蓋牌 */
    covered: SevensCard[];
    /** 蓋牌點數合計 */
    coverPoints: number;
    /** 斬龍獎勵（被斬張數 × 3），從 P 扣掉 */
    chopBonus: number;
    /** P：蓋牌點數減斬龍獎勵（沒開斬龍時就是蓋牌點數） */
    points: number;
    /** C：蓋牌張數 */
    count: number;
    /** 脫手：沒有任何蓋牌 */
    clean: boolean;
    /** 尾張七：最後一個動作是打出一張 7 */
    lastSeven: boolean;
    /** 全蓋：一張牌都沒打出 */
    allCovered: boolean;
    /** 名次，1 是本局唯一的贏家 */
    place: number;
    /** 這一列套用的倍數：贏家是 M贏；輸家是 M贏 × M_j；互找差額是 1 */
    multiplier: number;
    /** 這一局的得失分 */
    delta: number;
}

export interface SevensSettlement {
    winner: string;
    /** M贏：贏家尾張七 4、脫手 2，其他 1 */
    winMultiplier: number;
    /** 和局：沒有任何人蓋牌，每個人都是 0 分 */
    draw: boolean;
    mode: SevensSettleMode;
    /** 依座位順序 */
    results: SevensResult[];
}

/** 每局的紀錄（整場結束時顯示） */
export interface SevensRoundRecord {
    round: number;
    winner: string;
    /** 依座位順序 */
    deltas: number[];
    points: number[];
}

export interface SevensGameState {
    turnStartedAt?: number;
    /** 規則版本 */
    version: number;
    /** 讀資料庫時用來認出是牌七 */
    kind: 'sevens';
    options: SevensOptions;
    /** 座位順序就是出牌順序（逆時針，下家在右手邊） */
    players: SevensPlayer[];
    /** 本局 ♠7 持有者（起手者）的座位；同分時的出牌順序從這裡算起 */
    starter: number;
    /** 輪到誰（玩家 id）；本局結束時是空字串 */
    currentTurn: string;
    /** 本局的出牌紀錄；桌面由這份紀錄推出來 */
    log: SevensMove[];
    gameStatus: 'playing' | 'ended';
    /** 第幾局；一場共幾局 */
    round: number;
    totalRounds: number;
    /** 本局結算（本局結束時才有） */
    settlement?: SevensSettlement;
    history: SevensRoundRecord[];
    /** 結算畫面已經按「下一局」的玩家 */
    readyNext: string[];
    events: SevensEvent[];
    eventSeq: number;
}

/** 開局時的座位 */
export interface SevensSeat {
    id: string;
    name: string;
    auto?: boolean;
}
