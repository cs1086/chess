import type { ShowHandGameState, ShowHandPlayer, ShowHandRules, ShowHandSeat } from './types';
import { createDeck, shuffle, type Rng } from './cards';
import { applyAction, foldOutOfTurn, isTurn, passiveMove, startBetting } from './betting';
import { chooseBotMove, chooseBotUpCard } from './bot';
import { MAX_PLAYERS, MIN_PLAYERS, anteFor, makeRules, startChipsOf } from './rules';
import {
    SHOW_HAND_VERSION, isAiSeat, isLegacyShowHand, isLive, isShowHandBot, pushEvent, seatOf, seatsFrom, updatePlayer
} from './table';

/*
 * 一場梭哈的流程：開局、每手發牌（含自選明牌）、下一手、離開與接手、逾時、託管、電腦出手。
 * 每個動作都是純函式：傳入目前的牌局，回傳新的牌局；動作不合法時回傳 null。
 * 寫入 Firebase、決定誰替電腦出手，交給控制器（hook）。
 */

/** 連續逾時幾次就自動託管 */
export const MAX_TIMEOUTS = 2;

function freshPlayer(seat: ShowHandSeat, chips: number, rules: ShowHandRules): ShowHandPlayer {
    return {
        id: seat.id,
        name: seat.name,
        chips,
        inHand: false,
        ante: 0,
        bet: 0,
        folded: false,
        hole: null,
        pending: [],
        choosing: false,
        up: [],
        acted: false,
        raised: false,
        actedSeq: 0,
        shown: false,
        out: false,
        outHand: 0,
        left: false,
        botControl: false,
        auto: !!seat.auto,
        timeouts: 0,
        bankMs: rules.timeBankSeconds * 1000,
        refilled: 0,
        faced: 0,
        foldedToBet: 0,
        acts: 0,
        aggr: 0,
    };
}

/**
 * 發第 handNo 手：休閒房先補籌碼；籌碼至少 1U 的人付底注入局；從莊家下一位起每人先發一張底牌、再發一張明牌
 * （自選明牌時是兩張暗牌）。dealer 不給時，莊位從上一手往行動方向移到下一位入局的人。
 * 入局不到兩人時回傳 null。
 */
function dealHand(state: ShowHandGameState, handNo: number, rng: Rng, dealer?: number): ShowHandGameState | null {
    const { rules } = state;
    const ante = anteFor(rules, handNo);
    const start = startChipsOf(rules);
    let next: ShowHandGameState = state;
    if (handNo > 1 && ante !== state.ante) next = pushEvent(next, 'double', '', ante);
    const refills: [string, number][] = [];
    const players = state.players.map((p): ShowHandPlayer => {
        let { chips, refilled } = p;
        if (rules.mode === 'casual' && chips < ante) {
            refills.push([p.id, start - chips]);
            refilled += start - chips;
            chips = start;
        }
        const inHand = !p.out && chips >= ante;
        return {
            ...p,
            chips: inHand ? chips - ante : chips,
            refilled,
            inHand,
            ante: inHand ? ante : 0,
            bet: 0,
            folded: false,
            hole: null,
            pending: [],
            choosing: false,
            up: [],
            acted: false,
            raised: false,
            actedSeq: 0,
            shown: false,
        };
    });
    for (const [id, amount] of refills) next = pushEvent(next, 'refill', id, amount);
    if (players.filter(p => p.inHand).length < MIN_PLAYERS) return null;
    const n = players.length;
    let button = dealer ?? -1;
    if (button < 0 || !players[button]?.inHand) {
        const from = dealer ?? state.dealer;
        button = -1;
        for (let k = 1; k <= n && button < 0; k++) {
            const j = (((from + k) % n) + n) % n;
            if (players[j].inHand) button = j;
        }
    }
    const deck = shuffle(createDeck(rules.deckSize), rng);
    const order = seatsFrom({ ...state, players }, button + 1).filter(i => players[i].inHand);
    const k = order.length;
    order.forEach((seat, j) => {
        const first = deck[j];
        const second = deck[k + j];
        players[seat] = rules.chooseUp
            ? { ...players[seat], pending: [first, second], choosing: true }
            : { ...players[seat], hole: first, up: [second] };
    });
    next = {
        ...next,
        players,
        gameStatus: 'playing',
        phase: rules.chooseUp ? 'choose' : 'bet',
        handNo,
        ante,
        dealer: button,
        street: 1,
        currentTurn: '',
        opened: false,
        minRaise: ante,
        raiseSeq: 0,
        lockAt: 0,
        aggressor: '',
        deck: deck.slice(2 * k),
        log: [],
        result: null,
        readyNext: [],
    };
    next = pushEvent(next, 'hand', players[button].id, ante);
    return rules.chooseUp ? next : startBetting(next);
}

