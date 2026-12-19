import React, { useRef } from 'react';
import type { SevensCard as Card } from '..';
import { SevensCard } from './SevensCard';
import { cardLabel } from '..';
import { SV_CARD_SIZES } from './layout';

interface SevensHandProps {
    cards: Card[];
    /** 觀戰時是 false：只顯示牌背 */
    faceUp: boolean;
    /** 可以點（自己的牌、輪到自己、沒有託管） */
    interactive: boolean;
    selectedId: string | null;
    /** 輪到自己時：可以出的牌（發亮）、可以蓋的牌；其他的牌變暗 */
    playable: Set<string>;
    coverable: Set<string>;
    /** 只有自己知道的死牌 */
    dead: Set<string>;
    myTurn: boolean;
    dealing: boolean;
    maxWidth: number;
    onSelect: (id: string) => void;
    /** 點兩下：直接出這張（蓋牌一律要按按鈕確認） */
    onActivate: (id: string) => void;
}

const [CARD_W] = SV_CARD_SIZES.lg;

/** 我的手牌：輪到自己時，能出的牌會跳起來發亮；點一下選起來，點兩下直接出 */
export const SevensHand = React.memo(function SevensHand({
    cards, faceUp, interactive, selectedId, playable, coverable, dead, myTurn, dealing, maxWidth, onSelect, onActivate,
}: SevensHandProps) {
    const n = cards.length;
    const step = n > 1 ? Math.min(62, (maxWidth - CARD_W) / (n - 1)) : 0;
    const lastTap = useRef<{ id: string; at: number } | null>(null);
    const mustCover = myTurn && playable.size === 0;

    const onPointerDown = (e: React.PointerEvent, id: string) => {
        if (!interactive || (e.pointerType === 'mouse' && e.button !== 0)) return;
        e.preventDefault();
        const now = e.timeStamp;
        const prev = lastTap.current;
        lastTap.current = { id, at: now };
        if (prev && prev.id === id && now - prev.at < 380) {
            lastTap.current = null;
            onActivate(id);
            return;
        }
        onSelect(id);
    };

    return (
        <div className="poker-hand flex items-end" style={{ gridTemplateColumns: `repeat(${n > 9 ? Math.ceil(n / 2) : Math.max(n, 1)}, 70px)`, paddingTop: 34 }}>
            {cards.map((c, i) => {
                const canPlay = myTurn && playable.has(c.id);
                const canCover = mustCover && coverable.has(c.id);
                const dim = faceUp && myTurn && !canPlay && !canCover;
                return (
                    <div
                        key={c.id}
                        tabIndex={interactive ? 0 : undefined} role={interactive ? 'button' : undefined}
                        aria-label={interactive ? cardLabel(c) : undefined}
                        aria-pressed={interactive ? selectedId === c.id : undefined}
                        onKeyDown={interactive ? e => {
                            if (e.key !== 'Enter' && e.key !== ' ') return;
                            e.preventDefault();
                            e.stopPropagation();
                            if (e.repeat) return;
                            if (e.key === 'Enter' && canPlay && selectedId === c.id) onActivate(c.id);
                            else onSelect(c.id);
                        } : undefined}
                        onPointerDown={e => onPointerDown(e, c.id)}
                        style={{ marginLeft: i === 0 ? 0 : step - CARD_W, zIndex: i, touchAction: 'manipulation' }}
                        className="relative"
                    >
                        <SevensCard
                            card={faceUp ? c : null}
                            size="lg"
                            interactive={interactive}
                            selected={interactive && selectedId === c.id}
                            playable={canPlay}
                            dim={dim}
                            dead={faceUp && dead.has(c.id)}
                            className={dealing ? 'bt-deal-in' : undefined}
                            style={dealing ? { animationDelay: `${250 + i * 55}ms` } : undefined}
                        />
                    </div>
                );
            })}
        </div>
    );
});
