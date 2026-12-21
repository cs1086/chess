/*
 * 狼人殺的資料型別。牌局整份存進 Firebase Realtime Database（games/{id}/state），
 * 發言另外存在 games/{id}/chat，玩家打字不必改寫整份牌局。
 * 讀回來時交給 normalize.ts 補回被刪掉的空陣列、空字串和被存成物件的陣列。
 */

/** 角色：狼人、平民、預言家、女巫、獵人、白痴、守衛 */
export type WwRole = 'wolf' | 'villager' | 'seer' | 'witch' | 'hunter' | 'idiot' | 'guard';

/** 屠邊時分成三邊：狼人、神職、平民 */
export type WwCamp = 'wolf' | 'god' | 'villager';

/** 勝負：屠邊（殺光平民或殺光神職）／屠城（殺光所有好人） */
export type WwWinMode = 'side' | 'all';

/** 女巫自救：不能自救／只有第一夜可以／隨時可以 */
export type WwWitchSelf = 'never' | 'first' | 'always';

export interface WwRules {
    /** 這一局的角色（依人數決定，開局時洗牌發給每個座位） */
    roles: WwRole[];
    /** 板子名稱，例如「預女獵白」 */
    board: string;
    /** 有警長競選 */
    sheriff: boolean;
    witchSelf: WwWitchSelf;
    win: WwWinMode;
    /** 每人發言秒數；0 表示不計時（夜晚、投票也一起不計時） */
    speechSeconds: number;
    /** 夜晚行動秒數（狼人、預言家、守衛）；女巫另外計時 */
    nightSeconds: number;
    witchSeconds: number;
    voteSeconds: number;
    /** 上警、選發言順序、開槍、移交警徽的秒數 */
    choiceSeconds: number;
    /** 遺言秒數 */
    wordsSeconds: number;
    /** 允許觀戰 */
    spectators: boolean;
}

export type WwDeathCause = 'wolf' | 'poison' | 'vote' | 'shot' | 'explode';

export interface WwPlayer {
    id: string;
    name: string;
    /** 座位號碼（1 起算），畫面上的「3 號」 */
    seat: number;
    role: WwRole;
    alive: boolean;
    /** 第幾天出局（夜晚死亡算當夜的天數）；存活時是 0 */
    deathDay: number;
    deathCause: WwDeathCause | '';
    /** 身分已公開：白痴翻牌、獵人開槍、狼人自爆 */
    revealed: boolean;
    /** 真人中途離開，由電腦接手這個座位 */
    botControl: boolean;
    /** 夜晚：狼人選的目標（'' 還沒選、'-' 空刀） */
    wolfPick: string;
    /** 警長競選：'' 還沒決定、run 上警、pass 不上警 */
    signup: '' | 'run' | 'pass';
    /** 正在競選（上警且還沒退水） */
    candidate: boolean;
    /** 這一輪投票：'' 還沒投、'-' 棄票，其他是投給誰 */
    vote: string;
}

/** 夜晚的進度 */
export interface WwNight {
    /** act：狼人、預言家、守衛同時行動；witch：女巫（知道狼人的目標之後） */
    stage: 'act' | 'witch';
    /** 狼人鎖定的目標（'' 空刀） */
    kill: string;
    seerDone: boolean;
    seerTarget: string;
    guardDone: boolean;
    /** 守衛守的人（'' 空守） */
    guardTarget: string;
    witchDone: boolean;
    witchSave: boolean;
    /** 女巫毒的人（'' 沒有用毒） */
    witchPoison: string;
}

/** 出局的人要處理的事：遺言、開槍、移交警徽 */
export interface WwDeathTask {
    id: string;
    /** 可以發表遺言 */
    words: boolean;
    /** 獵人可以開槍（只有本人看得到） */
    shoot: boolean;
    /** 死的是警長：要移交或撕掉警徽 */
    badge: boolean;
    /** 夜晚出局：沒有事要做時也稍等一下，別人才猜不出誰是獵人 */
    wait: boolean;
}

/** 預言家的查驗結果（只有預言家本人看得到） */
export interface WwCheck {
    day: number;
    target: string;
    wolf: boolean;
}

/** 公開宣稱的查驗（自稱預言家的人報的，可能是假的） */
export interface WwClaim {
    player: string;
    target: string;
    wolf: boolean;
    day: number;
}

export type WwPhase =
    | 'intro'
    | 'night'
    | 'sheriff_signup'
    | 'sheriff_speech'
    | 'sheriff_vote'
    | 'sheriff_pk_speech'
    | 'sheriff_pk_vote'
    | 'death'
    | 'order'
    | 'speech'
    | 'vote'
    | 'pk_speech'
    | 'pk_vote'
    | 'ended';

