import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, DoorOpen, Hand, Mic, MicOff, Volume2, VolumeX } from 'lucide-react';
import type { MahjongEvent, MahjongGameState } from '../../types';
import { useMahjongController } from '../../hooks/useMahjongController';
import { useStageScale } from '../../hooks/useStageScale';
import {
    countVisibleKinds, getChiOptions, getDiscardHints, getNextRoundInfo, getPendingActorId, getPlayerTileState,
    getSelfKongOptions, getWaitInfo, pendingKind, type WaitInfo
} from '../../utils/mahjongEngine';
import { tileName } from '../../utils/mahjongLogic';
import { isMuted, isVoiceOn, playSound, setMuted, setVoiceOn, speak, unlockAudio } from '../../utils/mahjongSound';
import { ActionBar, SelfKongBar } from './ActionBar';
import { Callouts, type Callout, type CalloutTone } from './Callouts';
import { CenterConsole } from './CenterConsole';
import { MahjongResult } from './MahjongResult';
import { MahjongRules } from './MahjongRules';
import { LeaveDialog } from './LeaveDialog';
import { MahjongTile } from './MahjongTile';
import { MyHand } from './MyHand';
import { FitBox, Flowers, Melds, OpponentHand, River, SeatPanel, WallPeek } from './TableParts';
import { CatBadge } from '../Common/CatBadge';
import { useCatPeek } from '../Common/catPeek';
import { CALLOUT_POINTS, formatScore, type SeatPos, type SeatTimer } from './tableLayout';
import './mahjong.css';

interface MahjongGameProps {
    state: MahjongGameState;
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
    awayIds: string[];
    onLeave: () => void;
    onRestart: () => void;
    onBackToRoom: () => void;
}

const ORDER_4: SeatPos[] = ['bottom', 'right', 'top', 'left'];
const ORDER_3: SeatPos[] = ['bottom', 'right', 'left'];
const DEFERRED_LABEL = { pong: '碰', kong: '槓', chi: '吃' } as const;

// 各座位的元件位置（牌桌座標 1280×720）
const PANEL_AT: Record<SeatPos, React.CSSProperties> = {
    bottom: { left: 18, bottom: 18 },
    right: { right: 18, top: 292 },
    top: { left: 940, top: 16 },
    left: { left: 18, top: 292 },
};
const FLOWERS_AT: Record<SeatPos, React.CSSProperties> = {
    bottom: { left: 18, bottom: 112 },
    right: { right: 18, top: 386 },
    top: { left: 1146, top: 16 },
    left: { left: 18, top: 386 },
};
// 別家的手牌加副露：兩側從上面排下來，最多到 y=484（下面留給動作區和聽牌提示）；太長就縮小
const ZONE_AT: Record<SeatPos, React.CSSProperties> = {
    bottom: {},
    right: { left: 1006, top: 108 },
    top: { left: 640, top: 16, transform: 'translateX(-50%)' },
    left: { left: 236, top: 108 },
};
const SIDE_MAX_H = 376;
const TOP_MAX_W = 580;
const RIVER_AT: Record<SeatPos, React.CSSProperties> = {
    bottom: { left: 545, top: 426 },
    top: { left: 545, bottom: 720 - 234 },
    left: { right: 1280 - 544, top: 240 },
    right: { left: 736, top: 240 },
};
const FLOAT_AT: Record<SeatPos, [number, number]> = { bottom: [70, 585], right: [1110, 262], top: [1000, 106], left: [70, 262] };

