import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CAMP, EDGES, HQ, KIND } from '../board';
import { SETUP_POINTS, setupType, whySwapIllegal } from '../setup';
import { BOTH, CAPTURE, CAPTURE_BOMB, FLAG, LOSE, MINE, MOVED, PIECES_PER_SIDE, UNKNOWN, WIN, typeOfChar } from '../pieces';
import { viewTargets, viewWhyIllegal, type ArmyView } from '../view';
import type { ArmyRecord } from '../referee';
import { playBoardSound } from '../../common/boardSound';
import { isTypingTarget } from '../../common/ui/boardKeys';
import { ArmyPiece } from './ArmyPiece';
import { BOARD_H, BOARD_W, DX, FRONT, PAD_X, PIECE_H, PIECE_W, pointFromXY, pointXY } from './geometry';

/** 敵子標記的選項 */
const GUESSES = ['司', '軍', '師', '旅', '團', '營', '連', '排', '工', '炸', '雷', '旗'];

interface ArmyBoardProps {
    /** 'setup' 佈陣中、'play' 開戰後 */
    mode: 'setup' | 'play';
    /** 黑方在下 */
    flipped: boolean;
    /** 我是哪一方；觀戰是 -1 */
    mySide: number;
    /** 現在可以操作（佈陣中還沒鎖定，或輪到我走棋） */
    live: boolean;
    /** 佈陣中：我目前的佈陣 */
    setup?: string;
    /** 開戰後：我（或觀戰者）看到的對局 */
    view?: ArmyView | null;
    /** 開戰後：可推定身份 { 點: 種類 } */
    deduced?: Record<number, number>;
    /** 敵子標記 { 棋子編號: 文字 } */
    marks?: Record<number, string>;
    /** 貓哥透視：蓋著的棋子實際是什麼 { 點: 種類 } */
    peek?: Record<number, number>;
    onMove?: (from: number, to: number) => void;
    onSwap?: (i: number, j: number) => void;
    onMark?: (id: number, text: string | null) => void;
    onIllegal: (reason: string) => void;
}

interface Cell {
    key: string;
    p: number;
    side: number;
    type: number;
    /** 開戰後的棋子編號（敵子標記用）；佈陣中是 -1 */
    id: number;
}

interface Ghost {
    key: string;
    side: number;
    type: number;
    /** 從哪一點出發（攻方從起點衝過去），在哪一點消失 */
    from: number;
    at: number;
}

interface Burst {
    key: number;
    at: number;
    text: string;
    tone: string;
}

/** 開戰後每一步的效果：陣亡的棋子淡出、交戰點顯示結果（只在一步一步看到新的一步時才播） */
interface StepFx {
    cells: Cell[];
    len: number;
    ghosts: Ghost[];
    burst: Burst | null;
}

interface Drag {
    from: number;
    pointerId: number;
    x0: number;
    y0: number;
    x: number;
    y: number;
    moved: boolean;
    fresh: boolean;
}

const RESULT_LABEL: Record<number, string> = { [WIN]: '攻方勝', [LOSE]: '守方勝', [BOTH]: '同歸於盡', [CAPTURE]: '奪旗！', [CAPTURE_BOMB]: '奪旗！' };

/** 佈陣字串的每個位置現在是哪一顆棋子（互換、套用陣型時棋子滑過去，而不是整個重畫） */
function trackSetupIds(prev: string, prevIds: number[], next: string): number[] {
    if (!prev || prev.length !== next.length) return next.split('').map((_, k) => k);
    const ids = new Array<number>(next.length).fill(-1);
    const byType = new Map<string, number[]>();
    for (let k = 0; k < prev.length; k++) {
        const list = byType.get(prev[k]) ?? [];
        list.push(prevIds[k]);
        byType.set(prev[k], list);
    }
    // 先讓沒動的棋子留在原地
    for (let k = 0; k < next.length; k++) {
        if (prev[k] !== next[k]) continue;
        const list = byType.get(next[k])!;
        const i = list.indexOf(prevIds[k]);
        if (i >= 0) {
            ids[k] = prevIds[k];
            list.splice(i, 1);
        }
    }
    for (let k = 0; k < next.length; k++) {
        if (ids[k] >= 0) continue;
        const list = byType.get(next[k]);
        ids[k] = list && list.length ? list.shift()! : 100 + k;
    }
    return ids;
}

