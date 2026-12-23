import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BLACK, DIRS, FORBIDDEN_NAME, pointName, stepFrom, type Forbidden, type Stone } from '../rules';
import { playBoardSound } from '../../common/boardSound';
import { GomokuBoardSvg } from './GomokuBoardSvg';
import { BOARD, gridOf, pointAt, pointXY } from './geometry';
import { CatHintMark } from '../../common/ui/CatHintMark';
import { keyboardFocusedControl, releaseButtonFocus } from '../../common/ui/boardKeys';

/** 點棋盤要做什麼：落子、五手兩打提出打點、白方選打點；none 是不能動 */
export type PickMode = 'place' | 'offer' | 'select' | 'none';

interface GomokuBoardProps {
    n: number;
    /** '.' 空、'b' 黑、'w' 白 */
    board: string;
    /** 每個點是第幾手（手順） */
    numbers: Map<number, number>;
    /** 最後一手落子的點；沒有是 -1 */
    last: number;
    showNumbers: boolean;
    mode: PickMode;
    /** 落子時擺的顏色（預覽用） */
    color: Stone | 0;
    /** 點兩下才落子（防誤觸） */
    confirm: boolean;
    /** 禁手點：提示開啟、輪到黑方時顯示 ✕ */
    forbidden?: Map<number, Forbidden>;
    /** 只能下在這些點（三手交換的範圍） */
    zone?: Set<number> | null;
    /** 五手兩打的打點（黑方提出的，或自己正在選的） */
    offers?: number[];
    /** 勝利連線上的棋子 */
    winLine?: number[];
    /** 黑方禁手判負：禁手點與構成禁手的黑子 */
    foul?: { p: number; type: Forbidden; stones: number[] } | null;
    /** 這個點不能下的原因（開局範圍等）；可以下回傳 null */
    problem?: (p: number) => string | null;
    onPick: (p: number) => void;
    onIllegal: (reason: string) => void;
    /** 貓哥提示的落點 */
    hint?: number | null;
}

/** 連線上的線段（給勝利連線、禁手連線畫線用）：同一方向連續 minLen 點以上 */
function segments(n: number, points: number[], minLen: number): [number, number][] {
    const set = new Set(points);
    const out: [number, number][] = [];
    for (const p of points) {
        for (const [dx, dy] of DIRS) {
            const prev = stepFrom(n, p, -dx, -dy, 1);
            if (prev >= 0 && set.has(prev)) continue;
            let q = p;
            let len = 1;
            for (;;) {
                const next = stepFrom(n, q, dx, dy, 1);
                if (next < 0 || !set.has(next)) break;
                q = next;
                len++;
            }
            if (len >= minLen) out.push([p, q]);
        }
    }
    return out;
}

const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

