import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownUp, BookOpen, DoorOpen, FastForward, Hand, ListChecks, Mic, MicOff, Volume2, VolumeX } from 'lucide-react';
import type { BigTwoEvent, BigTwoGameState } from '../../types';
import { useBigTwoController } from '../../hooks/useBigTwoController';
import { useStageScale } from '../../hooks/useStageScale';
import {
    SUIT_SYMBOL, canPass, checkPlay, describeCards, hintPlays, isLegacyBigTwo, isMatchOver, legalPlays, nextHasOneCard,
    sortCards, type SortMode
} from '../../utils/bigTwoEngine';
import { isMuted, isVoiceOn, playCardSound, playVoice, setMuted, setVoiceOn, speak, unlockAudio } from '../../utils/bigTwoSound';
import { Callouts, type Callout, type CalloutTone } from '../Mahjong/Callouts';
import { LeaveDialog } from '../Mahjong/LeaveDialog';
import { ActionPanel, type StatusTone } from './ActionPanel';
import { BigTwoResult } from './BigTwoResult';
import { BigTwoRules } from './BigTwoRules';
import { CardTracker } from './CardTracker';
import { MyCards } from './MyCards';
import { OpponentCards, SeatPanel, ShownPlay } from './SeatParts';
import { CatBadge } from '../Common/CatBadge';
import { useCatPeek } from '../Common/catPeek';
import { CALLOUT_AT, ORDER_3, ORDER_4, SHOWN_AT, formatScore, seatStatusOf, type SeatPos, type SeatTimer } from './tableLayout';
import '../Mahjong/mahjong.css';
import './bigtwo.css';

interface BigTwoGameProps {
    state: BigTwoGameState;
    connected?: boolean | null;
    serverOffset?: number;
    gameId: string;
    roomId: string;
    hostId: string;
    userId: string;
    /** 不在房間的玩家名單裡（例如中途離開後回來觀戰）：就算牌局裡有他的位子，也只能看 */
    spectating?: boolean;
    timed: boolean;
    /** 還在房間裡的玩家 */
    presentIds: string[];
    /** 離線太久的玩家（由電腦代打） */
    awayIds: string[];
    onLeave: () => void;
    onRestart: () => void;
    onBackToRoom: () => void;
}

// 各座位的元件位置（牌桌座標 1280×720）
const PANEL_AT: Record<SeatPos, React.CSSProperties> = {
    bottom: { left: 18, top: 482 },
    right: { right: 18, top: 236 },
    top: { left: 430, top: 14 },
    left: { left: 18, top: 236 },
};
const FAN_AT: Record<SeatPos, React.CSSProperties> = {
    bottom: {},
    right: { right: 30, top: 330 },
    top: { left: 650, top: 24 },
    left: { left: 30, top: 330 },
};
const FLOAT_AT: Record<SeatPos, [number, number]> = { bottom: [96, 440], right: [1110, 196], top: [470, 92], left: [70, 196] };