/**
 * 開一場新的：2～6 人，rules 缺的用預設值（規格 §0.1）。莊位第一手隨機。
 * 牌組依開場人數決定（自動：6 人 32 張、其他 28 張），整場不變。
 */
export function createShowHandGame(seats: ShowHandSeat[], rules: Partial<ShowHandRules> = {}, rng: Rng = Math.random): ShowHandGameState {
    if (seats.length < MIN_PLAYERS || seats.length > MAX_PLAYERS) throw new Error(`梭哈需要 ${MIN_PLAYERS}～${MAX_PLAYERS} 位玩家，目前是 ${seats.length} 位`);
    if (new Set(seats.map(s => s.id)).size !== seats.length) throw new Error('梭哈：座位的玩家重複');
    const full = makeRules(rules, seats.length);
    if (full.deckSize < seats.length * 5) throw new Error(`梭哈：${full.deckSize} 張牌不夠 ${seats.length} 人玩`);
    const start = startChipsOf(full);
    const base: ShowHandGameState = {
        version: SHOW_HAND_VERSION,
        game: 'show_hand',
        rules: full,
        players: seats.map(s => freshPlayer(s, start, full)),
        gameStatus: 'ended',
        phase: 'bet',
        handNo: 0,
        ante: full.ante,
        dealer: 0,
        street: 1,
        currentTurn: '',
        opened: false,
        minRaise: full.ante,
        raiseSeq: 0,
        lockAt: 0,
        aggressor: '',
        deck: [],
        log: [],
        result: null,
        matchOver: false,
        readyNext: [],
        events: [],
        eventSeq: 0,
        seed: Math.floor(rng() * 4294967296) >>> 0,
    };
    const dealer = Math.floor(rng() * seats.length);
    const dealt = dealHand(base, 1, rng, dealer);
    if (!dealt) throw new Error('梭哈：開局失敗');
    return dealt;
}

/** 一場打完了（最後一手已經結算） */
export const isMatchOver = (state: ShowHandGameState) => state.gameStatus === 'ended' && state.matchOver;

/** 發下一手；這一手還沒結算、一場已經結束時回傳 null */
export function startNextHand(state: ShowHandGameState, rng: Rng = Math.random): ShowHandGameState | null {
    if (isLegacyShowHand(state) || state.gameStatus !== 'ended' || state.matchOver) return null;
    return dealHand(state, state.handNo + 1, rng);
}

/** 要等誰按「下一手」：還在桌上的真人（電腦、託管、離開、出局的不算） */
const mustConfirm = (p: ShowHandPlayer) => !isShowHandBot(p.id) && !p.auto && !p.left && !p.botControl && !p.out;

/** 結算畫面按「下一手」：該等的真人都按了就直接發牌，否則先記下來 */
export function readyForNextHand(state: ShowHandGameState, playerId: string, rng: Rng = Math.random): ShowHandGameState | null {
    if (isLegacyShowHand(state) || state.gameStatus !== 'ended' || state.matchOver || seatOf(state, playerId) < 0) return null;
    if (state.readyNext.includes(playerId)) return null;
    const ready = [...state.readyNext, playerId];
    const waiting = state.players.filter(p => mustConfirm(p) && !ready.includes(p.id));
    if (waiting.length === 0) return startNextHand(state, rng);
    return { ...state, readyNext: ready };
}

// ---------- 自選明牌 ----------

/** 自選明牌：從兩張暗牌中選一張亮出，另一張當底牌；大家都選好就開始第一輪下注 */
export function chooseUpCard(state: ShowHandGameState, playerId: string, cardId: string): ShowHandGameState | null {
    if (isLegacyShowHand(state) || state.gameStatus !== 'playing' || state.phase !== 'choose') return null;
    const seat = seatOf(state, playerId);
    const p = state.players[seat];
    if (!p || !isLive(p) || !p.choosing || p.pending.length !== 2) return null;
    const idx = p.pending.findIndex(c => c.id === cardId);
    if (idx < 0) return null;
    let next = updatePlayer(state, seat, { up: [p.pending[idx]], hole: p.pending[1 - idx], pending: [], choosing: false });
    next = pushEvent(next, 'choose', playerId);
    return next.players.some(o => isLive(o) && o.choosing) ? next : startBetting(next);
}

