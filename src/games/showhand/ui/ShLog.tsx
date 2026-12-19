import React from 'react';
import { X } from 'lucide-react';
import { actionText, type ShowHandGameState } from '..';

const STREET_NAME = ['', '第 1 輪（2 張）', '第 2 輪（3 張）', '第 3 輪（4 張）', '第 4 輪（5 張）'];

/** 這一手的下注紀錄（新的在上面） */
export const ShLog = React.memo(function ShLog({ state, onClose }: { state: ShowHandGameState; onClose: () => void }) {
    const nameOf = (id: string) => state.players.find(p => p.id === id)?.name ?? '';
    const rows: { key: string; street?: number; text?: string; forced?: boolean; who?: string }[] = [];
    let street = 0;
    state.log.forEach((e, i) => {
        if (e.street !== street) {
            street = e.street;
            rows.push({ key: `s${i}`, street });
        }
        rows.push({ key: `e${i}`, who: nameOf(e.player), text: actionText(e), forced: e.forced });
    });
    rows.reverse();
    return (
        <div data-zone="log" className="mj-panel rounded-xl px-3 py-2" style={{ width: 236 }}>
            <div className="flex items-center justify-between text-[13px] font-bold text-[#ffe7a8] mb-1">
                <span>第 {state.handNo} 手 · 下注紀錄</span>
                <button className="opacity-70 hover:opacity-100" onClick={onClose} title="收起"><X size={14} /></button>
            </div>
            <div className="mj-scroll overflow-y-auto pr-1" style={{ maxHeight: 150 }}>
                {rows.length === 0 && <div className="text-[12.5px] text-[#cfc3a3] py-1">還沒有人下注</div>}
                {rows.map(r => r.street ? (
                    <div key={r.key} className="text-[11.5px] font-bold text-[#9fd3ff] mt-1">{STREET_NAME[r.street] ?? `第 ${r.street} 輪`}</div>
                ) : (
                    <div key={r.key} className="text-[12.5px] leading-[1.5] text-[#f3e9d2] flex gap-1 min-w-0">
                        <span className="truncate font-bold max-w-[110px]">{r.who}</span>
                        <span className="shrink-0">{r.text}</span>
                        {r.forced && <span className="shrink-0 text-[11px] text-[#ffb08a]">（代）</span>}
                    </div>
                ))}
            </div>
        </div>
    );
});
