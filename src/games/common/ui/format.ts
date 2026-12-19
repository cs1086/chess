/** 棋鐘顯示：9:42、1:05:00；不足一秒算一秒 */
export function formatClock(ms: number): string {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const ss = String(s).padStart(2, '0');
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** 離線多久：「0:45」；查不到上線紀錄（帳號資料不見了）回傳空字串 */
export function formatAway(ms: number): string {
    return Number.isFinite(ms) ? formatClock(ms) : '';
}
