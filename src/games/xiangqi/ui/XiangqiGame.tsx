import { useCallback, useMemo, useState } from 'react';
import { FlipVertical2 } from 'lucide-react';
import { isBotId, type BoardEvent, type GameEnd } from '../../common/types';
import { playBoardSound } from '../../common/boardSound';
import { BoardGameShell, type BoardGameProps, type ShellContext, type StatusView } from '../../common/ui/BoardGameShell';
import { seatInfo } from '../../common/ui/seat';
import { speak } from '../../../utils/gameAudio';
import { BLACK, RED, parseFen, pieceCode, KING } from '../board';
import { notate, spokenNotation } from '../notation';
import { thinkXiangqi } from '../aiClient';
import { useCatPeek } from '../../../components/Common/catPeek';
import { CAT_STUCK, useCatHint } from '../../common/ui/useCatHint';
import { xiangqiModule } from '../module';
import { END_TEXT, NO_CAPTURE_LIMIT, capturedPieces, playXiangqi, quietCount, sortPieces, xqContext, type XqState } from '../game';
import { bannedMoves, bannedReason, repetitionNotice } from '../repetition';
import { XiangqiBoard, PieceFace } from './XiangqiBoard';
import { XIANGQI_RULES } from './XiangqiRules';
import './xiangqi.css';

const SIDE_NAME = ['紅方', '黑方'];
const sideName = (side: number) => SIDE_NAME[side] ?? '';

export function XiangqiGame(props: BoardGameProps<XqState>) {
    const { state, room, userId } = props;
    const { mySide, spectating, playing, myTurn } = seatInfo(state, room, userId);
    const cat = useCatPeek(userId);

    const [spectatorFlip, setSpectatorFlip] = useState(false);
    const flipped = spectating ? spectatorFlip : mySide === BLACK;

    const position = useMemo(() => parseFen(state.pos.fen), [state.pos.fen]);
    const lost = useMemo(() => capturedPieces(state), [state]);
    const moves = useMemo(() => state.history.map(m => m.n), [state.history]);
    const quiet = quietCount(state);
    // 循環規則：輪到的一方不准走的著法、畫面上的循環提醒（都從棋譜重算）
    const { banned, notice } = useMemo(() => {
        const ctx = xqContext(state);
        const map = new Map<number, string>();
        if (state.status === 'playing') for (const [key, status] of bannedMoves(ctx)) map.set(key, bannedReason(status));
        return { banned: map, notice: repetitionNotice(ctx) };
    }, [state]);
    const inCheck = !!state.history[state.history.length - 1]?.c;
    // 貓哥提示：電腦用最高棋力替我想一步
    const hint = useCatHint(cat.on && myTurn, `${props.gameId}:${state.history.length}:${state.pos.fen}`,
        () => thinkXiangqi(state.pos.start, state.history.map(m => [m.f, m.t] as [number, number]), 3));
    const catNote = !cat.on || !myTurn ? null : hint.move ? `貓哥建議：${notate(position, hint.move)}` : hint.thinking ? '貓哥思考中…' : CAT_STUCK;

    // 走棋：喊將軍、絕殺，語音報棋
    const onEvent = useCallback((e: BoardEvent, ctx: ShellContext<XqState>, last: boolean) => {
        if (e.type !== 'move') return false;
        playBoardSound(e.capture ? 'capture' : 'move');
        if (e.call === '絕殺' || e.call === '困斃') ctx.shout(e.call, 'gold');
        else if (e.check) {
            setTimeout(() => playBoardSound('check'), 120);
            ctx.shout('將軍', 'pink');
        }
        const lastMove = state.history[state.history.length - 1];
        if (last && lastMove) speak(spokenNotation(lastMove.n) + (e.check && !e.call ? '，將軍' : e.call ? `，${e.call}` : ''));
        return true;
    }, [state.history]);

    const status = (ctx: ShellContext<XqState>): StatusView => {
        const hints: string[] = [];
        if (playing && quiet >= NO_CAPTURE_LIMIT - 10) hints.push(`再 ${NO_CAPTURE_LIMIT - quiet} 著沒有吃子就判和（自然限著）`);
        if (playing && notice) hints.push(notice);
        const counter = `第 ${Math.floor(state.ply / 2) + 1} 回合・無吃子 ${quiet}／${NO_CAPTURE_LIMIT}`;
        const end = state.end;
        if (!playing) {
            const main = !end || end.winner === null ? '和棋' : spectating ? `${sideName(end.winner)}勝` : end.winner === mySide ? '你贏了' : '你輸了';
            return { main, counter };
        }
        if (spectating) return { main: `${sideName(state.turn)}走棋`, counter, hints };
        if (ctx.myTurn) return { main: '輪到你走棋', sub: inCheck ? '你被將軍了，必須解將' : undefined, warn: inCheck, counter, hints };
        return { main: isBotId(state.seats[state.turn]?.id) ? '電腦思考中' : '等對方走棋', counter, hints };
    };

    return (
        <BoardGameShell
            {...props}
            module={xiangqiModule}
            title="象棋"
            peek={cat}
            catMode="hint"
            catNote={catNote}
            rules={XIANGQI_RULES}
            sideName={sideName}
            bottomSide={flipped ? BLACK : RED}
            seat={side => ({
                label: `${sideName(side)}${side === RED ? '・先走' : ''}`,
                token: <div className="xq-mini"><PieceFace code={pieceCode(side, KING)} size={50} /></div>,
                captured: lost[1 - side].length ? (
                    <>{sortPieces(lost[1 - side]).map((c, i) => <div key={i} className="xq-mini"><PieceFace code={c} size={26} /></div>)}</>
                ) : (
                    <span className="bg-capture-empty">還沒吃子</span>
                ),
                alert: playing && state.turn === side && inCheck ? '將軍' : null,
            })}
            status={status}
            moves={moves}
            moveColors={['#d8392b', '#2a2622']}
            endText={endText}
            onEvent={onEvent}
            renderBoard={ctx => (
                <div className="absolute" style={{ left: 0, top: 10 }}>
                    <XiangqiBoard
                        position={position}
                        start={state.pos.start}
                        history={state.history}
                        flipped={flipped}
                        movable={ctx.myTurn && !ctx.busy ? mySide : -1}
                        banned={ctx.myTurn ? banned : undefined}
                        hint={hint.move}
                        onMove={(from, to) => ctx.run(ctx.actions.move((s, side, t) => playXiangqi(s, side, from, to, t)))}
                        onIllegal={ctx.flash}
                    />
                </div>
            )}
            extraControls={spectating ? (
                <button className={`mj-icon-btn ${spectatorFlip ? 'is-on' : ''}`} onClick={() => setSpectatorFlip(f => !f)} title="翻轉棋盤">
                    <FlipVertical2 size={18} />翻轉
                </button>
            ) : undefined}
        />
    );
}

/** 象棋自己的結束原因：絕殺、困斃、長將長捉不變、循環、自然限著、雙方無進攻子力 */
function endText(end: GameEnd, s: XqState): string {
    const loser = end.winner === null ? null : 1 - end.winner;
    const loserName = loser === null ? '' : `${sideName(loser)}（${s.seats[loser]?.name ?? ''}）`;
    switch (end.reason) {
        case 'checkmate':
            return `絕殺！${sideName(end.winner ?? 0)}將死對方`;
        case 'stalemate':
            return `困斃：${loserName}無棋可走`;
        default:
            return end.detail ?? END_TEXT[end.reason] ?? '';
    }
}