const EVENT_STYLE: Partial<Record<MahjongEvent['type'], { text: string; tone: CalloutTone; size: Callout['size']; sound: Parameters<typeof playSound>[0]; voice?: string }>> = {
    chi: { text: '吃', tone: 'green', size: 'normal', sound: 'call', voice: '吃' },
    pong: { text: '碰', tone: 'blue', size: 'normal', sound: 'call', voice: '碰' },
    kong: { text: '槓', tone: 'purple', size: 'normal', sound: 'kong', voice: '槓' },
    concealedKong: { text: '暗槓', tone: 'purple', size: 'normal', sound: 'kong', voice: '槓' },
    addedKong: { text: '加槓', tone: 'purple', size: 'normal', sound: 'kong', voice: '槓' },
    hu: { text: '胡', tone: 'gold', size: 'big', sound: 'win', voice: '胡了' },
    zimo: { text: '自摸', tone: 'gold', size: 'big', sound: 'win', voice: '自摸' },
    robKong: { text: '搶槓', tone: 'gold', size: 'big', sound: 'win', voice: '搶槓胡' },
    eightFlowers: { text: '八仙過海', tone: 'gold', size: 'big', sound: 'win', voice: '八仙過海' },
    sevenRobOne: { text: '七搶一', tone: 'gold', size: 'big', sound: 'win', voice: '七搶一' },
    flower: { text: '補花', tone: 'pink', size: 'small', sound: 'flower' },
    exhaustiveDraw: { text: '流局', tone: 'gray', size: 'big', sound: 'drawGame', voice: '流局' },
    auto: { text: '託管', tone: 'gray', size: 'small', sound: 'select' },
};

