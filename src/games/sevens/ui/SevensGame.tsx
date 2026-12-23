import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownUp, BookOpen, DoorOpen, Hand, History, Mic, MicOff, Volume2, VolumeX, Zap } from 'lucide-react';
import { useStageScale } from '../../../hooks/useStageScale';
import { isMuted, isVoiceOn, playCardSound, setMuted, setVoiceOn, speak, unlockAudio } from '../../../utils/bigTwoSound';
import { Callouts, type Callout, type CalloutTone } from '../../../components/Mahjong/Callouts';
import { LeaveDialog } from '../../../components/Mahjong/LeaveDialog';
import {
    SEVENS_TIMING, SUIT_NAME, cardFromId, cardLabel, checkCover, checkPlay, forcedAction, hintAction, isFreshDeal, isLegacySevens,
    isMatchOver, isSevensBot, resultTags, sortCards, viewFor, type SevensCard as Card, type SevensEvent, type SevensGameState, type SortMode
} from '..';
import { SevensActionBar, type StatusTone } from './SevensActionBar';
import { SevensBoard } from './SevensBoard';
import { SevensHand } from './SevensHand';
import { SevensLog } from './SevensLog';
import { SevensResult } from './SevensResult';
import { SevensRules } from './SevensRules';
import { MyCovered, OpponentCards, SeatPanel } from './SevensSeat';
import { CatBadge } from '../../../components/Common/CatBadge';
import { useCatPeek } from '../../../components/Common/catPeek';
import { FLOAT_AT, ORDER_3, ORDER_4, SV_CALLOUT_AT, formatScore, type SeatPos, type SeatStatus, type SeatTimer } from './layout';
import { useSevensController } from './useSevensController';
import '../../../components/Mahjong/mahjong.css';
import '../../../components/BigTwo/bigtwo.css';
import './sevens.css';

interface SevensGameProps {
    state: SevensGameState;
    connected?: boolean | null;
    serverOffset?: number;
    gameId: string;
    roomId: string;
    hostId: string;
    userId: string;
    /** 不在房間的玩家名單裡（例如中途離開後回來觀戰）：就算牌局裡有他的位子，也只能看 */
    spectating?: boolean;
    /** 還在房間裡的玩家 */
    presentIds: string[];
    /** 離線太久的玩家（開了「電腦接手」就由電腦代打） */
    awayIds: string[];
    onLeave: () => void;
    onRestart: () => void;
    onBackToRoom: () => void;
}

// 各座位的元件位置（牌桌座標 1280×720）
const PANEL_AT: Record<SeatPos, React.CSSProperties> = {
    bottom: { left: 18, top: 476 },
    right: { right: 18, top: 222 },
    top: { left: 410, top: 12 },
    left: { left: 18, top: 222 },
};
const FAN_AT: Record<SeatPos, React.CSSProperties> = {
    bottom: {},
    right: { right: 34, top: 318 },
    top: { left: 640, top: 22 },
    left: { left: 30, top: 318 },
};

/** 手牌最寬多少（三人局拿到 ♠7 的人有 18 張） */
const HAND_MAX_W = 1000;
const SHAKE: Keyframe[] = [
    { transform: 'translate(0, 0)' },
    { transform: 'translate(-7px, 3px)' },
    { transform: 'translate(6px, -3px)' },
    { transform: 'translate(-4px, 2px)' },
    { transform: 'translate(0, 0)' },
];

const readPref = (key: string, fallback: string) => {
    try {
        return localStorage.getItem(key) ?? fallback;
    } catch {
        return fallback;
    }
};
const writePref = (key: string, value: string) => {
    try {
        localStorage.setItem(key, value);
    } catch {
        // 存不了就算了
    }
};

const isTyping = (e: KeyboardEvent) => e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || (e.target instanceof HTMLElement && e.target.isContentEditable);

const VOICE_RANK: Record<number, string> = { 1: 'A', 2: '二', 3: '三', 4: '四', 5: '五', 6: '六', 7: '七', 8: '八', 9: '九', 10: '十', 11: 'J', 12: 'Q', 13: 'K' };
const voiceOf = (c: Card) => `${SUIT_NAME[c.suit]}${VOICE_RANK[c.rank]}`;

