import { useEffect, useRef } from 'react';
import { LoaderCircle, MonitorSmartphone, WifiOff } from 'lucide-react';

interface SessionKickedProps {
    userId: string;
    onResume: () => void;
    onLogout: () => void;
}

export function SessionKicked({userId, onResume, onLogout}: SessionKickedProps) {
    return <main className="club curtain">
        <section className="panel pause">
            <MonitorSmartphone size={36} />
            <h1>已在其他裝置登入</h1>
            <p>「{userId}」正在其他分頁或裝置使用。選擇在這裡繼續，另一邊的連線就會中斷。</p>
            <button className="btn gold" onClick={onResume}>在這裡繼續</button>
            <button className="btn" onClick={onLogout}>登出並切換 Google 帳號</button>
        </section>
    </main>;
}

export function Connection({error, reconnecting, unavailable, onLogout, onPractice}: {
    unavailable?: boolean;
    onPractice?: () => void; error: string | null; reconnecting?: boolean; onLogout: () => void;
}) {
    // 原本的建房或密碼視窗可能仍在瀏覽器最上層，離線期間也要攔截鍵盤和點擊。
    const ref = useRef<HTMLDialogElement>(null);
    useEffect(() => {
        const dialog = ref.current!;
        dialog.showModal();
        return () => dialog.close();
    }, []);
    return <dialog className="club curtain" ref={ref} onCancel={e => e.preventDefault()} aria-label="連線狀態">
        <section className="panel pause" role="status">
            {error ? <WifiOff size={34}/> : <LoaderCircle size={34} className="spin"/>}
            <h1>{unavailable ? '線上服務暫停' : error ? '連線失敗' : reconnecting ? '正在重新連線' : '正在連線'}</h1>
            <p>{error || (reconnecting ? '暫停操作中，連線恢復後會自動同步。' : '正在同步玩家資料和房間。')}</p>
            {onPractice && <button className={unavailable ? 'btn gold' : 'btn jade'} onClick={onPractice}>單機試打撞球</button>}
            {(error || reconnecting) && <button className={unavailable ? 'btn' : 'btn gold'} onClick={() => location.reload()}>重新載入</button>}
            <button className="btn" onClick={onLogout}>回到登入頁</button>
        </section>
    </dialog>;
}
