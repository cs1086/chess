/*
 * 棋盤的鍵盤操作（方向鍵移動游標、Enter／空白鍵落子）和畫面上的按鈕共用同一組按鍵。
 * 規則：用滑鼠點過的按鈕不搶 Enter／空白鍵（交給棋盤），用 Tab 移過去的按鈕才接手；
 * 用方向鍵操作棋盤時也把焦點從按鈕移開。
 * 不能用 :focus-visible 判斷：一按鍵盤，瀏覽器就會讓滑鼠點過的按鈕也變成 :focus-visible。
 */

const isField = (el: Element) => el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

/** 最近一次是不是用 Tab 移動焦點，和那時候拿到焦點的元素 */
let tabbing = false;
let tabFocused: Element | null = null;
if (typeof window !== 'undefined') {
    window.addEventListener('keydown', e => {
        if (e.key === 'Tab') tabbing = true;
    }, true);
    window.addEventListener('pointerdown', () => {
        tabbing = false;
        tabFocused = null;
    }, true);
    window.addEventListener('focusin', e => {
        tabFocused = tabbing && e.target instanceof Element ? e.target : null;
    }, true);
}

/** 放掉按鈕上的焦點（輸入框不動）：棋盤接手按鍵時呼叫，按鍵放開時才不會按到按鈕 */
export function releaseButtonFocus(): void {
    const a = document.activeElement;
    if (a instanceof HTMLElement && a !== document.body && !isField(a)) a.blur();
}

/** 這個按鍵的目標是不是用 Tab 移過去的按鈕；是的話 Enter／空白鍵交給按鈕 */
export function keyboardFocusedControl(target: EventTarget | null): boolean {
    if (!(target instanceof Element) || !tabFocused) return false;
    const control = target.closest('button, a[href], [role="button"], summary');
    return !!control && control === tabFocused;
}

/** 正在輸入文字（聊天框等）：棋盤不處理按鍵 */
export const isTypingTarget = (t: EventTarget | null) => t instanceof Element && isField(t);
