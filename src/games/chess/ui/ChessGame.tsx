import { useCallback, useMemo, useState } from 'react';
import { FlipVertical2, Languages } from 'lucide-react';
import { isBotId, type BoardEvent, type GameEnd } from '../../common/types';
import { playBoardSound } from '../../common/boardSound';
import { BoardGameShell, type BoardGameProps, type ShellContext, type StatusView } from '../../common/ui/BoardGameShell';
import { seatInfo } from '../../common/ui/seat';
import { speak } from '../../../utils/gameAudio';
import { BLACK, FIFTY_MOVE_PLIES, WHITE, inCheck, repetitionCount, toMove } from '../board';
import { formatSan, spokenMove, toSan, type NotationStyle } from '../notation';
import { thinkChess } from '../aiClient';
import { useCatPeek } from '../../../components/Common/catPeek';
import { CAT_STUCK, useCatHint } from '../../common/ui/useCatHint';
import { chessModule } from '../module';
import { END_TEXT, capturedPieces, chessPositions, materialBalance, playChess, sortPieces, type ChessState } from '../game';
import { ChessBoard } from './ChessBoard';
import { ChessPiece, ChessPieceDefs } from './ChessPieces';
import { kindOf } from './pieceKind';
import { CHESS_RULES } from './ChessRules';
import './chess.css';

const SIDE_NAME = ['白方', '黑方'];
const sideName = (side: number) => SIDE_NAME[side] ?? '';

const STYLE_KEY = 'chess:notation';
const STYLES: NotationStyle[] = ['figurine', 'chinese', 'san'];
const STYLE_LABEL: Record<NotationStyle, string> = { figurine: '圖形', chinese: '中文', san: '英文' };

function loadStyle(): NotationStyle {
    try {
        const v = localStorage.getItem(STYLE_KEY) as NotationStyle | null;
        return v && STYLES.includes(v) ? v : 'figurine';
    } catch {
        return 'figurine';
    }
}

