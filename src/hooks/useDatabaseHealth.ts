import { useEffect, useState } from 'react';

const emulator = import.meta.env.DEV && import.meta.env.VITE_DB_EMULATOR_PORT;
const databaseURL = import.meta.env.VITE_FIREBASE_DATABASE_URL as string | undefined;

function deactivated(body: string): boolean {
    // Firebase REST 通常回傳 { error: "…" }，也接受相同的純文字訊息。
    let message: unknown = body;
    try {
        const data = JSON.parse(body);
        message = typeof data === 'string' ? data : data?.error;
    } catch {
        // 純文字回應仍須符合完整的停用訊息。
    }
    return typeof message === 'string' && /^The Firebase database '[^']+' has been deactivated\.?$/i.test(message.trim());
}

/** SDK 未連線時才診斷。斷網、權限錯誤、一般的 HTTP 423 都不能當成資料庫已停用。 */
export function useDatabaseHealth(connected: boolean | null): boolean {
    const waiting = connected !== true;
    const [disabled, setDisabled] = useState(false);

    useEffect(() => {
        if (!waiting || emulator || !databaseURL) return;
        const base = databaseURL.replace(/\/+$/, '');
        let confirmed = false;
        let stopped = false;
        let request: AbortController | undefined;

        async function probe() {
            const controller = new AbortController();
            request = controller;
            const timeout = window.setTimeout(() => controller.abort(), 8000);
            try {
                const response = await fetch(`${base}/users/chessConnectionProbe_${Date.now()}.json`, {
                    method: 'GET', cache: 'no-store', credentials: 'omit', signal: controller.signal,
                });
                const body = await response.text();
                if (stopped || controller.signal.aborted) return;
                if (response.status === 423 && deactivated(body)) {
                    confirmed = true;
                    setDisabled(true);
                } else if (confirmed && response.status === 200 && body.trim() === 'null') {
                    // 只有成功讀取不存在的節點才證明資料庫已恢復。排除代理伺服器的登入頁等回應。
                    window.location.reload();
                    return;
                }
            } catch {
                // 無法確定資料庫狀態，交由 SDK 繼續重連。
            } finally {
                window.clearTimeout(timeout);
            }
            if (!stopped) timer = window.setTimeout(probe, 30_000);
        }

        let timer = window.setTimeout(probe, 3000);
        return () => {
            stopped = true;
            window.clearTimeout(timer);
            request?.abort();
            setDisabled(false);
        };
    }, [waiting]);

    return waiting && disabled;
}
