import { CardPips } from '../../../components/BigTwo/CardPips';
import React from 'react';
import { Crown, Gem, Swords } from 'lucide-react';
import { SUIT_SYMBOL, rankLabel, type ShowHandCard as Card } from '..';
import { SH_CARD_SIZES, type ShCardSize } from './layout';

interface ShCardProps {
    /** null：牌背 */
    card: Card | null;
    size: ShCardSize;
    /** 自己的底牌（只有自己看得到） */
    hole?: boolean;
    /** 棄牌：變暗 */
    dim?: boolean;
    /** 牌型裡用到的牌（開牌時） */
    highlight?: boolean;
    selected?: boolean;
    interactive?: boolean;
    className?: string;
    style?: React.CSSProperties;
}

const COURT_ICON: Record<number, typeof Crown> = { 11: Swords, 12: Gem, 13: Crown };

/** 一張撲克牌（全部用 CSS 畫，依 size 等比例縮放；外觀和大老二、牌七同一套） */
export const ShCard = React.memo(function ShCard({ card, size, hole, dim, highlight, selected, interactive, className = '', style }: ShCardProps) {
    const [w, h] = SH_CARD_SIZES[size];
    const box = { '--cw': `${w}px`, '--ch': `${h}px`, ...style } as React.CSSProperties;
    if (!card) return <div className={`bt-card bt-back ${dim ? 'is-dim' : ''} ${className}`} style={box} data-back="1" />;
    const red = card.suit === 'hearts' || card.suit === 'diamonds';
    const label = rankLabel(card.rank);
    const suit = SUIT_SYMBOL[card.suit];
    const Court = COURT_ICON[card.rank];
    const classes = [
        'bt-card',
        red ? 'is-red' : 'is-black',
        hole ? 'sh-hole' : '',
        dim ? 'is-dim' : '',
        highlight ? 'sh-hl' : '',
        selected ? 'is-selected' : '',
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
        <div className={classes} style={box} data-card={card.id} aria-label={`${hole ? '底牌 ' : ''}${suit}${label}`}>
            <div className="bt-corner">{corner}</div>
            <div className="bt-center">
                {Court ? (
                    <div className="bt-court">
                        <Court />
                        <span className="bt-court-letter">{suit}</span>
                    </div>
                ) : card.rank === 14 ? (
                    <div className="bt-ace"><span className="bt-pip">{suit}</span></div>
                ) : size === 'lg' ? (
                    <CardPips rank={card.rank === 15 ? 2 : card.rank} suit={suit} />
                ) : (
                    <span className="bt-pip">{suit}</span>
                )}
            </div>
            {size !== 'sm' && <div className="bt-corner bt-corner-br">{corner}</div>}
            {hole && <span className="sh-hole-tag">底</span>}
        </div>
    );
});