/** 還沒選好明牌的人（自選明牌階段） */
export function pendingChoosers(state: ShowHandGameState): string[] {
    if (state.gameStatus !== 'playing' || state.phase !== 'choose') return [];
    return state.players.filter(p => isLive(p) && p.choosing).map(p => p.id);
}

// ---------- 逾時、託管、電腦 ----------

/** 逾時、託管的自選明牌：以後發的那張作明牌 */
const laterCard = (p: ShowHandPlayer) => p.pending[1]?.id ?? '';

/**
 * 時間到（§8.2）：能過牌就過牌，否則棄牌；自選明牌時以後發的那張作明牌。
 * 延時額度歸零；連續兩次逾時就託管。
 */
export function runTimeoutStep(state: ShowHandGameState, playerId: string): ShowHandGameState | null {
    const seat = seatOf(state, playerId);
    const p = state.players[seat];
    if (!p) return null;
    let acted: ShowHandGameState | null = null;
    if (state.phase === 'choose') acted = p.choosing ? chooseUpCard(state, playerId, laterCard(p)) : null;
    else if (isTurn(state, playerId)) acted = applyAction(state, playerId, passiveMove(state, playerId), true);
    if (!acted) return null;
    const after = acted.players[seat];
    const timeouts = after.timeouts + 1;
    const goAuto = timeouts >= MAX_TIMEOUTS && !after.auto && !isAiSeat(after);
    let next = updatePlayer(acted, seat, { timeouts, bankMs: 0, ...(goAuto ? { auto: true } : {}) });
    next = pushEvent(next, 'timeout', playerId);
    return goAuto ? pushEvent(next, 'auto', playerId) : next;
}

/**
 * 電腦或託管出手一次：電腦（含離開後由電腦接手的座位）用電腦的判斷；
 * 託管、斷線的真人只會「能過就過，否則棄牌」（§8.3，不讓電腦替還在線的真人下注）。
 */
export function runBotStep(state: ShowHandGameState, playerId: string): ShowHandGameState | null {
    const seat = seatOf(state, playerId);
    const p = state.players[seat];
    if (!p || isLegacyShowHand(state) || state.gameStatus !== 'playing') return null;
    const ai = isAiSeat(p);
    if (state.phase === 'choose') {
        if (!p.choosing) return null;
        return chooseUpCard(state, playerId, ai ? chooseBotUpCard(state, playerId) : laterCard(p));
    }
    if (!isTurn(state, playerId)) return null;
    const forced = !isShowHandBot(playerId);
    if (ai) {
        const next = applyAction(state, playerId, chooseBotMove(state, playerId), forced);
        if (next) return next;
    }
    return applyAction(state, playerId, passiveMove(state, playerId), forced);
}

/** 開關託管 */
export function setAutoPlay(state: ShowHandGameState, playerId: string, on: boolean): ShowHandGameState | null {
    const seat = seatOf(state, playerId);
    if (seat < 0 || isLegacyShowHand(state)) return null;
    const p = state.players[seat];
    if (p.auto === on || p.left || isShowHandBot(playerId)) return null;
    return pushEvent(updatePlayer(state, seat, { auto: on, timeouts: 0 }), on ? 'auto' : 'manual', playerId);
}

/** 玩家自己動作了：逾時次數歸零 */
export function markActive(state: ShowHandGameState, playerId: string): ShowHandGameState {
    const seat = seatOf(state, playerId);
    if (seat < 0 || !state.players[seat].timeouts) return state;
    return updatePlayer(state, seat, { timeouts: 0 });
}

/** 用掉延時額度：行動超過每步秒數的部分從延時額度扣（每場 60 秒，用完不補） */
export function spendTimeBank(state: ShowHandGameState, playerId: string, usedMs: number): ShowHandGameState {
    const seat = seatOf(state, playerId);
    if (seat < 0 || !(usedMs > 0)) return state;
    const bankMs = Math.max(0, state.players[seat].bankMs - Math.round(usedMs));
    return bankMs === state.players[seat].bankMs ? state : updatePlayer(state, seat, { bankMs });
}

