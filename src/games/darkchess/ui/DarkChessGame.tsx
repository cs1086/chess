import { useCallback, useMemo, useState } from 'react';
import { isBotId, type BoardEvent, type GameEnd } from '../../common/types';
import { playBoardSound } from '../../common/boardSound';
import { BoardGameShell, type BoardGameProps, type ShellContext, type StatusView } from '../../common/ui/BoardGameShell';
import { seatInfo } from '../../common/ui/seat';
import { useCatPeek } from '../../../components/Common/catPeek';
import { speak } from '../../../utils/gameAudio';
import { BLACK, COLOR_NAME, PIECE_TYPES, RED, hiddenCounts, pieceCode, rankOf } from '../board';
import { darkChessModule } from '../module';
import {
    END_TEXT, QUIET_LIMIT, capturedPieces, moveText, playDarkChess, quietCount, repeatCount, seatColor, sideLabel, spokenMove, type DcState
} from '../game';
import { DarkChessBoard, DcBack, DcFace } from './DarkChessBoard';
import { DARK_CHESS_RULES } from './DarkChessRules';
import { BOARD_H, BOARD_W } from './geometry';
import './darkchess.css';

const COLOR_DOT = ['#d8392b', '#2a2622'];
/** 被吃掉的棋子：大的排前面 */
const byRank = (a: string, b: string) => rankOf(b) - rankOf(a);

export function DarkChessGame(props: BoardGameProps<DcState>) {
    const { state, room, userId } = props;
    const { mySide, spectating, playing } = seatInfo(state, room, userId);
    const peek = useCatPeek(userId);
    const myColor = seatColor(state, mySide);
    const decided = state.pos.red >= 0;
    const sideName = useCallback((side: number) => sideLabel(state, side), [state]);

    const lost = useMemo(() => capturedPieces(state.history), [state.history]);
    const hidden = useMemo(() => hiddenCounts(state.pos.board, lost[0].join('') + lost[1].join('')), [state.pos.board, lost]);
    const moves = useMemo(() => state.history.map(moveText), [state.history]);
    const quiet = quietCount(state.history);
    const repeats = playing ? repeatCount(state) : 0;

    // 翻棋、走棋、吃子的音效，決定顏色時喊出來，語音報出翻到的棋子和吃子
    const onEvent = useCallback((e: BoardEvent, ctx: ShellContext<DcState>, last: boolean) => {
        if (e.type !== 'move') return false;
        playBoardSound(e.flip ? 'flip' : e.capture ? 'capture' : 'move');
        if (e.call) {
            const mine = seatColor(state, ctx.mySide);
            const text = ctx.spectating || mine < 0 ? e.call : `你執${COLOR_NAME[mine]}`;
            setTimeout(() => ctx.shout(text, text.includes('紅') ? 'pink' : 'gray'), 380);
        }
        const lastMove = state.history[state.history.length - 1];
        if (last && lastMove) {
            const words = spokenMove(lastMove);
            if (words) speak(words);
        }
        return true;
    }, [state]);

    const status = (ctx: ShellContext<DcState>): StatusView => {
        const hints: string[] = [];
        if (playing && quiet >= QUIET_LIMIT - 10) hints.push(`再 ${QUIET_LIMIT - quiet} 步沒有翻棋或吃子就判和`);
        if (playing && repeats === 2) hints.push('同一局面已經出現兩次，再出現一次就判和');
        const counter = `第 ${Math.floor(state.ply / 2) + 1} 回合・無翻子吃子 ${quiet}／${QUIET_LIMIT}`;
        const end = state.end;
        if (!playing) {
            const main = !end || end.winner === null ? '和棋' : spectating ? `${sideName(end.winner)}勝` : end.winner === mySide ? '你贏了' : '你輸了';
            return { main, counter };
        }
        if (spectating) return { main: `${sideName(state.turn)}${decided ? '走棋' : '翻棋'}`, counter, hints };
        if (ctx.myTurn) {
            if (!decided) return { main: '輪到你翻棋', sub: '第一顆翻到的顏色就是你的棋色', counter, hints };
            return { main: '輪到你', sub: `你執${COLOR_NAME[myColor]}：翻一顆暗子，或走自己的棋子`, counter, hints };
        }
        return { main: isBotId(state.seats[state.turn]?.id) ? '電腦思考中' : decided ? '等對方走棋' : '等對方翻第一顆棋', counter, hints };
    };

    const seatColorOf = (side: number) => seatColor(state, side);
    const left = (600 - BOARD_W) / 2;
    const top = (720 - BOARD_H) / 2;

    return (
        <BoardGameShell
            {...props}
            module={darkChessModule}
            title="暗棋"
            peek={peek}
            rules={DARK_CHESS_RULES}
            sideName={sideName}
            bottomSide={spectating ? 0 : mySide}
            seat={side => {
                const color = seatColorOf(side);
                const took = color < 0 ? [] : [...lost[1 - color]].sort(byRank);
                return {
                    label: color < 0 ? (side === 0 ? '先手・翻第一顆' : '後手') : `${COLOR_NAME[color]}方${side === 0 ? '・先手' : ''}`,
                    token: color < 0 ? <div className="dc-mini"><DcBack size={50} /></div> : <div className="dc-mini"><DcFace code={pieceCode(color, 'K')} size={50} /></div>,
                    captured: took.length ? (
                        <>{took.map((c, i) => <div key={i} className="dc-mini"><DcFace code={c} size={26} /></div>)}</>
                    ) : (
                        <span className="bg-capture-empty">還沒吃子</span>
                    ),
                };
            }}
            status={status}
            moves={moves}
            moveColors={decided ? [COLOR_DOT[seatColorOf(0)], COLOR_DOT[seatColorOf(1)]] : ['#b08a4a', '#b08a4a']}
            endText={endText}
            onEvent={onEvent}
            renderBoard={ctx => (
                <>
                    <HiddenTracker color={RED} counts={hidden} x={9} />
                    <div className="absolute" style={{ left, top }}>
                        <DarkChessBoard
                            board={state.pos.board}
                            history={state.history}
                            myColor={myColor}
                            live={ctx.myTurn && !ctx.busy}
                            onAct={(from, to) => ctx.run(ctx.actions.move((s, side, t) => playDarkChess(s, side, from, to, t)))}
                            onIllegal={ctx.flash}
                            peek={peek.on ? state.pos.deal : undefined}
                        />
                    </div>
                    <HiddenTracker color={BLACK} counts={hidden} x={600 - 9 - 104} />
                </>
            )}
        />
    );
}

