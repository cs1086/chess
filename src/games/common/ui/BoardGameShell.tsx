/*
 * 雙人棋類共用的對局畫面：玩家資訊與棋鐘、狀態、棋譜、悔棋／求和／認輸、結算、
 * 離開與認輸的確認、規則、音效與喊字。各遊戲只要提供棋盤、文字和遊戲專屬的事件反應。
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { DoorOpen, Trophy } from 'lucide-react';
import type { Room } from '../../../types';
import type { AnyBoardState, BoardEvent, GameEnd } from '../types';
import { isBotId } from '../types';
import type { BoardModule } from '../module';
import { canRequestUndo, clockView, isTimed, offerCooldown } from '../envelope';
import { seatInfo, urgentMs } from './seat';
import { useBoardController, type BoardActions } from '../useBoardController';
import { playBoardSound } from '../boardSound';
import { BoardTable } from './BoardTable';
import { PlayerCard } from './PlayerCard';
import { MoveList } from './MoveList';
import { GameActions } from './GameActions';
import { ResultDialog, type ResultTone } from './ResultDialog';
import { ConfirmDialog } from './ConfirmDialog';
import { RulesDialog, type RulesTab } from './RulesDialog';
import { useServerNow } from './useServerNow';
import { Callouts, type Callout } from '../../../components/Mahjong/Callouts';
import type { CatPeek } from '../../../components/Common/catPeek';
import { isMuted, isVoiceOn, setMuted, setVoiceOn, speak } from '../../../utils/gameAudio';
import './board.css';
import '../../../components/Mahjong/mahjong.css';

export interface BoardGameProps<S extends AnyBoardState> {
    state: S;
    gameId: string;
    room: Room;
    userId: string;
    connected: boolean;
    /** 每位真人離線多久（毫秒） */
    awayMs: Record<string, number>;
    serverOffset: number;
    /** 離開房間（下到一半等於認輸） */
    onLeave: () => void;
    /** 雙方都要再來一盤：房主開新的一盤 */
    onRestart: () => void;
    /** 回到房間的等待畫面 */
    onBackToRoom: () => void;
}

export interface ShellContext<S extends AnyBoardState> {
    actions: BoardActions<S>;
    /** 送出動作：送出中 busy 為 true，畫面暫時不能再動作 */
    run: (p: Promise<unknown>) => void;
    busy: boolean;
    /** 狀態區閃一下提示文字 */
    flash: (text: string) => void;
    /** 棋盤中央喊字 */
    shout: (text: string, tone: Callout['tone'], size?: Callout['size']) => void;
    mySide: number;
    spectating: boolean;
    myTurn: boolean;
    now: number;
}

export interface SeatView {
    /** 紅方・先走、黑方、執白… */
    label: string;
    token: ReactNode;
    captured?: ReactNode;
    alert?: string | null;
}

export interface StatusView {
    main: string;
    sub?: string;
    /** sub 是警告（例如被將軍） */
    warn?: boolean;
    hints?: string[];
    /** 第幾回合、第幾手 */
    counter?: string;
    /** 狀態區額外的內容（例如開局選擇） */
    extra?: ReactNode;
}