export function ChessGame(props: BoardGameProps<ChessState>) {
    const { state, room, userId } = props;
    const { mySide, spectating, playing, myTurn } = seatInfo(state, room, userId);
    const cat = useCatPeek(userId);

    const [spectatorFlip, setSpectatorFlip] = useState(false);
    const flipped = spectating ? spectatorFlip : mySide === BLACK;
    const [style, setStyle] = useState<NotationStyle>(loadStyle);
    const nextStyle = () => {
        const next = STYLES[(STYLES.indexOf(style) + 1) % STYLES.length];
        setStyle(next);
        try {
            localStorage.setItem(STYLE_KEY, next);
        } catch {
            // 無痕模式存不了也沒關係
        }
    };

    // 每一步之後的局面（三次重複、語音報棋都要用）
    const positions = useMemo(() => chessPositions(state), [state]);
    const position = positions[positions.length - 1];
    const startSide = positions[0].side;
    const check = useMemo(() => inCheck(position), [position]);
    const reps = useMemo(() => repetitionCount(positions), [positions]);
    const lost = useMemo(() => capturedPieces(state), [state]);
    const balance = useMemo(() => materialBalance(position), [position]);
    const moves = useMemo(() => state.history.map((m, i) => formatSan(m.s, (startSide + i) % 2, style)), [state.history, startSide, style]);
    // 貓哥提示：電腦用最高棋力替我想一步
    const hint = useCatHint(cat.on && myTurn, `${props.gameId}:${state.history.length}:${state.history[state.history.length - 1]?.s ?? ''}`,
        () => thinkChess(state.pos.start, state.history, 3));
    const catNote = !cat.on || !myTurn ? null : hint.move ? `貓哥建議：${formatSan(toSan(position, hint.move), position.side, style)}` : hint.thinking ? '貓哥思考中…' : CAT_STUCK;

    // 走棋：音效、喊將軍與將死、語音報棋
    const onEvent = useCallback((e: BoardEvent, ctx: ShellContext<ChessState>, last: boolean) => {
        if (e.type !== 'move') return false;
        playBoardSound(e.capture ? 'capture' : 'move');
        if (e.call === '將死') ctx.shout('將死', 'gold');
        else if (e.check) {
            setTimeout(() => playBoardSound('check'), 120);
            ctx.shout('將軍', 'pink');
        }
        const n = state.history.length;
        if (last && n > 0 && positions.length > n) speak(spokenMove(positions[n - 1], toMove(state.history[n - 1])));
        return true;
    }, [state.history, positions]);

    const status = (ctx: ShellContext<ChessState>): StatusView => {
        const hints: string[] = [];
        if (playing && position.halfmove >= FIFTY_MOVE_PLIES - 20) {
            hints.push(`再 ${FIFTY_MOVE_PLIES - position.halfmove} 個半步沒有動兵、也沒有吃子，就依五十步規則和棋`);
        }
        if (playing && reps === 2) hints.push('這個局面已經出現 2 次，再出現一次就和棋');
        const counter = `第 ${position.fullmove} 回合`;
        const end = state.end;
        if (!playing) {
            const main = !end || end.winner === null ? '和棋' : spectating ? `${sideName(end.winner)}勝` : end.winner === mySide ? '你贏了' : '你輸了';
            return { main, counter };
        }
        if (spectating) return { main: `${sideName(state.turn)}走棋`, sub: check ? `${sideName(state.turn)}被將軍` : undefined, warn: check, counter, hints };
        if (ctx.myTurn) return { main: '輪到你走棋', sub: check ? '你被將軍了，必須應將' : undefined, warn: check, counter, hints };
        return { main: isBotId(state.seats[state.turn]?.id) ? '電腦思考中' : '等對方走棋', counter, hints };
    };

    return (
        <>
            <ChessPieceDefs />
            <BoardGameShell
                {...props}
                module={chessModule}
                title="西洋棋"
                peek={cat}
                catMode="hint"
                catNote={catNote}
                rules={CHESS_RULES}
                sideName={sideName}
                bottomSide={flipped ? BLACK : WHITE}
                seat={side => {
                    // 這一方吃到的棋子（對方失去的），子力領先時加上「+幾」
                    const took = sortPieces(lost[1 - side]);
                    const ahead = side === WHITE ? balance : -balance;
                    return {
                        label: `${sideName(side)}${side === WHITE ? '・先走' : ''}`,
                        token: (
                            <div className={`cb-mini ${side === BLACK ? 'is-dark' : ''}`}>
                                <ChessPiece kind="k" color={side} size={50} />
                            </div>
                        ),
                        captured: took.length || ahead > 0 ? (
                            <>
                                {took.map((c, i) => (
                                    <span key={i} className={`cb-mini ${side === WHITE ? 'is-dark' : ''}`} style={{ marginRight: -7 }}>
                                        <ChessPiece kind={kindOf(c)} color={1 - side} size={24} />
                                    </span>
                                ))}
                                {ahead > 0 && <span className="ml-2 text-[13px] font-black text-[#e9c46a]">+{ahead}</span>}
                            </>
                        ) : (
                            <span className="bg-capture-empty">還沒吃子</span>
                        ),
                        alert: playing && state.turn === side && check ? '將軍' : null,
                    };
                }}
                status={status}
                moves={moves}
                moveColors={['#f4ecdc', '#1b1714']}
                endText={endText}
                onEvent={onEvent}
                renderBoard={ctx => (
                    <div className="absolute" style={{ left: 0, top: 60 }}>
                        <ChessBoard
                            position={position}
                            start={state.pos.start}
                            history={state.history}
                            flipped={flipped}
                            movable={ctx.myTurn && !ctx.busy ? mySide : -1}
                            hint={hint.move}
                            onMove={m => ctx.run(ctx.actions.move((s, side, t) => playChess(s, side, m, t)))}
                            onIllegal={ctx.flash}
                        />
                    </div>
                )}
                extraControls={
                    <>
                        <button className="mj-icon-btn" onClick={nextStyle} title="切換棋譜寫法：圖形、中文、英文">
                            <Languages size={18} />
                            記譜：{STYLE_LABEL[style]}
                        </button>
                        {spectating && (
                            <button className={`mj-icon-btn ${spectatorFlip ? 'is-on' : ''}`} onClick={() => setSpectatorFlip(f => !f)} title="翻轉棋盤">
                                <FlipVertical2 size={18} />
                                翻轉
                            </button>
                        )}
                    </>
                }
            />
        </>
    );
}

/** 西洋棋自己的結束原因：將死、逼和、子力不足、三次重複、五十步（認輸、超時、斷線、同意和棋由外框處理） */
function endText(end: GameEnd): string {
    return end.detail ?? END_TEXT[end.reason] ?? '';
}