/** 棋盤底圖：兵站、行營、大本營、公路、鐵路、前線與山界、座標（只在翻轉時重畫） */
const BoardArt = React.memo(function BoardArt({ flipped }: { flipped: boolean }) {
    const xy = (p: number) => pointXY(p, flipped);
    const roads: React.ReactNode[] = [];
    const rails: React.ReactNode[] = [];
    EDGES.forEach((e, i) => {
        const [x1, y1] = xy(e.a);
        const [x2, y2] = xy(e.b);
        if (e.rail) {
            rails.push(<line key={`r${i}`} x1={x1} y1={y1} x2={x2} y2={y2} />);
        } else {
            roads.push(<line key={`d${i}`} x1={x1} y1={y1} x2={x2} y2={y2} className={e.diag ? 'ab-diag' : ''} />);
        }
    });
    const spots: React.ReactNode[] = [];
    for (let p = 0; p < 60; p++) {
        const [x, y] = xy(p);
        const half = p < 30 ? 0 : 1;
        if (KIND[p] === CAMP) {
            spots.push(
                <g key={p} className="ab-camp">
                    <circle cx={x} cy={y} r={27} />
                    <circle cx={x} cy={y} r={21} className="ab-camp-in" />
                    <text x={x} y={y + 5}>營</text>
                </g>
            );
        } else if (KIND[p] === HQ) {
            spots.push(
                <g key={p} className={`ab-hq half-${half}`}>
                    <rect x={x - 47} y={y - 23} width={94} height={46} rx={11} className="ab-hq-frame" />
                    <rect x={x - 37} y={y - 15} width={74} height={30} rx={6} className="ab-hq-in" />
                    <text x={x} y={y + 5}>大本營</text>
                </g>
            );
        } else {
            spots.push(<rect key={p} className={`ab-station half-${half}`} x={x - 34} y={y - 15} width={68} height={30} rx={6} />);
        }
    }
    // 前線：c1、c3、c5 是過界的鐵路；c2、c4 是山界
    const [, yTop] = pointXY(30, false);
    const frontTop = yTop + 22;
    const frontBottom = frontTop + FRONT - 44;
    const mountains = [2, 4].map(c => {
        const x = PAD_X + (c - 1) * DX;
        const y = (frontTop + frontBottom) / 2;
        return (
            <g key={c} className="ab-mountain">
                <path d={`M${x - 30} ${y + 14} L${x - 12} ${y - 12} L${x - 2} ${y + 2} L${x + 10} ${y - 16} L${x + 30} ${y + 14} Z`} />
                <text x={x} y={y + 28}>山界</text>
            </g>
        );
    });
    const labels: React.ReactNode[] = [];
    for (let c = 1; c <= 5; c++) {
        const x = PAD_X + (c - 1) * DX;
        const col = flipped ? 6 - c : c;
        labels.push(<text key={`c${c}`} x={x} y={BOARD_H - 6} className="ab-coord">{col}</text>);
    }
    for (let r = 1; r <= 12; r++) {
        const [, y] = pointXY((r - 1) * 5, flipped);
        labels.push(<text key={`r${r}`} x={13} y={y + 4} className="ab-coord">{r}</text>);
    }
    return (
        <svg className="ab-art" width={BOARD_W} height={BOARD_H} viewBox={`0 0 ${BOARD_W} ${BOARD_H}`} aria-hidden>
            <defs>
                <linearGradient id="ab-paper" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="#efe4c2" />
                    <stop offset="1" stopColor="#e4d6ad" />
                </linearGradient>
                <pattern id="ab-grain" width="6" height="6" patternUnits="userSpaceOnUse">
                    <rect width="6" height="6" fill="transparent" />
                    <circle cx="1" cy="1" r="0.6" fill="rgba(120, 96, 50, 0.08)" />
                    <circle cx="4" cy="4" r="0.5" fill="rgba(120, 96, 50, 0.06)" />
                </pattern>
            </defs>
            <rect x={2} y={2} width={BOARD_W - 4} height={BOARD_H - 4} rx={14} fill="url(#ab-paper)" />
            <rect x={2} y={2} width={BOARD_W - 4} height={BOARD_H - 4} rx={14} fill="url(#ab-grain)" />
            <rect x={26} y={flipped ? frontBottom + 8 : 22} width={BOARD_W - 52} height={(flipped ? BOARD_H - 22 : frontTop - 8) - (flipped ? frontBottom + 8 : 22)} rx={10} className="ab-half half-1" />
            <rect x={26} y={flipped ? 22 : frontBottom + 8} width={BOARD_W - 52} height={(flipped ? frontTop - 8 : BOARD_H - 22) - (flipped ? 22 : frontBottom + 8)} rx={10} className="ab-half half-0" />
            <rect x={26} y={frontTop} width={BOARD_W - 52} height={frontBottom - frontTop} rx={8} className="ab-front" />
            <g className="ab-roads">{roads}</g>
            <g className="ab-rails-base">{rails}</g>
            <g className="ab-rails-dash">{rails}</g>
            {mountains}
            <g>{spots}</g>
            {labels}
        </svg>
    );
});