interface ShellProps<S extends AnyBoardState> extends BoardGameProps<S> {
    module: BoardModule<S>;
    /** 遊戲名稱：規則視窗標題「○○規則」 */
    title: string;
    rules: RulesTab[];
    /** 某一方的稱呼（結算、說明用），例如「紅方」 */
    sideName: (side: number) => string;
    /** 畫面下方是哪一方 */
    bottomSide: number;
    seat: (side: number) => SeatView;
    status: (ctx: ShellContext<S>) => StatusView;
    moves: string[];
    moveColors: [string, string];
    renderBoard: (ctx: ShellContext<S>) => ReactNode;
    /** 右下角按鈕區多放的按鈕 */
    renderExtraActions?: (ctx: ShellContext<S>) => ReactNode;
    extraControls?: ReactNode;
    /** 遊戲自己的結束原因說明（認輸、超時、斷線、同意和棋由這裡統一處理） */
    endText: (end: GameEnd, s: S) => string;
    /** 遊戲自己的事件反應；last 表示這是這一批新事件的最後一個。回傳 true 表示處理完了，不用預設的反應 */
    onEvent?: (e: BoardEvent, ctx: ShellContext<S>, last: boolean) => boolean | void;
    /** 求和按鈕能不能按（預設：雙方都走過棋就可以） */
    canDraw?: boolean;
    /** 右邊換成遊戲自己的面板（例如陸軍棋的戰報）；沒有就是棋譜 */
    sidePanel?: (ctx: ShellContext<S>) => ReactNode;
    /** 現在不是輪流走棋的階段（例如陸軍棋雙方同時佈陣）：不標示輪到誰 */
    noTurn?: boolean;
    /** 貓哥作弊（人馬王）：暗棋、陸軍棋是透視；象棋、西洋棋、五子棋、圍棋是電腦提示 */
    peek?: CatPeek;
    catMode?: 'peek' | 'hint';
    /** 貓哥提示的文字（狀態區顯示） */
    catNote?: string | null;
}

const CALL_POINTS: Record<'bottom' | 'top' | 'left' | 'right' | 'center', [number, number]> = {
    bottom: [300, 520],
    top: [300, 180],
    left: [160, 350],
    right: [440, 350],
    center: [300, 350],
};

