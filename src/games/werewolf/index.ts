/*
 * 狼人殺的對外介面。控制器、畫面、useFirebase 都從這裡拿。
 * - roles.ts 角色與板子；rules.ts 房間選項；engine.ts 流程（程式擔任法官）
 * - bot.ts 電腦玩家；view.ts 每個人看得到什麼、畫面文字；normalize.ts 從 Firebase 讀回來
 */
export type * from './types';
export {
    CAMP_NAME, MAX_PLAYERS, MIN_PLAYERS, ROLE_CAMP, ROLE_HELP, ROLE_NAME, boardName, boardRoles, boardSummary, isGod, type FourthGod,
} from './roles';
export { SPEECH_CHOICES, WEREWOLF_OPTIONS, normalizeRules, rulesFromRoom, rulesSummary, type WwOptionDef } from './rules';
export {
    EXPLODE_PHASES, INTRO_MS, SPEECH_PHASES, VOTE_PHASES, WEREWOLF_VERSION, advance, canExplode, canSpeak, canVote, castVote, checkWinner,
    chooseOrder, claimCheck, createWerewolfGame, currentSpeaker, endSpeech, explode, finishDeath, guardProtect, hashOf, isAiSeat,
    isDayPhase, isElectionPhase, isLegacyWerewolf, isMatchOver, isSpeechPhase, isVotePhase, isWerewolfBot, leaveSeat, livingWolves,
    nightMinMs, orderPreview, playerOf, runTimeoutStep, say, seatOf, seededRng, seerCheck, signup, skipSpeech, turnInfo, voteWeight,
    witchAct, witchCanSave, witchMinMs, withdraw, wolfConsensus, wolfPick, wolfTeam, type Rng,
} from './engine';
export { botDelayMs, chooseKill, fakeSeerOf, isGoodSide, runBotStep, seerClaimants } from './bot';
export {
    DEATH_TEXT, WIN_REASON, channelVisible, chatChannel, checkMarks, knownRole, logText, logVisible, phaseTitle, portraitRole, speechLabel,
    statusText, timeline, viewerKind, type WwTimelineItem, type WwViewer,
} from './view';
export { normalizeWerewolfChat, normalizeWerewolfState } from './normalize';
