import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { KING, RED, colorOf, legalMovesFrom, parseFen, typeOf, whyIllegal, type Position } from '../board';
import { pieceName } from '../notation';
import type { XqMove } from '../game';
import { playBoardSound } from '../../common/boardSound';
import { BoardSvg } from './BoardSvg';
import { BOARD_H, BOARD_W, squareFromPoint, squareXY } from './geometry';
import { CatHintMark } from '../../common/ui/CatHintMark';

interface XiangqiBoardProps {
    position: Position;
    start: string;
    history: XqMove[];
    flipped: boolean;
    /** 可以走棋的一方（輪到自己時）；不能走是 -1 */
    movable: number;
    onMove: (from: number, to: number) => void;
    onIllegal: (reason: string) => void;
    /** 循環規則不准走的著法：from*90+to → 說明 */
    banned?: Map<number, string>;
    /** 貓哥提示的一步 */
    hint?: { from: number; to: number } | null;
}

/** 依棋譜追蹤每顆棋子（用開局時的格子當編號），走棋時同一顆棋子才會滑過去 */
function pieceIds(start: string, history: XqMove[]): Int16Array {
    const p = parseFen(start);
    const at = new Int16Array(90).fill(-1);
    for (let sq = 0; sq < 90; sq++) if (p.board[sq]) at[sq] = sq;
    for (const m of history) {
        at[m.t] = at[m.f];
        at[m.f] = -1;
    }
    return at;
}

interface Drag {
    from: number;
    pointerId: number;
    x0: number;
    y0: number;
    x: number;
    y: number;
    moved: boolean;
    /** 按下時這顆棋子剛被選起來（放開時不要取消選取） */
    fresh: boolean;
}

/** 棋子：木頭圓棋，紅黑兩色楷書 */
export const PieceFace = React.memo(function PieceFace({ code, size = 56 }: { code: number; size?: number }) {
    return (
        <div className={`xq-disc ${colorOf(code) === RED ? 'xq-red' : 'xq-black'}`} style={size === 56 ? undefined : { width: size, height: size, fontSize: size * 0.55 }}>
            <span>{pieceName(code)}</span>
        </div>
    );
});