export function BoardGameShell<S extends AnyBoardState>(props: ShellProps<S>) {
    const { state, room, userId, awayMs, serverOffset, onLeave, onRestart, onBackToRoom, module } = props;
    const seatState = seatInfo(state, room, userId);
    const { mySide, spectating, playing } = seatState;
    const turnBased = !props.noTurn;
    const myTurn = props.connected && seatState.myTurn && turnBased;
    const { actions } = useBoardController({
        module,
        state,
        gameId: props.gameId,
        roomId: room.id,
        hostId: room.hostId,
        userId: spectating ? undefined : userId,
        connected: props.connected,
        awayMs,
        serverOffset,
        onRematchReady: onRestart,
    });
    const now = useServerNow(serverOffset, playing);

    const [notice, setNotice] = useState<{ id: number; text: string } | null>(null);
    const flash = useCallback((text: string) => {
        const id = Date.now() + Math.random();
        setNotice({ id, text });
        setTimeout(() => setNotice(n => (n?.id === id ? null : n)), 2800);
    }, []);

    const [pending, setPending] = useState(0);
    const busy = pending > 0 || !props.connected;
    const run = useCallback((p: Promise<unknown>) => {
        setPending(n => n + 1);
        p.then(value => {
            if (value === null) flash('操作未生效，請確認目前盤面再試');
        }, () => flash('無法送出，請確認連線後重試')).finally(() => setPending(n => n - 1));
    }, [flash]);

    const [callouts, setCallouts] = useState<Callout[]>([]);
    const shout = useCallback((text: string, tone: Callout['tone'], size: Callout['size'] = 'big') => {
        const id = Date.now() + Math.random();
        setCallouts(list => [...list, { id, text, pos: 'center', tone, size }]);
        setTimeout(() => setCallouts(list => list.filter(c => c.id !== id)), 1600);
    }, []);

    const [muted, setMutedState] = useState(isMuted());
    const [voice, setVoiceState] = useState(isVoiceOn());
    const [showRules, setShowRules] = useState(false);
    const [confirm, setConfirm] = useState<'leave' | 'resign' | null>(null);
    const [resultHidden, setResultHidden] = useState(false);

    const ctx: ShellContext<S> = { actions, run, busy, flash, shout, mySide, spectating, myTurn, now };
    const ctxRef = useRef(ctx);
    const onEventRef = useRef(props.onEvent);
    useEffect(() => {
        ctxRef.current = ctx;
        onEventRef.current = props.onEvent;
    });

    // 棋局事件：音效、喊字、提示（只處理進入畫面之後的新事件）
    const seenSeq = useRef(state.eventSeq);
    useEffect(() => {
        const fresh = state.events.filter(e => e.seq > seenSeq.current);
        if (!fresh.length) return;
        seenSeq.current = Math.max(seenSeq.current, ...fresh.map(e => e.seq));
        fresh.forEach((e, i) => {
            if (onEventRef.current?.(e, ctxRef.current, i === fresh.length - 1)) return;
            if (e.type === 'move') {
                playBoardSound(e.capture ? 'capture' : 'move');
            } else if (e.type === 'offer' && e.side !== mySide) {
                playBoardSound('offer');
                if (!spectating) speak(e.offer === 'draw' ? '對方提議和棋' : '對方請求悔棋');
            } else if (e.type === 'declined' && e.side !== mySide && !spectating) {
                flash(e.offer === 'draw' ? '對方拒絕和棋' : '對方不同意悔棋');
            } else if (e.type === 'undo') {
                playBoardSound('move');
                flash('已悔棋');
            } else if (e.type === 'end') {
                const end = state.end;
                const tone = !end || end.winner === null ? 'draw' : spectating ? 'win' : end.winner === mySide ? 'win' : 'lose';
                playBoardSound(tone);
                setResultHidden(false);
            }
        });
    }, [state.events, state.end, mySide, spectating, flash]);

    // 棋鐘暫停時（圍棋的數子階段）時間停在暫停的那一刻
    const paused = module.clockPaused?.(state) ?? false;
    const clockFor = (side: number) => {
        if (!isTimed(state.clock)) return null;
        return paused ? { ...clockView(state, side, state.turnStartedAt), running: false } : clockView(state, side, now);
    };
    // 自己的時間快到了：每秒滴答
    const myClock = !spectating ? clockFor(mySide) : null;
    const urgentSecs = Math.ceil(urgentMs(myClock) / 1000);
    const lastTick = useRef(0);
    useEffect(() => {
        if (urgentSecs <= 10 && urgentSecs > 0 && urgentSecs !== lastTick.current) {
            lastTick.current = urgentSecs;
            playBoardSound('tick');
        }
    }, [urgentSecs]);

    // 輪到自己時提示一聲（對手走完以後）
    const prevTurn = useRef(myTurn);
    useEffect(() => {
        if (myTurn && !prevTurn.current && state.ply > 0) setTimeout(() => playBoardSound('turn'), 350);
        prevTurn.current = myTurn;
    }, [myTurn, state.ply]);

    const bottomSide = props.bottomSide;
    const topSide = 1 - bottomSide;
    const seriesShown = state.series.no > 1 || Object.keys(state.series.wins).length > 0;
    const seatCard = (side: number, zone: string) => {
        const seat = state.seats[side];
        const bot = isBotId(seat?.id);
        const active = playing && turnBased && state.turn === side;
        const view = props.seat(side);
        return (
            <PlayerCard
                zone={zone}
                name={seat?.name ?? ''}
                sideLabel={view.label}
                token={view.token}
                isBot={bot}
                isMe={!spectating && side === mySide}
                active={active}
                clock={clockFor(side)}
                perMoveOnly={state.clock.mainMs === 0}
                awayMs={bot ? 0 : awayMs[seat?.id ?? ''] ?? 0}
                thinking={bot && active}
                wins={seriesShown ? state.series.wins[seat?.id ?? ''] ?? 0 : null}
                captured={view.captured}
                alert={view.alert}
            />
        );
    };

    const sv = props.status(ctx);
    const status = (
        <div className={`bg-status-panel mj-panel rounded-2xl px-4 py-4 ${myTurn ? 'is-turn' : ''}`}>
            <div className="bg-status-main" role="status">
                {props.connected ? sv.main : '重新連線中'}
                {playing && turnBased && !myTurn && <span className="bg-dots" />}
            </div>
            {sv.sub && <div className={`bg-status-sub ${sv.warn ? 'bg-status-warn' : ''}`}>{sv.sub}</div>}
            {sv.counter && <div className="bg-status-counter">{sv.counter}</div>}
            {sv.hints?.map(h => <div key={h} className="bg-status-sub text-[#ffcf8a]">{h}</div>)}
            {props.catNote && <div className="bg-status-sub cat-note" data-cat-note>{props.catNote}</div>}
            {sv.extra}
            {notice && <div key={notice.id} className="bg-notice mj-pop" role="alert">{notice.text}</div>}
            {!playing && resultHidden && (
                <button className="mj-btn mj-btn-hu h-10 px-5 mt-3 text-[15px] gap-1.5" onClick={() => setResultHidden(false)}>
                    <Trophy size={17} />查看結果
                </button>
            )}
        </div>
    );

    const opponent = state.seats[1 - Math.max(0, mySide)];
    const opponentBot = isBotId(opponent?.id);
    const opponentAway = !spectating && !opponentBot && playing ? awayMs[opponent?.id ?? ''] ?? 0 : 0;
    const undoWait = spectating ? 0 : offerCooldown(state, mySide, 'undo');
    const canUndo = undoWait === 0 && canRequestUndo(state, mySide) && (!module.canUndo || module.canUndo(state, mySide));
    const drawWait = spectating ? 0 : offerCooldown(state, mySide, 'draw');
    const drawTurnOk = !module.drawOnOwnTurn || myTurn;
    const canDraw = (props.canDraw ?? true) && state.ply >= 2 && drawTurnOk && drawWait === 0;
    const drawHint = drawWait > 0
        ? `對方剛拒絕和棋，再走 ${Math.ceil(drawWait / 2)} 步才能再提`
        : !drawTurnOk ? '輪到自己走棋時才能提和' : state.ply < 2 ? '雙方都走過棋才能提和' : undefined;

    const actionsPanel = spectating ? (
        <div data-zone="actions">
            <button className="bg-action-btn w-full" onClick={onLeave}><DoorOpen size={18} />離開觀戰</button>
        </div>
    ) : playing ? (
        <GameActions
            mySide={mySide}
            offer={state.offer ?? null}
            allowUndo={module.allowUndo && (!module.undoEnabled || module.undoEnabled(state))}
            allowDraw={!module.noDraw}
            canUndo={canUndo}
            undoWait={undoWait}
            canDraw={canDraw}
            drawHint={drawHint}
            canCancel={!(module.drawFinal && state.offer?.type === 'draw')}
            busy={busy}
            opponentAwayMs={opponentAway}
            onUndo={() => run(actions.requestUndo())}
            onDraw={() => run(actions.offerDraw())}
            onResign={() => setConfirm('resign')}
            onCancelOffer={() => run(actions.cancelOffer())}
            onAccept={() => run(actions.acceptOffer())}
            onDecline={() => run(actions.declineOffer())}
            onClaim={() => run(actions.claimAbandon())}
            extra={props.renderExtraActions?.(ctx)}
        />
    ) : (
        <div data-zone="actions" className="mj-panel rounded-xl px-4 py-3 text-center text-[14px] font-bold text-[#d8c49a]">這盤已經結束</div>
    );

    const detail = endDetail(state, props.sideName, props.endText);
    const result = (() => {
        if (playing || resultHidden || showRules) return null;
        const winner = state.end?.winner ?? null;
        let title: string;
        let tone: ResultTone;
        if (state.end?.reason === 'cancelled') {
            title = '對局取消';
            tone = 'draw';
        } else if (winner === null) {
            title = '和棋';
            tone = 'draw';
        } else if (spectating) {
            title = `${props.sideName(winner)}勝`;
            tone = 'neutral';
        } else if (winner === mySide) {
            title = '勝利';
            tone = 'win';
        } else {
            title = '落敗';
            tone = 'lose';
        }
        const me = state.seats[Math.max(0, mySide)];
        const opp = state.seats[1 - Math.max(0, mySide)];
        const total = Object.values(state.series.wins).reduce((a, b) => a + b, 0) + state.series.draws;
        const seriesText = total > 1 && !spectating
            ? `比分：你 ${state.series.wins[me.id] ?? 0} : ${state.series.wins[opp.id] ?? 0} ${opp.name}${state.series.draws ? `（和 ${state.series.draws}）` : ''}`
            : undefined;
        return (
            <ResultDialog
                title={title}
                tone={tone}
                detail={detail}
                seriesText={seriesText}
                seated={!spectating}
                opponentHere={opponentBot || room.players.some(p => p.id === opp.id)}
                iWantRematch={!!state.rematch?.[userId]}
                opponentWantsRematch={!!state.rematch?.[opp.id]}
                busy={busy}
                onRematch={() => run(actions.rematch())}
                onBackToRoom={spectating ? onLeave : onBackToRoom}
                onHide={() => setResultHidden(true)}
            />
        );
    })();

    const exit = () => {
        if (!spectating && playing) setConfirm('leave');
        else onLeave();
    };

    return (
        <BoardTable
            title={props.title}
            kind={state.kind}
            round={state.series.no}
            watching={spectating}
            spectators={room.spectators?.length ?? 0}
            modalOpen={!!result || showRules || (playing && !!confirm)}
            top={seatCard(topSide, 'seat-top')}
            bottom={seatCard(bottomSide, 'seat-bottom')}
            status={status}
            side={props.sidePanel ? props.sidePanel(ctx) : <MoveList moves={props.moves} sideColors={props.moveColors} />}
            actions={actionsPanel}
            board={
                <>
                    {props.renderBoard(ctx)}
                    <Callouts items={callouts} points={CALL_POINTS} />
                </>
            }
            extraControls={props.extraControls}
            muted={muted}
            voice={voice}
            onToggleMute={() => { setMuted(!muted); setMutedState(!muted); }}
            onToggleVoice={() => {
                const next = muted || !voice;
                if (muted) { setMuted(false); setMutedState(false); }
                setVoiceOn(next);
                setVoiceState(next);
            }}
            onExit={exit}
            onRules={() => setShowRules(true)}
            peek={props.peek}
            catMode={props.catMode}
            overlays={
                <>
                    {result}
                    {showRules && <RulesDialog title={`${props.title}規則`} tabs={props.rules} onClose={() => setShowRules(false)} />}
                    {playing && confirm === 'leave' && (
                        <ConfirmDialog
                            title="要離開嗎？"
                            text="這盤還沒下完，離開就算認輸。"
                            confirmLabel="認輸並離開"
                            cancelLabel="繼續下棋"
                            danger
                            onCancel={() => setConfirm(null)}
                            onConfirm={() => { setConfirm(null); onLeave(); }}
                        />
                    )}
                    {playing && confirm === 'resign' && (
                        <ConfirmDialog
                            title="確定要認輸嗎？"
                            text="認輸後這盤直接結束，算對方贏。"
                            confirmLabel="認輸"
                            cancelLabel="再想想"
                            danger
                            onCancel={() => setConfirm(null)}
                            onConfirm={() => { setConfirm(null); run(actions.resign()); }}
                        />
                    )}
                </>
            }
        />
    );
}

/** 結束原因的說明，例如「黑方（小明）超時」 */
function endDetail<S extends AnyBoardState>(s: S, sideName: (side: number) => string, endText: (end: GameEnd, s: S) => string): string {
    const end = s.end;
    if (!end) return '';
    const loser = end.winner === null ? end.loser ?? null : 1 - end.winner;
    const loserName = loser === null ? '' : `${sideName(loser)}（${s.seats[loser]?.name ?? ''}）`;
    // 和棋但起因是有人認輸、超時、斷線：「黑方（小明）認輸，但對方已不可能取勝，判和」
    if (end.winner === null && end.loser !== undefined && end.detail) return `${loserName}${end.detail}`;
    switch (end.reason) {
        case 'resign':
            return `${loserName}認輸`;
        case 'timeout':
            return end.detail ?? `${loserName}超時`;
        case 'abandon':
            return `${loserName}離線太久，判負`;
        case 'agreed':
            return '雙方同意和棋';
        default:
            return endText(end, s);
    }
}