export type WwLogType =
    | 'night' // 天黑
    | 'dawn' // 天亮公布死訊（targets：死者，空的是平安夜）
    | 'sheriff' // 開始競選警長
    | 'run' // 上警名單（targets）
    | 'withdraw' // 退水（player）
    | 'elected' // 當選警長（player）
    | 'noSheriff' // 警徽流失（text：原因）
    | 'postpone' // 競選延到下一天
    | 'badge' // 移交警徽（player → targets[0]；沒有 targets 是撕警徽）
    | 'order' // 發言順序（player：警長；targets：第一位發言者）
    | 'speak' // 輪到誰發言（player）
    | 'ballot' // 票型（ballots；targets：最高票的人）
    | 'pk' // 平票進入 PK（targets）
    | 'exile' // 放逐（player）
    | 'idiot' // 白痴翻牌（player）
    | 'noExile' // 無人出局（text：原因）
    | 'shoot' // 獵人開槍（player → targets[0]）
    | 'explode' // 狼人自爆（player）
    | 'claim' // 宣稱查驗（player、targets[0]、wolf）
    | 'say' // 電腦的發言（player、text）
    | 'skip' // 略過發言（player；text：原因）
    | 'words' // 開始發表遺言（player）
    | 'wolfKill' // 狼人的決定（只給狼人看）
    | 'secret' // 上帝視角：夜晚發生的事（只給出局的人、觀戰的人看）
    | 'end'; // 遊戲結束

export interface WwBallot {
    from: string;
    /** '' 棄票 */
    to: string;
    weight: number;
}

export interface WwLogEntry {
    seq: number;
    /** 伺服器時間（毫秒，大約） */
    at: number;
    day: number;
    type: WwLogType;
    player: string;
    targets: string[];
    text: string;
    wolf: boolean;
    ballots: WwBallot[];
    /** 誰看得到：'' 公開、wolf 狼人、god 出局的人和觀戰者 */
    scope: '' | 'wolf' | 'god';
}

export type WwWinner = '' | 'wolf' | 'good';

export interface WwState {
    /** 讀資料庫時靠這個欄位認出是狼人殺 */
    game: 'werewolf';
    version: number;
    /** 每次寫入加一（聊天更新時用來判斷牌局有沒有變） */
    rev: number;
    turnStartedAt?: number;
    rules: WwRules;
    players: WwPlayer[];
    phase: WwPhase;
    /** 第幾夜／第幾天（第 1 夜之後是第 1 天） */
    day: number;
    /** 每換一個步驟加一：倒數、代打都以這個為準 */
    step: number;
    night: WwNight;
    /** 昨晚出局、還沒公布的人 */
    pending: { id: string; cause: WwDeathCause }[];
    /** 警長（'' 沒有警長） */
    sheriff: string;
    /** 哪一天要競選警長；0 表示不用競選（已選完、警徽流失或沒有警長規則） */
    electionDay: number;
    /** 競選曾因自爆延期（再自爆一次，警徽就流失） */
    electionDelayed: boolean;
    /** 依序發言的人 */
    speakers: string[];
    speakerIndex: number;
    /** 這一輪投票的人和可以投的對象 */
    voters: string[];
    targets: string[];
    /** 出局的人要處理的事（依序） */
    deaths: WwDeathTask[];
    /** 出局的事處理完之後：day 進入白天發言、night 直接天黑 */
    afterDeaths: 'day' | 'night';
    /** 女巫還有的藥 */
    antidote: boolean;
    poison: boolean;
    /** 守衛上一夜守的人（不能連守） */
    lastGuard: string;
    checks: WwCheck[];
    claims: WwClaim[];
    log: WwLogEntry[];
    logSeq: number;
    winner: WwWinner;
    /** wolves：狼人全部出局；villagers：平民全部出局；gods：神職全部出局；good：好人全部出局 */
    winReason: '' | 'wolves' | 'villagers' | 'gods' | 'good';
    /** 電腦用的亂數種子（開局時決定） */
    seed: number;
}

/** 開局的座位 */
export interface WwSeat {
    id: string;
    name: string;
}

export type WwChannel = 'public' | 'wolf' | 'dead';

/** 一則聊天（存在 games/{id}/chat） */
export interface WwChat {
    id: string;
    from: string;
    channel: WwChannel;
    text: string;
    /** 送出時看到的最後一筆牌局紀錄（排序用） */
    after: number;
    at: number;
    day: number;
}

/** 現在等誰做什麼 */
export interface WwTurn {
    key: string;
    phase: WwPhase;
    /** 還沒行動的人 */
    actors: string[];
    /** 這一步的時限；0 表示不計時 */
    limitMs: number;
    /** 不用等人時，從這一步開始算起多久之後由系統往下走；null 表示要等人 */
    autoMs: number | null;
}
