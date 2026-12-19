import { useEffect, useRef } from 'react';

// 結算上還可以開離開確認框。只有最上層視窗能處理按鍵。
const dialogs: symbol[] = [];

export function useModalKeys(onClose: () => void) {
    const dialogRef = useRef<HTMLDivElement>(null);
    const close = useRef(onClose);
    useEffect(() => {
        close.current = onClose;
    }, [onClose]);

    useEffect(() => {
        const id = Symbol();
        dialogs.push(id);
        const dialog = dialogRef.current;
        const previous = document.activeElement;
        const focusable = () => Array.from(dialog?.querySelectorAll<HTMLElement>(
            'button:enabled, a[href], input:enabled, select:enabled, [tabindex="0"]'
        ) ?? []).filter(el => !el.hidden && el.getClientRects().length > 0);
        if (dialog && !dialog.contains(previous)) focusable()[0]?.focus({ preventScroll: true });

        const onKey = (e: KeyboardEvent) => {
            if (dialogs[dialogs.length - 1] !== id || dialog?.closest('[inert]')) return;
            // 阻止牌桌的快捷鍵在視窗後方出牌或過牌。
            e.stopPropagation();
            if (e.key === 'Escape') {
                e.preventDefault();
                close.current();
            } else if (e.key === 'Tab' && dialog) {
                const elements = focusable();
                const first = elements[0];
                const last = elements[elements.length - 1];
                if (!first) return;
                if (!dialog.contains(document.activeElement) || document.activeElement === (e.shiftKey ? first : last)) {
                    e.preventDefault();
                    (e.shiftKey ? last : first).focus();
                }
            }
        };
        window.addEventListener('keydown', onKey, true);
        return () => {
            window.removeEventListener('keydown', onKey, true);
            const top = dialogs[dialogs.length - 1] === id;
            dialogs.splice(dialogs.indexOf(id), 1);
            if (top && dialog && previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
        };
    }, []);
    return dialogRef;
}
