import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BLACK, chainAt, pointName, type Stone } from '../rules';
import { PROTECTED_TEXT } from '../scoring';
import { playBoardSound } from '../../common/boardSound';
import { keyboardFocusedControl, releaseButtonFocus, isTypingTarget } from '../../common/ui/boardKeys';
import { GoBoardSvg } from './GoBoardSvg';
import { BOARD, gridOf, pointAt, pointXY } from './geometry';
import { CatHintMark } from '../../common/ui/CatHintMark';

/** 點棋盤要做什麼：落子、數子階段標記死子；none 是不能動 */
export type GoPickMode = 'place' | 'mark' | 'none';

interface GoBoardProps {
    n: number;
    /** '.' 空、'b' 黑、'w' 白 */
    board: string;
    /** 最後一手落子的點；沒有（或最後一手是虛手）是 -1 */
    last: number;
    /** 每顆子是第幾手（顯示手順時才傳） */
    numbers: Map<number, number> | null;
    /** 打劫：現在不能立刻提回的點 */
    ko: number;
    /** 上一手提掉的子（淡出動畫）；key 換了才重播 */
    captured: { key: string; points: number[]; color: 'b' | 'w' } | null;
    mode: GoPickMode;
    /** 落子的顏色（預覽用） */
    color: Stone | 0;
    /** 點兩下才落子（防誤觸） */
    confirm: boolean;
    /** 這一點為什麼不能下（禁著點、打劫、全局同形）；可以下回傳 null */
    problem: (p: number) => string | null;
    /** 數子階段：死子、地域（'b' 黑空、'w' 白空、'.'）、需封閉的點、確定活棋 */
    dead?: Set<number>;
    territory?: string;
    seal?: number[];
    safe?: Set<number>;
    onPick: (p: number) => void;
    /** 數子階段點棋子：force 是長按或 Shift＋點擊（可以把確定活棋標成死子） */
    onMark?: (p: number, force: boolean) => void;
    onIllegal: (reason: string) => void;
    /** 貓哥提示的落點 */
    hint?: number | null;
}

const LONG_PRESS_MS = 550;

