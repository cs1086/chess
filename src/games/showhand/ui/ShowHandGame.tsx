import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, DoorOpen, Hand, History, Mic, MicOff, Volume2, VolumeX } from 'lucide-react';
import { useStageScale } from '../../../hooks/useStageScale';
import { LeaveDialog } from '../../../components/Mahjong/LeaveDialog';
import {
    actionText, currentPots, isLegacyShowHand, isLive, isLocked, isShowHandBot, legalActions, maxBet, ownHandText,
    peekHandText, peekNextCards, potTotal, preActionMove, quickAmounts, seatOf, streetCap, upCardsText, viewFor,
    type ShowHandCard, type ShowHandGameState, type ShowHandPlayer, type ShowHandPreAction,
} from '..';
import { CatBadge } from '../../../components/Common/CatBadge';
import { useCatPeek } from '../../../components/Common/catPeek';
import { ShCard } from './ShCard';
import { BET_AT, POD_AT, SEAT_ORDER, cardsCenterOf, type ShSeatPos, type ShSeatStatus } from './layout';
import { isMuted, isVoiceOn, playShSound, setMuted, setVoiceOn, speak, unlockAudio } from './sound';
import { SH_TIMING, finalDealCards, formatChips, introMsOf, resultIntroMs } from './timing';
import { useShowHandController, type ShowHandTurnView } from './useShowHandController';
import { ShActionBar, type PreOption } from './ShActionBar';
import { ShRules } from './ShRules';
import { ShLog } from './ShLog';
import { ShPot } from './ShPot';
import { ShHandResult, ShMatchResult } from './ShResult';
import { BetStack, PodCards, SeatPanel, type PodCard } from './ShSeat';
import '../../../components/Mahjong/mahjong.css';
import '../../../components/BigTwo/bigtwo.css';
import './showhand.css';

interface ShowHandGameProps {
    state: ShowHandGameState;
    connected?: boolean | null;
    serverOffset?: number;
    gameId: string;
    roomId: string;
    hostId: string;
    userId: string;
    spectating?: boolean;
    presentIds: string[];
    awayIds: string[];
    onLeave: () => void;
    onRestart: () => void;
    onBackToRoom: () => void;
}

function seatStatus(p: ShowHandPlayer, present: string[], away: string[]): ShSeatStatus {
    if (isShowHandBot(p.id)) return 'bot';
    if (p.botControl) return 'takeover';
    if (p.left || !present.includes(p.id)) return 'left';
    if (away.includes(p.id)) return 'standIn';
    return p.auto ? 'auto' : null;
}

/**
 * 只接收 viewFor 過濾後的資料。選明牌時，沒選好的對手只有兩張牌背。
 * peek（貓哥透視）時傳進來的是原始牌局：別人的底牌、還沒選的兩張暗牌都看得到。
 */
function cardsFor(view: ShowHandGameState, p: ShowHandPlayer, seat: number, turn: ShowHandTurnView | null, mine: boolean, peek = false): PodCard[] {
    if (!p.inHand || (p.folded && !mine && !peek && view.rules.foldedCards === 'hide')) return [];
    const visible = p.choosing ? (mine || peek ? p.pending : [null, null]) : [p.hole, ...p.up];
    const dealt = view.players.filter(o => o.inHand).length;
    const order = (seat + view.players.length - view.dealer - 1) % view.players.length;
    const reveal = view.result?.revealOrder.indexOf(p.id) ?? -1;
    const extra = finalDealCards(view);
    const flipAt = turn && reveal >= 0 && !mine && !peek ? turn.startedAt + (extra ? SH_TIMING.dealLeadMs + extra * SH_TIMING.dealCardMs : 0) + reveal * SH_TIMING.revealStepMs : null;
    const intro = introMsOf(view);
    return visible.map((card, i) => {
        const deal = intro > 0 && (view.street === 1 ? !view.rules.chooseUp || view.phase === 'choose' : i === view.street);
        return {
            key: `${view.handNo}-${i}`, card, isHole: !p.choosing && i === 0,
            dealDelay: deal ? (order + (view.street === 1 ? i * dealt : 0)) * SH_TIMING.dealCardMs : null,
            flipAt: i === 0 ? flipAt : null,
        };
    });
}

