import React from 'react';
import { X } from 'lucide-react';
import { SPADE_SEVEN, cardLabel, isSevensBot, type SevensLogView } from '..';

/** 這一局的出牌紀錄（最新的在上面）；蓋牌只寫「蓋了一張牌」，看不到牌面 */
export const SevensLog = React.memo(function SevensLog({ log, onClose }: { log: SevensLogView[]; onClose: () => void }) {
    const items = log.map((m, i) => ({ m, i })).reverse();
    return (
        <div data-zone="log" className="mj-panel rounded-xl flex flex-col overflow-hidden" style={{ width: 252, maxHeight: 156 }}>
            <div className="flex items-center justify-between pl-3 pr-1.5 pt-1.5 pb-1 text-[12.5px] font-bold text-[#cfc3a3]">
                <span>出牌紀錄（最新在上）</span>
                <button className="w-6 h-6 grid place-items-center rounded-full hover:bg-white/10" onClick={onClose} title="收起紀錄"><X size={14} /></button>
            </div>
            <div className="overflow-y-auto mj-scroll pl-3 pr-2 pb-2 text-[13px] leading-[1.6]">
                {items.map(({ m, i }) => {
                    const red = m.cardObj && (m.cardObj.suit === 'hearts' || m.cardObj.suit === 'diamonds');
                    const standIn = m.auto && m.card !== SPADE_SEVEN && !isSevensBot(m.playerId);
                    return (
                        <div key={i} className={`flex items-baseline gap-1 min-w-0 ${i === log.length - 1 ? 'text-[#fff6df]' : 'text-[#d9ccad]'}`}>
                            <span className="truncate max-w-[110px] font-bold">{m.name}</span>
                            {m.cardObj
                                ? <span className="shrink-0">出 <b className={red ? 'text-[#ff8b8b]' : 'text-[#f6f1e4]'}>{cardLabel(m.cardObj)}</b></span>
                                : <span className="shrink-0 text-[#ffc4dc]">蓋了一張牌</span>}
                            {m.finish ? <span className="shrink-0 text-[11.5px] text-[#a99d80]">自動</span> : standIn ? <span className="shrink-0 text-[11.5px] text-[#a99d80]">代打</span> : null}
                        </div>
                    );
                })}
                {items.length === 0 && <div className="text-[#a99d80]">還沒有人出牌</div>}
            </div>
        </div>
    );
});
