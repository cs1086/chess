import { useState } from 'react';
import { ArrowRight, Bot, Radio, UserRound, UsersRound } from 'lucide-react';
import type { UserProfile } from '../../types';
import { ClubHeader, GameShelf } from '../Common/Club';

export function Auth({ onLogin, leaderboard, onPractice }: {
    onPractice: () => void; onLogin: (id: string) => void; leaderboard: UserProfile[];
}) {
    const [id, setId] = useState('');
    const [error, setError] = useState('');
    return <div className="club landing" data-emulator={import.meta.env.DEV && import.meta.env.VITE_DB_EMULATOR_PORT || undefined}>
        <ClubHeader leaderboard={leaderboard}/>
        <main className="frame">
            <div className="entry">
                <div className="still">
                    <img src={import.meta.env.BASE_URL + 'club.jpg'} alt="象棋、西洋棋、撲克牌、麻將與圍棋" width="1536" height="1024" />
                </div>
                <form className="panel enter-form" onSubmit={e => {
                    e.preventDefault();
                    const value = id.trim();
                    if (!value) setError('請先輸入玩家 ID');
                    else if (!/^[\u4e00-\u9fa5a-zA-Z0-9_-]+$/.test(value)) setError('只能使用中文、英文、數字、底線與連字號');
                    else if (/^bot_/i.test(value)) setError('bot_ 開頭的 ID 保留給電腦玩家');
                    else onLogin(value);
                }}>
                    <div className="ornament">♠ <b>♦</b> ♣ <b>♥</b></div>
                    <h1>歡迎入座</h1>
                    <p>選個名字，和朋友來一局。</p>
                    <label className="bar" htmlFor="player-id">玩家 ID <small>{id.length} / 15</small></label>
                    <div className="field">
                        <UserRound size={20}/>
                        <input id="player-id" maxLength={15} placeholder="輸入你的玩家 ID" value={id}
                            aria-invalid={!!error} autoComplete="username" onChange={e => {setId(e.target.value); setError('');}} />
                    </div>
                    {error && <span className="error" role="alert">{error}</span>}
                    <button className="btn gold">進入大廳<ArrowRight size={20}/></button>
                    <small>此瀏覽器會記住你的 ID</small>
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