export function GomokuBoard(props: GomokuBoardProps) {
    const { n, board, numbers, last, showNumbers, mode, color, confirm, forbidden, zone, offers = [], winLine = [], foul, problem, onPick, onIllegal, hint } = props;
    const g = useMemo(() => gridOf(n), [n]);
    const layer = useRef<HTMLDivElement>(null);
    const [hover, setHover] = useState<number | null>(null);
    // 預覽（點兩下落子的第一下）跟著盤面：盤面一變就失效
    const [pend, setPend] = useState<{ p: number; board: string } | null>(null);
    const pending = pend && pend.board === board && mode !== 'none' ? pend.p : null;
    const [cursor, setCursor] = useState<{ p: number; shown: boolean }>({ p: ((n - 1) / 2) * n + (n - 1) / 2, shown: false });
    const [nope, setNope] = useState<{ p: number; k: number } | null>(null);
    const down = useRef<{ p: number | null; id: number } | null>(null);

    const why = (p: number): string | null => {
        if (mode === 'select') return offers.includes(p) ? null : '請點黑方提出的兩個打點之一';
        if (board[p] !== '.') return '這裡已經有棋子了';
        if (mode === 'offer') return problem?.(p) ?? null;
        const f = forbidden?.get(p);
        if (f) return `這裡是禁手（${FORBIDDEN_NAME[f]}），黑方不能下`;
        return problem?.(p) ?? null;
    };

    const handle = (p: number, viaKey: boolean) => {
        if (mode === 'none') return;
        const reason = why(p);
        if (reason) {
            onIllegal(reason);
            playBoardSound('illegal');
            setNope(x => ({ p, k: (x?.k ?? 0) + 1 }));
            setPend(null);
            return;
        }
        if (mode === 'offer') {
            onPick(p);
            return;
        }
        if (confirm && !viaKey && pending !== p) {
            setPend({ p, board });
            playBoardSound('select');
            return;
        }
        setPend(null);
        onPick(p);
    };
    const handleRef = useRef(handle);
    const cursorRef = useRef(cursor);
    useEffect(() => {
        handleRef.current = handle;
        cursorRef.current = cursor;
    });

    // 鍵盤：方向鍵移動游標、Enter／空白鍵落子、Esc 取消預覽（對話框開著時，對話框會先攔下按鍵）
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (isTyping(e.target) || e.altKey || e.ctrlKey || e.metaKey) return;
            if (e.key === 'Escape') {
                setPend(null);
                return;
            }
            const move: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
            const d = move[e.key];
            const c = cursorRef.current;
            if (d) {
                e.preventDefault();
                releaseButtonFocus();
                // 第一次按方向鍵只顯示游標（從天元或上次的位置開始）
                const next = c.shown ? stepFrom(n, c.p, d[0], d[1], 1) : c.p;
                setCursor({ p: next >= 0 ? next : c.p, shown: true });
                return;
            }
            if ((e.key === 'Enter' || e.key === ' ') && c.shown && !keyboardFocusedControl(e.target)) {
                e.preventDefault();
                releaseButtonFocus();
                handleRef.current(c.p, true);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [n]);

    const pointFrom = (e: React.PointerEvent) => {
        const r = layer.current!.getBoundingClientRect();
        return pointAt(g, ((e.clientX - r.left) * BOARD) / r.width, ((e.clientY - r.top) * BOARD) / r.height);
    };
    const onPointerDown = (e: React.PointerEvent) => {
        if (e.button > 0) return;
        down.current = { p: pointFrom(e), id: e.pointerId };
    };
    const onPointerUp = (e: React.PointerEvent) => {
        const d = down.current;
        down.current = null;
        if (!d || d.id !== e.pointerId) return;
        const p = pointFrom(e);
        if (p === null || p !== d.p) return;
        if (cursor.shown) setCursor(c => ({ ...c, shown: false }));
        handle(p, false);
    };
    const onPointerMove = (e: React.PointerEvent) => {
        if (e.pointerType !== 'mouse') return;
        const p = pointFrom(e);
        setHover(h => (h === p ? h : p));
    };

    const winSet = useMemo(() => new Set(winLine), [winLine]);
    const foulSet = useMemo(() => new Set(foul?.stones ?? []), [foul]);
    const winSegs = useMemo(() => segments(n, winLine, 5), [n, winLine]);
    const foulSegs = useMemo(() => (foul ? segments(n, foul.stones, 3) : []), [n, foul]);

    const stones: React.ReactNode[] = [];
    for (let p = 0; p < board.length; p++) {
        const c = board[p];
        if (c === '.') continue;
        const [x, y] = pointXY(g, p);
        const no = numbers.get(p);
        const cls = [
            'gm-stone',
            c === 'b' ? 'gm-b' : 'gm-w',
            p === last ? 'is-last' : '',
            winSet.has(p) ? 'is-win' : '',
            foulSet.has(p) ? 'is-foul' : '',
        ].join(' ');
        stones.push(
            <div key={p} className={cls} style={{ transform: `translate(${x}px, ${y}px)` }} data-p={p}>
                {showNumbers && no !== undefined && <span className={no >= 100 ? 'is-3' : ''}>{no}</span>}
            </div>
        );
    }

    const marks: React.ReactNode[] = [];
    const at = (p: number) => {
        const [x, y] = pointXY(g, p);
        return { transform: `translate(${x}px, ${y}px)` };
    };
    if (zone && mode === 'place') for (const p of zone) if (board[p] === '.') marks.push(<div key={`z${p}`} className="gm-mark gm-zone" style={at(p)} />);
    if (forbidden) {
        for (const [p, type] of forbidden) {
            if (board[p] !== '.') continue;
            marks.push(<div key={`f${p}`} className="gm-mark gm-forbid" style={at(p)} data-p={p} title={`禁手：${FORBIDDEN_NAME[type]}`} />);
        }
    }
    offers.forEach((p, i) => {
        if (board[p] !== '.') return;
        marks.push(
            <div key={`o${p}`} className={`gm-mark gm-offer ${mode === 'select' ? 'is-pickable' : ''}`} style={at(p)} data-p={p}>
                <span>{mode === 'offer' ? i + 1 : 5}</span>
            </div>
        );
    });

    const live = mode !== 'none';
    const ghostColor = mode === 'select' || mode === 'offer' ? BLACK : color;
    const hoverOk = live && hover !== null && hover !== pending && !why(hover) && mode !== 'offer';
    const hoverForbidden = hover !== null && board[hover] === '.' ? forbidden?.get(hover) : undefined;
    const cursorP = cursor.shown && live ? cursor.p : null;

    return (
        <div className="gm-board" data-zone="gomoku-board" data-n={n} style={{ width: BOARD, height: BOARD, ['--s' as string]: `${g.stone}px` }}>
            <GomokuBoardSvg n={n} />
            <div
                ref={layer}
                className={`gm-layer ${live ? 'is-live' : ''}`}
                onPointerDown={onPointerDown}
                onPointerUp={onPointerUp}
                onPointerMove={onPointerMove}
                onPointerLeave={() => setHover(null)}
                onPointerCancel={() => { down.current = null; }}
                onContextMenu={e => e.preventDefault()}
            >
                {marks}
                {stones}
                {(winSegs.length > 0 || foulSegs.length > 0 || foul) && (
                    <svg className="gm-fx" viewBox={`0 0 ${BOARD} ${BOARD}`} width={BOARD} height={BOARD}>
                        {foulSegs.map(([a, b], i) => {
                            const [x1, y1] = pointXY(g, a);
                            const [x2, y2] = pointXY(g, b);
                            return <line key={`fl${i}`} className="gm-foulline" x1={x1} y1={y1} x2={x2} y2={y2} />;
                        })}
                        {winSegs.map(([a, b], i) => {
                            const [x1, y1] = pointXY(g, a);
                            const [x2, y2] = pointXY(g, b);
                            return <line key={`wl${i}`} className="gm-winline" x1={x1} y1={y1} x2={x2} y2={y2} pathLength={1} />;
                        })}
                        {foul && (() => {
                            const [x, y] = pointXY(g, foul.p);
                            const r = g.stone * 0.42;
                            return <path className="gm-foulx" d={`M${x - r},${y - r} L${x + r},${y + r} M${x + r},${y - r} L${x - r},${y + r}`} />;
                        })()}
                    </svg>
                )}
                {hoverOk && hover !== null && ghostColor !== 0 && (
                    <div className={`gm-mark gm-ghost ${ghostColor === BLACK ? 'gm-b' : 'gm-w'}`} style={at(hover)} />
                )}
                {pending !== null && color !== 0 && (
                    <div className={`gm-mark gm-pending ${(mode === 'select' ? BLACK : color) === BLACK ? 'gm-b' : 'gm-w'}`} style={at(pending)} data-p={pending}>
                        <div className="gm-pending-tip">再點一次{mode === 'select' ? '選這點' : '落子'}</div>
                    </div>
                )}
                {cursorP !== null && <div className="gm-mark gm-cursor" style={at(cursorP)} data-p={cursorP} />}
                {hoverForbidden && hover !== null && (
                    <div className="gm-mark gm-tip" style={at(hover)}>禁手：{FORBIDDEN_NAME[hoverForbidden]}</div>
                )}
                {cursorP !== null && (
                    <div className="gm-coord">{pointName(n, cursorP)}</div>
                )}
                {nope && <div key={`n${nope.k}`} className="gm-mark gm-nope" style={at(nope.p)} />}
            </div>
            {hint !== undefined && hint !== null && hint >= 0 && <CatHintMark width={BOARD} height={BOARD} to={pointXY(g, hint)} r={g.stone / 2 + 3} />}
        </div>
    );
}