// ---------- 離開、接手、亮牌 ----------

/**
 * 中途離開（§8.5）：當手視同棄牌（已跟梭哈、已全下的照常開牌）；之後房間允許時由電腦接手，否則託管。
 * 排名列最後。電腦座位不能離開。
 */
export function leaveSeat(state: ShowHandGameState, playerId: string): ShowHandGameState | null {
    const seat = seatOf(state, playerId);
    if (seat < 0 || isLegacyShowHand(state) || isShowHandBot(playerId)) return null;
    const p = state.players[seat];
    if (p.left) return null;
    const takeover = state.rules.botTakeover;
    let next = updatePlayer(state, seat, { left: true, botControl: takeover, auto: takeover ? p.auto : true, timeouts: 0 });
    next = pushEvent(next, 'leave', playerId);
    if (next.gameStatus === 'playing') next = foldOutOfTurn(next, playerId);
    else if (next.readyNext.includes(playerId)) next = { ...next, readyNext: next.readyNext.filter(id => id !== playerId) };
    return next;
}

/**
 * 休閒房的觀戰者「接玩」離開的人的空位（§8.5）：只能在兩手之間，接續那個座位的籌碼。
 */
export function takeSeat(state: ShowHandGameState, seatPlayerId: string, newId: string, newName: string): ShowHandGameState | null {
    const seat = seatOf(state, seatPlayerId);
    if (seat < 0 || isLegacyShowHand(state) || state.rules.mode !== 'casual') return null;
    if (state.gameStatus !== 'ended' || state.matchOver || !newId || seatOf(state, newId) >= 0) return null;
    const p = state.players[seat];
    if (!p.left || isShowHandBot(newId)) return null;
    let next = updatePlayer(state, seat, {
        id: newId,
        name: newName,
        left: false,
        botControl: false,
        auto: false,
        timeouts: 0,
        bankMs: state.rules.timeBankSeconds * 1000,
        faced: 0,
        foldedToBet: 0,
        acts: 0,
        aggr: 0,
    });
    next = { ...next, readyNext: next.readyNext.filter(id => id !== seatPlayerId) };
    return pushEvent(next, 'seat', newId);
}

/** 沒人跟而獲勝的人自願亮底牌（只是展示，§4.6） */
export function revealHole(state: ShowHandGameState, playerId: string): ShowHandGameState | null {
    const seat = seatOf(state, playerId);
    const r = state.result;
    if (seat < 0 || state.gameStatus !== 'ended' || !r || r.showdown || r.winner !== playerId || r.handNo !== state.handNo) return null;
    const p = state.players[seat];
    if (p.shown || !p.hole) return null;
    return pushEvent(updatePlayer(state, seat, { shown: true }), 'reveal', playerId);
}

// ---------- 控制器用 ----------

export interface ShowHandTurn {
    /** 這個回合的代號：換人、換輪、有新動作就會變 */
    key: string;
    phase: 'choose' | 'bet' | 'result';
    /** 要行動的人：下注時是輪到的那一位；自選明牌時是還沒選的所有人 */
    actors: string[];
    /** 每步的時限（毫秒）；結算畫面是 0（由控制器決定停多久） */
    limitMs: number;
    /** 輪到的人還剩的延時額度（毫秒） */
    bankMs: number;
}

export function turnInfo(state: ShowHandGameState): ShowHandTurn {
    if (state.gameStatus === 'ended') return { key: `end:${state.handNo}`, phase: 'result', actors: [], limitMs: 0, bankMs: 0 };
    if (state.phase === 'choose') {
        return { key: `${state.handNo}:choose`, phase: 'choose', actors: pendingChoosers(state), limitMs: state.rules.chooseSeconds * 1000, bankMs: 0 };
    }
    const actor = state.players[seatOf(state, state.currentTurn)];
    return {
        key: `${state.handNo}:${state.street}:${state.log.length}:${state.currentTurn}`,
        phase: 'bet',
        actors: state.currentTurn ? [state.currentTurn] : [],
        limitMs: state.rules.turnSeconds * 1000,
        bankMs: actor?.bankMs ?? 0,
    };
}
