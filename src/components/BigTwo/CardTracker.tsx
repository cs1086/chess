import React from 'react';
import { X } from 'lucide-react';
import type { BigTwoGameState } from '../../types';
import { RANKS, SUITS, SUIT_SYMBOL, cardId, playedCards, rankLabel } from '../../utils/bigTwoEngine';

interface CardTrackerProps {
    state: BigTwoGameState;
    /** 我的 id；觀戰時是 null（只扣掉打出去的牌） */
    viewerId: string | null;
    onClose: () => void;
}

/** 記牌器：每種點數還有幾張沒出現（扣掉已經打出去的、自己手上的），2 和 A 列出是哪幾張 */
export const CardTracker = React.memo(function CardTracker({ state, viewerId, onClose }: CardTrackerProps) {
    const gone = new Set(playedCards(state).map(c => c.id));
    const mine = new Set((state.players.find(p => p.id === viewerId)?.hand ?? []).map(c => c.id));
    const outside = (id: string) => !gone.has(id) && !mine.has(id);
    return (
        <div className="mj-panel mj-pop rounded-2xl px-3.5 pt-2.5 pb-3 w-[392px]">
            <div className="flex items-center mb-2">
                <div className="text-[14px] font-black text-[#ffe7a8]">記牌器</div>
                <div className="text-[12px] text-[#cbbf9f] ml-2">別人手上還有幾張</div>
                <span className="flex-1" />
                <button className="w-7 h-7 rounded-full grid place-items-center text-[#e9dcc0] hover:bg-white/10" onClick={onClose} title="收起記牌器"><X size={15} /></button>
            </div>
            <div className="grid gap-[3px]" style={{ gridTemplateColumns: 'repeat(13, 1fr)' }}>
                {RANKS.map(rank => {
                    const left = SUITS.filter(s => outside(cardId(s, rank))).length;
                    return (
                        <div key={rank} className={`rounded-md text-center py-1 ${left === 0 ? 'bg-black/25' : rank >= 14 ? 'bg-[#e9c46a]/20' : 'bg-white/[.07]'}`}>
                            <div className={`text-[13px] font-black ${left === 0 ? 'text-[#7f8a94]' : 'text-[#fff6df]'}`}>{rankLabel(rank)}</div>
                            <div className={`text-[15px] font-black tabular-nums ${left === 0 ? 'text-[#5d666f]' : left >= 3 ? 'text-[#ffd54a]' : 'text-[#e9dcc0]'}`}>{left}</div>
                        </div>
                    );
                })}
            </div>
            <div className="mt-2 flex gap-4 text-[13px] text-[#e9dcc0]">
                {[15, 14].map(rank => (
                    <div key={rank} className="flex items-center gap-1">
                        <span className="font-bold text-[#cbbf9f]">{rankLabel(rank)}：</span>
                        {[...SUITS].reverse().map(s => {
                            const out = outside(cardId(s, rank));
                            const red = s === 'hearts' || s === 'diamonds';
                            return (
                                <span key={s} className={`w-[22px] h-[22px] rounded grid place-items-center text-[15px] font-black ${out ? 'bg-[#fbf8f1]' : 'bg-white/10 line-through opacity-40'}`} style={{ color: out ? (red ? '#c81e33' : '#1b2230') : '#cbbf9f' }} title={out ? '還在別人手上' : '已經出了或在你手上'}>
                                    {SUIT_SYMBOL[s]}
                                </span>
                            );
                        })}
                    </div>
                ))}
            </div>
        </div>
    );
});
