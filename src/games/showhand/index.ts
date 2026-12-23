/*
 * 梭哈（港式五張）引擎的對外介面。控制器、畫面都從這裡拿。
 * 規則細節見各檔案開頭的說明：
 * - cards.ts 牌組、牌面文字；hands.ts 牌型與比牌；rules.ts 房間選項、各輪上限
 * - betting.ts 下注狀態機；settle.ts 開牌、彩池、排名；game.ts 一場的流程、逾時、託管、電腦出手
 * - bot.ts 電腦；view.ts 每個人看得到什麼、按鈕金額、提示文字；normalize.ts 從 Firebase 讀回來
 */
export type * from './types';
export {
    SUITS, SUIT_NAME, SUIT_SYMBOL, cardId, cardLabel, createDeck, deckSizeFor, hashSeed, lowestRank, rankLabel, seededRng, shuffle, type Rng
} from './cards';
export {
    CATEGORY_NAME, HAND_CATEGORIES, UP_CATEGORIES, analyzeCards, compareHands, compareUpCards, describeHand, type HandAnalysis,
    type HandCategory
} from './hands';
export {
    ANTE_CHOICES, DEFAULT_RULES, HAND_CHOICES, LIMIT_UNIT_CHOICES, MAX_PLAYERS, MIN_PLAYERS, SHOW_HAND_OPTIONS, SHOW_HAND_STREET,
    TURN_SECONDS_CHOICES, anteFor, makeRules, rulesFromRoom, showHandTimingText, startChipsOf, streetCapFor, type ShowHandOptionDef
} from './rules';
export {
    SHOW_HAND_VERSION, handCap, isLegacyShowHand, isLive, isLocked, isShowHandBot, maxBet, potTotal, seatOf, showHandOpen, stackOf,
    streetCap
} from './table';
export {
    applyAction, betMove, callMove, checkAction, checkMove, firstSpeaker, foldMove, isTurn, legalActions, passiveMove, raiseMove,
    showHandMove, type ActionCheck, type ShowHandLegal
} from './betting';
export { awardPots, buildPots, matchStandings, type PotAward, type PotLayer, type ShowHandStanding } from './settle';
export {
    MAX_TIMEOUTS, chooseUpCard, createShowHandGame, isMatchOver, leaveSeat, markActive, pendingChoosers, readyForNextHand, revealHole,
    runBotStep, runTimeoutStep, setAutoPlay, spendTimeBank, startNextHand, takeSeat, turnInfo, type ShowHandTurn
} from './game';
export { BOT_STYLE_NAME, botDelayMs, botProfile, chooseBotMove, chooseBotUpCard, decideMove, type BotProfile } from './bot';
export {
    actionText, currentPots, ownHandText, peekHandText, peekNextCards, preActionMove, quickAmounts, snapAmount, upCardsText, viewFor, type QuickAmount,
    type ShowHandPreAction
} from './view';
export { normalizeShowHandState } from './normalize';