function Seat({ view, index, position, turn, status, mine, choose, peek = false, next = null }: {
    view: ShowHandGameState;
    index: number;
    position: ShSeatPos;
    turn: ShowHandTurnView | null;
    status: ShSeatStatus;
    mine: boolean;
    choose?: (id: string) => void;
    /** 貓哥透視：這家的底牌翻開（view 是原始牌局） */
    peek?: boolean;
    /** 貓哥透視：下一輪會發到的牌 */
    next?: ShowHandCard | null;
}) {
    const p = view.players[index];
    const bottom = position === 'bottom';
    const [x, y] = position === 'bottom' ? [130, 550] : POD_AT[position];
    const [cx, cy] = cardsCenterOf(position);
    const [bx, by] = BET_AT[position];
    const winner = view.result?.winner === p.id;
    const active = !!turn?.actors.includes(p.id);
    const hand = view.result?.seats.find(r => r.playerId === p.id)?.hand ||
        (mine ? ownHandText(view, p.id) : peek ? peekHandText(view, p.id) : upCardsText(view, p.id));
    const cards = cardsFor(view, p, index, turn, mine, peek);
    return (
        <Fragment>
            <div className="absolute z-10" data-zone={`seat-${position}`} style={{ left: x - 104, top: y }}>
                <SeatPanel timer={active && turn?.limitMs ? turn : null} info={{
                    ...p, seat: index, isMe: mine, isTurn: active, isDealer: index === view.dealer, status, winner,
                    allIn: view.gameStatus === 'playing' && isLive(p) && p.chips === 0,
                }} />
            </div>
            <div className="absolute flex flex-col items-center" data-zone={`cards-${position}`}
                style={{ left: cx, top: bottom ? 449 : y + 82, transform: 'translateX(-50%)' }}>
                <div className="flex items-end gap-2">
                    <PodCards cards={cards} size={bottom ? 'lg' : 'md'} step={bottom ? 6 : -19}
                        dim={p.folded} from={[640 - cx, 296 - cy]} ownHole={mine || peek} interactive={!!choose} onPick={choose} />
                    {next && (
                        <div className="sh-peek-next cat-peeked" data-peek-next={next.id} title="貓哥透視：下一輪會發到這張">
                            <ShCard card={next} size={bottom ? 'md' : 'sm'} />
                            <span className="cat-peek-tag">下一張</span>
                        </div>
                    )}
                </div>
                {!!cards.length && <div className={`sh-hand-text ${winner ? 'is-win' : ''}`}>{hand}</div>}
            </div>
            <div data-zone={`bet-${position}`} className="absolute" style={{ left: bx, top: by, transform: 'translate(-50%, -50%)' }}>
                <BetStack amount={p.bet} allIn={p.chips === 0} />
            </div>
        </Fragment>
    );
}

/** 用手數重設預選、結算與音效，不能把前一手的預選帶進下一手。 */
export function ShowHandGame(props: ShowHandGameProps) {
    if (isLegacyShowHand(props.state) || !SEAT_ORDER[props.state.players.length]) {
        return (
            <div className="mj-root fixed inset-0 grid place-items-center">
                <div className="mj-panel rounded-2xl p-6 text-center">
                    <p className="mb-4">這桌梭哈的牌局版本已過期，請重新開局。</p>
                    <button className="mj-btn mj-btn-hu px-6 h-11" onClick={props.spectating ? props.onLeave : props.onBackToRoom}>離開牌局</button>
                </div>
            </div>
        );
    }
    return <Table {...props} />;
}

