import React from 'react';
import { Crown, Gem, Swords } from 'lucide-react';
import type { BigTwoCard } from '../../types';
import { SUIT_SYMBOL, rankLabel } from '../../utils/bigTwoEngine';
import { CARD_SIZES, type CardSize } from './tableLayout';

interface PlayingCardProps {
    /** null：牌背 */
    card: BigTwoCard | null;
    size: CardSize;
    selected?: boolean;
    dim?: boolean;
    /** 桌上目前最大的那手 */
    top?: boolean;
    interactive?: boolean;
    className?: string;
    style?: React.CSSProperties;
}

const COURT_ICON: Record<number, typeof Crown> = { 11: Swords, 12: Gem, 13: Crown };

/** 一張撲克牌（全部用 CSS 畫，依 size 等比例縮放） */
export const PlayingCard = React.memo(function PlayingCard({ card, size, selected, dim, top, interactive, className = '', style }: PlayingCardProps) {
    const [w, h] = CARD_SIZES[size];
    const box = { '--cw': `${w}px`, '--ch': `${h}px`, ...style } as React.CSSProperties;
    if (!card) return <div className={`bt-card bt-back ${className}`} style={box} />;
    const red = card.suit === 'hearts' || card.suit === 'diamonds';
    const label = rankLabel(card.rank);
    const suit = SUIT_SYMBOL[card.suit];
    const Court = COURT_ICON[card.rank];
    const classes = [
        'bt-card',
        red ? 'is-red' : 'is-black',
        card.rank === 15 ? 'is-two' : '',
        selected ? 'is-selected' : '',
        dim ? 'is-dim' : '',
        top ? 'is-top' : '',
        interactive ? 'is-interactive' : '',
        className,
    ].filter(Boolean).join(' ');
    const corner = (
        <>
            <span className={`bt-rank ${card.rank === 10 ? 'is-ten' : ''}`}>{label}</span>
            <span className="bt-corner-suit">{suit}</span>
        </>
    );
    return (
        <div className={classes} style={box} data-card={card.id} aria-label={`${suit}${label}`}>
            <div className="bt-corner">{corner}</div>
            <div className="bt-center">
                {Court ? (
                    <div className="bt-court">
                        <Court />
                        <span className="bt-court-letter">{suit}</span>
                    </div>
                ) : card.rank === 14 ? (
                    <div className="bt-ace"><span className="bt-pip">{suit}</span></div>
                ) : (
                    <span className="bt-pip">{suit}</span>
                )}
            </div>
            {size !== 'xs' && <div className="bt-corner bt-corner-br">{corner}</div>}
        </div>
    );
});
