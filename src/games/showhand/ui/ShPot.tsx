import React from 'react';
import { formatChips } from './timing';

interface ShPotProps {
    total: number;
    /** 主池、邊池（只有自由全下制才會有邊池） */
    pots: { amount: number }[];
    headline: string;
    /** 第幾輪、上限之類的小字 */
    info: string;
    /** 輪到誰 */
    turnText: string;
    locked: boolean;
}

/** 桌子中央：場次、彩池（籌碼堆）、這一輪的上限、輪到誰 */
export const ShPot = React.memo(function ShPot({ total, pots, headline, info, turnText, locked }: ShPotProps) {
    const coins = total > 0 ? Math.min(9, 2 + Math.floor(Math.log2(Math.max(1, total / 100)))) : 0;
    return (
        <div data-zone="center" className="absolute text-center pointer-events-none" style={{ left: 640, top: 226, transform: 'translateX(-50%)', width: 420 }}>
            <div className="text-[13px] font-bold tracking-[0.18em] text-[#cfe9d8]/80 whitespace-nowrap">{headline}</div>
            <div className="mt-2 flex items-center justify-center gap-3">
                <div className="sh-pile" aria-hidden>
                    {Array.from({ length: coins }, (_, i) => (
                        <span key={i} className={`sh-pile-coin c${i % 3}`} style={{ left: (i % 3) * 13 + (i >= 6 ? 6 : 0), bottom: Math.floor(i / 3) * 7 }} />
                    ))}
                </div>
                <div className="text-left">
                    <div className="text-[12px] font-bold text-[#cfe9d8]/80 leading-none">彩池</div>
                    <div className="text-[30px] font-black tabular-nums text-[#ffe7a8] leading-tight" data-pot={total} style={{ textShadow: '0 2px 8px rgba(0,0,0,.55)' }}>
                        {formatChips(total)}
                    </div>
                </div>
            </div>
            {pots.length > 1 && (
                <div className="mt-1 text-[12.5px] font-bold text-[#ffe7a8]/85 whitespace-nowrap">
                    {pots.map((p, i) => `${i === 0 ? '主池' : `邊池 ${i}`} ${formatChips(p.amount)}`).join(' · ')}
                </div>
            )}
            {info && <div className={`mt-1 text-[13px] font-bold whitespace-nowrap ${locked ? 'text-[#ffb08a]' : 'text-[#cfe9d8]/85'}`}>{info}</div>}
            {turnText && (
                <div key={turnText} className="mt-1 text-[16px] font-black text-[#fff1c8] whitespace-nowrap mj-fade-in" style={{ textShadow: '0 2px 6px rgba(0,0,0,.6)' }}>
                    {turnText}
                </div>
            )}
        </div>
    );
});