function Table(props: ShowHandGameProps) {
    const { state, userId, hostId, spectating, presentIds, awayIds, onLeave, onRestart, onBackToRoom } = props;
    const seat = spectating || !presentIds.includes(userId) ? -1 : seatOf(state, userId);
    const viewer = seat >= 0 && !state.players[seat].left ? userId : undefined;
    const { turn, actions } = useShowHandController({ ...props, userId: viewer });
    const { stageStyle, portrait } = useStageScale();
    const [modal, setModal] = useState<'rules' | 'exit' | 'log' | null>(null);
    const [muted, setMute] = useState(isMuted);
    const [voice, setVoice] = useState(isVoiceOn);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');
    const [pre, setPre] = useState<{ kind: ShowHandPreAction; amount: number; hand: number; round: number } | null>(null);
    const [resultHand, setResultHand] = useState<number | null>(null);

    const view = useMemo(() => viewFor(state, viewer), [state, viewer]);
    // 貓哥透視（人馬王）：座位用原始牌局畫（別人的底牌翻開），再標出下一輪會發到的牌
    const cat = useCatPeek(userId);
    const shown = useMemo(() => (cat.on ? { ...view, players: state.players } : view), [cat.on, view, state.players]);
    const nextCards = useMemo(() => (cat.on ? peekNextCards(state) : null), [cat.on, state]);
    const { rules, players, handNo, street, result, matchOver } = view;
    const me = viewer ? players[seat] : null;
    const myTurn = !!me && !!turn?.actors.includes(me.id);
    const betting = view.gameStatus === 'playing' && view.phase === 'bet';
    const legal = me && betting ? legalActions(view, me.id) : null;
    const manual = !!me && !me.auto && !me.out && isLive(me) && !result;
    const choosing = manual && me.choosing;
    const canBet = manual && !!legal?.canAct;
    const waiting = manual && betting && !myTurn && me.chips > 0;
    const call = legal?.toCall ?? 0;
    const selected = pre && manual && pre.hand === handNo && pre.round === street && (pre.amount === call || pre.kind === 'call_any' || pre.kind === 'check_fold') ? pre.kind : null;
    const preOptions: PreOption[] = [
        { kind: 'check_fold', label: '過牌／棄牌' },
        { kind: 'call', label: call ? `跟注 ${formatChips(call)}` : '過牌' },
        { kind: 'call_any', label: '跟任何注' },
    ];
    const latest = view.log[view.log.length - 1];
    const actor = players.find(p => p.id === view.currentTurn);
    const n = players.length;
    const startSeat = viewer ? seat : 0;
    const locked = isLocked(view);
    const lastAction = latest ? `${players.find(p => p.id === latest.player)?.name} · ${actionText(latest)}` : '';
    const turnText = result ? `${players.find(p => p.id === result.winner)?.name} 贏得主池`
        : view.phase === 'choose' ? `等待 ${turn?.actors.length} 人選明牌` : myTurn ? '輪到你了' : `輪到 ${actor?.name}`;
    const status = !me ? '觀戰中 · 底牌保密至開牌' : me.out ? '已出局 · 觀戰中'
        : me.auto ? '託管中 · 能過則過，否則棄牌' : me.folded ? '你已棄牌' : choosing ? '請點選一張牌亮出，另一張為底牌'
            : canBet ? (legal.mustBet ? '首家須下注' : legal.check ? '可過牌或下注' : `跟注需要 ${formatChips(legal.call?.cost ?? 0)}`)
                : waiting ? '預選動作' : turnText;

    function send(task: Promise<ShowHandGameState | null>) {
        setBusy(true);
        setMessage('');
        setPre(null);
        task.then(next => { if (!next) setMessage('牌局已更新，請重新選擇'); })
            .catch(() => setMessage('操作未送出，請再試一次')).finally(() => setBusy(false));
    }

    useEffect(() => {
        if (!canBet || !pre || !selected || busy || modal) return;
        const move = preActionMove(view, userId, selected, pre.amount);
        if (!move) return;
        const timer = setTimeout(() => send(actions.move(move)), SH_TIMING.preActionMs);
        return () => clearTimeout(timer);
    }, [actions, view, userId, pre, selected, canBet, busy, modal]);

    const prev = useRef(view);
    useEffect(() => {
        const before = prev.current;
        prev.current = view;
        if (before === view) return;
        if (handNo !== before.handNo || view.street > before.street) playShSound('deal');
        else if (latest && view.log.length > before.log.length) {
            playShSound(latest.action === 'showhand' ? 'allIn' : latest.action === 'check' ? 'check' : latest.action === 'fold' ? 'fold' : 'chips');
            speak(actionText(latest));
        }
        if (myTurn && before.currentTurn !== view.currentTurn) playShSound('turn');
    }, [view, handNo, latest, myTurn]);

    const resultTime = result && turn ? turn.startedAt + resultIntroMs(view) : null;
    const won = result?.winner === viewer;
    useEffect(() => {
        if (!resultTime) return;
        const id = setTimeout(() => {
            playShSound(won ? 'win' : 'collect');
            setResultHand(handNo);
        }, Math.max(0, resultTime - Date.now()));
        return () => clearTimeout(id);
    }, [resultTime, handNo, won]);

    const exit = viewer ? onBackToRoom : onLeave;
    const solo = !presentIds.some(id => id !== userId && players.some(p => p.id === id));
    const leaveText = !viewer ? '你將回到大廳，這桌會繼續進行。' : solo ? '你是最後一位玩家，離開後這一場就結束了。'
        : `這一手會棄牌，後續由${rules.botTakeover ? '電腦接手' : '系統託管'}。`;
    const pots = result?.pots ?? currentPots(view);
    const total = result ? result.pots.reduce((sum, p) => sum + p.amount, 0) : potTotal(view);
    const headline = `港式梭哈 · 第 ${handNo}${rules.mode === 'hands' ? ' / ' + rules.totalHands : ''} 手 · 第 ${street} 輪`;
    const details = result ? (result.showdown ? '開牌' : '其餘玩家已棄牌')
        : `底注 ${formatChips(view.ante)} · ${locked ? '梭哈鎖定' : '本輪上限'} ${formatChips(streetCap(view))} · 已下 ${formatChips(maxBet(view))}`;

    return (
        <div className="mj-root bt-root sh-root fixed inset-0 overflow-hidden" onPointerDown={unlockAudio}>
            <div data-portrait={portrait || undefined} className="mj-stage sh-felt" style={stageStyle}>
                <div className="table-label absolute left-[26px] top-[68px]">梭哈<small>{state.players.length} 人桌</small></div>
                <div className="sh-table" />
                <ShPot total={total} pots={pots} headline={headline} info={details} turnText={turnText} locked={locked} />
                <div className="absolute left-[20px] top-[18px] flex gap-2 z-30" data-zone="controls-left">
                    <button className="mj-icon-btn" onClick={() => matchOver ? exit() : setModal('exit')}><DoorOpen size={18} />離開</button>
                    <button className="mj-icon-btn" onClick={() => setModal('rules')}><BookOpen size={18} />規則</button>
                    <button className="mj-icon-btn" aria-pressed={modal === 'log'} onClick={() => setModal(modal === 'log' ? null : 'log')}><History size={18} />紀錄</button>
                    <CatBadge peek={cat} />
                    {modal === 'log' && <div className="absolute top-[54px] left-0"><ShLog state={view} onClose={() => setModal(null)} /></div>}
                </div>
                <div className="absolute right-[20px] top-[18px] flex gap-2 z-30" data-zone="controls-right">
                    <button className="mj-icon-btn" aria-pressed={!muted} onClick={() => { setMuted(!muted); setMute(!muted); }}>
                        {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}音效
                    </button>
                    <button className="mj-icon-btn" aria-pressed={voice && !muted} onClick={() => {
                        if (muted) { setMuted(false); setMute(false); }
                        setVoiceOn(muted || !voice); setVoice(muted || !voice);
                    }}>
                        {voice && !muted ? <Mic size={18} /> : <MicOff size={18} />}語音
                    </button>
                    {me && !me.out && !matchOver && <button className="mj-icon-btn" aria-pressed={me.auto} disabled={busy}
                        onClick={() => send(actions.setAuto(!me.auto))}><Hand size={18} />{me.auto ? '取消託管' : '託管'}</button>}
                </div>
                {players.map((p, i) => (
                    <Seat key={p.id} view={shown} index={i} position={SEAT_ORDER[n][(i - startSeat + n) % n]}
                        peek={cat.on && viewer !== p.id} next={nextCards?.get(p.id) ?? null}
                        turn={turn} status={seatStatus(p, presentIds, awayIds)} mine={viewer === p.id}
                        choose={choosing && viewer === p.id && !busy ? id => send(actions.choose(id)) : undefined} />
                ))}
                {lastAction && <div key={view.log.length} aria-live="polite" className="sh-last-action mj-fade-in">{lastAction}</div>}
                <div className="absolute left-1/2 bottom-[26px] -translate-x-1/2 z-20" data-zone="actions" aria-live="polite">
                    {!result && (
                        <ShActionBar key={turn?.key} mode={canBet ? 'act' : waiting ? 'wait' : 'none'}
                            legal={legal} quick={canBet ? quickAmounts(view, userId) : []}
                            statusText={message || status} tone={message ? 'bad' : myTurn ? 'warn' : 'info'}
                            note={me && !me.out ? `本手已下 ${formatChips(me.bet)}` + (view.rules.turnSeconds ? ` · 延時 ${Math.ceil(me.bankMs / 1000)} 秒` : '') : undefined}
                            timer={turn?.limitMs ? turn : null} busy={busy} onMove={move => send(actions.move(move))}
                            pre={selected} preOptions={preOptions} onPre={kind => setPre(kind ? { kind, amount: call, hand: handNo, round: street } : null)} />
                    )}
                    {result && resultHand !== handNo && <button className="mj-btn mj-btn-hu h-12 px-8" onClick={() => setResultHand(handNo)}>查看結算</button>}
                </div>
                {result && resultHand === handNo && (matchOver ? (
                    <ShMatchResult state={view} userId={viewer ?? ''} isHost={hostId === viewer}
                        onRestart={onRestart} onBackToRoom={exit} onHide={() => setResultHand(null)} />
                ) : (
                    <ShHandResult state={view} userId={viewer ?? ''} seated={!!viewer} turn={turn}
                        canReveal={!!me && !me.shown && !result.showdown && won} onNext={actions.nextHand}
                        onReveal={actions.reveal} onHide={() => setResultHand(null)} />
                ))}
                {modal === 'rules' && <ShRules rules={rules} players={n} onClose={() => setModal(null)} />}
                {modal === 'exit' && <LeaveDialog title={viewer ? '要離開牌局嗎？' : '要離開觀戰嗎？'} text={leaveText}
                    stayLabel={viewer ? '繼續玩' : '繼續觀戰'} onStay={() => setModal(null)} onLeave={onLeave} />}
            </div>
        </div>
    );
}
