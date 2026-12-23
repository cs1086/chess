import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    BISHOP, KING, KNIGHT, QUEEN, ROOK, WHITE, applyMove, capturedPiece, colorOf, inCheck, isCastling, isEnPassant, isLegal, isPromotion,
    legalMovesFrom, parseFen, toMove, typeOf, userMove, whyIllegal, type Move, type Position, type StoredMove
} from '../board';
import { playBoardSound } from '../../common/boardSound';
import { isTypingTarget, keyboardFocusedControl, releaseButtonFocus } from '../../common/ui/boardKeys';
import { ChessPiece } from './ChessPieces';
import { kindOf } from './pieceKind';
import { BOARD, CELL, PAD, PIECE, squareFromPoint, squareXY } from './geometry';
import { CatHintMark } from '../../common/ui/CatHintMark';

/** 升變的選項（由底線往內排） */
const PROMO_ORDER = [QUEEN, KNIGHT, ROOK, BISHOP];

interface ChessBoardProps {
    position: Position;
    /** 開局的 FEN 與棋譜：追蹤每顆棋子，走棋時棋子滑過去 */
    start: string;
    history: StoredMove[];
    /** 黑方在下 */
    flipped: boolean;
    /** 現在可以走的一方（輪到我）；不能走是 -1 */
    movable: number;
    onMove: (m: Move) => void;
    onIllegal: (reason: string) => void;
    /** 貓哥提示的一步 */
    hint?: Move | null;
}

interface Drag {
    from: number;
    pointerId: number;
    x0: number;
    y0: number;
    x: number;
    y: number;
    moved: boolean;
    /** 按下去之前這顆棋子還沒被選取 */
    fresh: boolean;
}

/** 每顆棋子的編號（照著棋譜追蹤），還有最後一步吃掉的棋子 */
function trackPieces(start: string, history: StoredMove[]) {
    let p = parseFen(start);
    const ids = new Int16Array(64).fill(-1);
    let next = 0;
    for (let sq = 0; sq < 64; sq++) if (p.board[sq]) ids[sq] = next++;
    let lastCapture: { code: number; sq: number } | null = null;
    for (const stored of history) {
        const m = toMove(stored);
        if (!p.board[m.from]) break;
        const castle = isCastling(p, m);
        const ep = isEnPassant(p, m);
        const captured = capturedPiece(p, m);
        const capturedSq = ep ? m.to + (p.side === WHITE ? -8 : 8) : m.to;
        lastCapture = captured ? { code: captured, sq: capturedSq } : null;
        const id = ids[m.from];
        ids[m.from] = -1;
        if (ep) ids[capturedSq] = -1;
        ids[m.to] = id;
        if (castle) {
            const rank = m.from & 56;
            const kingSide = m.to > m.from;
            const rf = rank + (kingSide ? 7 : 0);
            const rt = rank + (kingSide ? 5 : 3);
            ids[rt] = ids[rf];
            ids[rf] = -1;
        }
        p = applyMove(p, m);
    }
    return { ids, lastCapture };
}