export function ArmyBoard(props: ArmyBoardProps) {
    const { mode, flipped, mySide, live, setup = '', view, onIllegal } = props;
    const layer = useRef<HTMLDivElement>(null);
    // 選取：換了階段、對方走了、輪到別人時自動失效
    const selKey = `${mode}|${view?.log.length ?? 0}|${live ? 1 : 0}|${setup}`;
    const [sel, setSel] = useState<{ p: number; key: string } | null>(null);
    const selected = sel && sel.key === selKey ? sel.p : null;
    const setSelected = useCallback((p: number | null) => setSel(p === null ? null : { p, key: selKey }), [selKey]);
    const [dragState, setDrag] = useState<Drag | null>(null);
    const drag = live ? dragState : null;
    const dragRef = useRef<Drag | null>(null);
    const pressRef = useRef<number | null>(null);
    const [menu, setMenu] = useState<{ p: number; id: number } | null>(null);
    const longPress = useRef<ReturnType<typeof setTimeout> | null>(null);

    // ---------- 佈陣中：自己的棋子跟著互換滑動（記住上一次的佈陣，算出每顆棋子去了哪裡） ----------
    const [setupTrack, setSetupTrack] = useState<{ setup: string; ids: number[] }>({ setup: '', ids: [] });
    if (mode === 'setup' && setup && setupTrack.setup !== setup) {
        setSetupTrack({ setup, ids: trackSetupIds(setupTrack.setup, setupTrack.ids, setup) });
    }
    // 上面那行在這一次畫面裡就會重畫一次，所以這裡拿到的一定是最新的（開戰後用不到，保持不變）
    const setupIds = setupTrack.ids;

    const cells: Cell[] = useMemo(() => {
        const out: Cell[] = [];
        if (mode === 'setup') {
            for (let side = 0; side < 2; side++) {
                for (let k = 0; k < PIECES_PER_SIDE; k++) {
                    const p = SETUP_POINTS[side][k];
                    if (side === mySide && setup) out.push({ key: `m${setupIds[k]}`, p, side, type: setupType(setup, k), id: -1 });
                    else out.push({ key: `e${side}-${k}`, p, side, type: UNKNOWN, id: -1 });
                }
            }
            return out;
        }
        if (!view) return out;
        for (let p = 0; p < 60; p++) {
            const ch = view.board[p];
            if (!ch || ch === '.') continue;
            const side = ch === ch.toUpperCase() ? 0 : 1;
            const type = ch === 'X' || ch === 'x' ? UNKNOWN : typeOfChar(ch);
            out.push({ key: `a${view.ids[p]}`, p, side, type, id: view.ids[p] });
        }
        return out;
    }, [mode, mySide, setup, setupIds, view]);

    const cellAt = useMemo(() => {
        const m = new Map<number, Cell>();
        for (const c of cells) m.set(c.p, c);
        return m;
    }, [cells]);

    // ---------- 開戰後：最後一步、交戰效果、陣亡的棋子淡出 ----------
    const log = view?.log ?? [];
    const last: ArmyRecord | null = mode === 'play' && log.length ? log[log.length - 1] : null;
    // 跟上一次畫的盤面比：剛好多了一步，就播這一步的效果（重新整理、一次跳好幾步時不播）
    const [fx, setFx] = useState<StepFx>({ cells, len: log.length, ghosts: [], burst: null });
    if (fx.cells !== cells) {
        const oneStep = mode === 'play' && log.length === fx.len + 1 && !!last && last.f >= 0 && fx.cells.some(c => c.key[0] === 'a');
        let ghosts = log.length === fx.len ? fx.ghosts : [];
        let burst = log.length === fx.len ? fx.burst : null;
        if (oneStep && last) {
            const alive = new Set(cells.map(c => c.key));
            ghosts = fx.cells
                .filter(c => !alive.has(c.key))
                .map(c => ({ key: `${c.key}-${log.length}`, side: c.side, type: c.type, from: c.p, at: last.t }));
            burst = last.r === MOVED ? null : {
                key: log.length,
                at: last.t,
                text: RESULT_LABEL[last.r] ?? '',
                tone: last.r === CAPTURE || last.r === CAPTURE_BOMB ? 'gold' : last.r === BOTH ? 'both' : 'clash',
            };
        }
        setFx({ cells, len: log.length, ghosts, burst });
    }
    const ghosts = fx.ghosts;
    const burst = fx.burst;

    // ---------- 選取與落點 ----------
    const targets = useMemo(() => {
        if (mode !== 'play' || !view || selected === null || !live) return [];
        return viewTargets(view, selected);
    }, [mode, view, selected, live]);

    const swapBlocked = useMemo(() => {
        if (mode !== 'setup' || selected === null || !setup || mySide < 0) return new Map<number, string>();
        const k0 = SETUP_POINTS[mySide].indexOf(selected);
        const out = new Map<number, string>();
        if (k0 < 0) return out;
        SETUP_POINTS[mySide].forEach((p, k) => {
            if (k === k0) return;
            const why = whySwapIllegal(setup, k0, k);
            if (why) out.set(p, why);
        });
        return out;
    }, [mode, selected, setup, mySide]);

    const isMine = useCallback((p: number) => {
        const c = cellAt.get(p);
        return !!c && c.side === mySide && c.type !== UNKNOWN;
    }, [cellAt, mySide]);

    const cantMoveReason = (p: number): string | null => {
        const c = cellAt.get(p);
        if (!c || !view) return null;
        if (c.type === MINE) return '地雷不能移動';
        if (c.type === FLAG) return '軍旗不能移動';
        if (KIND[p] === HQ) return '大本營裡的棋子不能移動';
        if (!viewTargets(view, p).length) return '這顆棋子現在沒有地方可以走';
        return null;
    };

    const trySwap = (a: number, b: number) => {
        if (mySide < 0) return;
        const i = SETUP_POINTS[mySide].indexOf(a);
        const j = SETUP_POINTS[mySide].indexOf(b);
        if (i < 0 || j < 0 || i === j) return;
        const why = whySwapIllegal(setup, i, j);
        if (why) {
            playBoardSound('illegal');
            onIllegal(why);
            return;
        }
        playBoardSound('place');
        props.onSwap?.(i, j);
        setSelected(null);
    };

    const tryMove = (from: number, to: number) => {
        if (!view) return;
        const why = viewWhyIllegal(view, from, to);
        if (why) {
            playBoardSound('illegal');
            onIllegal(why);
            return;
        }
        setSelected(null);
        props.onMove?.(from, to);
    };

    const pointFrom = (e: React.PointerEvent | React.MouseEvent) => {
        const r = layer.current!.getBoundingClientRect();
        return { x: ((e.clientX - r.left) * BOARD_W) / r.width, y: ((e.clientY - r.top) * BOARD_H) / r.height };
    };

    const clearLongPress = () => {
        if (longPress.current) clearTimeout(longPress.current);
        longPress.current = null;
    };

    // 標記選單指的那顆敵方暗子被移走、翻開，或棋局結束了：選單自動關掉
    const menuCell = menu ? cellAt.get(menu.p) : undefined;
    const menuOpen = menu && mode === 'play' && menuCell && menuCell.id === menu.id && menuCell.type === UNKNOWN ? menu : null;

    const openMenu = (p: number) => {
        const c = cellAt.get(p);
        if (!c || mode !== 'play' || mySide < 0 || c.side === mySide || c.type !== UNKNOWN || c.id < 0 || !props.onMark) return false;
        setMenu({ p, id: c.id });
        setSelected(null);
        return true;
    };

    const onPointerDown = (e: React.PointerEvent) => {
        if (e.button > 0) return;
        const pt = pointFrom(e);
        const p = pointFromXY(pt.x, pt.y, flipped);
        if (menu) {
            setMenu(null);
            if (menuOpen) return;
        }
        if (p === null) return;
        // 長按敵方暗子：打開標記選單
        clearLongPress();
        const c = cellAt.get(p);
        if (c && c.side !== mySide && c.type === UNKNOWN && mode === 'play' && mySide >= 0) {
            longPress.current = setTimeout(() => {
                longPress.current = null;
                pressRef.current = null;
                openMenu(p);
            }, 520);
        }
        if (!live || !isMine(p)) {
            dragRef.current = null;
            pressRef.current = p;
            return;
        }
        if (mode === 'play') {
            const why = cantMoveReason(p);
            if (why) {
                dragRef.current = null;
                pressRef.current = null;
                setSelected(null);
                playBoardSound('illegal');
                onIllegal(why);
                return;
            }
        }
        // 佈陣中已經選了一顆：按在另一顆自己的棋子上 = 互換（放開時處理）
        if (mode === 'setup' && selected !== null && selected !== p) {
            dragRef.current = null;
            pressRef.current = p;
            return;
        }
        const fresh = selected !== p;
        if (fresh) {
            setSelected(p);
            playBoardSound('select');
        }
        const d: Drag = { from: p, pointerId: e.pointerId, x0: pt.x, y0: pt.y, x: pt.x, y: pt.y, moved: false, fresh };
        dragRef.current = d;
        setDrag(d);
        try {
            layer.current?.setPointerCapture(e.pointerId);
        } catch {
            // 拿不到 capture 也沒關係
        }
    };

    const onPointerMove = (e: React.PointerEvent) => {
        const d = dragRef.current;
        if (!d || d.pointerId !== e.pointerId) return;
        const pt = pointFrom(e);
        const moved = d.moved || Math.hypot(pt.x - d.x0, pt.y - d.y0) > 8;
        const next = { ...d, x: pt.x, y: pt.y, moved };
        dragRef.current = next;
        if (moved) {
            clearLongPress();
            setDrag(next);
        }
    };

    const onPointerUp = (e: React.PointerEvent) => {
        clearLongPress();
        const pt = pointFrom(e);
        const p = pointFromXY(pt.x, pt.y, flipped);
        const d = dragRef.current;
        if (d && d.pointerId === e.pointerId) {
            dragRef.current = null;
            setDrag(null);
            if (!live) return;
            if (d.moved) {
                if (p !== null && p !== d.from) {
                    if (mode === 'setup') trySwap(d.from, p);
                    else tryMove(d.from, p);
                }
                return;
            }
            if (!d.fresh) setSelected(null);
            return;
        }
        const pressed = pressRef.current;
        pressRef.current = null;
        if (pressed === null || p !== pressed || !live) return;
        if (selected === null) {
            if (mode === 'play' && cellAt.get(p) && !isMine(p)) onIllegal('先點自己的棋子，再點要走到或攻擊的位置');
            return;
        }
        if (mode === 'setup') trySwap(selected, p);
        else tryMove(selected, p);
    };

    const onPointerCancel = () => {
        clearLongPress();
        dragRef.current = null;
        pressRef.current = null;
        setDrag(null);
    };

    const onContextMenu = (e: React.MouseEvent) => {
        e.preventDefault();
        const pt = pointFrom(e);
        const p = pointFromXY(pt.x, pt.y, flipped);
        if (p !== null) openMenu(p);
    };

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (isTypingTarget(e.target)) return;
            if (e.key === 'Escape') {
                setSel(null);
                setMenu(null);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    const mark = (p: number, cls: string, key?: string) => {
        const [x, y] = pointXY(p, flipped);
        return <div key={key ?? `${cls}${p}`} className={`ab-mark ${cls}`} data-p={p} style={{ transform: `translate(${x - PIECE_W / 2 - 5}px, ${y - PIECE_H / 2 - 5}px)` }} />;
    };

    const deduced = props.deduced ?? {};
    const marks = props.marks ?? {};

    return (
        <div className="ab-board" data-flipped={flipped ? 1 : 0} data-mode={mode} style={{ width: BOARD_W, height: BOARD_H }}>
            <BoardArt flipped={flipped} />
            <div
                ref={layer}
                className={`ab-layer ${live ? 'is-live' : ''} mode-${mode}`}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerCancel}
                onContextMenu={onContextMenu}
            >
                {last && last.f >= 0 && mark(last.f, 'ab-from')}
                {last && last.f >= 0 && mark(last.t, 'ab-to')}
                {selected !== null && mark(selected, 'ab-sel')}
                {cells.map(c => {
                    const dragging = drag && drag.moved && drag.from === c.p;
                    const [x, y] = dragging ? [drag!.x, drag!.y] : pointXY(c.p, flipped);
                    const mine = c.side === mySide;
                    const guess = !mine && c.type === UNKNOWN && c.id >= 0 ? marks[c.id] : undefined;
                    const seen = c.type === UNKNOWN ? props.peek?.[c.p] ?? null : null;
                    return (
                        <div
                            key={c.key}
                            className={`ab-piece ${dragging ? 'is-dragging' : ''} ${selected === c.p ? 'is-selected' : ''} ${mine ? 'is-mine' : ''} ${KIND[c.p] === HQ ? 'in-hq' : ''} ${swapBlocked.has(c.p) ? 'is-blocked' : ''}`}
                            data-p={c.p}
                            data-side={c.side}
                            data-type={c.type === UNKNOWN ? 'x' : c.type}
                            data-id={c.id}
                            data-peek={seen ?? undefined}
                            style={{ transform: `translate(${x - PIECE_W / 2}px, ${y - PIECE_H / 2}px)` }}
                        >
                            <ArmyPiece side={c.side} type={c.type} guess={guess ? `${guess}？` : null} deduced={c.type === UNKNOWN && mode === 'play' && !mine ? deduced[c.p] ?? null : null} peek={seen} />
                        </div>
                    );
                })}
                {ghosts.map(g => {
                    const [fx0, fy0] = pointXY(g.from, flipped);
                    const [tx0, ty0] = pointXY(g.at, flipped);
                    return (
                        <div
                            key={g.key}
                            className={`ab-ghost ${g.from === g.at ? 'is-defender' : ''}`}
                            style={{
                                ['--fx' as string]: `${fx0 - PIECE_W / 2}px`,
                                ['--fy' as string]: `${fy0 - PIECE_H / 2}px`,
                                ['--tx' as string]: `${tx0 - PIECE_W / 2}px`,
                                ['--ty' as string]: `${ty0 - PIECE_H / 2}px`,
                            } as React.CSSProperties}
                        >
                            <ArmyPiece side={g.side} type={g.type} />
                        </div>
                    );
                })}
                {targets.map(t => mark(t, cellAt.get(t) ? 'ab-target' : 'ab-dot', `t${t}`))}
                {burst && (
                    <div key={burst.key} className={`ab-burst tone-${burst.tone}`} style={{ left: pointXY(burst.at, flipped)[0], top: pointXY(burst.at, flipped)[1] }}>
                        <div className="ab-burst-ring" />
                        <div className="ab-burst-text">{burst.text}</div>
                    </div>
                )}
                {menuOpen && (() => {
                    const menu = menuOpen;
                    const [x, y] = pointXY(menu.p, flipped);
                    const left = Math.min(BOARD_W - 222, Math.max(8, x - 107));
                    const below = y < BOARD_H / 2;
                    const top = below ? y + PIECE_H / 2 + 6 : y - PIECE_H / 2 - 6 - 118;
                    return (
                        <div className="ab-menu" style={{ left, top }} onPointerDown={e => e.stopPropagation()} onPointerUp={e => e.stopPropagation()}>
                            <div className="ab-menu-title">猜這顆是…</div>
                            <div className="ab-menu-grid">
                                {GUESSES.map(g => (
                                    <button key={g} className={marks[menu.id] === g ? 'is-on' : ''} onClick={() => { props.onMark?.(menu.id, g); setMenu(null); }}>{g}</button>
                                ))}
                            </div>
                            <button className="ab-menu-clear" onClick={() => { props.onMark?.(menu.id, null); setMenu(null); }}>清除標記</button>
                        </div>
                    );
                })()}
            </div>
        </div>
    );
}
