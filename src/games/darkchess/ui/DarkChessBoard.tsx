import React, { useEffect, useMemo, useRef, useState } from 'react';
import { HIDDEN, NEIGHBORS, RED, colOf, colorOf, isPiece, pieceName, pieceTargets, rowOf, typeOf, whyIllegal } from '../board';
import type { DcMove } from '../game';
import { playBoardSound } from '../../common/boardSound';
import { BOARD_H, BOARD_W, CELL, PAD, squareFromPoint, squareXY } from './geometry';
import { isTypingTarget, keyboardFocusedControl, releaseButtonFocus } from '../../common/ui/boardKeys';

interface DarkChessBoardProps {
    /** 盤面：'.' 空格、'?' 暗子、其他是翻開的棋子 */
    board: string;
    history: DcMove[];
    /** 我執的顏色；還沒決定（第一手）或觀戰是 -1 */
    myColor: number;
    /** 輪到我、可以動作 */
    live: boolean;
    /** 翻棋（from === to）或走棋 */
    onAct: (from: number, to: number) => void;
    onIllegal: (reason: string) => void;
    /** 貓哥透視：開局的暗子（暗子翻開前不會移動，所以 peek[格子] 就是那顆暗子） */
    peek?: string;
}

/** 棋子的正面：木頭圓棋，紅黑兩色楷書 */
export const DcFace = React.memo(function DcFace({ code, size }: { code: string; size?: number }) {
    return (
        <div className={`dc-face dc-front ${colorOf(code) === RED ? 'dc-red' : 'dc-black'}`} style={size ? { width: size, height: size, fontSize: size * 0.56 } : undefined}>
            <span>{pieceName(code)}</span>
        </div>
    );
});

/** 蓋著的棋子（背面） */
export function DcBack({ size }: { size?: number }) {
    return <div className="dc-face dc-back dc-back-flat" style={size ? { width: size, height: size } : undefined} />;
}

