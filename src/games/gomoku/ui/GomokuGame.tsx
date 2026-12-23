import { useCallback, useEffect, useMemo, useState } from 'react';
import { Hash, MousePointerClick } from 'lucide-react';
import { isBotId, type BoardEvent, type GameEnd } from '../../common/types';
import { playBoardSound } from '../../common/boardSound';
import { BoardGameShell, type BoardGameProps, type ShellContext, type StatusView } from '../../common/ui/BoardGameShell';
import { seatInfo } from '../../common/ui/seat';
import { speak } from '../../../utils/gameAudio';
import { BLACK, WHITE, boardFromString, centerOf, forbiddenPoints, pointName, withinCenter, type Stone } from '../rules';
import { foulStones } from '../foul';
import { gomokuModule } from '../module';
import { thinkGomokuAsync } from '../aiClient';
import { useCatPeek } from '../../../components/Common/catPeek';
import { CAT_STUCK, useCatHint } from '../../common/ui/useCatHint';
import {
    END_TEXT, OPENING_NAME, RULE_NAME, canPass, chooseOpening, colorOfSeat, moveNumbers, moveText, offerFifth, offerProblem, passGomoku,
    placementProblem, placingColor, playGomoku, selectFifth, type GmState,
} from '../game';
import { GomokuBoard, type PickMode } from './GomokuBoard';
import { GOMOKU_RULES } from './GomokuRules';
import './gomoku.css';

const COLOR_WORD: Record<Stone, string> = { [BLACK]: '黑', [WHITE]: '白' };

