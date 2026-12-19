/*
 * 牌七（台灣蓋牌版，3～4 人）的對外介面。控制器和畫面從這裡拿：
 * - engine：開局、出牌、蓋牌、下一局、託管
 * - control：電腦出手、逾時代打、提示
 * - view：每個人看得到的牌局、牌桌、出牌紀錄、排名
 * - normalize：Firebase 讀回來的資料整理
 */
export type * from './types';
export {
    SUITS, SUIT_INDEX, SUIT_NAME, SUIT_SYMBOL, TABLE_SUITS, RANKS, SPADE_SEVEN, cardFromId, cardId, cardLabel, cardName, cardPoints,
    createDeck, pointsOf, rankLabel, sortCards, mulberry32, secureRng, type Rng, type SortMode
} from './cards';
export {
    BASE_CHOICES, BOT_LEVELS, DEFAULT_OPTIONS, DEFAULT_ROUNDS, ROUND_CHOICES, SEVENS_OPTION_DEFS, TURN_SECONDS_CHOICES, optionsFromRoom,
    resolveRounds, resolveSevensOptions, type SevensCreateOptions, type SevensOptionDef
} from './options';
export {
    CHOP_POINTS, MAX_TIMEOUTS, SEVENS_VERSION, applyAction, checkAction, checkCover, checkPlay, coverCard, coverableCards, createSevensGame,
    isLegacySevens, isMatchOver, isSevensBot, legalCards, markActive, onlyDeadCardsLeft, playCard, readyForNextGame, seatOf, setAutoPlay,
    startNextGame, tableOf, type SevensCheck
} from './engine';
export { STAND_IN_LEVEL, chooseAction, forcedAction, hintAction, minimalAction, runBotStep, runTimeoutStep } from './control';
export { botViewOf, chooseBotAction, type BotOptions, type SevensBotView } from './bot';
export { compareOutcomes, rankMatch, settleOutcomes, type MatchStanding, type SeatOutcome, type SettleResult } from './scoring';
export { fitsTable, isBlockedBy, openSlots, type SevensRow, type SevensTable } from './table';
export {
    SEVENS_TIMING, describeMove, isFreshDeal, matchStandings, ownDeadCards, resultTags, tableRows, turnKey, turnLimitMs, viewFor,
    type SevensCellView, type SevensLogView, type SevensRowView, type SevensSeatView, type SevensView
} from './view';
export { normalizeSevensState } from './normalize';