type CalloutStyle = { text: string; tone: CalloutTone; size: Callout['size']; center?: boolean };
function calloutFor(e: SevensEvent, state: SevensGameState): CalloutStyle | null {
    switch (e.type) {
        case 'play':
            return e.chop ? { text: '斬龍', tone: 'purple', size: 'normal' } : null;
        case 'cover':
            return { text: '蓋牌', tone: 'pink', size: 'small' };
        case 'finish':
            return { text: '剩下的死牌自動蓋完', tone: 'gray', size: 'small', center: true };
        case 'auto':
            return { text: '託管', tone: 'gray', size: 'small' };
        case 'end': {
            const s = state.settlement;
            if (!s) return null;
            if (s.draw) return { text: '和局', tone: 'gray', size: 'big', center: true };
            const tags = resultTags(state, s.winner);
            if (tags.includes('尾張七')) return { text: '尾張七', tone: 'gold', size: 'big' };
            if (tags.includes('十三蓋')) return { text: '十三蓋', tone: 'pink', size: 'big' };
            if (tags.includes('全蓋')) return { text: '全蓋', tone: 'pink', size: 'big' };
            if (tags.includes('脫手')) return { text: '脫手', tone: 'green', size: 'big' };
            return { text: '勝利', tone: 'gold', size: 'normal' };
        }
        default:
            return null;
    }
}

const EMPTY = new Set<string>();

export const SevensGame: React.FC<SevensGameProps> = props => {
    if (isLegacySevens(props.state)) return <LegacyGame onBack={props.spectating ? props.onLeave : props.onBackToRoom} />;
    return <SevensTable {...props} />;
};

/** 改版前開的牌局：規則和資料都不一樣，不能接著打 */
function LegacyGame({ onBack }: { onBack: () => void }) {
    return (
        <div className="mj-root bt-root sv-root fixed inset-0 bg-[#0f0508] grid place-items-center p-6 text-center">
            <div className="mj-panel rounded-2xl px-8 py-7 max-w-[440px]">
                <div className="text-[22px] font-black text-[#ffe7a8] mb-2">這是舊版的牌七牌局</div>
                <p className="text-[15px] text-[#e9dcc0] leading-relaxed mb-5">牌七改版後規則和資料格式都不同了，這一局無法接著打。請回到房間重新開始。</p>
                <button className="mj-btn mj-btn-hu h-11 px-6 text-[16px]" onClick={onBack}>回到房間</button>
            </div>
        </div>
    );
}