/** 木頭棋盤與座標（只在翻轉時重畫） */
const BoardArt = React.memo(function BoardArt({ flipped }: { flipped: boolean }) {
    const squares: React.ReactNode[] = [];
    for (let row = 0; row < 8; row++) {
        for (let col = 0; col < 8; col++) {
            const dark = (row + col) % 2 === 1;
            squares.push(<rect key={`${row}-${col}`} x={PAD + col * CELL} y={PAD + row * CELL} width={CELL} height={CELL} fill={dark ? 'url(#cb-dark)' : 'url(#cb-light)'} />);
        }
    }
    const files = 'abcdefgh'.split('');
    const labels: React.ReactNode[] = [];
    for (let i = 0; i < 8; i++) {
        const file = flipped ? files[7 - i] : files[i];
        const rank = flipped ? i + 1 : 8 - i;
        labels.push(<text key={`f${i}`} x={PAD + i * CELL + CELL / 2} y={BOARD - 9} className="cb-coord">{file}</text>);
        labels.push(<text key={`r${i}`} x={PAD / 2} y={PAD + i * CELL + CELL / 2 + 5} className="cb-coord">{rank}</text>);
    }
    return (
        <svg className="cb-art" width={BOARD} height={BOARD} viewBox={`0 0 ${BOARD} ${BOARD}`} aria-hidden>
            <defs>
                <linearGradient id="cb-frame" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#6b4426" />
                    <stop offset="0.5" stopColor="#4a2c16" />
                    <stop offset="1" stopColor="#2f1b0d" />
                </linearGradient>
                <linearGradient id="cb-light" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#f2e1bf" />
                    <stop offset="1" stopColor="#e4cc9f" />
                </linearGradient>
                <linearGradient id="cb-dark" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#b98c5e" />
                    <stop offset="1" stopColor="#9c6f45" />
                </linearGradient>
            </defs>
            <rect x="0" y="0" width={BOARD} height={BOARD} rx="16" fill="url(#cb-frame)" />
            <rect x="5" y="5" width={BOARD - 10} height={BOARD - 10} rx="12" fill="none" stroke="rgba(255,226,170,0.18)" strokeWidth="1.5" />
            {squares}
            <rect x={PAD - 1.5} y={PAD - 1.5} width={CELL * 8 + 3} height={CELL * 8 + 3} fill="none" stroke="#2a170a" strokeWidth="3" />
            {/* 木紋 */}
            <g stroke="rgba(90,55,25,0.08)" strokeWidth="1.2" fill="none">
                {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(i => (
                    <path key={i} d={`M${PAD} ${PAD + 20 + i * 46} C ${PAD + 150} ${PAD + 8 + i * 46}, ${PAD + 330} ${PAD + 34 + i * 46}, ${PAD + CELL * 8} ${PAD + 16 + i * 46}`} />
                ))}
            </g>
            {labels}
        </svg>
    );
});