/** 點兩下才落子：觸控裝置預設開，滑鼠預設關；記在這台裝置上 */
function initialConfirm(): boolean {
    try {
        const saved = localStorage.getItem('gm-confirm');
        if (saved === '1' || saved === '0') return saved === '1';
    } catch {
        // 沒有 localStorage：用預設
    }
    return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
}
function initialNumbers(): boolean {
    try {
        return localStorage.getItem('gm-numbers') === '1';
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

export function GomokuGame(props: BoardGameProps<GmState>) {
    const { state, room, userId } = props;
    const { pos } = state;
    const { mySide, spectating, playing, myTurn } = seatInfo(state, room, userId);
    const myColor = colorOfSeat(pos, mySide);
    const cat = useCatPeek(userId);
    // 貓哥提示：正式對局（開局選擇以後）輪到我時，電腦用最高棋力替我找落點
    const hintOn = cat.on && myTurn && pos.phase === 'play';
    const hint = useCatHint(hintOn, `${props.gameId}:${state.history.length}:${pos.board}`,
        () => thinkGomokuAsync({ n: pos.n, rule: pos.rule, board: pos.board, next: pos.next, level: 3 }));
    const catNote = !cat.on || !myTurn ? null : !hintOn ? '貓哥：開局選擇階段沒有提示'
        : hint.move === null ? (hint.thinking ? '貓哥思考中…' : CAT_STUCK) : `貓哥建議：${hint.move < 0 ? '放棄這一手' : pointName(pos.n, hint.move)}`;

    const [confirm, setConfirm] = useState(initialConfirm);
    const [numbersOn, setNumbersOn] = useState(initialNumbers);
    // 五手兩打：黑方正在選的兩個打點（盤面一變就清掉）
    const [picks, setPicks] = useState<{ points: number[]; board: string }>({ points: [], board: '' });
    const myPicks = picks.board === pos.board ? picks.points : [];
    const [passArmed, setPassArmed] = useState(false);
    useEffect(() => {
        if (!passArmed) return;
        const t = setTimeout(() => setPassArmed(false), 3000);
        return () => clearTimeout(t);
    }, [passArmed]);

    const sideName = useCallback((side: number) => {
        const c = colorOfSeat(pos, side);
        if (c) return c === BLACK ? '黑方' : '白方';
        return side === 0 ? '開局方' : '應對方';
    }, [pos]);

    const numbers = useMemo(() => moveNumbers(state), [state]);
    const last = useMemo(() => {
        for (let i = state.history.length - 1; i >= 0; i--) if (state.history[i].p >= 0) return state.history[i].p;
        return -1;
    }, [state.history]);
    const lastWasPass = state.history.length > 0 && state.history[state.history.length - 1].p < 0;
    const moves = useMemo(() => state.history.map(m => moveText(pos.n, m)), [state.history, pos.n]);

    // 禁手提示：連珠、提示開啟、輪到黑方落子時，雙方和觀戰者都看得到
    const blackToPlace = playing && pos.rule === 'renju' && pos.hints && pos.phase === 'play' && pos.next === BLACK;
    const forbidden = useMemo(() => (blackToPlace ? forbiddenPoints(boardFromString(pos.board, pos.n), pos.n) : undefined), [blackToPlace, pos.board, pos.n]);
    const foul = useMemo(
        () => (pos.foul ? { ...pos.foul, stones: foulStones(boardFromString(pos.board, pos.n), pos.n, pos.foul.p, pos.foul.type) } : null),
        [pos.foul, pos.board, pos.n]
    );

    // 現在該誰動作（開局階段可能連續由同一方擺子、選擇）
    const actor = playing ? state.turn : -1;
    const myAction = !spectating && playing && actor === mySide;
    const placing = myAction ? placingColor(state) : 0;
    // 三手交換：白 2、黑 3 的範圍
    const zone = useMemo(() => {
        if (pos.phase !== 'rif_place3') return null;
        const k = state.history.length;
        const r = k === 1 ? 1 : k === 2 ? 2 : 0;
        const set = new Set<number>();
        if (r === 0) set.add(centerOf(pos.n));
        else for (let p = 0; p < pos.n * pos.n; p++) if (withinCenter(pos.n, p, r)) set.add(p);
        return set;
    }, [pos.phase, pos.n, state.history.length]);

    let mode: PickMode = 'none';
    if (myAction) {
        if (pos.phase === 'rif_offer') mode = 'offer';
        else if (pos.phase === 'rif_select') mode = 'select';
        else if (placing) mode = 'place';
    }
    const offersShown = pos.phase === 'rif_offer' ? (myAction ? myPicks : []) : pos.phase === 'rif_select' ? pos.offers : [];
    const pickProblem = myPicks.length === 2 ? offerProblem(state, myPicks[0], myPicks[1]) : null;

    const onEvent = useCallback((e: BoardEvent, ctx: ShellContext<GmState>, lastOne: boolean) => {
        if (e.type === 'move') {
            playBoardSound('place');
            if (e.call === '連五' || e.call === '長連') {
                ctx.shout(e.call === '長連' ? '長連' : '五連', 'gold');
                if (lastOne) speak(e.call === '長連' ? '長連，獲勝' : '五連，獲勝');
            } else if (e.call === '禁手') {
                ctx.shout('禁手', 'pink');
                if (lastOne) speak('黑方禁手');
            }
            return true;
        }
        if (e.type === 'pass') {
            const call = e.call ?? '';
            if (call === '放棄一手' || call.includes('自動放棄')) {
                playBoardSound('offer');
                ctx.shout('放棄一手', 'blue', 'normal');
                if (lastOne) speak('放棄一手');
            } else if (call) {
                playBoardSound('turn');
                ctx.flash(`${e.side === ctx.mySide ? '你' : '對方'}選擇${call === '五手兩打' ? '提出打點' : call}`);
            }
            return true;
        }
        return false;
    }, []);

    const status = (ctx: ShellContext<GmState>): StatusView => {
        const ruleText = `${RULE_NAME[pos.rule]}${pos.opening !== 'none' ? `・${OPENING_NAME[pos.opening]}` : ''}${pos.n === 19 ? '・19 路' : ''}`;
        const counter = playing ? `第 ${state.history.length + 1} 手・${ruleText}` : `共 ${state.history.length} 手・${ruleText}`;
        const hints = pos.log.slice(-2);
        if (!playing) {
            const end = state.end;
            const main = !end || end.winner === null ? '和棋' : spectating ? `${sideName(end.winner)}勝` : end.winner === mySide ? '你贏了' : '你輸了';
            return { main, counter, hints };
        }
        const who = isBotId(state.seats[actor]?.id) ? '電腦' : '對方';
        const k = state.history.length;
        const wait = (text: string): StatusView => ({ main: text, counter, hints });
        const choice = (buttons: { label: string; pick: 'black' | 'white' | 'place2'; hint?: string }[]) => (
            <div className="gm-choices">
                {buttons.map(b => (
                    <button
                        key={b.pick}
                        className={`mj-btn ${b.pick === 'black' ? 'mj-btn-hu' : b.pick === 'white' ? 'mj-btn-pong' : 'mj-btn-pass'} gm-choice`}
                        disabled={ctx.busy}
                        onClick={() => ctx.run(ctx.actions.act((s, side, now) => chooseOpening(s, side, b.pick, now)))}
                    >
                        {b.label}
                        {b.hint && <small>{b.hint}</small>}
                    </button>
                ))}
            </div>
        );
        switch (pos.phase) {
            case 'swap2_place3':
            case 'rif_place3': {
                const c = k % 2 === 0 ? '黑' : '白';
                if (!myAction) return wait(`${who}正在擺開局（第 ${k + 1} 子）`);
                const where = pos.phase === 'rif_place3' ? ['黑 1 一定下在天元', '白 2 要下在天元周圍一格內', '黑 3 要下在天元周圍兩格內'][k] : '位置不限';
                return { main: `請擺第 ${k + 1} 子（${c}）`, sub: `你是開局方：依序擺黑、白、黑三子，${where}`, counter, hints };
            }
            case 'swap2_choose':
                if (!myAction) return wait(`等${who}選擇執黑、執白或再擺兩子`);
                return {
                    main: '請選擇',
                    sub: '執白就由你下第 4 手；執黑由對方下第 4 手；或再擺白、黑兩子，交給對方選色',
                    counter,
                    hints,
                    extra: choice([
                        { label: '執白', pick: 'white', hint: '下第 4 手' },
                        { label: '執黑', pick: 'black' },
                        { label: '再擺兩子', pick: 'place2' },
                    ]),
                };
            case 'swap2_place2':
                if (!myAction) return wait(`${who}再擺兩子（第 ${k + 1} 子）`);
                return { main: `請擺第 ${k + 1} 子（${k === 3 ? '白' : '黑'}）`, sub: '擺完白、黑兩子後，由對方選擇顏色', counter, hints };
            case 'swap2_pick':
            case 'rif_swap':
                if (!myAction) return wait(`等${who}選擇顏色`);
                return {
                    main: '請選擇顏色',
                    sub: pos.phase === 'rif_swap' ? '選完後由白方下第 4 手' : '選完後由白方下第 6 手',
                    counter,
                    hints,
                    extra: choice([
                        { label: '執黑', pick: 'black' },
                        { label: '執白', pick: 'white' },
                    ]),
                };
            case 'rif_offer':
                if (!myAction) return wait(`等黑方提出兩個第 5 手的打點`);
                return {
                    main: '請提出兩個打點',
                    sub: '點兩個空點當第 5 手的候選，白方會選其中一個；再點一次可以取消',
                    counter,
                    hints,
                    extra: (
                        <div className="gm-choices">
                            <button
                                className="mj-btn mj-btn-hu gm-choice"
                                disabled={ctx.busy || myPicks.length !== 2 || !!pickProblem}
                                onClick={() => ctx.run(ctx.actions.act((s, side, now) => offerFifth(s, side, myPicks[0], myPicks[1], now)))}
                            >
                                提出打點（{myPicks.length}／2）
                            </button>
                            {pickProblem && <div className="gm-problem">{pickProblem}</div>}
                        </div>
                    ),
                };
            case 'rif_select':
                if (!myAction) return wait('等白方從兩個打點中選一個');
                return { main: '請選一個打點當黑 5', sub: '點棋盤上標「5」的其中一點；選完由你下第 6 手', counter, hints };
            default:
                break;
        }
        if (spectating) return wait(`${sideName(state.turn)}落子`);
        if (!ctx.myTurn) return { main: isBotId(state.seats[state.turn]?.id) ? '電腦思考中' : '等對方落子', sub: lastWasPass ? '你放棄了一手' : undefined, counter, hints };
        const c = myColor ? COLOR_WORD[myColor] : '';
        let sub: string | undefined;
        let warn = false;
        if (lastWasPass) sub = '對方放棄了一手';
        if (pos.rule === 'renju' && myColor === BLACK) {
            if (pos.hints) sub = forbidden && forbidden.size ? `✕ 是禁手點（${forbidden.size} 個），不能下` : sub ?? '黑方有禁手：長連、四四、三三';
            else {
                sub = '注意：下到禁手（長連、四四、三三）直接判負';
                warn = true;
            }
        }
        if (confirm) hints.push('點一下預覽，再點同一處落子');
        return { main: `輪到你下（${c}）`, sub, warn, counter, hints };
    };

    const onPick = (ctx: ShellContext<GmState>) => (p: number) => {
        if (mode === 'offer') {
            setPicks(cur => {
                const list = cur.board === pos.board ? cur.points : [];
                const next = list.includes(p) ? list.filter(x => x !== p) : list.length >= 2 ? [list[1], p] : [...list, p];
                return { points: next, board: pos.board };
            });
            playBoardSound('select');
            return;
        }
        if (mode === 'select') {
            ctx.run(ctx.actions.act((s, side, now) => selectFifth(s, side, p, now)));
            return;
        }
        ctx.run(ctx.actions.move((s, side, now) => playGomoku(s, side, p, now)));
    };

    const seatToken = (side: number) => {
        const c = colorOfSeat(pos, side);
        return <div className={`gm-token ${c === BLACK ? 'gm-b' : c === WHITE ? 'gm-w' : 'gm-half'}`} />;
    };

    return (
        <BoardGameShell
            {...props}
            module={gomokuModule}
            title="五子棋"
            peek={cat}
            catMode="hint"
            catNote={catNote}
            rules={GOMOKU_RULES}
            sideName={sideName}
            bottomSide={spectating ? 0 : mySide}
            seat={side => {
                const c = colorOfSeat(pos, side);
                return {
                    label: c ? `執${COLOR_WORD[c]}` : side === 0 ? '開局方' : '應對方',
                    token: seatToken(side),
                    alert: null,
                };
            }}
            status={status}
            moves={moves}
            moveColors={['#151515', '#f3efe6']}
            endText={endText}
            onEvent={onEvent}
            canDraw={pos.phase === 'play'}
            renderBoard={ctx => (
                <div className="absolute" style={{ left: 0, top: 60 }}>
                    <GomokuBoard
                        n={pos.n}
                        board={pos.board}
                        numbers={numbers}
                        last={last}
                        showNumbers={numbersOn}
                        mode={ctx.busy ? 'none' : mode}
                        color={mode === 'select' ? BLACK : placing}
                        confirm={confirm}
                        forbidden={forbidden}
                        zone={myAction ? zone : null}
                        hint={hint.move}
                        offers={offersShown}
                        winLine={pos.line}
                        foul={foul}
                        problem={p => placementProblem(state, p)}
                        onPick={onPick(ctx)}
                        onIllegal={ctx.flash}
                    />
                </div>
            )}
            renderExtraActions={ctx =>
                pos.rule === 'renju' && ctx.myTurn && pos.phase === 'play' && canPass(state) ? (
                    <button
                        className={`mj-btn ${passArmed ? 'mj-btn-hu' : 'mj-btn-pass'} h-11 px-4 text-[15px] whitespace-nowrap`}
                        disabled={ctx.busy}
                        onClick={() => {
                            if (!passArmed) {
                                setPassArmed(true);
                                return;
                            }
                            setPassArmed(false);
                            ctx.run(ctx.actions.move((s, side, now) => passGomoku(s, side, now)));
                        }}
                    >
                        {passArmed ? '確定放棄？' : '放棄一手'}
                    </button>
                ) : null
            }
            extraControls={
                <>
                    <button
                        className={`mj-icon-btn ${numbersOn ? 'is-on' : ''}`}
                        aria-pressed={numbersOn}
                        onClick={() => { setNumbersOn(v => { remember('gm-numbers', !v); return !v; }); }}
                        title="在棋子上顯示手順"
                    >
                        <Hash size={18} />手順
                    </button>
                    {!spectating && (
                        <button
                            className={`mj-icon-btn ${confirm ? 'is-on' : ''}`}
                            aria-pressed={confirm}
                            onClick={() => { setConfirm(v => { remember('gm-confirm', !v); return !v; }); }}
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

/** 五子棋自己的結束原因：連五、長連、禁手、棋盤下滿、雙方放棄 */
function endText(end: GameEnd): string {
    return end.detail ?? END_TEXT[end.reason] ?? '';
}