/** 某一色還蓋著的棋子，每一種各剩幾顆 */
function HiddenTracker({ color, counts, x }: { color: number; counts: Record<string, number>; x: number }) {
    // 剛進畫面時的數量：之後有變動的那一列閃一下
    const [initial] = useState(counts);
    const rows = PIECE_TYPES.map(t => pieceCode(color, t));
    const total = rows.reduce((n, c) => n + Math.max(0, counts[c] ?? 0), 0);
    return (
        <div className="dc-tracker" data-zone={color === RED ? 'tracker-red' : 'tracker-black'} style={{ left: x }}>
            <div className="dc-tracker-title" style={{ color: color === RED ? '#ff9b8a' : '#e9dcc0' }}>{COLOR_NAME[color]}方暗子</div>
            <div className="dc-tracker-total">還蓋著 {total} 顆</div>
            {rows.map(c => {
                const n = Math.max(0, counts[c] ?? 0);
                return (
                    <div key={`${c}${n}`} className={`dc-tracker-row ${n === 0 ? 'is-out' : ''} ${n !== initial[c] ? 'is-changed' : ''}`} data-piece={c} data-count={n}>
                        <div className="dc-mini"><DcFace code={c} size={30} /></div>
                        <span className="dc-tracker-count"><small>×</small>{n}</span>
                    </div>
                );
            })}
        </div>
    );
}

/** 暗棋自己的結束原因：吃光、無棋可走、循環、連續沒有翻子吃子 */
function endText(end: GameEnd): string {
    return end.detail ?? END_TEXT[end.reason] ?? '';
}
