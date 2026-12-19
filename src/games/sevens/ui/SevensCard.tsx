import { CardPips } from '../../../components/BigTwo/CardPips';
import React from 'react';
import { Crown, Gem, Swords } from 'lucide-react';
import { SUIT_SYMBOL, rankLabel, type SevensCard as Card } from '..';
import { SV_CARD_SIZES, type SvCardSize } from './layout';

interface SevensCardProps {
    /** null：牌背 */
    card: Card | null;
    size: SvCardSize;
    selected?: boolean;
    dim?: boolean;
    /** 可以出（輪到自己時） */
    playable?: boolean;
    /** 只有自己知道的死牌（接不上了） */
    dead?: boolean;
    interactive?: boolean;
    className?: string;
    style?: React.CSSProperties;
}

const COURT_ICON: Record<number, typeof Crown> = { 11: Swords, 12: Gem, 13: Crown };

/** 一張撲克牌（全部用 CSS 畫，依 size 等比例縮放；外觀和大老二同一套，7 有金框） */
export const SevensCard = React.memo(function SevensCard({ card, size, selected, dim, playable, dead, interactive, className = '', style }: SevensCardProps) {
    const [w, h] = SV_CARD_SIZES[size];
    const box = { '--cw': `${w}px`, '--ch': `${h}px`, ...style } as React.CSSProperties;
    if (!card) return <div className={`bt-card bt-back ${className}`} style={box} />;
    const red = card.suit === 'hearts' || card.suit === 'diamonds';
    const label = rankLabel(card.rank);
    const suit = SUIT_SYMBOL[card.suit];
    const Court = COURT_ICON[card.rank];
    const classes = [
        'bt-card',
        red ? 'is-red' : 'is-black',
        card.rank === 7 ? 'sv-seven' : '',
        selected ? 'is-selected' : '',
        dim ? 'is-dim' : '',
        playable ? 'sv-playable' : '',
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
                ) : card.rank === 1 ? (
                    <div className="bt-ace"><span className="bt-pip">{suit}</span></div>
                ) : size === 'lg' ? (
                    <CardPips rank={card.rank === 15 ? 2 : card.rank} suit={suit} />
                ) : (
                    <span className="bt-pip">{suit}</span>
                )}
            </div>
            {size === 'lg' && <div className="bt-corner bt-corner-br">{corner}</div>}
            {dead && <span className="sv-dead-tag">死</span>}
        </div>
    );
});