export const MahjongGame: React.FC<MahjongGameProps> = ({ state, gameId, roomId, hostId, connected, serverOffset, userId, spectating = false, timed, presentIds, awayIds, onLeave, onRestart, onBackToRoom }) => {
    const { turn, actions } = useMahjongController({ state, gameId, roomId, hostId, connected, serverOffset, userId: spectating ? undefined : userId, timed, presentIds, awayIds });
    const { stageStyle, portrait } = useStageScale();
    // 貓哥透視（人馬王）：別家的手牌、暗槓翻開，右上角列出牌牆接下來的牌
    const cat = useCatPeek(userId);
    const peek = cat.on;
    const [showRules, setShowRules] = useState(false);
    const [confirmExit, setConfirmExit] = useState(false);
    const closeExit = useCallback(() => setConfirmExit(false), []);
    const closeRules = useCallback(() => setShowRules(false), []);
    const [muted, setMutedState] = useState(isMuted);
    const [voice, setVoiceState] = useState(isVoiceOn);
    // 進場時的事件序號：在那之前的喊牌不重播（換一將時整個元件會重新掛載）
    const [baseSeq] = useState(() => state.eventSeq || 0);
    // 滑鼠指著的手牌種類：桌上同一種的牌會亮起來，方便算剩幾張
    const [focusKind, setFocusKind] = useState<number | null>(null);

    const n = state.players.length;
    const mySeat = spectating ? -1 : state.players.findIndex(p => p.id === userId);
    const spectator = mySeat < 0;
    const viewSeat = spectator ? 0 : mySeat;
    const me = spectator ? null : state.players[mySeat];
    const seatPos = useMemo(() => state.players.map((_, i) => (n === 4 ? ORDER_4 : ORDER_3)[(i - viewSeat + n) % n]), [n, viewSeat, state.players]);
    const playing = state.gameStatus === 'playing';
    const ended = state.gameStatus === 'ended';
    const pa = playing ? state.pendingAction : undefined;
    const kind = playing ? pendingKind(state) : null;
    const actorId = playing ? getPendingActorId(state) : null;
    const activeSeat = actorId ? state.players.findIndex(p => p.id === actorId) : null;
    const handKey = `${gameId}:${state.round}:${state.lianZhuangCount || 0}`;
    // 剛發牌（還沒有人打牌、吃碰）：骰子擲完後手牌一張張落下
    const dealing = playing && state.players.every(p => (p.discardCount || 0) === 0 && (p.melds || []).length === 0);
    const othersHere = presentIds.some(id => id !== userId && state.players.some(p => p.id === id));

    // ---------- 我能做什麼 ----------
    const myClaim = pa && me && pa.targetPlayers?.[0] === me.id ? pa.actions.find(a => a.playerId === me.id) : undefined;
    // 我選了吃碰槓，但還有人可以做更優先的動作：等他們決定
    const myDeferred = pa?.deferred && me && pa.deferred.playerId === me.id ? pa.deferred.type : null;
    const canDiscard = !!me && playing && !pa && state.currentTurn === me.id && getPlayerTileState(me) === 'need_discard' && !me.auto;
    const drawnId = me && state.currentTurn === me.id && state.lastDrawnTileId && me.hand.some(t => t.id === state.lastDrawnTileId) ? state.lastDrawnTileId : null;
    const hints = useMemo(() => (canDiscard && me ? getDiscardHints(state, me.id) : new Map<number, WaitInfo[]>()), [canDiscard, me, state]);
    const waits = useMemo(() => {
        if (!me || canDiscard || !playing || me.hand.length % 3 !== 1) return [];
        return getWaitInfo(me.hand, countVisibleKinds(state, me.id));
    }, [me, canDiscard, playing, state]);
    const selfKongs = useMemo(() => (canDiscard && me ? getSelfKongOptions(state, me.id) : []), [canDiscard, me, state]);
    const chiOptions = useMemo(() => (myClaim?.canChi && me ? getChiOptions(state, me.id) : []), [myClaim, me, state]);

    const timerFor = (seat: number): SeatTimer | null => {
        if (!turn || !turn.limitMs || !playing || turn.phase === 'draw' || seat !== activeSeat) return null;
        return { startedAt: turn.startedAt, limitMs: turn.limitMs };
    };
    const myTurnKey = turn && me && turn.actorId === me.id && turn.phase !== 'draw' && !me.auto ? turn.key : null;
    const myTurn = myTurnKey !== null;
    const myTimer = myTurn ? timerFor(mySeat) : null;

    // ---------- 喊牌、音效 ----------
    // 喊牌直接由牌局事件算出來：每個事件掛載時播一次 CSS 動畫，播完就停在透明
    const callouts = useMemo<Callout[]>(() => (state.events || [])
        .filter(e => e.seq > baseSeq && EVENT_STYLE[e.type])
        .slice(-5)
        .map(e => {
            const style = EVENT_STYLE[e.type]!;
            const seat = state.players.findIndex(p => p.id === e.player);
            const pos: SeatPos | 'center' = e.type === 'exhaustiveDraw' ? 'center' : seatPos[seat] ?? 'center';
            return { id: e.seq, text: style.text, tone: style.tone, size: style.size, pos };
        }), [state.events, state.players, baseSeq, seatPos]);

    // 別人打出的牌：在他旁邊放大一下
    const discardPop = useMemo(() => {
        const e = [...(state.events || [])].reverse().find(ev => ev.type === 'discard');
        if (!e || e.seq <= baseSeq || !e.tiles?.[0] || (me && e.player === me.id)) return null;
        const pos = seatPos[state.players.findIndex(p => p.id === e.player)];
        return pos ? { seq: e.seq, tile: e.tiles[0], at: CALLOUT_POINTS[pos] } : null;
    }, [state.events, state.players, baseSeq, seatPos, me]);

    const heardSeq = useRef(baseSeq);
    const myId = me?.id ?? null;
    useEffect(() => {
        const fresh = (state.events || []).filter(e => e.seq > heardSeq.current);
        heardSeq.current = Math.max(heardSeq.current, state.eventSeq || 0);
        for (const e of fresh) {
            if (e.type === 'discard') {
                playSound('discard');
                if (e.tiles?.[0]) speak(tileName(e.tiles[0]));
                continue;
            }
            const style = EVENT_STYLE[e.type];
            if (!style) continue;
            const isWin = style.sound === 'win';
            playSound(isWin && myId && e.player !== myId ? 'lose' : style.sound);
            if (style.voice) speak(style.voice);
        }
    }, [state.events, state.eventSeq, myId]);

    // 輪到我、摸到牌
    useEffect(() => {
        if (myTurnKey) playSound('turn');
    }, [myTurnKey]);
    useEffect(() => {
        if (drawnId) playSound('draw');
    }, [drawnId]);

    // 結算視窗：一局結束 1.5 秒（喊牌播完）後打開；可以先收起來看牌桌
    const endKey = ended ? `${handKey}:${state.eventSeq || 0}` : null;
    const [resultView, setResultView] = useState<{ key: string; open: boolean } | null>(() => (endKey ? { key: endKey, open: true } : null));
    const showResult = !!endKey && resultView?.key === endKey && resultView.open;
    const setShowResult = (open: boolean) => endKey && setResultView({ key: endKey, open });
    useEffect(() => {
        if (!endKey) return;
        const id = setTimeout(() => setResultView(v => (v?.key === endKey ? v : { key: endKey, open: true })), 1500);
        return () => clearTimeout(id);
    }, [endKey]);

    const toggleMute = () => {
        setMuted(!muted);
        setMutedState(!muted);
    };
    const toggleVoice = () => {
        if (muted) { setMuted(false); setMutedState(false); }
        setVoiceOn(muted || !voice);
        setVoiceState(muted || !voice);
    };
    const matchOver = ended && getNextRoundInfo(state).matchOver;
    const exit = () => (matchOver ? (spectator ? onLeave() : onBackToRoom()) : setConfirmExit(true));

    const claimFrom = pa ? state.players.find(p => p.id === pa.fromPlayer)?.name ?? '' : '';

    return (
        <div className="mj-root fixed inset-0 bg-[#07110c] overflow-hidden" onPointerDown={unlockAudio}>
            <div data-portrait={portrait || undefined} className="mj-stage mj-felt" style={stageStyle}>
                <div className="table-label absolute left-[26px] top-[20px]">台灣麻將<small>{state.players.length} 人桌</small></div>
                <div data-zone="cat" className="absolute z-30" style={{ left: 200, top: 10 }}><CatBadge peek={cat} /></div>
                {peek && playing && (
                    <div data-zone="wall-peek" className="absolute z-20" style={{ right: 22, top: 106 }}>
                        <WallPeek wall={state.wall ?? []} />
                    </div>
                )}
                {/* 左上角：功能鍵 */}
                <div data-zone="controls" className="absolute left-[18px] top-[56px] flex flex-col gap-2 z-30">
                    <button className="mj-icon-btn" onClick={exit} title="離開牌局"><DoorOpen size={18} />離開</button>
                    <button className="mj-icon-btn" onClick={() => setShowRules(true)} title="規則與台數表"><BookOpen size={18} />規則</button>
                    <button className={`mj-icon-btn ${muted ? '' : 'is-on'}`} onClick={toggleMute} aria-pressed={!muted} title={muted ? '開啟音效' : '關閉音效'}>
                        {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}音效
                    </button>
                    <button className={`mj-icon-btn ${voice && !muted ? 'is-on' : ''}`} onClick={toggleVoice} aria-pressed={voice && !muted} title={voice && !muted ? '關閉語音報牌' : '開啟語音報牌'}>
                        {voice && !muted ? <Mic size={18} /> : <MicOff size={18} />}語音
                    </button>
                    {me && (
                        <button className={`mj-icon-btn ${me.auto ? 'is-on' : ''}`} aria-pressed={me.auto} onClick={() => actions.setAuto(!me.auto)} title="由電腦代打">
                            <Hand size={18} />託管
                        </button>
                    )}
                </div>

                {/* 牌河 */}
                {state.players.map((p, i) => (
                    <div key={`river-${p.id}`} data-zone={`river-${seatPos[i]}`} className="absolute" style={RIVER_AT[seatPos[i]]}>
                        <River tiles={p.discarded || []} pos={seatPos[i]} lastId={state.lastDiscard?.player === p.id ? state.lastDiscard.tile.id : null} focusKind={focusKind} />
                    </div>
                ))}

                {/* 中央 */}
                <div data-zone="center" aria-live="polite" className="absolute" style={{ left: 550, top: 240 }}>
                    <CenterConsole state={state} seatPos={seatPos} activeSeat={activeSeat} myTurn={myTurn} myTimer={myTimer} handKey={handKey} />
                </div>

                {/* 別家：手牌、副露 */}
                {state.players.map((p, i) => {
                    const pos = seatPos[i];
                    if (pos === 'bottom') return null;
                    const hasDrawn = playing && state.currentTurn === p.id && getPlayerTileState(p) === 'need_discard' && !!state.lastDrawnTileId;
                    const dir = pos === 'top' ? 'row' : 'column';
                    return (
                        <div key={`zone-${p.id}`} data-zone={`rack-${pos}`} data-peek={peek && !ended ? p.hand.length : undefined} className={`absolute ${peek && !ended ? 'cat-peeked' : ''}`} style={ZONE_AT[pos]}>
                            <FitBox zone={`hand-${pos}`} maxW={pos === 'top' ? TOP_MAX_W : undefined} maxH={pos === 'top' ? undefined : SIDE_MAX_H} origin="top center">
                                <div className="flex items-center gap-3" style={{ flexDirection: dir }}>
                                    {pos === 'left' ? (
                                        <>
                                            <OpponentHand hand={p.hand} pos={pos} reveal={ended || peek} hasDrawn={hasDrawn} dealing={dealing} />
                                            <Melds melds={p.melds || []} pos={pos} size="xs" isOwner={false} reveal={ended || peek} focusKind={focusKind} />
                                        </>
                                    ) : (
                                        <>
                                            <Melds melds={p.melds || []} pos={pos} size={pos === 'top' ? 'sm' : 'xs'} isOwner={false} reveal={ended || peek} focusKind={focusKind} />
                                            <OpponentHand hand={p.hand} pos={pos} reveal={ended || peek} hasDrawn={hasDrawn} dealing={dealing} />
                                        </>
                                    )}
                                </div>
                            </FitBox>
                        </div>
                    );
                })}

                {/* 座位資訊、花牌 */}
                {state.players.map((p, i) => (
                    <React.Fragment key={`seat-${p.id}`}>
                        <div data-zone={`seat-${seatPos[i]}`} className="absolute z-10" style={PANEL_AT[seatPos[i]]}>
                            <SeatPanel player={p} pos={seatPos[i]} isDealer={i === state.dealer} lian={state.lianZhuangCount || 0} active={i === activeSeat} isMe={i === mySeat} timer={timerFor(i)} />
                        </div>
                        <div data-zone={`flowers-${seatPos[i]}`} className="absolute z-10" style={FLOWERS_AT[seatPos[i]]}>
                            <Flowers flowers={p.flowers || []} max={seatPos[i] === 'top' ? 5 : 8} dealing={dealing} />
                        </div>
                    </React.Fragment>
                ))}

                {/* 我的手牌（觀戰時是第一家的牌背） */}
                <div data-zone="hand-bottom" className="absolute z-20" style={{ left: 232, bottom: 16 }}>
                    {me ? (
                        <MyHand
                            portrait={portrait}
                            player={me}
                            drawnId={drawnId}
                            canDiscard={canDiscard}
                            hints={hints}
                            waits={waits}
                            winningTileId={ended && state.winner === me.id ? state.winningTile?.id : null}
                            turnKey={turn?.key ?? ''}
                            focusKind={focusKind}
                            onFocusKind={setFocusKind}
                            onDiscard={actions.discard}
                            dealing={dealing}
                            passedHu={(state.passedHu || []).includes(me.id)}
                        />
                    ) : (
                        <div className="flex items-end gap-6">
                            <OpponentHand hand={state.players[0].hand} pos="bottom" reveal={ended || peek} hasDrawn={false} size="lg" dealing={dealing} />
                            <Melds melds={state.players[0].melds || []} pos="bottom" size="md" isOwner={false} reveal={ended || peek} />
                        </div>
                    )}
                </div>

                {/* 動作區（我的手牌右上方）：吃碰槓胡、暗槓加槓、託管中、觀戰中、查看結算，同時只會有一個 */}
                <div data-zone="actions" aria-live="polite" className="absolute z-30 flex justify-end" style={{ right: 18, bottom: 120 }}>
                    {myClaim && pa && kind && !me?.auto && (
                        <ActionBar
                            key={turn?.key ?? pa.tile.id}
                            kind={kind}
                            tile={pa.tile}
                            fromName={claimFrom}
                            canHu={!!myClaim.canHu}
                            canKong={!!myClaim.canKong}
                            canPong={!!myClaim.canPong}
                            chiOptions={chiOptions}
                            timer={timerFor(mySeat)}
                            onHu={actions.hu}
                            onKong={actions.kong}
                            onPong={actions.pong}
                            onChi={actions.chi}
                            onSkip={actions.skip}
                        />
                    )}
                    {myDeferred && !myClaim && (
                        <div className="mj-panel mj-pop rounded-full px-4 py-1.5 text-[14px] font-bold text-[#ffe7a8] whitespace-nowrap">
                            已選{DEFERRED_LABEL[myDeferred]}，等其他玩家決定…
                        </div>
                    )}
                    {canDiscard && selfKongs.length > 0 && <SelfKongBar key={turn?.key ?? ''} options={selfKongs} onKong={actions.selfKong} />}
                    {me?.auto && playing && (
                        <div className="mj-panel mj-pop rounded-full pl-5 pr-2 py-2 flex items-center gap-3">
                            <Hand size={18} className="text-[#ffd54a]" />
                            <span className="font-bold text-[15px] whitespace-nowrap">託管中：電腦幫你打牌</span>
                            <button className="mj-btn mj-btn-chi h-9 px-4 text-[15px] whitespace-nowrap" onClick={() => actions.setAuto(false)}>取消託管</button>
                        </div>
                    )}
                    {spectator && playing && (
                        <div className="mj-panel rounded-full px-4 py-1.5 text-[14px] font-bold text-[#ffe7a8]">觀戰中</div>
                    )}
                    {endKey && resultView?.key === endKey && !resultView.open && (
                        <button className="mj-btn mj-btn-hu h-12 px-7 text-[18px]" onClick={() => setShowResult(true)}>
                            查看結算
                        </button>
                    )}
                </div>

                {/* 輸贏飄字、喊牌 */}
                {endKey && (state.roundDeltas || []).map((delta, seat) => {
                    if (!delta || !seatPos[seat]) return null;
                    const [x, y] = FLOAT_AT[seatPos[seat]];
                    return (
                        <div key={`${endKey}-${seat}`} className="mj-float z-40" data-seat={seatPos[seat]} style={{ left: x, top: y, color: delta > 0 ? '#7dff9b' : '#ff8b80' }}>
                            {formatScore(delta)}
                        </div>
                    );
                })}
                {discardPop && (
                    <div key={discardPop.seq} className="mj-discard-pop" style={{ left: discardPop.at[0], top: discardPop.at[1] }}>
                        <MahjongTile tile={discardPop.tile} size="lg" />
                    </div>
                )}
                <Callouts items={callouts} />

                {/* 結算 */}
                {ended && showResult && (
                    <MahjongResult
                        state={state}
                        userId={spectator ? '' : userId}
                        isHost={!spectator && hostId === userId}
                        turn={turn}
                        onNextRound={actions.nextRound}
                        onRestart={onRestart}
                        onBackToRoom={spectator ? onLeave : onBackToRoom}
                        onLeave={() => setConfirmExit(true)}
                        onHide={() => setShowResult(false)}
                    />
                )}
                {showRules && <MahjongRules onClose={closeRules} />}

                {confirmExit && (
                    <LeaveDialog
                        title={spectator ? '要離開觀戰嗎？' : '要離開牌局嗎？'}
                        text={spectator
                            ? '回到大廳，牌局會繼續進行。'
                            : othersHere
                                ? '牌局會繼續進行，你的位子改由電腦託管。'
                                : '你是最後一位真人玩家，離開後這一將就結束了。'}
                        stayLabel={spectator ? '繼續觀戰' : '繼續打'}
                        onStay={closeExit}
                        onLeave={() => { setConfirmExit(false); onLeave(); }}
                    />
                )}
            </div>
        </div>
    );
};