/** 手牌最寬多少（我的座位資訊在左邊上方，所以手牌可以用整個寬度） */
const HAND_MAX_W = 1000;
const SHAKE: Keyframe[] = [
    { transform: 'translate(0, 0)' },
    { transform: 'translate(-8px, 3px)' },
    { transform: 'translate(7px, -4px)' },
    { transform: 'translate(-5px, 2px)' },
    { transform: 'translate(3px, -1px)' },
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

type CalloutStyle = { text: string; tone: CalloutTone; size: Callout['size'] };
function calloutFor(e: BigTwoEvent): CalloutStyle | null {
    if (e.type === 'win') return { text: '勝利', tone: 'gold', size: 'big' };
    if (e.type === 'auto') return { text: '託管', tone: 'gray', size: 'small' };
    if (e.type !== 'play') return null;
    switch (e.handType) {
        case 'straight': return { text: '順子', tone: 'blue', size: 'small' };
        case 'full_house': return { text: '葫蘆', tone: 'green', size: 'small' };
        case 'four_of_a_kind': return { text: '鐵支', tone: 'purple', size: 'normal' };
        case 'straight_flush': return { text: '同花順', tone: 'pink', size: 'normal' };
        case 'dragon': return { text: '一條龍', tone: 'gold', size: 'big' };
        default: return null;
    }
}
const isBombPlay = (e: BigTwoEvent) => e.type === 'play' && (e.handType === 'four_of_a_kind' || e.handType === 'straight_flush' || e.handType === 'dragon');

export const BigTwoGame: React.FC<BigTwoGameProps> = (props) => {
    if (isLegacyBigTwo(props.state)) return <LegacyGame onBack={props.spectating ? props.onLeave : props.onBackToRoom} />;
    return <BigTwoTable {...props} />;
};

/** 改版前開的牌局：規則和資料都不一樣，不能接著打 */
function LegacyGame({ onBack }: { onBack: () => void }) {
    return (
        <div className="mj-root bt-root fixed inset-0 bg-[#06101a] grid place-items-center p-6 text-center">
            <div className="mj-panel rounded-2xl px-8 py-7 max-w-[440px]">
                <div className="text-[22px] font-black text-[#ffe7a8] mb-2">這是舊版的大老二牌局</div>
                <p className="text-[15px] text-[#e9dcc0] leading-relaxed mb-5">大老二改版後規則和資料格式都不同了，這一局無法接著打。請回到房間重新開始。</p>
                <button className="mj-btn mj-btn-hu h-11 px-6 text-[16px]" onClick={onBack}>回到房間</button>
            </div>
        </div>
    );
}

const EMPTY = new Set<string>();

function BigTwoTable({ state, gameId, roomId, hostId, connected, serverOffset, userId, spectating = false, timed, presentIds, awayIds, onLeave, onRestart, onBackToRoom }: BigTwoGameProps) {
    const { turn, actions } = useBigTwoController({ state, gameId, roomId, hostId, connected, serverOffset, userId: spectating ? undefined : userId, timed, presentIds, awayIds });
    const { stageStyle, portrait } = useStageScale();
    // 貓哥透視（人馬王）：別家的手牌翻開
    const cat = useCatPeek(userId);
    const [showRules, setShowRules] = useState(false);
    const [confirmExit, setConfirmExit] = useState(false);
    const closeExit = useCallback(() => setConfirmExit(false), []);
    const closeRules = useCallback(() => setShowRules(false), []);
    const [muted, setMutedState] = useState(isMuted);
    const [voice, setVoiceState] = useState(isVoiceOn);
    const [sortMode, setSortMode] = useState<SortMode>(() => (readPref('bt_sort', 'rank') === 'suit' ? 'suit' : 'rank'));
    const [autoPass, setAutoPass] = useState(() => readPref('bt_auto_pass', '1') === '1');
    const [showTracker, setShowTracker] = useState(() => readPref('bt_tracker', '0') === '1');
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState<{ text: string; key: string } | null>(null);
    // 進場時的事件序號：在那之前的喊牌、音效不重播（換一場時整個元件會重新掛載）。
    // 剛發牌時進場：發牌的音效還是要播
    const [baseSeq] = useState(() => {
        const seq = state.eventSeq || 0;
        const last = state.events?.[state.events.length - 1];
        return state.gameStatus === 'playing' && state.firstPlay && last?.type === 'deal' ? seq - 1 : seq;
    });
    const layerRef = useRef<HTMLDivElement>(null);

    const n = state.players.length;
    const mySeat = spectating ? -1 : state.players.findIndex(p => p.id === userId);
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
    // 剛發牌：牌一張張發下來
    const dealing = playing && state.firstPlay;
    const othersHere = presentIds.some(id => id !== userId && state.players.some(p => p.id === id));

    // ---------- 選牌 ----------
    // 每一局的牌 id 都一樣，所以選牌記錄跟著局走，換局自動清空
    const [selection, setSelection] = useState<{ key: string; ids: Set<string> }>({ key: roundKey, ids: EMPTY });
    const selected = selection.key === roundKey ? selection.ids : EMPTY;
    const setSelected = useCallback<React.Dispatch<React.SetStateAction<Set<string>>>>(update => {
        setSelection(prev => {
            const base = prev.key === roundKey ? prev.ids : EMPTY;
            return { key: roundKey, ids: typeof update === 'function' ? update(base) : update };
        });
    }, [roundKey]);
    const myHand = useMemo(() => (me ? sortCards(me.hand, sortMode) : []), [me, sortMode]);
    const selectedCards = useMemo(() => myHand.filter(c => selected.has(c.id)), [myHand, selected]);
    const check = useMemo(() => (me && playing && selectedCards.length > 0 ? checkPlay(state, me.id, selectedCards) : null), [me, playing, selectedCards, state]);
    // 輪到我跟牌卻沒有牌壓得過
    const noLegal = useMemo(() => (canAct && !!state.lastPlay && !!me ? legalPlays(state, me.id).length === 0 : false), [canAct, state, me]);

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
    const canPlayNow = canAct && !busy && !!check?.ok;
    const canPassNow = canAct && !busy && !!me && canPass(state, me.id);

    const doPlay = () => {
        if (!canPlayNow) return;
        const ids = selectedCards.map(c => c.id);
        run(actions.play(ids)).then(next => {
            if (next) setSelected(EMPTY);
        });
    };
    const doPass = () => {
        if (!canPassNow) return;
        run(actions.pass()).then(next => {
            if (next) setSelected(EMPTY);
        });
    };
    // 提示：依序換下一種出法；桌上的牌或手牌一變就從頭開始
    const hintKey = `${roundKey}:${state.trickNo}:${state.lastPlay?.cards.map(c => c.id).join(',') ?? ''}:${me?.hand.length ?? 0}`;
    const hintRef = useRef<{ key: string; index: number }>({ key: '', index: -1 });
    // 提示找不到牌時的說明：選牌或桌上的牌一變就消失
    const noticeKey = `${hintKey}|${selectedCards.map(c => c.id).join(',')}`;
    const say = (text: string) => setNotice({ text, key: noticeKey });
    const doHint = () => {
        if (!me || !playing || me.auto) return;
        const plays = hintPlays(state, me.id);
        if (plays.length === 0) {
            say(state.lastPlay ? '沒有牌壓得過，只能過' : '沒有可以出的牌');
            return;
        }
        const index = hintRef.current.key === hintKey ? (hintRef.current.index + 1) % plays.length : 0;
        hintRef.current = { key: hintKey, index };
        setSelected(new Set(plays[index].map(c => c.id)));
        playCardSound('select');
    };
    const clearSelection = () => {
        if (selected.size === 0) return;
        setSelected(EMPTY);
        hintRef.current = { key: '', index: -1 };
    };
    const toggleSort = () => {
        const next: SortMode = sortMode === 'rank' ? 'suit' : 'rank';
        setSortMode(next);
        writePref('bt_sort', next);
    };
    const toggleAutoPass = () => {
        writePref('bt_auto_pass', autoPass ? '0' : '1');
        setAutoPass(!autoPass);
    };
    const toggleTracker = () => {
        writePref('bt_tracker', showTracker ? '0' : '1');
        setShowTracker(!showTracker);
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

    // 沒有牌壓得過：自動過（設定可以關）
    const passTurnKey = noLegal && autoPass && turn ? turn.key : null;
    useEffect(() => {
        if (!passTurnKey) return;
        const id = setTimeout(() => { actions.pass(); }, 1100);
        return () => clearTimeout(id);
    }, [passTurnKey, actions]);

    // 快捷鍵：Enter 出牌、空白鍵過、H 提示、Esc 重選、S 理牌
    const keyHandler = useRef<(e: KeyboardEvent) => void>(() => undefined);
    useEffect(() => {
        keyHandler.current = (e: KeyboardEvent) => {
            if (e.defaultPrevented || (e.target instanceof HTMLButtonElement && (e.key === 'Enter' || e.key === ' '))) return;
            if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
            const k = e.key.toLowerCase();
            if (k === 'enter') { e.preventDefault(); doPlay(); }
            else if (k === ' ') { e.preventDefault(); doPass(); }
            else if (k === 'h') doHint();
            else if (k === 'escape') clearSelection();
            else if (k === 's' && me) toggleSort();
        };
    });
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => keyHandler.current(e);
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    // ---------- 喊牌、音效 ----------
    const events = useMemo(() => state.events || [], [state.events]);
    const callouts = useMemo<Callout[]>(() => {
        const out: Callout[] = [];
        events.forEach((e, i) => {
            if (e.seq <= baseSeq) return;
            const style = calloutFor(e);
            if (!style) return;
            const next = events[i + 1];
            // 最後一手直接出完：只喊「勝利」，一條龍例外（只喊一條龍）
            if (e.type === 'play' && next?.type === 'win' && e.handType !== 'dragon') return;
            if (e.type === 'win' && events[i - 1]?.type === 'play' && events[i - 1]?.handType === 'dragon') return;
            const seat = state.players.findIndex(p => p.id === e.player);
            out.push({ id: e.seq, ...style, pos: seatPos[seat] ?? 'center' });
        });
        return out.slice(-4);
    }, [events, state.players, baseSeq, seatPos]);
    const bombSeq = useMemo(() => [...events].reverse().find(e => e.seq > baseSeq && isBombPlay(e))?.seq ?? null, [events, baseSeq]);

    const heardSeq = useRef(baseSeq);
    const myId = me?.id ?? null;
    useEffect(() => {
        const fresh = events.filter(e => e.seq > heardSeq.current);
        heardSeq.current = Math.max(heardSeq.current, state.eventSeq || 0);
        fresh.forEach((e, i) => {
            switch (e.type) {
                case 'deal':
                    playCardSound('deal');
                    break;
                case 'play': {
                    const bomb = isBombPlay(e);
                    playCardSound(e.handType === 'dragon' ? 'dragon' : bomb ? 'bomb' : (e.cards?.length ?? 0) >= 5 ? 'bigPlay' : 'play');
                    if (bomb && layerRef.current && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                        layerRef.current.animate(SHAKE, { duration: 520, easing: 'ease-out' });
                    }
                    if (e.cards && e.handType) {
                        const lastCard = fresh[i + 1]?.type === 'lastCard' && fresh[i + 1]?.player === e.player;
                        speak(playVoice(e.cards, e.handType) + (lastCard ? '，剩一張' : ''));
                    }
                    break;
                }
                case 'pass':
                    playCardSound('pass');
                    speak('過');
                    break;
                case 'newTrick':
                    playCardSound('newTrick');
                    break;
                case 'lastCard':
                    playCardSound('lastCard');
                    break;
                case 'win':
                    playCardSound(myId && e.player !== myId ? 'lose' : 'win');
                    break;
                case 'auto':
                    playCardSound('select');
                    break;
            }
        });
    }, [events, state.eventSeq, myId]);

    // 輪到我：提示音
    const myTurnKey = canAct && turn ? turn.key : null;
    useEffect(() => {
        if (myTurnKey) playCardSound('turn');
    }, [myTurnKey]);

    // 結算視窗：一局結束 1.8 秒（喊牌、翻牌播完）後打開；可以先收起來看牌桌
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
        if (ended) return matchOver ? '整場結束' : `${nameOf(state.winner)} 出完了`;
        if (!actor) return '';
        const isMe = actor.id === me?.id;
        if (state.firstPlay) return isMe ? '你有 ♣3，請先出' : `${actor.name} 有 ♣3，先出`;
        if (!state.lastPlay) return isMe ? '輪到你自由出牌' : `${actor.name} 自由出牌`;
        return isMe ? '輪到你' : `輪到 ${actor.name}`;
    })();

    const status = ((): { text: string; tone: StatusTone; note?: string } => {
        if (!me) return { text: '', tone: 'info' };
        if (notice && notice.key === noticeKey) return { text: notice.text, tone: 'warn' };
        const topNote = nextHasOneCard(state, mySeat) ? '下家只剩一張：出單張要出你最大的牌' : undefined;
        if (check) {
            if (!check.ok) return { text: check.reason, tone: 'bad' };
            return { text: `${describeCards(selectedCards)}${canAct ? '：可以出' : '：輪到你時可以出'}`, tone: 'ok' };
        }
        if (!canAct) return { text: actor ? `等 ${actor.name} 出牌…可以先選好牌` : '', tone: 'info' };
        if (state.firstPlay) return { text: `第一手要包含 ${SUIT_SYMBOL.clubs}3，選好按「出牌」`, tone: 'warn' };
        if (!state.lastPlay) return { text: '你取得出牌權，任何牌型都可以出', tone: 'warn', note: topNote };
        if (noLegal) return { text: autoPass ? '沒有牌壓得過，自動過…' : '沒有牌壓得過，只能過', tone: 'info' };
        return { text: `要壓過「${describeCards(state.lastPlay.cards)}」`, tone: 'warn', note: topNote };
    })();

    return (
        <div className="mj-root bt-root fixed inset-0 bg-[#050c14] overflow-hidden" onPointerDown={unlockAudio}>
            <div data-portrait={portrait || undefined} className="mj-stage bt-felt" style={stageStyle}>
                <div className="table-label absolute left-[26px] top-[68px]">大老二<small>{state.players.length} 人桌</small></div>
                <div ref={layerRef} className="absolute inset-0">
                    {/* 桌子中央：花色徽記、第幾局、輪到誰 */}
                    <div className="bt-emblem">
                        <span style={{ top: 10, left: '50%', transform: 'translateX(-50%)' }}>♠</span>
                        <span style={{ right: 12, top: '50%', transform: 'translateY(-50%)' }}>♥</span>
                        <span style={{ bottom: 10, left: '50%', transform: 'translateX(-50%)' }}>♣</span>
                        <span style={{ left: 12, top: '50%', transform: 'translateY(-50%)' }}>♦</span>
                    </div>
                    <div data-zone="center" aria-live="polite" className="absolute text-center pointer-events-none" style={{ left: 640, top: 318, transform: 'translate(-50%, -50%)' }}>
                        <div className="text-[13px] font-bold tracking-[0.25em] text-[#a9c9e6]/80">第 {state.round} 局 · 共 {state.totalRounds} 局</div>
                        <div key={centerText} className="mt-1 text-[17px] font-black text-[#fff1c8] whitespace-nowrap mj-fade-in" style={{ textShadow: '0 2px 6px rgba(0,0,0,.6)' }}>{centerText}</div>
                    </div>

                    {/* 每個人這一輪出的牌 */}
                    {state.players.map((p, i) => {
                        const pos = seatPos[i];
                        const [x, y] = SHOWN_AT[pos];
                        return (
                            <div key={`shown-${p.id}`} data-zone={`shown-${pos}`} className="absolute z-10" style={{ left: x, top: y }}>
                                <ShownPlay shown={p.shown} passed={!!p.passed && playing} pos={pos} isTop={playing && state.lastPlay?.playerId === p.id} />
                            </div>
                        );
                    })}

                    {/* 別家的牌 */}
                    {state.players.map((p, i) => {
                        const pos = seatPos[i];
                        if (pos === 'bottom') return null;
                        return (
                            <div key={`fan-${p.id}`} data-zone={`fan-${pos}`} className="absolute" style={FAN_AT[pos]}>
                                <OpponentCards cards={ended || cat.on ? sortCards(p.hand) : p.hand} reveal={ended} peek={cat.on} dealing={dealing} />
                            </div>
                        );
                    })}

                    {/* 座位資訊 */}
                    {state.players.map((p, i) => {
                        const standIn = !p.auto && (!presentIds.includes(p.id) || awayIds.includes(p.id));
                        return (
                            <div key={`seat-${p.id}`} data-zone={`seat-${seatPos[i]}`} className="absolute z-20" style={PANEL_AT[seatPos[i]]}>
                                <SeatPanel player={p} pos={seatPos[i]} isMe={i === mySeat} active={i === activeSeat} timer={timerFor(i)} status={seatStatusOf(p, standIn)} playing={playing} />
                            </div>
                        );
                    })}

                    {/* 我的手牌（觀戰時是第一家的牌背，結束時翻開） */}
                    <div data-zone="hand-bottom" className="absolute z-20" style={{ left: 640, bottom: 12, transform: 'translateX(-50%)' }}>
                        <MyCards
                            cards={me ? myHand : ended || cat.on ? sortCards(state.players[0].hand) : state.players[0].hand}
                            selected={me ? selected : EMPTY}
                            onSelect={setSelected}
                            faceUp={!!me || ended || cat.on}
                            interactive={!!me && playing && !me.auto}
                            dealing={dealing}
                            maxWidth={portrait ? 660 : HAND_MAX_W}
                        />
                    </div>
                    {me && (
                        <button data-zone="sort" className="mj-icon-btn absolute z-20" style={{ right: 18, bottom: 18 }} onClick={toggleSort} title="理牌（S）">
                            <ArrowDownUp size={16} />{sortMode === 'rank' ? '照點數' : '照花色'}
                        </button>
                    )}

                    {/* 輸贏飄字、喊牌、炸彈閃光 */}
                    {endKey && (state.roundDeltas || []).map((delta, seat) => {
                        if (!delta || !seatPos[seat]) return null;
                        const [x, y] = FLOAT_AT[seatPos[seat]];
                        return (
                            <div key={`${endKey}-${seat}`} className="mj-float z-40" data-seat={seatPos[seat]} style={{ left: x, top: y, color: delta > 0 ? '#7dff9b' : '#ff8b80' }}>
                                {formatScore(delta)}
                            </div>
                        );
                    })}
                    {bombSeq !== null && <div key={bombSeq} className="absolute inset-0 pointer-events-none bt-flash z-30" style={{ opacity: 0, background: 'radial-gradient(circle at 50% 45%, rgba(255,236,170,.9), rgba(255,200,90,.25) 60%, transparent 80%)' }} />}
                    <Callouts items={callouts} points={CALLOUT_AT} />
                </div>

                {/* 左上：離開、規則、記牌器 */}
                <div data-zone="controls-left" className="absolute left-[18px] top-[14px] flex gap-2 z-30">
                    <button className="mj-icon-btn" onClick={exit} title="離開牌局"><DoorOpen size={18} />離開</button>
                    <button className="mj-icon-btn" onClick={() => setShowRules(true)} title="規則與牌型"><BookOpen size={18} />規則</button>
                    <button className={`mj-icon-btn ${showTracker ? 'is-on' : ''}`} onClick={toggleTracker} title="記牌器"><ListChecks size={18} />記牌</button>
                    <CatBadge peek={cat} />
                </div>
                {showTracker && (
                    <div data-zone="tracker" className="absolute z-30" style={{ left: 18, top: 65 }}>
                        <CardTracker state={state} viewerId={me?.id ?? null} onClose={toggleTracker} />
                    </div>
                )}

                {/* 右上：音效、語音、自動過、託管 */}
                <div data-zone="controls-right" className="absolute right-[18px] top-[14px] flex gap-2 z-30">
                    <button className={`mj-icon-btn ${muted ? '' : 'is-on'}`} onClick={toggleMute} aria-pressed={!muted} title={muted ? '開啟音效' : '關閉音效'}>
                        {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}音效
                    </button>
                    <button className={`mj-icon-btn ${voice && !muted ? 'is-on' : ''}`} onClick={toggleVoice} aria-pressed={voice && !muted} title={voice && !muted ? '關閉語音報牌' : '開啟語音報牌'}>
                        {voice && !muted ? <Mic size={18} /> : <MicOff size={18} />}語音
                    </button>
                    {me && (
                        <>
                            <button className={`mj-icon-btn ${autoPass ? 'is-on' : ''}`} onClick={toggleAutoPass} title="沒有牌壓得過時自動過">
                                <FastForward size={18} />自動過
                            </button>
                            <button className={`mj-icon-btn ${me.auto ? 'is-on' : ''}`} aria-pressed={me.auto} onClick={() => actions.setAuto(!me.auto)} title="由電腦代打">
                                <Hand size={18} />託管
                            </button>
                        </>
                    )}
                </div>

                {/* 出牌區（手牌上方）：選牌說明、提示、過、出牌；託管中、觀戰中、查看結算 */}
                <div data-zone="actions" aria-live="polite" className="absolute z-30" style={{ left: 640, bottom: 164, transform: 'translateX(-50%)' }}>
                    {me && playing && !me.auto && (
                        <ActionPanel
                            myTurn={canAct}
                            statusText={status.text}
                            note={status.note}
                            tone={status.tone}
                            canPlay={canPlayNow}
                            canPass={canPassNow}
                            canHint={!busy && !noLegal}
                            hasSelection={selected.size > 0}
                            timer={myTimer}
                            onPlay={doPlay}
                            onPass={doPass}
                            onHint={doHint}
                            onClear={clearSelection}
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
                        <div className="mj-panel rounded-full px-4 py-1.5 text-[14px] font-bold text-[#ffe7a8] whitespace-nowrap">觀戰中</div>
                    )}
                    {endKey && resultView?.key === endKey && !resultView.open && (
                        <button className="mj-btn mj-btn-hu h-12 px-7 text-[18px] whitespace-nowrap" onClick={() => setShowResult(true)}>
                            查看結算
                        </button>
                    )}
                </div>

                {/* 結算 */}
                {ended && showResult && (
                    <BigTwoResult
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
                {showRules && <BigTwoRules onClose={closeRules} />}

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

