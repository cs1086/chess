import { useModalKeys } from './useModalKeys';

interface LeaveDialogProps {
    title: string;
    text: string;
    stayLabel: string;
    onStay: () => void;
    onLeave: () => void;
}

/** 「要離開牌局嗎？」確認視窗（麻將、大老二共用） */
export function LeaveDialog({ title, text, stayLabel, onStay, onLeave }: LeaveDialogProps) {
    const dialogRef = useModalKeys(onStay);
    return (
        <div className="absolute inset-0 z-[80] bg-black/60 grid place-items-center mj-fade-in" onClick={onStay}>
            <div ref={dialogRef} role="alertdialog" aria-modal="true" aria-label={title} className="mj-panel mj-pop rounded-2xl p-6 w-[420px] text-center" onClick={e => e.stopPropagation()}>
                <div className="text-[22px] font-black text-[#ffe7a8] mb-2">{title}</div>
                <p className="text-[15px] text-[#e9dcc0] leading-relaxed mb-5">{text}</p>
                <div className="flex gap-3 justify-center">
                    <button className="mj-btn mj-btn-pass h-11 px-6 text-[16px]" onClick={onStay}>{stayLabel}</button>
                    <button className="mj-btn mj-btn-leave h-11 px-6 text-[16px]" onClick={onLeave}>離開</button>
                </div>
            </div>
        </div>
    );
}
