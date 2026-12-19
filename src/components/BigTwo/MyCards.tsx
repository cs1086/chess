import React, { useEffect, useRef } from 'react';
import type { BigTwoCard } from '../../types';
import { playCardSound } from '../../utils/bigTwoSound';
import { PlayingCard } from './PlayingCard';
import { CARD_SIZES } from './tableLayout';

interface MyCardsProps {
    cards: BigTwoCard[];
    selected: Set<string>;
    onSelect: React.Dispatch<React.SetStateAction<Set<string>>>;
    /** 觀戰時是 false：只顯示牌背 */
    faceUp: boolean;
    /** 可以選牌（自己的牌、還在打、沒有托管） */
    interactive: boolean;
    dealing: boolean;
    /** 手牌最寬多少（牌桌座標） */
    maxWidth: number;
}

const [CARD_W] = CARD_SIZES.lg;

function cardUnder(x: number, y: number): string | null {
    const el = document.elementFromPoint(x, y) as HTMLElement | null;
    return el?.closest('[data-card]')?.getAttribute('data-card') ?? null;
}

/**
 * 我的手牌：點一下選起來、再點一下放下；按住滑過好幾張可以一次選（或一次放下）。
 * 觸控螢幕也能滑著選。
 */
export const MyCards = React.memo(function MyCards({ cards, selected, onSelect, faceUp, interactive, dealing, maxWidth }: MyCardsProps) {
    const drag = useRef<{ select: boolean; seen: Set<string> } | null>(null);
    const n = cards.length;
    const step = n > 1 ? Math.min(60, (maxWidth - CARD_W) / (n - 1)) : 0;

    useEffect(() => {
        const end = () => { drag.current = null; };
        window.addEventListener('pointerup', end);
        window.addEventListener('pointercancel', end);
        return () => {
            window.removeEventListener('pointerup', end);
            window.removeEventListener('pointercancel', end);
        };
    }, []);

    const apply = (id: string, select: boolean) => {
        onSelect(prev => {
            if (prev.has(id) === select) return prev;
            const next = new Set(prev);
            if (select) next.add(id);
            else next.delete(id);
            return next;
        });
    };

    const onPointerDown = (e: React.PointerEvent) => {
        if (!interactive || (e.pointerType === 'mouse' && e.button !== 0)) return;
        const id = cardUnder(e.clientX, e.clientY);
        if (!id) return;
        e.preventDefault();
        const select = !selected.has(id);
        drag.current = { select, seen: new Set([id]) };
        apply(id, select);
        playCardSound('select');
    };
    const onPointerMove = (e: React.PointerEvent) => {
        const d = drag.current;
        if (!d) return;
        const id = cardUnder(e.clientX, e.clientY);
        if (id && !d.seen.has(id)) {
            d.seen.add(id);
            apply(id, d.select);
        }
    };

    return (
        <div
            className="poker-hand flex items-end"
            style={{ gridTemplateColumns: `repeat(${n > 9 ? Math.ceil(n / 2) : Math.max(n, 1)}, 70px)`, touchAction: 'none', paddingTop: 34 }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
        >
            {cards.map((c, i) => (
                <PlayingCard
                    key={c.id}
                    card={faceUp ? c : null}
                    size="lg"
                    interactive={interactive}
                    onToggle={() => { apply(c.id, !selected.has(c.id)); playCardSound('select'); }}
                    selected={interactive && selected.has(c.id)}
                    className={dealing ? 'bt-deal-in' : undefined}
                    style={{ marginLeft: i === 0 ? 0 : step - CARD_W, zIndex: i, ...(dealing ? { animationDelay: `${250 + i * 55}ms` } : {}) }}
                />
            ))}
        </div>
    );
});