export function ChessBoard({ position, start, history, flipped, movable, onMove, onIllegal, hint }: ChessBoardProps) {
    const layer = useRef<HTMLDivElement>(null);
    const key = useMemo(() => position.board.join(','), [position]);
    // 選取跟著盤面：盤面一變（對手走了、悔棋）選取自動失效
    const [sel, setSel] = useState<{ sq: number; key: string } | null>(null);
    const selected = sel && sel.key === key && movable >= 0 ? sel.sq : null;
    const [drag, setDrag] = useState<Drag | null>(null);
    const dragRef = useRef<Drag | null>(null);
    const [promo, setPromo] = useState<{ from: number; to: number; key: string; pick: number } | null>(null);
    const promoOpen = promo && promo.key === key && movable >= 0 ? promo : null;
    const [shake, setShake] = useState<{ sq: number; n: number } | null>(null);
    const [cursor, setCursor] = useState<{ sq: number; shown: boolean }>({ sq: flipped ? 52 : 12, shown: false });
    const [firstLength] = useState(history.length);
    const flippedRef = useRef(flipped);
    /** 按在不是自己棋子的格子上：放開時還在同一格才算點一下 */
    const pressRef = useRef<number | null>(null);

    const { ids, lastCapture } = useMemo(() => trackPieces(start, history), [start, history]);
    const last = history.length ? toMove(history[history.length - 1]) : null;
    const checkedKing = useMemo(() => (inCheck(position) ? position.kings[position.side] : -1), [position]);
    const targets = useMemo(() => {
        if (selected === null) return [] as number[];
        return [...new Set(legalMovesFrom(position, selected).map(m => m.to))];
    }, [position, selected]);

    const isMine = useCallback((sq: number | null) => sq !== null && movable >= 0 && position.board[sq] !== 0 && colorOf(position.board[sq]) === movable, [movable, position]);

    const nope = useCallback((reason: string, sq: number | null) => {
        onIllegal(reason);
        playBoardSound('illegal');
        if (sq !== null) setShake(s => ({ sq, n: (s?.n ?? 0) + 1 }));
    }, [onIllegal]);

    /** 試著走 from → to；走出去（或打開升變選單）回傳 true */
    const tryMove = (from: number, to: number): boolean => {
        if (from === to) return false;
        const m = userMove(position, from, to);
        if (isPromotion(position, m.from, m.to)) {
            const ok = legalMovesFrom(position, m.from).some(x => x.to === m.to);
            if (ok) {
                setPromo({ from: m.from, to: m.to, key, pick: 0 });
                playBoardSound('select');
                return true;
            }
            nope(whyIllegal(position, { ...m, promo: QUEEN }) ?? '不能這樣走', from);
            return false;
        }
        if (isLegal(position, m)) {
            onMove(m);
            setSel(null);
            return true;
        }
        nope(whyIllegal(position, m) ?? '不能這樣走', from);
        return false;
    };

    const choosePromo = (type: number) => {
        if (!promoOpen) return;
        setPromo(null);
        setSel(null);
        onMove({ from: promoOpen.from, to: promoOpen.to, promo: type });
    };

    /** 點一格（滑鼠、觸控、鍵盤共用） */
    const tap = (sq: number) => {
        if (movable < 0 || promoOpen) return;
        const code = position.board[sq];
        if (selected !== null) {
            if (sq === selected) {
                setSel(null);
                return;
            }
            // 國王點自己的城堡：入堡
            const castle = typeOf(position.board[selected]) === KING && code && typeOf(code) === ROOK && colorOf(code) === movable && isCastling(position, userMove(position, selected, sq));
            if (isMine(sq) && !castle) {
                setSel({ sq, key });
                playBoardSound('select');
                return;
            }
            if (!tryMove(selected, sq) && !isMine(sq)) setSel(null);
            return;
        }
        if (isMine(sq)) {
            setSel({ sq, key });
            playBoardSound('select');
            if (!legalMovesFrom(position, sq).length) {
                onIllegal(inCheck(position) ? '你被將軍了：這顆棋子沒辦法應將' : '這顆棋子現在沒有地方可以走');
            }
            return;
        }
        if (code) nope('這是對方的棋子', null);
    };

    // 鍵盤：方向鍵移動游標，Enter／空白鍵選取、走棋，Esc 取消；升變選單開著時上下選、Enter 確定
    const tapRef = useRef(tap);
    const cursorRef = useRef(cursor);
    const promoRef = useRef(promoOpen);
    const chooseRef = useRef(choosePromo);
    useEffect(() => {
        tapRef.current = tap;
        cursorRef.current = cursor;
        promoRef.current = promoOpen;
        chooseRef.current = choosePromo;
        flippedRef.current = flipped;
    });
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (isTypingTarget(e.target) || e.altKey || e.ctrlKey || e.metaKey) return;
            const open = promoRef.current;
            if (e.key === 'Escape') {
                setPromo(null);
                setSel(null);
                return;
            }
            if (open) {
                if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                    e.preventDefault();
                    const d = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1;
                    setPromo(p => (p ? { ...p, pick: (p.pick + d + 4) % 4 } : p));
                    return;
                }
                if ((e.key === 'Enter' || e.key === ' ') && !keyboardFocusedControl(e.target)) {
                    e.preventDefault();
                    releaseButtonFocus();
                    chooseRef.current(PROMO_ORDER[open.pick]);
                }
                return;
            }
            const step: Record<string, [number, number]> = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
            if (step[e.key]) {
                e.preventDefault();
                releaseButtonFocus();
                setCursor(c => {
                    if (!c.shown) return { sq: c.sq, shown: true };
                    // 方向鍵照畫面的方向走（翻轉時反過來）
                    const flip = flippedRef.current ? -1 : 1;
                    const file = Math.min(7, Math.max(0, (c.sq & 7) + step[e.key][0] * flip));
                    const rank = Math.min(7, Math.max(0, (c.sq >> 3) + step[e.key][1] * flip));
                    return { sq: rank * 8 + file, shown: true };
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
        return { x: ((e.clientX - r.left) * BOARD) / r.width, y: ((e.clientY - r.top) * BOARD) / r.height };
    };

    const onPointerDown = (e: React.PointerEvent) => {
        if (movable < 0 || e.button > 0 || promoOpen) return;
        if (cursor.shown) setCursor(c => ({ ...c, shown: false }));
        const p = pointFrom(e);
        const sq = squareFromPoint(p.x, p.y, flipped);
        if (sq === null) return;
        // 已經選了國王，按在自己的城堡上：當作入堡，不開始拖城堡
        const castleTap = selected !== null && typeOf(position.board[selected]) === KING && isCastling(position, userMove(position, selected, sq));
        if (!isMine(sq) || castleTap) {
            dragRef.current = null;
            pressRef.current = sq;
            return;
        }
        const fresh = selected !== sq;
        if (fresh) {
            setSel({ sq, key });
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
        const pressed = pressRef.current;
        pressRef.current = null;
        if (sq === null) {
            setSel(null);
            return;
        }
        if (pressed === sq) tap(sq);
    };

    const onPointerCancel = () => {
        dragRef.current = null;
        pressRef.current = null;
        setDrag(null);
    };

    const pieces: React.ReactNode[] = [];
    for (let sq = 0; sq < 64; sq++) {
        const code = position.board[sq];
        if (!code) continue;
        const id = ids[sq] >= 0 ? ids[sq] : 1000 + sq;
        const dragging = drag && drag.moved && drag.from === sq;
        const [x, y] = dragging ? [drag.x, drag.y] : squareXY(sq, flipped);
        const cls = [
            'cb-piece',
            sq === selected ? 'is-selected' : '',
            dragging ? 'is-dragging' : '',
            last && last.to === sq ? 'is-last' : '',
            sq === checkedKing ? 'is-checked' : '',
            isMine(sq) ? 'is-mine' : '',
            shake && shake.sq === sq ? `is-shake-${shake.n % 2}` : '',
        ].join(' ');
        pieces.push(
            <div key={id} className={cls} style={{ transform: `translate(${x}px, ${y}px)` }} data-sq={sq} data-piece={`${colorOf(code) === WHITE ? 'w' : 'b'}${kindOf(code)}`}>
                <div className="cb-lift">
                    <ChessPiece kind={kindOf(code)} color={colorOf(code)} size={PIECE} />
                </div>
            </div>
        );
    }

    const hoverSq = drag && drag.moved ? squareFromPoint(drag.x, drag.y, flipped) : null;
    const fresh = history.length > firstLength;
    const mark = (sq: number, cls: string, k?: string) => {
        const [x, y] = squareXY(sq, flipped);
        return <div key={k ?? `${cls}${sq}`} className={`cb-mark ${cls}`} style={{ transform: `translate(${x}px, ${y}px)` }} data-sq={sq} />;
    };

    // 升變選單：從目標格往棋盤裡面排四個選項
    let promoMenu: React.ReactNode = null;
    if (promoOpen) {
        const [x, y] = squareXY(promoOpen.to, flipped);
        const down = y < BOARD / 2;
        promoMenu = (
            <div className="cb-promo-backdrop" onPointerDown={e => { e.stopPropagation(); setPromo(null); }}>
                <div className="cb-promo" style={{ left: x - CELL / 2, top: down ? y - CELL / 2 : y + CELL / 2 - CELL * 4 }} onPointerDown={e => e.stopPropagation()}>
                    {(down ? PROMO_ORDER : [...PROMO_ORDER].reverse()).map(type => {
                        const index = PROMO_ORDER.indexOf(type);
                        return (
                            <button
                                key={type}
                                type="button"
                                className={`cb-promo-option ${promoOpen.pick === index ? 'is-picked' : ''}`}
                                onClick={() => choosePromo(type)}
                                onPointerEnter={() => setPromo(p => (p ? { ...p, pick: index } : p))}
                                title={['', '', '騎士', '主教', '城堡', '皇后'][type]}
                                data-promo={kindOf(type)}
                            >
                                <ChessPiece kind={kindOf(type)} color={movable} size={PIECE - 4} />
                            </button>
                        );
                    })}
                </div>
            </div>
        );
    }

    return (
        <div className="cb-board" style={{ width: BOARD, height: BOARD }}>
            <BoardArt flipped={flipped} />
            <div
                ref={layer}
                className={`cb-layer ${movable >= 0 ? 'is-live' : ''}`}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerCancel}
                onContextMenu={e => e.preventDefault()}
            >
                {last && mark(last.from, 'cb-from')}
                {last && mark(last.to, 'cb-to')}
                {checkedKing >= 0 && mark(checkedKing, 'cb-check')}
                {selected !== null && mark(selected, 'cb-sel')}
                {pieces}
                {lastCapture && fresh && (
                    <div key={`ghost${history.length}`} className="cb-ghost" style={{ transform: `translate(${squareXY(lastCapture.sq, flipped).join('px, ')}px)` }}>
                        <div className="cb-ghost-in">
                            <ChessPiece kind={kindOf(lastCapture.code)} color={colorOf(lastCapture.code)} size={PIECE} />
                        </div>
                    </div>
                )}
                {targets.map(t => mark(t, position.board[t] || (selected !== null && isEnPassant(position, { from: selected, to: t })) ? 'cb-target' : 'cb-dot', `t${t}`))}
                {hoverSq !== null && targets.includes(hoverSq) && mark(hoverSq, 'cb-hover', 'hover')}
                {cursor.shown && movable >= 0 && mark(cursor.sq, 'cb-cursor', 'cursor')}
                {promoMenu}
            </div>
            {hint && <CatHintMark width={BOARD} height={BOARD} from={squareXY(hint.from, flipped)} to={squareXY(hint.to, flipped)} r={31} />}
        </div>
    );
}