export function XiangqiBoard({ position, start, history, flipped, movable, onMove, onIllegal, banned, hint }: XiangqiBoardProps) {
    const layer = useRef<HTMLDivElement>(null);
    const fen = useMemo(() => position.board.join(','), [position]);
    // 選取跟著盤面：盤面一變（對手走了、悔棋）選取自動失效
    const [sel, setSel] = useState<{ sq: number; fen: string } | null>(null);
    const selected = sel && sel.fen === fen && movable >= 0 ? sel.sq : null;
    const [drag, setDrag] = useState<Drag | null>(null);
    const dragRef = useRef<Drag | null>(null);
    const [shake, setShake] = useState<{ sq: number; n: number } | null>(null);
    const [firstLength] = useState(history.length);

    // Esc 取消選取（對話框開著時，對話框會先攔下按鍵）
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setSel(null);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    const ids = useMemo(() => pieceIds(start, history), [start, history]);
    const targets = useMemo(() => (selected === null ? [] : legalMovesFrom(position, selected).map(m => m.to)), [position, selected]);
    const last = history.length ? history[history.length - 1] : null;
    const inCheckKing = useMemo(() => {
        const side = position.side;
        for (let sq = 0; sq < 90; sq++) {
            const c = position.board[sq];
            if (c && typeOf(c) === KING && colorOf(c) === side) return sq;
        }
        return -1;
    }, [position]);
    const checked = !!last?.c;

    const pointFrom = (e: React.PointerEvent) => {
        const r = layer.current!.getBoundingClientRect();
        return { x: ((e.clientX - r.left) * BOARD_W) / r.width, y: ((e.clientY - r.top) * BOARD_H) / r.height };
    };
    const isMine = useCallback((sq: number | null) => sq !== null && movable >= 0 && position.board[sq] !== 0 && colorOf(position.board[sq]) === movable, [movable, position]);

    const tryMove = (from: number, to: number) => {
        if (from === to) return false;
        const rule = banned?.get(from * 90 + to);
        if (rule) {
            onIllegal(rule);
            playBoardSound('illegal');
            setShake(s => ({ sq: from, n: (s?.n ?? 0) + 1 }));
            return true; // 留著選取，讓玩家改走別的
        }
        if (legalMovesFrom(position, from).some(m => m.to === to)) {
            onMove(from, to);
            setSel(null);
            return true;
        }
        const reason = whyIllegal(position, { from, to });
        if (reason && reason !== '這顆棋子不能這樣走') {
            onIllegal(reason);
            playBoardSound('illegal');
            setShake(s => ({ sq: from, n: (s?.n ?? 0) + 1 }));
        }
        return false;
    };

    const onPointerDown = (e: React.PointerEvent) => {
        if (movable < 0 || e.button > 0) return;
        const p = pointFrom(e);
        const sq = squareFromPoint(p.x, p.y, flipped);
        if (!isMine(sq) || sq === null) return;
        const fresh = selected !== sq;
        if (fresh) {
            setSel({ sq, fen });
            playBoardSound('select');
        }
        const d: Drag = { from: sq, pointerId: e.pointerId, x0: p.x, y0: p.y, x: p.x, y: p.y, moved: false, fresh };
        dragRef.current = d;
        setDrag(d);
        try {
            layer.current?.setPointerCapture(e.pointerId);
        } catch {
            // 有些觸控裝置拿不到 capture：拖曳時手指移出棋盤就當作放開
        }
    };

    const onPointerMove = (e: React.PointerEvent) => {
        const d = dragRef.current;
        if (!d || d.pointerId !== e.pointerId) return;
        const p = pointFrom(e);
        const moved = d.moved || Math.hypot(p.x - d.x0, p.y - d.y0) > 7;
        const next = { ...d, x: p.x, y: p.y, moved };
        dragRef.current = next;
        if (moved) setDrag(next);
    };

    const onPointerUp = (e: React.PointerEvent) => {
        const d = dragRef.current;
        const p = pointFrom(e);
        const sq = squareFromPoint(p.x, p.y, flipped);
        if (d && d.pointerId === e.pointerId) {
            dragRef.current = null;
            setDrag(null);
            if (d.moved) {
                if (sq !== null && sq !== d.from) tryMove(d.from, sq);
                return;
            }
            // 點一下同一顆已選取的棋子：取消選取
            if (!d.fresh) setSel(null);
            return;
        }
        if (movable < 0 || e.button > 0) return;
        if (selected !== null) {
            if (sq === null) setSel(null);
            else if (!tryMove(selected, sq) && !isMine(sq)) setSel(null);
        }
    };

    const onPointerCancel = () => {
        dragRef.current = null;
        setDrag(null);
    };

    const pieces: React.ReactNode[] = [];
    for (let sq = 0; sq < 90; sq++) {
        const code = position.board[sq];
        if (!code) continue;
        const id = ids[sq] >= 0 ? ids[sq] : 1000 + sq;
        const dragging = drag && drag.moved && drag.from === sq;
        const [x, y] = dragging ? [drag.x, drag.y] : squareXY(sq, flipped);
        const cls = [
            'xq-piece',
            sq === selected ? 'is-selected' : '',
            dragging ? 'is-dragging' : '',
            last && last.t === sq ? 'is-last' : '',
            checked && sq === inCheckKing ? 'is-checked' : '',
            isMine(sq) ? 'is-mine' : '',
            shake && shake.sq === sq ? `is-shake-${shake.n % 2}` : '',
        ].join(' ');
        pieces.push(
            <div key={id} className={cls} style={{ transform: `translate(${x}px, ${y}px)` }} data-sq={sq}>
                <PieceFace code={code} />
            </div>
        );
    }

    const hoverSq = drag && drag.moved ? squareFromPoint(drag.x, drag.y, flipped) : null;
    return (
        <div className="xq-board" style={{ width: BOARD_W, height: BOARD_H }}>
            <BoardSvg flipped={flipped} />
            <div
                ref={layer}
                className={`xq-layer ${movable >= 0 ? 'is-live' : ''}`}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerCancel}
                onContextMenu={e => e.preventDefault()}
            >
                {last && <Mark sq={last.f} flipped={flipped} className="xq-from" />}
                {last && <Mark sq={last.t} flipped={flipped} className="xq-to" />}
                {pieces}
                {targets.map(t => (
                    <Mark
                        key={`m${t}`}
                        sq={t}
                        flipped={flipped}
                        className={banned?.has((selected ?? 0) * 90 + t) ? 'xq-banned' : position.board[t] ? 'xq-target' : 'xq-dot'}
                    />
                ))}
                {hoverSq !== null && targets.includes(hoverSq) && !banned?.has((drag?.from ?? 0) * 90 + hoverSq) && (
                    <Mark sq={hoverSq} flipped={flipped} className="xq-hover" />
                )}
                {last?.x && history.length > firstLength && <Mark key={`burst${history.length}`} sq={last.t} flipped={flipped} className="xq-burst" />}
            </div>
            {hint && <CatHintMark width={BOARD_W} height={BOARD_H} from={squareXY(hint.from, flipped)} to={squareXY(hint.to, flipped)} r={30} />}
        </div>
    );
}

function Mark({ sq, flipped, className }: { sq: number; flipped: boolean; className: string }) {
    const [x, y] = squareXY(sq, flipped);
    return <div className={`xq-mark ${className}`} style={{ transform: `translate(${x}px, ${y}px)` }} data-sq={sq} />;
}
