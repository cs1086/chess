import { useState } from 'react';
import { X } from 'lucide-react';
import { useModalKeys } from '../../../components/Mahjong/useModalKeys';

export interface RulesTab {
    title: string;
    body: React.ReactNode;
}

/** 規則與操作說明（分頁），Esc 或點外面關閉 */
export function RulesDialog({ title, tabs, onClose }: { title: string; tabs: RulesTab[]; onClose: () => void }) {
    const [tab, setTab] = useState(0);
    const dialogRef = useModalKeys(onClose);
    return (
        <div className="bg-dialog-layer mj-fade-in" onClick={onClose}>
            <div ref={dialogRef} data-zone="rules" role="dialog" aria-modal="true" aria-label={title} className="mj-panel mj-pop rounded-2xl w-[760px] h-[600px] flex flex-col" onClick={e => e.stopPropagation()}>
                <div className="bg-rules-heading">
                    <div className="text-[22px] font-black text-[#ffe7a8] tracking-wider">{title}</div>
                    <div className="bg-tabs flex gap-1.5">
                        {tabs.map((t, i) => (
                            <button key={t.title} className={i === tab ? 'is-on' : ''} aria-pressed={i === tab} onClick={() => setTab(i)}>{t.title}</button>
                        ))}
                    </div>
                    <button className="mj-icon-btn px-2" onClick={onClose} aria-label="關閉" autoFocus><X size={18} /></button>
                </div>
                <div key={tab} className="bg-rules flex-1 overflow-y-auto mj-scroll px-6 py-3" tabIndex={0}>{tabs[tab].body}</div>
            </div>
        </div>
    );
}