export function GoBoard(props: GoBoardProps) {
    const { n, board, last, numbers, ko, captured, mode, color, confirm, problem, dead, territory, seal, safe, onPick, onMark, onIllegal } = props;
    const g = useMemo(() => gridOf(n), [n]);
    const layer = useRef<HTMLDivElement>(null);
    const [hover, setHover] = useState<number | null>(null);
    // 預覽（點兩下落子的第一下）跟著盤面：盤面一變就失效
    const [pend, setPend] = useState<{ p: number; board: string } | null>(null);
    const pending = pend && pend.board === board && mode === 'place' ? pend.p : null;
    const [cursor, setCursor] = useState<{ p: number; shown: boolean }>({ p: ((n - 1) / 2) * n + (n - 1) / 2, shown: false });
    const [nope, setNope] = useState<{ p: number; k: number } | null>(null);
    const down = useRef<{ p: number | null; id: number; shift: boolean; long: boolean } | null>(null);
    const longTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    const why = (p: number): string | null => {
        if (board[p] !== '.') return '這裡已經有棋子了';
        return problem(p);
    };

    const refuse = (p: number, reason: string) => {
        onIllegal(reason);
        playBoardSound('illegal');
        setNope(x => ({ p, k: (x?.k ?? 0) + 1 }));
    };

    const handle = (p: number, viaKey: boolean, force: boolean) => {
        if (mode === 'none') return;
        if (mode === 'mark') {
            if (board[p] === '.') {
                onIllegal('數子階段：點棋子切換死活（整串一起）');
                return;
            }
            const isDead = dead?.has(p) ?? false;
            if (!isDead && !force && safe?.has(p)) {
                refuse(p, PROTECTED_TEXT);
                return;
            }
            playBoardSound('select');
            onMark?.(p, force);
            return;
        }
        const reason = why(p);
        if (reason) {
            refuse(p, reason);
            setPend(null);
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

    // 鍵盤：方向鍵移動游標、Enter／空白鍵落子（數子階段是切換死活）、Esc 取消預覽
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (isTypingTarget(e.target) || e.altKey || e.ctrlKey || e.metaKey) return;
            if (e.key === 'Escape') {
                setPend(null);
                return;
            }
            const move: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
            const d = move[e.key];
            const c = cursorRef.current;
            if (d) {
                e.preventDefault();
                releaseButtonFocus();
                let next = c.p;
                if (c.shown) {
                    const x = (c.p % n) + d[0];
                    const y = Math.floor(c.p / n) + d[1];
                    if (x >= 0 && x < n && y >= 0 && y < n) next = y * n + x;
                }
                setCursor({ p: next, shown: true });
                return;
            }
            if ((e.key === 'Enter' || e.key === ' ') && c.shown && !keyboardFocusedControl(e.target)) {
                e.preventDefault();
                releaseButtonFocus();
                handleRef.current(c.p, true, e.shiftKey);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [n]);

    useEffect(() => () => {
        if (longTimer.current) clearTimeout(longTimer.current);
    }, []);

    const pointFrom = (e: React.PointerEvent) => {
        const r = layer.current!.getBoundingClientRect();
        return pointAt(g, ((e.clientX - r.left) * BOARD) / r.width, ((e.clientY - r.top) * BOARD) / r.height);
    };
    const clearLong = () => {
        if (longTimer.current) clearTimeout(longTimer.current);
        longTimer.current = null;
    };
    const onPointerDown = (e: React.PointerEvent) => {
        if (e.button > 0) return;
        const p = pointFrom(e);
        const d = { p, id: e.pointerId, shift: e.shiftKey, long: false };
        down.current = d;
        clearLong();
        // 數子階段長按棋子：可以把確定活棋標成死子
        if (mode === 'mark' && p !== null && board[p] !== '.') {
            longTimer.current = setTimeout(() => {
                longTimer.current = null;
                if (down.current !== d) return;
                d.long = true;
                handleRef.current(p, false, true);
            }, LONG_PRESS_MS);
        }
    };
    const onPointerUp = (e: React.PointerEvent) => {
        clearLong();
        const d = down.current;
        down.current = null;
        if (!d || d.id !== e.pointerId || d.long) return;
        const p = pointFrom(e);
        if (p === null || p !== d.p) return;
        if (cursor.shown) setCursor(c => ({ ...c, shown: false }));
        handle(p, false, d.shift || e.shiftKey);
    };
    const onPointerMove = (e: React.PointerEvent) => {
        const p = pointFrom(e);
        if (down.current && down.current.p !== p) clearLong();
        if (e.pointerType !== 'mouse') return;
        setHover(h => (h === p ? h : p));
    };

    // 數子階段：滑鼠指著的那一串棋（整串一起切換）
    const hoverChain = useMemo(() => {
        if (mode !== 'mark' || hover === null || board[hover] === '.') return null;
        return chainAt(board, n, hover)?.stones ?? null;
    }, [mode, hover, board, n]);

    const at = (p: number) => {
        const [x, y] = pointXY(g, p);
        return { transform: `translate(${x}px, ${y}px)` };
    };

    const stones: React.ReactNode[] = [];
    for (let p = 0; p < board.length; p++) {
        const c = board[p];
        if (c === '.') continue;
        const no = numbers?.get(p);
        const isDead = dead?.has(p) ?? false;
        const cls = ['go-stone', c === 'b' ? 'go-b' : 'go-w', p === last ? 'is-last' : '', isDead ? 'is-dead' : ''].join(' ');
        stones.push(
            <div key={p} className={cls} style={at(p)} data-p={p} data-c={c}>
                {no !== undefined && <span className={no >= 100 ? 'is-3' : ''}>{no}</span>}
            </div>
        );
    }

    const marks: React.ReactNode[] = [];
    if (territory) {
        for (let p = 0; p < territory.length; p++) {
            const t = territory[p];
            if (t !== 'b' && t !== 'w') continue;
            marks.push(<div key={`t${p}`} className={`go-mark go-terr ${t === 'b' ? 'go-terr-b' : 'go-terr-w'}`} style={at(p)} data-terr={t} data-p={p} />);
        }
    }
    if (seal) for (const p of seal) marks.push(<div key={`s${p}`} className="go-mark go-seal" style={at(p)} data-p={p} title="需要封閉的點：邊界還沒圍好">⚠</div>);
    if (ko >= 0 && board[ko] === '.' && mode !== 'mark') marks.push(<div key="ko" className="go-mark go-ko" style={at(ko)} data-p={ko} title="打劫：要先在別處下一手才能提回" />);
    if (hoverChain) for (const p of hoverChain) marks.push(<div key={`h${p}`} className="go-mark go-chain" style={at(p)} />);

    const live = mode !== 'none';
    const hoverOk = mode === 'place' && hover !== null && hover !== pending && !why(hover) && color !== 0;
    const cursorP = cursor.shown && live ? cursor.p : null;

    return (
        <div className="go-board" data-zone="go-board" data-n={n} style={{ width: BOARD, height: BOARD, ['--s' as string]: `${g.stone}px` }}>
            <GoBoardSvg n={n} />
            <div
                ref={layer}
                className={`go-layer ${live ? 'is-live' : ''} ${mode === 'mark' ? 'is-marking' : ''}`}
                onPointerDown={onPointerDown}
                onPointerUp={onPointerUp}
                onPointerMove={onPointerMove}
                onPointerLeave={() => { setHover(null); clearLong(); }}
                onPointerCancel={() => { down.current = null; clearLong(); }}
                onContextMenu={e => e.preventDefault()}
            >
                {stones}
                {captured && captured.points.map(p => (
                    <div key={`${captured.key}-${p}`} className={`go-stone go-captured ${captured.color === 'b' ? 'go-b' : 'go-w'}`} style={at(p)} />
                ))}
                {marks}
                {hoverOk && hover !== null && <div className={`go-mark go-ghost ${color === BLACK ? 'go-b' : 'go-w'}`} style={at(hover)} />}
                {pending !== null && color !== 0 && (
                    <div className={`go-mark go-pending ${color === BLACK ? 'go-b' : 'go-w'}`} style={at(pending)} data-p={pending}>
                        <div className="go-pending-tip">再點一次落子</div>
                    </div>
                )}
                {cursorP !== null && <div className="go-mark go-cursor" style={at(cursorP)} data-p={cursorP} />}
                {cursorP !== null && <div className="go-coord">{pointName(n, cursorP)}</div>}
                {nope && <div key={`n${nope.k}`} className="go-mark go-nope" style={at(nope.p)} />}
            </div>
            {props.hint !== undefined && props.hint !== null && props.hint >= 0 && props.hint < n * n && (
                <CatHintMark width={BOARD} height={BOARD} to={pointXY(g, props.hint)} r={g.stone / 2 + 3} />
            )}
        </div>
    );
}
