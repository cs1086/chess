export function embeddedBrowser(ua: string) {
    if (/\bLine\//i.test(ua)) return 'line';
    if (/FBAN|FBAV|FB_IAB|FB4A|FBIOS|Messenger|Instagram|MicroMessenger|WeChat/i.test(ua)
        || /Android.*(?:;\s*wv\b|Version\/4\.0.*Chrome\/)/i.test(ua)) return 'embedded';
    return null;
}

export function externalLink(href: string) {
    const url = new URL(href);
    url.searchParams.set('openExternalBrowser', '1');
    return url.href;
}

export function loginProblem(error: unknown) {
    const code = (error as { code?: string })?.code;
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request' || code === 'auth/user-cancelled') return '';
    if (code === 'auth/popup-blocked') return '瀏覽器擋住了登入視窗，請允許彈出式視窗後再試。';
    if (code === 'auth/network-request-failed') return '網路連線失敗，請檢查網路後再試。';
    return 'Google 登入失敗，請稍後再試。';
}
