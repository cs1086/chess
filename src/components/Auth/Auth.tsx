import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Bot, Radio, UserRound, UsersRound } from 'lucide-react';
import { embeddedBrowser, externalLink, loginProblem } from '../../firebase/browser';
import { login, db } from '../../firebase/config';
import { denied, registerPlayer } from '../../firebase/accounts';
import { ClubHeader, GameShelf } from '../Common/Club';

export function Auth({ onPractice, uid, onRegistered, onLogout }: {
    onPractice: () => void; uid?: string; onRegistered?: (id: string) => void; onLogout?: () => void;
}) {
    const [id, setId] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [copied, setCopied] = useState(false);
    const app = embeddedBrowser(navigator.userAgent);
    const cooldown = useRef<number | undefined>(undefined);
    const attempt = useRef(0);
    useEffect(() => () => clearTimeout(cooldown.current), []);
    const signIn = () => {
        const current = ++attempt.current;
        setBusy(true);
        setError('');
        // 關閉視窗後 SDK 可能還在等待回應，允許玩家稍後重新選帳號。
        cooldown.current = window.setTimeout(() => setBusy(false), 1000);
        login().catch(error => {
            if (attempt.current === current) setError(loginProblem(error));
        });
    };
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(location.href);
            setCopied(true);
        } catch {
            setError('請長按複製網址 ' + location.href);
        }
    };
    const register = async () => {
        if (!uid || busy) return;
        const value = id.trim();
        if (!value) return setError('請先輸入玩家 ID');
        if (!/^[一-龥a-zA-Z0-9_-]{1,15}$/.test(value)) return setError('只能使用中文、英文、數字、底線與連字號');
        if (/^bot_/i.test(value)) return setError('bot_ 開頭的 ID 保留給電腦玩家');
        setBusy(true);
        try {
            const registered = await registerPlayer(db, uid, value);
            onRegistered?.(registered);
        } catch (e) {
            setError(denied(e) ? '這個 ID 已經有人使用，或是保留給別人，請換一個' : '無法登記玩家 ID，請稍後再試。');
        } finally {
            setBusy(false);
        }
    };
    return <div className="club landing" data-emulator={import.meta.env.DEV && import.meta.env.VITE_DB_EMULATOR_PORT || undefined}>
        <ClubHeader leaderboard={[]}/>
        <main className="frame">
            <div className="entry">
                <div className="still">
                    <img src={import.meta.env.BASE_URL + 'club.jpg'} alt="象棋、西洋棋、撲克牌、麻將與圍棋" width="1536" height="1024" />
                </div>
                <form className="panel enter-form" onSubmit={e => { e.preventDefault(); void register(); }}>
                    <div className="ornament">♠ <b>♦</b> ♣ <b>♥</b></div>
                    <h1>{uid ? '設定玩家 ID' : '歡迎入座'}</h1>
                    {uid ? <>
                        <p>玩家 ID 取好後就不能更改。</p>
                        <label className="bar" htmlFor="player-id">玩家 ID <small>{id.length} / 15</small></label>
                        <div className="field">
                            <UserRound size={20}/>
                            <input id="player-id" maxLength={15} placeholder="輸入你的玩家 ID" value={id}
                                disabled={busy} aria-invalid={!!error} autoComplete="off"
                                onChange={e => {setId(e.target.value); setError('');}} />
                        </div>
                        <button className="btn gold" disabled={busy}>進入大廳<ArrowRight size={20}/></button>
                        <button type="button" className="btn" onClick={onLogout}>登出並切換 Google 帳號</button>
                    </> : <>
                        <p>其他玩家看不到你的 Google 名稱和信箱。</p>
                        {app ? <>
                            <p>這個 App 的內建瀏覽器無法使用 Google 登入，請用手機的瀏覽器開啟。</p>
                            {app === 'line'
                                ? <a className="btn gold" href={externalLink(location.href)}>用手機瀏覽器開啟</a>
                                : <button type="button" className="btn gold" onClick={copy}>{copied ? '已複製網址' : '複製網址'}</button>}
                        </> : <button type="button" className="btn gold" disabled={busy} onClick={signIn}>
                            使用 Google 登入<ArrowRight size={20}/>
                        </button>}
                    </>}
                    {error && <span className="error" role="alert">{error}</span>}
                </form>
            </div>
            <section className="collection">
                <div className="bar">
                    <h2>遊戲一覽</h2>
                    <div className="features row">
                        <span><UsersRound/>多人對戰</span><span><Bot/>電腦陪玩</span><span><Radio/>即時觀戰</span>
                    </div>
                </div>
                <GameShelf onPractice={onPractice}/>
            </section>
        </main>
    </div>;
}
