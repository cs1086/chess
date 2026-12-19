import React, { useEffect, useRef } from 'react';
import { History } from 'lucide-react';

interface MoveListProps {
    /** 每一步的文字（依順序，第一步是先走的一方） */
    moves: string[];
    title?: string;
    /** 兩方的顏色標記 */
    sideColors: [string, string];
    empty?: string;
    /** 標題右邊的文字（預設「第 N 回合」） */
    counter?: string;
}

/** 棋譜：每一列一回合（先走的一方、後走的一方），新的一步自動捲到最下面 */
export const MoveList = React.memo(function MoveList({ moves, title = '棋譜', sideColors, empty = '還沒有人走棋', counter }: MoveListProps) {
    const scroller = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const el = scroller.current;
        if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    }, [moves.length]);
    const rows: [string, string | undefined][] = [];
    for (let i = 0; i < moves.length; i += 2) rows.push([moves[i], moves[i + 1]]);
    const last = moves.length - 1;
    return (
        <div data-zone="movelist" className="mj-panel rounded-2xl flex flex-col overflow-hidden h-full">
            <div className="bg-history-heading">
                <span><History size={17} />{title}</span>
                <span className="text-[12px] font-bold text-[#cdbb95]">{counter ?? (moves.length ? `第 ${Math.ceil(moves.length / 2)} 回合` : '')}</span>
            </div>
            <div ref={scroller} className="flex-1 overflow-y-auto mj-scroll px-2 py-2">
                {rows.length === 0 && <div className="bg-empty-log">
                    <svg width="64" height="64" viewBox="0 0 64 64" fill="none" stroke="currentColor" aria-hidden="true">
                        <rect x="7" y="7" width="50" height="50" rx="8" />
                        <path d="M20 8v48M32 8v48M44 8v48M8 20h48M8 32h48M8 44h48" opacity=".38" />
                        <circle cx="20" cy="32" r="5" fill="#112c2b" />
                        <circle cx="32" cy="20" r="5" fill="currentColor" />
                        <circle cx="44" cy="44" r="5" fill="#112c2b" />
                    </svg>
                    {empty}
                </div>}
                {rows.map(([a, b], r) => (
                    <div key={r} className="bg-move-row">
                        <span className="bg-move-no">{r + 1}</span>
                        <span className={`bg-move ${r * 2 === last ? 'is-last' : ''}`}>
                            <i style={{ background: sideColors[0] }} />
                            {a}
                        </span>
                        <span className={`bg-move ${r * 2 + 1 === last ? 'is-last' : ''}`}>
                            {b !== undefined && <i style={{ background: sideColors[1] }} />}
                            {b ?? ''}
                        </span>
                    </div>
                ))}
            </div>
        </div>
    );
});
