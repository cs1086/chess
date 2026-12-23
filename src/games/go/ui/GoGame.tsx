import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Ban, Download, Hash, MousePointerClick, RotateCcw, SkipForward } from 'lucide-react';
import { isBotId, type BoardEvent, type GameEnd } from '../../common/types';
import { playBoardSound } from '../../common/boardSound';
import { BoardGameShell, type BoardGameProps, type ShellContext, type StatusView } from '../../common/ui/BoardGameShell';
import { MoveList } from '../../common/ui/MoveList';
import { seatInfo } from '../../common/ui/seat';
import { formatClock } from '../../common/ui/format';
import { speak } from '../../../utils/gameAudio';
import { BLACK, COLOR_NAME, COLOR_SHORT, PASS, emptyBoard, firstColor, pointName, type Stone } from '../rules';
import { koPoint, moveNumbers, moveProblem, scoringRound } from '../position';
import { deadKey, fillableDame, quarterText, scoreArea, scoreLines } from '../scoring';
import { sealPoints, type DeadEstimate } from '../estimate';
import { estimateDeadAsync, thinkGoAsync } from '../aiClient';
import { useCatPeek } from '../../../components/Common/catPeek';
import { CAT_STUCK, useCatHint } from '../../common/ui/useCatHint';
import { toSgf } from '../sgf';
import { goModule } from '../module';
import {
    CANCEL_MOVES, agreeGo, canCancelGo, cancelGo, capturesOf, colorOfSeat, goEndText, goResult, moveText, passGo, playGo,
    positionOf, restoreGoDead, resumeGo, scoreAsIs, setInitialDead, sgfResultOf, toggleGoDead, type GoState,
} from '../game';
import { GoBoard, type GoPickMode } from './GoBoard';
import { GO_RULES } from './GoRules';
import './go.css';

/** 點兩下才落子：觸控裝置預設開，滑鼠預設關；記在這台裝置上 */
function initialConfirm(): boolean {
    try {
        const saved = localStorage.getItem('go-confirm');
        if (saved === '1' || saved === '0') return saved === '1';
    } catch {
        // 沒有 localStorage：用預設
    }
    return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
}
function initialNumbers(): boolean {
    try {
        return localStorage.getItem('go-numbers') === '1';
    } catch {
        return false;
    }
}
const remember = (key: string, on: boolean) => {
    try {
        localStorage.setItem(key, on ? '1' : '0');
    } catch {
        // 不記也沒關係
    }
};

/** 按一下變成「確定？」，3 秒內再按一下才算數 */
function useArmed(): [boolean, (on: boolean) => void] {
    const [armed, setArmed] = useState(false);
    useEffect(() => {
        if (!armed) return;
        const t = setTimeout(() => setArmed(false), 3000);
        return () => clearTimeout(t);
    }, [armed]);
    return [armed, setArmed];
}

const matchText = (handicap: number, komi: number) =>
    handicap >= 2 ? `讓 ${handicap} 子` : handicap === 1 ? '讓先' : `分先・貼 ${komi} 目`;