function SevensTable({ state, gameId, roomId, hostId, connected, serverOffset, userId, spectating = false, presentIds, awayIds, onLeave, onRestart, onBackToRoom }: SevensGameProps) {
    const { turn, actions } = useSevensController({ state, gameId, roomId, hostId, connected, serverOffset, userId: spectating ? undefined : userId, presentIds, awayIds });
    const { stageStyle, portrait } = useStageScale();
    // 貓哥透視（人馬王）：別家的手牌和蓋牌翻開
    const cat = useCatPeek(userId);
    const [showRules, setShowRules] = useState(false);
    const [confirmExit, setConfirmExit] = useState(false);
    const closeExit = useCallback(() => setConfirmExit(false), []);
    const closeRules = useCallback(() => setShowRules(false), []);
    const [muted, setMutedState] = useState(isMuted);
    const [voice, setVoiceState] = useState(isVoiceOn);
    const [sortMode, setSortMode] = useState<SortMode>(() => (readPref('sv_sort', 'suit') === 'rank' ? 'rank' : 'suit'));
    const [autoForced, setAutoForced] = useState(() => readPref('sv_auto_forced', '1') === '1');
    const [showLog, setShowLog] = useState(() => readPref('sv_log', '0') === '1');
    const [busy, setBusy] = useState(false);
    // 進場時的事件序號：在那之前的喊聲、音效不重播（換一場時整個元件會重新掛載）。
    // 剛發牌時進場：發牌和 ♠7 的動畫、音效還是要播
    const [baseSeq] = useState(() => {
        const seq = state.eventSeq || 0;
        return isFreshDeal(state) && (state.events || []).some(e => e.type === 'deal') ? Math.max(0, seq - 2) : seq;
    });
    const layerRef = useRef<HTMLDivElement>(null);

    const n = state.players.length;
    const view = useMemo(() => viewFor(state, spectating ? null : userId, sortMode), [state, spectating, userId, sortMode]);
    const mySeat = view.seat;
    const spectator = mySeat < 0;
    const viewSeat = spectator ? 0 : mySeat;
    const me = spectator ? null : state.players[mySeat];
    const seatPos = useMemo(() => state.players.map((_, i) => (n === 4 ? ORDER_4 : ORDER_3)[(i - viewSeat + n) % n]), [n, viewSeat, state.players]);
    const playing = state.gameStatus === 'playing';
    const ended = state.gameStatus === 'ended';
    const matchOver = isMatchOver(state);
    const activeSeat = playing ? state.players.findIndex(p => p.id === state.currentTurn) : -1;
    const actor = activeSeat >= 0 ? state.players[activeSeat] : null;
    const myTurn = !!me && playing && state.currentTurn === me.id;
    const canAct = myTurn && !me?.auto;
    const roundKey = `${gameId}:${state.round}`;
    const dealing = isFreshDeal(state);
    const othersHere = presentIds.some(id => id !== userId && state.players.some(p => p.id === id));
    const playable = useMemo(() => new Set(view.playable), [view.playable]);
    const coverable = useMemo(() => new Set(view.coverable), [view.coverable]);
    const dead = useMemo(() => new Set(view.dead), [view.dead]);
    const turnTag = turn?.key ?? '';

    // ---------- 選牌 ----------
    // 每一局的牌 id 都一樣，所以選牌跟著局走，換局自動清空；出掉、蓋掉的牌也自動取消
    const [selection, setSelection] = useState<{ key: string; id: string | null }>({ key: roundKey, id: null });
    const rawSelected = selection.key === roundKey ? selection.id : null;
    const selectedId = rawSelected && view.hand.some(c => c.id === rawSelected) ? rawSelected : null;
    const select = useCallback((id: string | null) => setSelection({ key: roundKey, id }), [roundKey]);
    // 蓋牌要按兩次：第一次按下去記住「哪一手、哪一張」，第二次才真的蓋
    const [armed, setArmed] = useState<string | null>(null);
    const isArmed = !!selectedId && armed === `${turnTag}|${selectedId}`;
    const check = useMemo(() => {
        if (!me || !canAct || !selectedId) return null;
        return view.mustCover ? checkCover(state, me.id, selectedId) : checkPlay(state, me.id, selectedId);
    }, [me, canAct, selectedId, view.mustCover, state]);

    // ---------- 計時 ----------
    const timerFor = (seat: number): SeatTimer | null => {
        if (!turn || !turn.limitMs || turn.phase !== 'play' || seat !== activeSeat) return null;
        return { startedAt: turn.startedAt, limitMs: turn.limitMs };
    };
    const myTimer = canAct ? timerFor(mySeat) : null;

    // ---------- 動作 ----------
    const run = useCallback((p: Promise<unknown>) => {
        setBusy(true);
        p.finally(() => setBusy(false));
        return p;
    }, []);

    const doAct = (id: string | null = selectedId) => {
        if (!me || !canAct || busy || !id) return;
        if (view.mustCover) {
            if (!checkCover(state, me.id, id).ok) {
                select(id);
                return;
            }
            const key = `${turnTag}|${id}`;
            if (armed !== key) {
                select(id);
                setArmed(key);
                playCardSound('select');
                return;
            }
            run(actions.cover(id)).then(next => {
                if (next) {
                    select(null);
                    setArmed(null);
                }
            });
            return;
        }
        if (!checkPlay(state, me.id, id).ok) {
            select(id);
            return;
        }
        run(actions.play(id)).then(next => {
            if (next) select(null);
        });
    };
    const selectCard = (id: string) => {
        if (!me || !playing || me.auto) return;
        setArmed(null);
        select(selectedId === id ? null : id);
        playCardSound('select');
    };
    const doHint = () => {
        if (!me || !canAct || busy) return;
        const action = hintAction(state, me.id);
        if (!action) return;
        setArmed(null);
        select(action.cardId);
        playCardSound('select');
    };
    // ←、→：輪到自己時只在能出（或能蓋）的牌之間換
    const moveSelection = (dir: 1 | -1) => {
        if (!me || !playing || me.auto || view.hand.length === 0) return;
        const pool = canAct ? view.hand.filter(c => playable.has(c.id) || coverable.has(c.id)) : [];
        const list = pool.length > 0 ? pool : view.hand;
        const i = list.findIndex(c => c.id === selectedId);
        const next = list[i < 0 ? (dir > 0 ? 0 : list.length - 1) : (i + dir + list.length) % list.length];
        setArmed(null);
        select(next.id);
        playCardSound('select');
    };
    const clearSelection = () => {
        setArmed(null);
        select(null);
    };
    const toggleSort = () => {
        const next: SortMode = sortMode === 'suit' ? 'rank' : 'suit';
        setSortMode(next);
        writePref('sv_sort', next);
    };
    const toggleAutoForced = () => {
        writePref('sv_auto_forced', autoForced ? '0' : '1');
        setAutoForced(!autoForced);
    };
    const toggleLog = () => {
        writePref('sv_log', showLog ? '0' : '1');
        setShowLog(!showLog);
    };
    const toggleMute = () => {
        setMuted(!muted);
        setMutedState(!muted);
    };
    const toggleVoice = () => {
        if (muted) { setMuted(false); setMutedState(false); }
        setVoiceOn(muted || !voice);
        setVoiceState(muted || !voice);
    };

    // 手牌、牌桌是 memo 元件：傳穩定的函式進去，實際動作每次 render 後更新
    const handlers = useRef<{ act: (id: string) => void; select: (id: string) => void }>({ act: () => undefined, select: () => undefined });
    useEffect(() => {
        handlers.current = { act: id => doAct(id), select: id => selectCard(id) };
    });
    const onPick = useCallback((id: string) => handlers.current.act(id), []);
    const onSelect = useCallback((id: string) => handlers.current.select(id), []);

    // 只剩一個動作可以做（只有一張能出，或只有一張能蓋）：開著「自動出牌」時固定約 1 秒後送出
    const forced = useMemo(() => (canAct && autoForced && me ? forcedAction(state, me.id) : null), [canAct, autoForced, me, state]);
    const forcedSig = forced && turn ? JSON.stringify([turn.key, turn.startedAt, forced.type, forced.cardId]) : null;
    useEffect(() => {
        if (!forcedSig) return;
        const [, startedAt, type, cardId] = JSON.parse(forcedSig) as [string, number, 'play' | 'cover', string];
        const delay = Math.max(SEVENS_TIMING.forcedDelayMs, startedAt - Date.now() + 300);
        const id = setTimeout(() => {
            if (type === 'play') actions.play(cardId);
            else actions.cover(cardId);
        }, delay);
        return () => clearTimeout(id);
    }, [forcedSig, actions]);

    // 快捷鍵：Enter 出牌／蓋牌、←→ 換牌、H 提示、Esc 取消、S 理牌
    const keyHandler = useRef<(e: KeyboardEvent) => void>(() => undefined);
    useEffect(() => {
        keyHandler.current = (e: KeyboardEvent) => {
            if (e.defaultPrevented || (e.target instanceof HTMLButtonElement && (e.key === 'Enter' || e.key === ' '))) return;
            if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
            const k = e.key.toLowerCase();
            if (k === 'enter') {
                // 也擋掉按鈕自己的 Enter，免得「蓋牌」一次按兩下
                e.preventDefault();
                doAct();
            } else if (k === 'arrowleft' || k === 'arrowright') {
                e.preventDefault();
                moveSelection(k === 'arrowleft' ? -1 : 1);
            } else if (k === 'h') doHint();
            else if (k === 'escape') clearSelection();
            else if (k === 's' && me) toggleSort();
        };
    });
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => keyHandler.current(e);
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    // ---------- 喊聲、音效、動畫 ----------
    const events = useMemo(() => state.events || [], [state.events]);
    const callouts = useMemo<Callout[]>(() => {
        const out: Callout[] = [];
        events.forEach(e => {
            if (e.seq <= baseSeq) return;
            const style = calloutFor(e, state);
            if (!style) return;
            const who = e.type === 'end' ? state.settlement?.winner : e.player;
            const seat = state.players.findIndex(p => p.id === who);
            out.push({ id: e.seq, text: style.text, tone: style.tone, size: style.size, pos: style.center ? 'center' : seatPos[seat] ?? 'center' });
        });
        return out.slice(-4);
    }, [events, state, baseSeq, seatPos]);
    // 剛打出的牌從出牌的人那邊飛進牌桌
    const fly = useMemo(() => {
        const e = [...events].reverse().find(x => x.type === 'play' && x.seq > baseSeq && x.card);
        if (!e?.card) return null;
        const seat = state.players.findIndex(p => p.id === e.player);
        return { id: e.card.id, from: seatPos[seat] ?? null };
    }, [events, baseSeq, state.players, seatPos]);
    const lastId = useMemo(() => [...view.log].reverse().find(m => m.card)?.card ?? null, [view.log]);
    const chopSeq = useMemo(() => [...events].reverse().find(e => e.seq > baseSeq && e.type === 'play' && e.chop)?.seq ?? null, [events, baseSeq]);

    const heardSeq = useRef(baseSeq);
    const myId = me?.id ?? null;
    const settlement = state.settlement;
    useEffect(() => {
        const fresh = events.filter(e => e.seq > heardSeq.current);
        heardSeq.current = Math.max(heardSeq.current, state.eventSeq || 0);
        fresh.forEach(e => {
            switch (e.type) {
                case 'deal':
                    playCardSound('deal');
                    break;
                case 'play':
                    playCardSound(e.chop ? 'bomb' : e.card?.rank === 7 ? 'bigPlay' : 'play');
                    if (e.chop && layerRef.current && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                        layerRef.current.animate(SHAKE, { duration: 460, easing: 'ease-out' });
                    }
                    if (e.card) speak(voiceOf(e.card));
                    break;
                case 'cover':
                    playCardSound('pass');
                    speak('蓋牌');
                    break;
                case 'finish':
                    playCardSound('newTrick');
                    break;
                case 'end': {
                    const lost = !!myId && !!settlement && !settlement.draw && settlement.winner !== myId;
                    playCardSound(lost ? 'lose' : 'win');
                    break;
                }
                case 'auto':
                    playCardSound('select');
                    break;
            }
        });
    }, [events, state.eventSeq, myId, settlement]);

    // 輪到我：提示音
    const myTurnKey = canAct && turn ? turn.key : null;
    useEffect(() => {
        if (myTurnKey) playCardSound('turn');
    }, [myTurnKey]);

    // 結算視窗：一局結束 1.8 秒（喊聲播完）後打開；可以先收起來看牌桌
    const endKey = ended ? roundKey : null;
    const [resultView, setResultView] = useState<{ key: string; open: boolean } | null>(() => (endKey ? { key: endKey, open: true } : null));
    const showResult = !!endKey && resultView?.key === endKey && resultView.open;
    const setShowResult = (open: boolean) => endKey && setResultView({ key: endKey, open });
    useEffect(() => {
        if (!endKey) return;
        const id = setTimeout(() => setResultView(v => (v?.key === endKey ? v : { key: endKey, open: true })), 1800);
        return () => clearTimeout(id);
    }, [endKey]);

    const exit = () => (matchOver ? (spectator ? onLeave() : onBackToRoom()) : setConfirmExit(true));

    // ---------- 文字 ----------
    const nameOf = (id: string | undefined) => state.players.find(p => p.id === id)?.name ?? '';
    const centerText = (() => {
        if (ended) {
            if (matchOver) return '整場結束';
            return settlement?.draw ? '和局：沒有人蓋牌' : `${nameOf(settlement?.winner)} 贏了這一局`;
        }
        if (!actor) return '';
        const who = actor.id === me?.id ? '你' : actor.name;
        if (dealing) {
            const starter = state.players[state.starter];
            return `${starter.id === me?.id ? '你' : starter.name} 有 ♠7 先出 · 輪到 ${who}`;
        }
        return actor.id === me?.id ? '輪到你' : `輪到 ${actor.name}`;
    })();

    const status = ((): { text: string; tone: StatusTone; note?: string } => {
        if (!me) return { text: '', tone: 'info' };
        if (view.hand.length === 0) return { text: '你的牌出完了，等其他人打完這一局', tone: 'ok' };
        const sel = selectedId ? cardFromId(selectedId) : null;
        if (!canAct) {
            if (sel) return { text: `已選 ${cardLabel(sel)}，輪到你時按「出牌」`, tone: 'info' };
            return { text: actor ? `等 ${actor.name} 出牌…` : '', tone: 'info' };
        }
        if (forced) {
            const c = cardFromId(forced.cardId);
            return { text: `只有 ${c ? cardLabel(c) : ''} 可以${forced.type === 'play' ? '出' : '蓋'}，馬上自動${forced.type === 'play' ? '出牌' : '蓋牌'}…`, tone: 'info' };
        }
        if (view.mustCover) {
            const note = view.dead.length > 0 ? '標「死」的牌已經接不上了，先蓋它們不會多吃虧' : undefined;
            if (sel && check) {
                if (!check.ok) return { text: check.reason, tone: 'bad', note };
                if (isArmed) return { text: `再按一次就蓋掉 ${cardLabel(sel)}（${sel.rank} 點），蓋了不能收回`, tone: 'warn', note };
                return { text: `蓋 ${cardLabel(sel)}：算 ${sel.rank} 點`, tone: 'ok', note };
            }
            return { text: '沒有牌可以接，要選一張牌蓋掉', tone: 'warn', note };
        }
        if (sel && check) {
            if (!check.ok) return { text: check.reason, tone: 'bad' };
            return { text: `出 ${cardLabel(sel)}`, tone: 'ok' };
        }
        return { text: view.playable.length === 1 ? '輪到你：只有 1 張可以出' : `輪到你：有 ${view.playable.length} 張可以出，挑一張`, tone: 'warn' };
    })();

    const statusOf = (p: SevensGameState['players'][number]): SeatStatus => {
        if (isSevensBot(p.id)) return 'bot';
        if (p.auto) return 'auto';
        if (!presentIds.includes(p.id) || awayIds.includes(p.id)) return state.options.botTakeover ? 'standIn' : 'away';
        return null;
    };
    const bottomBacks = useMemo(
        () => (spectator ? Array.from({ length: view.seats[0]?.handCount ?? 0 }, (_, i) => ({ id: `back_${i}`, suit: 'spades' as const, rank: 1 })) : []),
        [spectator, view.seats]
    );
    const selectedCard = selectedId ? cardFromId(selectedId) : null;

    return (
        <div className="mj-root bt-root sv-root fixed inset-0 bg-[#0f0508] overflow-hidden" onPointerDown={unlockAudio}>
            <div data-portrait={portrait || undefined} className="mj-stage sv-felt" style={stageStyle}>
                <div className="table-label absolute left-[26px] top-[68px]">牌七<small>{state.players.length} 人桌</small></div>
                <div ref={layerRef} className="absolute inset-0">
                    {/* 牌桌：四列 A～K */}
                    <SevensBoard
                        rows={view.rows}
                        lastId={lastId}
                        flyId={fly?.id ?? null}
                        flyFrom={fly?.from ?? null}
                        targets={canAct && !busy ? playable : EMPTY}
                        focusId={canAct && selectedId && playable.has(selectedId) ? selectedId : null}
                        onPick={onPick}
                        chop={state.options.chop}
                    />
                    <div data-zone="center" aria-live="polite" className="absolute text-center pointer-events-none" style={{ left: 640, top: 424, transform: 'translateX(-50%)' }}>
                        <div className="text-[13px] font-bold tracking-[0.2em] text-[#f0c9b0]/80 whitespace-nowrap">第 {state.round} 局 · 共 {state.totalRounds} 局 · 底分 {state.options.base}</div>
                        <div key={centerText} className="mt-0.5 text-[17px] font-black text-[#fff1c8] whitespace-nowrap mj-fade-in" style={{ textShadow: '0 2px 6px rgba(0,0,0,.6)' }}>{centerText}</div>
                    </div>

                    {/* 別家的牌 */}
                    {view.seats.map((s, i) => {
                        const pos = seatPos[i];
                        if (pos === 'bottom') return null;
                        return (
                            <div key={`fan-${s.id}`} data-zone={`fan-${pos}`} className="absolute" style={FAN_AT[pos]}>
                                <OpponentCards count={s.handCount} dealing={dealing}
                                    peek={cat.on ? { hand: state.players[i].hand ?? [], covered: state.players[i].covered ?? [], inline: pos === 'top' } : null} />
                            </div>
                        );
                    })}

                    {/* 座位資訊 */}
                    {view.seats.map((s, i) => (
                        <div key={`seat-${s.id}`} data-zone={`seat-${seatPos[i]}`} className="absolute z-20" style={PANEL_AT[seatPos[i]]}>
                            <SeatPanel seat={s} pos={seatPos[i]} isMe={i === mySeat} timer={timerFor(i)} status={statusOf(state.players[i])} playing={playing} />
                        </div>
                    ))}

                    {/* 我的手牌（觀戰時是第一家的牌背） */}
                    <div data-zone="hand-bottom" className="absolute z-20" style={{ left: 640, bottom: 12, transform: 'translateX(-50%)' }}>
                        <SevensHand
                            cards={me ? view.hand : cat.on ? sortCards(state.players[0].hand ?? []) : bottomBacks}
                            faceUp={!!me || cat.on}
                            interactive={!!me && playing && !me.auto}
                            selectedId={selectedId}
                            playable={playable}
                            coverable={coverable}
                            dead={dead}
                            myTurn={canAct}
                            dealing={dealing}
                            maxWidth={portrait ? 660 : HAND_MAX_W}
                            onSelect={onSelect}
                            onActivate={onPick}
                        />
                    </div>
                    {me && (
                        <>
                            <div data-zone="covered" className="absolute z-20" style={{ right: 18, top: 474 }}>
                                <MyCovered cards={view.covered} />
                            </div>
                            <button data-zone="sort" className="mj-icon-btn absolute z-20" style={{ right: 18, bottom: 18 }} onClick={toggleSort} title="理牌（S）">
                                <ArrowDownUp size={16} />{sortMode === 'suit' ? '照花色' : '照點數'}
                            </button>
                        </>
                    )}

                    {/* 輸贏飄字、喊聲、斬龍閃光 */}
                    {endKey && settlement?.results.map((r, seat) => {
                        if (!r.delta || !seatPos[seat]) return null;
                        const [x, y] = FLOAT_AT[seatPos[seat]];
                        return (
                            <div key={`${endKey}-${seat}`} className="mj-float z-40" data-seat={seatPos[seat]} style={{ left: x, top: y, color: r.delta > 0 ? '#7dff9b' : '#ff8b80' }}>
                                {formatScore(r.delta)}
                            </div>
                        );
                    })}
                    {chopSeq !== null && <div key={chopSeq} className="absolute inset-0 pointer-events-none bt-flash z-30" style={{ opacity: 0, background: 'radial-gradient(circle at 50% 40%, rgba(214,170,255,.75), rgba(170,100,255,.2) 60%, transparent 80%)' }} />}
                    <Callouts items={callouts} points={SV_CALLOUT_AT} />
                </div>

                {/* 左上：離開、規則、紀錄 */}
                <div data-zone="controls-left" className="absolute left-[18px] top-[14px] flex gap-2 z-30">
                    <button className="mj-icon-btn" onClick={exit} title="離開牌局"><DoorOpen size={18} />離開</button>
                    <button className="mj-icon-btn" onClick={() => setShowRules(true)} title="規則與計分"><BookOpen size={18} />規則</button>
                    <button className={`mj-icon-btn ${showLog ? 'is-on' : ''}`} onClick={toggleLog} title="出牌紀錄"><History size={18} />紀錄</button>
                    <CatBadge peek={cat} />
                </div>
                {showLog && (
                    <div data-zone="tracker" className="absolute z-30" style={{ left: 18, top: 65 }}>
                        <SevensLog log={view.log} onClose={toggleLog} />
                    </div>
                )}

                {/* 右上：音效、語音、自動出牌、託管 */}
                <div data-zone="controls-right" className="absolute right-[18px] top-[14px] flex gap-2 z-30">
                    <button className={`mj-icon-btn ${muted ? '' : 'is-on'}`} onClick={toggleMute} aria-pressed={!muted} title={muted ? '開啟音效' : '關閉音效'}>
                        {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}音效
                    </button>
                    <button className={`mj-icon-btn ${voice && !muted ? 'is-on' : ''}`} onClick={toggleVoice} aria-pressed={voice && !muted} title={voice && !muted ? '關閉語音報牌' : '開啟語音報牌'}>
                        {voice && !muted ? <Mic size={18} /> : <MicOff size={18} />}語音
                    </button>
                    {me && (
                        <>
                            <button className={`mj-icon-btn ${autoForced ? 'is-on' : ''}`} onClick={toggleAutoForced} title="只有一張可以出（或只有一張可以蓋）時，約 1 秒後自動出">
                                <Zap size={18} />自動出牌
                            </button>
                            <button className={`mj-icon-btn ${me.auto ? 'is-on' : ''}`} aria-pressed={me.auto} onClick={() => actions.setAuto(!me.auto)} title="由電腦代打">
                                <Hand size={18} />託管
                            </button>
                        </>
                    )}
                </div>

                {/* 出牌列（手牌上方）；託管中、觀戰中、查看結算 */}
                <div data-zone="actions" aria-live="polite" className="absolute z-30" style={{ left: 640, bottom: 164, transform: 'translateX(-50%)' }}>
                    {me && playing && !me.auto && (
                        <SevensActionBar
                            myTurn={canAct}
                            statusText={status.text}
                            note={status.note}
                            tone={status.tone}
                            mode={view.hand.length === 0 ? 'none' : canAct && view.mustCover ? 'cover' : 'play'}
                            canAct={canAct && !busy && !!check?.ok}
                            armed={isArmed}
                            armedText={`確定蓋 ${selectedCard ? cardLabel(selectedCard) : ''}`}
                            canHint={canAct && !busy}
                            timer={myTimer}
                            onAct={() => doAct()}
                            onHint={doHint}
                        />
                    )}
                    {me?.auto && playing && (
                        <div className="mj-panel mj-pop rounded-full pl-5 pr-2 py-2 flex items-center gap-3">
                            <Hand size={18} className="text-[#ffd54a]" />
                            <span className="font-bold text-[15px] whitespace-nowrap">託管中：電腦幫你出牌</span>
                            <button className="mj-btn mj-btn-chi h-9 px-4 text-[15px] whitespace-nowrap" onClick={() => actions.setAuto(false)}>取消託管</button>
                        </div>
                    )}
                    {spectator && playing && (
                        <div className="mj-panel rounded-full px-4 py-1.5 text-[14px] font-bold text-[#ffe7a8] whitespace-nowrap">觀戰中：蓋牌的牌面要到局末才會公開</div>
                    )}
                    {endKey && resultView?.key === endKey && !resultView.open && (
                        <button className="mj-btn mj-btn-hu h-12 px-7 text-[18px] whitespace-nowrap" onClick={() => setShowResult(true)}>
                            查看結算
                        </button>
                    )}
                </div>

                {/* 結算 */}
                {ended && showResult && (
                    <SevensResult
                        state={state}
                        userId={spectator ? '' : userId}
                        seated={!!me}
                        isHost={!spectator && hostId === userId}
                        turn={turn}
                        onNextGame={actions.nextGame}
                        onRestart={onRestart}
                        onBackToRoom={spectator ? onLeave : onBackToRoom}
                        onLeave={() => setConfirmExit(true)}
                        onHide={() => setShowResult(false)}
                    />
                )}
                {showRules && <SevensRules onClose={closeRules} />}

                {confirmExit && (
                    <LeaveDialog
                        title={spectator ? '要離開觀戰嗎？' : '要離開牌局嗎？'}
                        text={spectator
                            ? '回到大廳，牌局會繼續進行。'
                            : othersHere
                                ? '牌局會繼續進行，你的位子改由電腦託管。'
                                : '你是最後一位真人玩家，離開後這一場就結束了。'}
                        stayLabel={spectator ? '繼續觀戰' : '繼續打'}
                        onStay={closeExit}
                        onLeave={() => { setConfirmExit(false); onLeave(); }}
                    />
                )}
            </div>
        </div>
    );
}
