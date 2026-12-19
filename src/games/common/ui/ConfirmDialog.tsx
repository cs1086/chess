import { useModalKeys } from '../../../components/Mahjong/useModalKeys';

interface ConfirmDialogProps {
    title: string;
    text: string;
    confirmLabel: string;
    cancelLabel: string;
    onConfirm: () => void;
    onCancel: () => void;
    danger?: boolean;
}

/** 確認視窗（認輸、離開）：Esc 或點外面就取消 */
export function ConfirmDialog({ title, text, confirmLabel, cancelLabel, onConfirm, onCancel, danger }: ConfirmDialogProps) {
    const dialogRef = useModalKeys(onCancel);
    return (
        <div className="bg-dialog-layer mj-fade-in" onClick={onCancel}>
            <div ref={dialogRef} role="alertdialog" aria-modal="true" aria-label={title} className="mj-panel mj-pop rounded-2xl p-6 w-[420px] text-center" onClick={e => e.stopPropagation()}>
                <div className="text-[22px] font-black text-[#ffe7a8] mb-2">{title}</div>
                <p className="text-[15px] text-[#e9dcc0] leading-relaxed mb-5">{text}</p>
                <div className="bg-dialog-actions flex gap-3 justify-center">
                    <button className="mj-btn mj-btn-pass h-11 px-6 text-[16px]" onClick={onCancel} autoFocus>{cancelLabel}</button>
                    <button className={`mj-btn ${danger ? 'bg-btn-danger' : 'mj-btn-hu'} h-11 px-6 text-[16px]`} onClick={onConfirm}>{confirmLabel}</button>
                </div>
            </div>
        </div>
    );
}