export function GoGame(props: BoardGameProps<GoState>) {
    const { state, room, userId } = props;
    const gp = state.pos;
    const n = gp.size;
    const { mySide, spectating, playing, myTurn } = seatInfo(state, room, userId);
    const myColor: Stone | 0 = mySide >= 0 ? colorOfSeat(gp, mySide) : 0;
    const position = positionOf(state);
    const cat = useCatPeek(userId);
    // 貓哥提示：對局中輪到我時，電腦用最高棋力（勝率最高的一手）替我找落點
    const hintOn = cat.on && myTurn && gp.phase === 'play';
    const hint = useCatHint(hintOn, `${props.gameId}:${state.history.length}:${state.history[state.history.length - 1]?.p ?? ''}`,
        () => thinkGoAsync({ size: gp.size, handicap: gp.handicap, moves: state.history.map(m => m.p), resumes: gp.resumes, komi: gp.komi, level: 3 }));
    const hintPoint = hint.move ? hint.move.move : null;
    const catNote = !hintOn ? null : !hint.move ? (hint.thinking ? '貓哥思考中…' : CAT_STUCK)
        : `貓哥建議：${hint.move.move === PASS ? '虛手' : pointName(gp.size, hint.move.move)}（勝率約 ${Math.round(hint.move.winrate * 100)}%）`;
    const board = position?.board ?? emptyBoard(n);
    const scoring = playing && gp.phase === 'scoring';
    const endedByScore = state.status === 'ended' && state.end?.reason === 'score';
    const k = position ? scoringRound(position) : 1;

    const [confirm, setConfirm] = useState(initialConfirm);
    const [numbersOn, setNumbersOn] = useState(initialNumbers);
    const [passArmed, setPassArmed] = useArmed();
    const [cancelArmed, setCancelArmed] = useArmed();
    const [asIsArmed, setAsIsArmed] = useArmed();
    // 提子的淡出動畫：只在剛收到提子的那一手播（重新整理、悔棋不播）
    const [capFx, setCapFx] = useState(-1);

    const sideName = useCallback((side: number) => COLOR_NAME[colorOfSeat(gp, side)], [gp]);

    // 數子階段：系統建議（死子、確定活棋、需封閉的點）。同一個盤面在任何地方算都一樣
    const [est, setEst] = useState<{ board: string; e: DeadEstimate } | null>(null);
    const estBoard = scoring ? board : null;
    useEffect(() => {
        if (!estBoard) return;
        let live = true;
        const estimate = async () => {
            // 載入 Worker 失敗時再試一次，aiClient 會改在本機執行。
            const first = await estimateDeadAsync(estBoard, n);
            if (!live) return;
            const e = first ?? await estimateDeadAsync(estBoard, n);
            if (live && e) setEst({ board: estBoard, e });
        };
        void estimate();
        return () => {
            live = false;
        };
    }, [estBoard, n]);
    const estimate = est && est.board === board && scoring ? est.e : null;

    const showScore = scoring || endedByScore;
    const score = useMemo(() => (showScore ? scoreArea(board, n, gp.dead, gp.komi) : null), [showScore, board, n, gp.dead, gp.komi]);
    const deadSet = useMemo(() => new Set(showScore ? gp.dead : []), [showScore, gp.dead]);
    const safe = useMemo(() => new Set(estimate?.safe ?? []), [estimate]);
    const seal = useMemo(() => (estimate ? sealPoints(board, n, gp.dead, estimate.ownership) : []), [estimate, board, n, gp.dead]);
    const dame = useMemo(() => (scoring ? fillableDame(board, n, gp.dead).length : 0), [scoring, board, n, gp.dead]);
    const key = deadKey(gp.dead);

    const numbers = useMemo(() => (numbersOn && position ? moveNumbers(position) : null), [numbersOn, position]);
    const lastEntry = state.history[state.history.length - 1];
    const last = lastEntry && lastEntry.p !== PASS ? lastEntry.p : -1;
    const lastWasPass = lastEntry?.p === PASS;
    const ko = position && gp.phase === 'play' && playing ? koPoint(position) : -1;
    const captured = lastEntry?.x && position && capFx === state.history.length
        ? { key: String(state.history.length), points: [...position.lastCaptured], color: (lastEntry.c === BLACK ? 'w' : 'b') as 'b' | 'w' }
        : null;
    const moves = useMemo(() => state.history.map(m => moveText(n, m)), [state.history, n]);
    const caps = useMemo(() => capturesOf(state), [state]);
    const first = firstColor(gp.handicap);

    const onEvent = useCallback((e: BoardEvent, ctx: ShellContext<GoState>, lastOne: boolean) => {
        const who = e.side === undefined ? '' : e.side === ctx.mySide ? '你' : ctx.spectating ? sideName(e.side) : '對方';
        if (e.type === 'move') {
            playBoardSound(e.capture ? 'capture' : 'place');
            if (e.capture) {
                setCapFx(state.history.length);
                const count = Number(/\d+/.exec(e.call ?? '')?.[0] ?? 0);
                if (count >= 2) ctx.shout(`提 ${count} 子`, 'gold', 'normal');
                if (lastOne) speak(count >= 2 ? `提${count}子` : '提子');
            }
            return true;
        }
        if (e.type === 'pass') {
            const call = e.call ?? '';
            if (call === '虛手') {
                playBoardSound('offer');
                ctx.shout('虛手', 'blue', 'normal');
                if (lastOne && e.side !== undefined) speak(`${sideName(e.side)}虛手`);
            } else if (call === '數子') {
                playBoardSound('start');
                ctx.shout('數子', 'gold');
                if (lastOne) speak('雙方虛手，進入數子');
            } else if (call === '同意') {
                if (e.side !== ctx.mySide) {
                    playBoardSound('turn');
                    ctx.flash(`${who}同意了目前的死子標記`);
                }
            } else if (call === '繼續對局') {
                playBoardSound('start');
                ctx.shout('繼續對局', 'blue', 'normal');
                if (lastOne) speak('繼續對局');
            } else if (call === '要求繼續對局') {
                playBoardSound('offer');
                if (e.side !== ctx.mySide) ctx.flash(`${who}要求繼續對局`);
            }
            return true;
        }
        return false;
    }, [sideName, state.history.length]);

    const counter = playing
        ? `第 ${state.history.length + 1} 手・${n} 路・${matchText(gp.handicap, gp.komi)}`
        : `共 ${state.history.length} 手・${n} 路・${matchText(gp.handicap, gp.komi)}`;

    const status = (ctx: ShellContext<GoState>): StatusView => {
        if (!position) return { main: '棋局資料有誤', sub: '請回到房間重新開始', warn: true, counter };
        if (!playing) {
            const end = state.end;
            if (end?.reason === 'cancelled') return { main: '對局取消', sub: '不計勝負', counter };
            const main = !end || end.winner === null ? '和棋' : spectating ? `${sideName(end.winner)}勝` : end.winner === mySide ? '你贏了' : '你輸了';
            return { main, sub: end ? endText(end, state) : undefined, counter };
        }
        if (scoring) {
            const hints: string[] = [];
            if (dame > 0 && !spectating) hints.push(`尚有 ${dame} 個單官未收：想收完可以按「${k >= 2 ? '請求繼續對局' : '繼續對局'}」`);
            if (seal.length) hints.push(`⚠ 有 ${seal.length} 個點邊界還沒封好，現在算公氣`);
            if (k >= 2) hints.push('這是第 2 次以後的數子：任一方按「依現況計分」，盤上所有棋子都算活棋');
            if (spectating) return { main: '數子中', sub: '觀戰中：雙方正在確認死子', counter, hints };
            const iAgreed = gp.agree[mySide] === key;
            const sub = !gp.estimated
                ? '系統正在判斷死子…'
                : iAgreed
                    ? '你已同意，等對方確認'
                    : '點棋子標記整串死子，確認後按「同意結果」';
            return { main: '數子中', sub, counter, hints };
        }
        const hints: string[] = [];
        if (gp.resumes.length > 0) {
            hints.push('恢復對局後，請把你認為是死子的棋實際提掉');
            hints.push('下一次終局若仍無法達成共識，盤上所有棋子都會視為活棋');
        }
        const extra = !spectating && canCancelGo(state) ? (
            <div className="go-cancel">
                <button
                    className={`bg-action-btn ${cancelArmed ? 'go-armed' : ''}`}
                    disabled={ctx.busy}
                    onClick={() => {
                        if (!cancelArmed) {
                            setCancelArmed(true);
                            return;
                        }
                        setCancelArmed(false);
                        ctx.run(ctx.actions.act((s, side, now) => cancelGo(s, side, now)));
                    }}
                >
                    <Ban size={17} />
                    {cancelArmed ? '確定取消對局？' : '取消對局'}
                </button>
                <small>雙方合計前 {CANCEL_MOVES} 手內可以取消，不計勝負</small>
            </div>
        ) : undefined;
        if (spectating) return { main: `${sideName(state.turn)}落子`, counter, hints };
        if (!ctx.myTurn) {
            const bot = isBotId(state.seats[state.turn]?.id);
            return {
                main: bot ? '電腦思考中' : '等對方落子',
                sub: lastWasPass ? '你虛手了：對方也虛手就進入數子' : undefined,
                counter,
                hints,
                extra,
            };
        }
        let sub: string | undefined;
        let warn = false;
        if (lastWasPass) {
            sub = '對方虛手了：你也虛手就進入數子';
            warn = true;
        } else if (ko >= 0) sub = '打劫：□ 的點要先在別處下一手才能提回';
        if (confirm) hints.push('點一下預覽，再點同一處落子');
        return { main: `輪到你下（${myColor ? COLOR_SHORT[myColor] : ''}）`, sub, warn, counter, hints, extra };
    };

    const sgfDownload = () => {
        const black = state.seats[gp.black]?.name;
        const white = state.seats[1 - gp.black]?.name;
        const text = toSgf({
            size: n,
            handicap: gp.handicap,
            komi: gp.komi,
            moves: state.history.map(m => m.p),
            black,
            white,
            result: sgfResultOf(state),
            date: new Date(state.startedAt || Date.now()).toISOString().slice(0, 10),
        });
        const url = URL.createObjectURL(new Blob([text], { type: 'application/x-go-sgf' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = `圍棋_${black ?? '黑'}_vs_${white ?? '白'}.sgf`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    // 右邊：數子時是計分欄（可以切到棋譜），平常是棋譜
    const [tabPick, setTabPick] = useState<{ tab: 'score' | 'moves'; at: string }>({ tab: 'score', at: '' });
    const scoreAt = scoring ? `s${k}` : endedByScore ? 'end' : '';
    const tab = showScore ? (tabPick.at === scoreAt ? tabPick.tab : 'score') : 'moves';
    const moveColors: [string, string] = first === BLACK ? ['#151515', '#f3efe6'] : ['#f3efe6', '#151515'];

    const sidePanel = (ctx: ShellContext<GoState>) => (
        <div className="h-full flex flex-col gap-2">
            {showScore && (
                <div className="go-side-tabs" data-zone="go-tabs">
                    <button className={`go-side-tab ${tab === 'score' ? 'is-on' : ''}`} onClick={() => setTabPick({ tab: 'score', at: scoreAt })}>計分</button>
                    <button className={`go-side-tab ${tab === 'moves' ? 'is-on' : ''}`} onClick={() => setTabPick({ tab: 'moves', at: scoreAt })}>棋譜</button>
                </div>
            )}
            <div className="flex-1 min-h-0">
                {tab === 'score' && score ? scorePanel(ctx) : <MoveList moves={moves} sideColors={moveColors} counter={`共 ${moves.length} 手`} empty="還沒有人落子" />}
            </div>
            {!scoring && (
                <button className="go-sgf" onClick={sgfDownload} disabled={!state.history.length} title="下載這一盤的棋譜（SGF 格式）">
                    <Download size={15} />下載棋譜（SGF）
                </button>
            )}
        </div>
    );

    const scorePanel = (ctx: ShellContext<GoState>) => {
        if (!score) return null;
        const lines = scoreLines(score);
        const res = endedByScore ? goResult(state) : null;
        const left = scoring ? gp.scoreEndsAt - ctx.now : 0;
        const iAgreed = mySide >= 0 && gp.agree[mySide] === key;
        const iAskedResume = mySide >= 0 && gp.resumeReq[mySide];
        const canAct = scoring && !spectating;
        const restorable = !!estimate && deadKey(estimate.dead) !== key;
        return (
            <div data-zone="go-score" className="mj-panel rounded-2xl h-full flex flex-col overflow-hidden">
                <div className="go-score">
                    <div className="go-score-title">
                        {scoring ? '數子' : '終局計分'}
                        <small>{scoring ? `第 ${k} 次數子` : gp.asIs ? '依盤面現況' : `死子 ${score.deadBlack + score.deadWhite} 顆`}</small>
                    </div>
                    <div className="go-score-lines">
                        {lines.map((line, i) => (
                            <div key={i} className={i === lines.length - 1 ? 'is-result' : ''}>
                                {i === lines.length - 1 && !scoring ? line.replace('目前：', '結果：') : line}
                            </div>
                        ))}
                    </div>
                    {res?.note && <div className="go-score-sub">{res.note}</div>}
                    {!scoring && <div className="go-score-sub">勝負線 {quarterText(score.line)} 子：黑方數子大於它就勝</div>}
                    {scoring && (
                        <>
                            {gp.scoreEndsAt > 0 && <div className={`go-timer ${left < 30_000 ? 'is-low' : ''}`}>
                                確認時間<b>{formatClock(left)}</b>
                            </div>}
                            <div className="go-agree">
                                {[0, 1].map(side => {
                                    const c = colorOfSeat(gp, side);
                                    const ok = gp.agree[side] === key;
                                    return (
                                        <div key={side} className="go-agree-row" data-agree={ok ? 'yes' : 'no'}>
                                            <i className={c === BLACK ? 'go-b' : 'go-w'} />
                                            <span className="go-agree-name">{COLOR_SHORT[c]}・{state.seats[side]?.name}</span>
                                            {ok ? <span className="is-yes">✓ 已同意</span> : gp.resumeReq[side] ? <span className="is-no">要求繼續</span> : <span className="is-no">確認中…</span>}
                                        </div>
                                    );
                                })}
                            </div>
                            <div className="go-score-sub">
                                {spectating
                                    ? '雙方正在確認死子，雙方同意後就依標記計分。'
                                    : '點棋子切換死活（整串一起）；系統判定確定活棋的要長按或 Shift＋點擊。標記一改，雙方都要重新同意。'}
                                {gp.scoreEndsAt > 0 && '確認時間到就依當下的標記計分。'}
                            </div>
                        </>
                    )}
                </div>
                {canAct && (
                    <div className="go-score-buttons">
                        <button
                            className="mj-btn mj-btn-hu"
                            data-act="agree"
                            disabled={ctx.busy || iAgreed || !gp.estimated}
                            onClick={() => ctx.run(ctx.actions.act((s, side, now) => agreeGo(s, side, now, key)))}
                        >
                            {!gp.estimated ? '系統判斷中…' : iAgreed ? '已同意，等對方' : '同意結果'}
                        </button>
                        {k === 1 ? (
                            <button className="mj-btn mj-btn-pass" data-act="resume" disabled={ctx.busy} onClick={() => ctx.run(ctx.actions.act((s, side, now) => resumeGo(s, side, now)))}>
                                繼續對局（有爭議）
                            </button>
                        ) : (
                            <div className="go-score-pair">
                                <button
                                    className={`mj-btn ${asIsArmed ? 'mj-btn-hu' : 'mj-btn-pong'}`}
                                    data-act="as_is"
                                    disabled={ctx.busy}
                                    title="不同意目前的標記：盤上所有棋子都算活棋，直接計分"
                                    onClick={() => {
                                        if (!asIsArmed) {
                                            setAsIsArmed(true);
                                            return;
                                        }
                                        setAsIsArmed(false);
                                        ctx.run(ctx.actions.act((s, side, now) => scoreAsIs(s, side, now)));
                                    }}
                                >
                                    {asIsArmed ? '確定？全算活棋' : '依現況計分'}
                                </button>
                                <button
                                    className="mj-btn mj-btn-pass"
                                    data-act="resume"
                                    disabled={ctx.busy || iAskedResume}
                                    title="雙方都要求才會繼續對局"
                                    onClick={() => ctx.run(ctx.actions.act((s, side, now) => resumeGo(s, side, now)))}
                                >
                                    {iAskedResume ? '已要求，等對方' : '請求繼續對局'}
                                </button>
                            </div>
                        )}
                        {restorable && estimate && (
                            <button
                                className="go-restore"
                                data-act="restore"
                                disabled={ctx.busy}
                                onClick={() => ctx.run(ctx.actions.act((s, side, now) => restoreGoDead(s, side, estimate.dead, now)))}
                            >
                                <RotateCcw size={14} />回復系統判斷的死子
                            </button>
                        )}
                    </div>
                )}
            </div>
        );
    };

    let mode: GoPickMode = 'none';
    if (playing && !spectating && position) {
        if (scoring) mode = 'mark';
        else if (state.turn === mySide && !state.offer) mode = 'place';
    }

    return (
        <BoardGameShell
            {...props}
            module={goModule}
            title="圍棋"
            peek={cat}
            catMode="hint"
            catNote={catNote}
            rules={GO_RULES}
            sideName={sideName}
            bottomSide={spectating ? gp.black : mySide}
            seat={side => {
                const c = colorOfSeat(gp, side);
                const took = caps[c];
                return {
                    label: `執${COLOR_SHORT[c]}${c === first ? '・先下' : ''}${c === BLACK && gp.handicap >= 2 ? `・受讓 ${gp.handicap} 子` : ''}`,
                    token: <div className={`go-token ${c === BLACK ? 'go-b' : 'go-w'}`} />,
                    captured: took ? <span className="go-caps">提 {took} 子</span> : undefined,
                    alert: null,
                };
            }}
            status={status}
            moves={moves}
            moveColors={moveColors}
            endText={endText}
            onEvent={onEvent}
            noTurn={gp.phase === 'scoring'}
            sidePanel={sidePanel}
            renderBoard={ctx => (
                <div className="absolute" style={{ left: 0, top: 60 }}>
                    <ScoringSync ctx={ctx} state={state} k={k} estimate={estimate} markKey={key} />
                    <GoBoard
                        n={n}
                        board={board}
                        last={last}
                        numbers={numbers}
                        ko={ko}
                        captured={captured}
                        mode={ctx.busy ? 'none' : mode}
                        color={myColor}
                        confirm={confirm}
                        problem={p => (position ? moveProblem(position, p)?.reason ?? null : '棋局資料有誤')}
                        dead={showScore ? deadSet : undefined}
                        territory={score?.territory}
                        seal={scoring ? seal : undefined}
                        safe={safe}
                        onPick={p => ctx.run(ctx.actions.move((s, side, now) => playGo(s, side, p, now)))}
                        onMark={p => ctx.run(ctx.actions.act((s, side, now) => toggleGoDead(s, side, p, now)))}
                        onIllegal={ctx.flash}
                        hint={hintPoint}
                    />
                </div>
            )}
            renderExtraActions={ctx =>
                playing && !spectating && gp.phase === 'play' ? (
                    <button
                        className={`bg-action-btn ${passArmed ? 'go-armed' : ''}`}
                        data-act="pass"
                        disabled={ctx.busy || !ctx.myTurn}
                        title="這一手不落子；雙方接連虛手就進入數子"
                        onClick={() => {
                            if (!passArmed) {
                                setPassArmed(true);
                                return;
                            }
                            setPassArmed(false);
                            ctx.run(ctx.actions.move((s, side, now) => passGo(s, side, now)));
                        }}
                    >
                        <SkipForward size={18} />
                        {passArmed ? '確定虛手？' : '虛手'}
                    </button>
                ) : null
            }
            extraControls={
                <>
                    <button
                        className={`mj-icon-btn ${numbersOn ? 'is-on' : ''}`}
                        aria-pressed={numbersOn}
                        onClick={() => { setNumbersOn(v => { remember('go-numbers', !v); return !v; }); }}
                        title="在棋子上顯示手順"
                    >
                        <Hash size={18} />手順
                    </button>
                    {!spectating && (
                        <button
                            className={`mj-icon-btn ${confirm ? 'is-on' : ''}`}
                            aria-pressed={confirm}
                            onClick={() => { setConfirm(v => { remember('go-confirm', !v); return !v; }); }}
                            title="點兩下才落子，避免誤觸"
                        >
                            <MousePointerClick size={18} />確認落子
                        </button>
                    )}
                </>
            }
        />
    );
}

/**
 * 數子階段的背景工作：系統建議算好就寫入（雙方誰先算好誰寫，transaction 只會成功一次），
 * 對方改了標記時提示一聲。
 */
function ScoringSync({ ctx, state, k, estimate, markKey }: {
    ctx: ShellContext<GoState>;
    state: GoState;
    k: number;
    estimate: DeadEstimate | null;
    markKey: string;
}) {
    const need = !ctx.spectating && state.status === 'playing' && state.pos.phase === 'scoring' && !state.pos.estimated && !!estimate;
    const act = ctx.actions.act;
    const dead = estimate?.dead;
    useEffect(() => {
        if (!need || !dead) return;
        let live = true;
        const send = () => {
            if (live) act((s, _side, now) => setInitialDead(s, k, dead, now));
        };
        send();
        // 寫入失敗（網路不穩）就再試
        const t = setInterval(send, 4000);
        return () => {
            live = false;
            clearInterval(t);
        };
    }, [need, act, k, dead]);

    // 標記被改（不是剛寫入的系統建議）：提示雙方
    const prev = useRef<{ key: string; k: number; estimated: boolean } | null>(null);
    const flash = ctx.flash;
    const scoringNow = state.status === 'playing' && state.pos.phase === 'scoring';
    const estimated = state.pos.estimated;
    useEffect(() => {
        const before = prev.current;
        prev.current = scoringNow ? { key: markKey, k, estimated } : null;
        if (!scoringNow || !before || before.k !== k || !before.estimated || before.key === markKey) return;
        playBoardSound('select');
        flash('死子標記已更新：雙方都要重新按「同意結果」');
    }, [scoringNow, markKey, k, estimated, flash]);
    return null;
}

/** 結束原因：數子計分另外列出數子的寫法 */
function endText(end: GameEnd, s: GoState): string {
    if (end.reason === 'score') {
        const r = goResult(s);
        if (!r) return end.detail ?? '數子計分';
        return `${end.detail ?? r.text}・${r.countText.replace('數子：', '')}`;
    }
    return goEndText(end, s);
}