/** 依棋譜追蹤每顆棋子（開局時所在的格子當編號）：走棋時同一顆棋子才會滑過去、翻棋時才會原地翻面 */
function pieceIds(history: DcMove[]): Int16Array {
    const at = new Int16Array(32);
    for (let sq = 0; sq < 32; sq++) at[sq] = sq;
    for (const m of history) {
        if (m.f === m.t) continue;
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

export function DarkChessBoard({ board, history, myColor, live, onAct, onIllegal, peek }: DarkChessBoardProps) {
    const layer = useRef<HTMLDivElement>(null);
    // 選取跟著盤面：盤面一變（對手動了）選取自動失效
    const [sel, setSel] = useState<{ sq: number; board: string } | null>(null);
    const selected = sel && sel.board === board && live ? sel.sq : null;
    const [drag, setDrag] = useState<Drag | null>(null);
    const dragRef = useRef<Drag | null>(null);
    /** 按下暗子：放開時還在同一格才翻（避免拖曳時誤翻） */
    const pressRef = useRef<{ sq: number; pointerId: number } | null>(null);
    const [shake, setShake] = useState<{ sq: number; n: number } | null>(null);
    const [cursor, setCursor] = useState<{ sq: number; shown: boolean }>({ sq: 13, shown: false });
    const [firstLength] = useState(history.length);

    const ids = useMemo(() => pieceIds(history), [history]);
    const targets = useMemo(() => (selected === null ? [] : pieceTargets(board, selected)), [board, selected]);
    const last = history.length ? history[history.length - 1] : null;
    const fresh = history.length > firstLength;
    const lastIsFlip = !!last && last.f === last.t;
    const lastIsHop = !!last && !lastIsFlip && !!last.x && typeOf(last.p) === 'C' && !NEIGHBORS[last.f].includes(last.t);

    const isMine = (sq: number | null): sq is number => sq !== null && live && myColor >= 0 && isPiece(board[sq]) && colorOf(board[sq]) === myColor;

    const nope = (reason: string, sq: number | null) => {
        onIllegal(reason);
        playBoardSound('illegal');
        if (sq !== null) setShake(s => ({ sq, n: (s?.n ?? 0) + 1 }));
    };

    const flip = (sq: number) => {
        setSel(null);
        onAct(sq, sq);
    };

    const tryMove = (from: number, to: number) => {
        if (pieceTargets(board, from).includes(to)) {
            setSel(null);
            onAct(from, to);
            return true;
        }
        const reason = whyIllegal(board, myColor, from, to);
        if (reason) nope(reason, from);
        return !!reason;
    };

    /** 點一格（滑鼠、觸控、鍵盤共用） */
    const tap = (sq: number) => {
        if (!live) return;
        const c = board[sq];
        if (selected !== null) {
            if (sq === selected) {
                setSel(null);
                return;
            }
            if (targets.includes(sq)) {
                tryMove(selected, sq);
                return;
            }
            if (isMine(sq)) {
                setSel({ sq, board });
                playBoardSound('select');
                return;
            }
            if (c === HIDDEN) {
                // 選著棋子去點旁邊（或炮的同一線上）的暗子，多半是想吃：提醒暗子不能吃，不要直接翻掉
                const sameLine = rowOf(sq) === rowOf(selected) || colOf(sq) === colOf(selected);
                const aiming = NEIGHBORS[selected].includes(sq) || (typeOf(board[selected]) === 'C' && sameLine);
                if (aiming) nope('還沒翻開的棋子不能吃；要翻這顆棋，先取消選取再點它', selected);
                else flip(sq);
                return;
            }
            if (!tryMove(selected, sq)) setSel(null);
            return;
        }
        if (c === HIDDEN) {
            flip(sq);
            return;
        }
        if (isMine(sq)) {
            setSel({ sq, board });
            playBoardSound('select');
            if (pieceTargets(board, sq).length === 0) onIllegal(`這顆${pieceName(c)}現在沒有地方可以走`);
            return;
        }
        if (isPiece(c) && myColor >= 0) nope('這是對方的棋子', null);
    };

    // 鍵盤：方向鍵移動游標，Enter／空白鍵翻棋、選取、走棋，Esc 取消（對話框開著時，對話框會先攔下按鍵）
    const tapRef = useRef(tap);
    const cursorRef = useRef(cursor);
    useEffect(() => {
        tapRef.current = tap;
        cursorRef.current = cursor;
    });
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (isTypingTarget(e.target) || e.altKey || e.ctrlKey || e.metaKey) return;
            if (e.key === 'Escape') {
                setSel(null);
                return;
            }
            const step: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
            if (step[e.key]) {
                e.preventDefault();
                releaseButtonFocus();
                setCursor(c => {
                    if (!c.shown) return { sq: c.sq, shown: true };
                    const r = Math.min(7, Math.max(0, rowOf(c.sq) + step[e.key][0]));
                    const col = Math.min(3, Math.max(0, colOf(c.sq) + step[e.key][1]));
                    return { sq: r * 4 + col, shown: true };
                });
                return;
            }
            if (e.key === 'Enter' || e.key === ' ') {
                if (!cursorRef.current.shown || keyboardFocusedControl(e.target)) return;
                e.preventDefault();
                releaseButtonFocus();
                tapRef.current(cursorRef.current.sq);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);
    const pointFrom = (e: React.PointerEvent) => {
        const r = layer.current!.getBoundingClientRect();
        return { x: ((e.clientX - r.left) * BOARD_W) / r.width, y: ((e.clientY - r.top) * BOARD_H) / r.height };
    };

    const onPointerDown = (e: React.PointerEvent) => {
        if (!live || e.button > 0) return;
        if (cursor.shown) setCursor(c => ({ ...c, shown: false }));
        const p = pointFrom(e);
        const sq = squareFromPoint(p.x, p.y);
        if (sq === null) return;
        if (!isMine(sq)) {
            pressRef.current = { sq, pointerId: e.pointerId };
            return;
        }
        const isFresh = selected !== sq;
        if (isFresh) {
            setSel({ sq, board });
            playBoardSound('select');
        }
        const d: Drag = { from: sq, pointerId: e.pointerId, x0: p.x, y0: p.y, x: p.x, y: p.y, moved: false, fresh: isFresh };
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
        const sq = squareFromPoint(p.x, p.y);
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
        const press = pressRef.current;
        pressRef.current = null;
        if (!press || press.pointerId !== e.pointerId || sq === null || sq !== press.sq) return;
        tap(sq);
    };

    const onPointerCancel = () => {
        dragRef.current = null;
        pressRef.current = null;
        setDrag(null);
    };

    const pieces: React.ReactNode[] = [];
    for (let sq = 0; sq < 32; sq++) {
        const c = board[sq];
        if (c !== HIDDEN && !isPiece(c)) continue;
        const id = ids[sq] >= 0 ? ids[sq] : 100 + sq;
        const hidden = c === HIDDEN;
        const dragging = drag && drag.moved && drag.from === sq;
        const [x, y] = dragging ? [drag.x, drag.y] : squareXY(sq);
        const isLast = !!last && last.t === sq;
        const cls = [
            'dc-piece',
            hidden ? 'is-hidden' : '',
            live && hidden ? 'is-flippable' : '',
            sq === selected ? 'is-selected' : '',
            dragging ? 'is-dragging' : '',
            isLast ? 'is-last' : '',
            isMine(sq) ? 'is-mine' : '',
            fresh && isLast && lastIsFlip ? 'is-flipping' : '',
            fresh && isLast && lastIsHop ? 'is-hop' : '',
            shake && shake.sq === sq ? `is-shake-${shake.n % 2}` : '',
        ].join(' ');
        const seen = hidden && peek && isPiece(peek[sq]) ? peek[sq] : null;
        pieces.push(
            <div key={id} className={cls} style={{ transform: `translate(${x}px, ${y}px)` }} data-sq={sq} data-piece={hidden ? '?' : c} data-peek={seen ?? undefined}>
                <div className="dc-lift">
                    <div className="dc-card">
                        {hidden ? <div className="dc-face dc-front" /> : <DcFace code={c} />}
                        <div className={`dc-face dc-back ${seen ? 'has-peek' : ''}`}>
                            {seen && <span className={`dc-peek ${colorOf(seen) === RED ? 'is-red' : 'is-black'}`}>{pieceName(seen)}</span>}
                        </div>
                    </div>
                </div>
            </div>
        );
    }

    const hoverSq = drag && drag.moved ? squareFromPoint(drag.x, drag.y) : null;
    return (
        <div className="dc-board" style={{ width: BOARD_W, height: BOARD_H }}>
            <BoardArt />
            <div
                ref={layer}
                className={`dc-layer ${live ? 'is-live' : ''}`}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerCancel}
                onContextMenu={e => e.preventDefault()}
            >
                {last && !lastIsFlip && <Mark sq={last.f} className="dc-from" />}
                {last && <Mark sq={last.t} className="dc-to" />}
                {fresh && last?.x && (
                    <div key={`ghost${history.length}`} className="dc-ghost" style={{ transform: `translate(${squareXY(last.t)[0]}px, ${squareXY(last.t)[1]}px)` }}>
                        <div className="dc-ghost-in">
                            <DcFace code={last.x} />
                        </div>
                    </div>
                )}
                {pieces}
                {targets.map(t => (
                    <Mark key={`m${t}`} sq={t} className={isPiece(board[t]) ? 'dc-target' : 'dc-dot'} />
                ))}
                {hoverSq !== null && targets.includes(hoverSq) && <Mark sq={hoverSq} className="dc-hover" />}
                {fresh && last?.x && <Mark key={`burst${history.length}`} sq={last.t} className="dc-burst" />}
                {live && cursor.shown && <Mark sq={cursor.sq} className="dc-cursor" />}
            </div>
        </div>
    );
}

function Mark({ sq, className }: { sq: number; className: string }) {
    const [x, y] = squareXY(sq);
    return <div className={`dc-mark ${className}`} style={{ transform: `translate(${x}px, ${y}px)` }} data-sq={sq} />;
}

/** 棋盤：深色木框、淺色木紋盤面、4×8 的棋格與座標 */
const BoardArt = React.memo(function BoardArt() {
    const cells: React.ReactNode[] = [];
    for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 4; c++) {
            cells.push(<rect key={`${r}-${c}`} x={PAD + c * CELL + 4} y={PAD + r * CELL + 4} width={CELL - 8} height={CELL - 8} rx={9} className="dc-cell" />);
        }
    }
    const grain: React.ReactNode[] = [];
    for (let i = 0; i < 14; i++) {
        const y = PAD + 18 + i * 44;
        grain.push(<path key={i} d={`M${PAD} ${y} C ${PAD + 90} ${y - 9}, ${PAD + 210} ${y + 11}, ${BOARD_W - PAD} ${y - 3}`} className="dc-grain" />);
    }
    return (
        <svg className="dc-board-svg" width={BOARD_W} height={BOARD_H} viewBox={`0 0 ${BOARD_W} ${BOARD_H}`} aria-hidden>
            <defs>
                <linearGradient id="dc-frame" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#6b4021" />
                    <stop offset="0.5" stopColor="#4a2a12" />
                    <stop offset="1" stopColor="#36200d" />
                </linearGradient>
                <linearGradient id="dc-field" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#ecd09b" />
                    <stop offset="0.55" stopColor="#e0bb7c" />
                    <stop offset="1" stopColor="#cfa264" />
                </linearGradient>
            </defs>
            <rect x={0} y={0} width={BOARD_W} height={BOARD_H} rx={20} fill="url(#dc-frame)" />
            <rect x={3} y={3} width={BOARD_W - 6} height={BOARD_H - 6} rx={18} fill="none" stroke="rgba(255,214,150,0.22)" strokeWidth={1.5} />
            <rect x={PAD - 6} y={PAD - 6} width={4 * CELL + 12} height={8 * CELL + 12} rx={10} fill="url(#dc-field)" />
            {grain}
            <rect x={PAD - 6} y={PAD - 6} width={4 * CELL + 12} height={8 * CELL + 12} rx={10} fill="none" stroke="#5c3a1a" strokeWidth={2.5} />
            <line x1={PAD} y1={PAD + 4 * CELL} x2={PAD + 4 * CELL} y2={PAD + 4 * CELL} stroke="rgba(92,58,26,0.55)" strokeWidth={2} />
            {cells}
            {['a', 'b', 'c', 'd'].map((l, c) => (
                <text key={l} x={PAD + c * CELL + CELL / 2} y={BOARD_H - 7} className="dc-coord" textAnchor="middle">{l}</text>
            ))}
            {[8, 7, 6, 5, 4, 3, 2, 1].map((n, r) => (
                <text key={n} x={PAD / 2 - 1} y={PAD + r * CELL + CELL / 2 + 5} className="dc-coord" textAnchor="middle">{n}</text>
            ))}
        </svg>
    );
});
