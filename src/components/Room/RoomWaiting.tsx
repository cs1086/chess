
import { useState } from 'react';
import type { Room, UserProfile, ChatMessage } from '../../types';
import type { UserMap } from '../../firebase/roomPresence';
import { GAME_CONFIGS } from '../../utils/gameConfig';
import { RoomChat } from './RoomChat';
import { GameSettings } from './GameSettings';
import { Piece, Modal } from '../Common/Club';
import { Crown, Bot, UsersRound, UserRoundPlus, UserMinus, LogOut, Play, Eye } from 'lucide-react';

interface RoomWaitingProps {
    room: Room;
    currentUser: UserProfile;
    /** 每個玩家最新的戰績；查不到（電腦、舊資料）就用房間名單裡的 */
    records?: Record<string, { wins: number; losses: number }>;
    presence?: UserMap;
    messages: ChatMessage[];
    onLeave: () => void;
    onStartGame: () => void;
    onKickUser: (userId: string) => void;
    onSendMessage: (content: string) => void;
    onToggleReady: () => void;
    /** 觀戰的人坐下來當玩家 */
    onTakeSeat: () => void;
    /** 房主改遊戲設定（棋類的時間、電腦棋力） */
    onChangeSettings?: (change: { options?: Record<string, string>; fillWithBots?: boolean }) => void;
}

export function RoomWaiting({
    room, currentUser, records, presence, messages, onLeave, onStartGame, onKickUser, onSendMessage, onToggleReady, onTakeSeat, onChangeSettings
}: RoomWaitingProps) {
    const isHost = room.hostId === currentUser.id;
    const {players, spectators} = room;
    const me = players.find(p => p.id === currentUser.id);
    const short = room.fillWithBots ? 0 : Math.max(0, room.minPlayers - players.length);
    const waiting = players.filter(p => p.id !== room.hostId && !p.isReady).length;
    const [removing, setRemoving] = useState<UserProfile>();
    const [starting, setStarting] = useState(false);
    const kick = (p: UserProfile) => isHost && p.id !== currentUser.id &&
        <button className="remove" aria-label={'請出 ' + p.name} title="請出房間" onClick={() => setRemoving(p)}><UserMinus size={16}/></button>;

    return <div className="club">
        <header className="club-header"><div className="frame bar">
            <div className="wordmark"><img width="44" height="44" src={import.meta.env.BASE_URL + 'mark.svg'} alt=""/>棋聚<span>等待室</span></div>
            <button onClick={onLeave} className="btn"><LogOut size={17}/>離開房間</button>
        </div></header>
        <main className="frame waiting">
            <div className="room-top row">
                <Piece game={room.gameType}/>
                <div><h1>{GAME_CONFIGS[room.gameType].name.split(' ')[0]}</h1>
                    <p>{room.name} · {room.allowSpectators ? '開放觀戰' : '不開放觀戰'}{room.password && ' · 密碼房'}</p></div>
            </div>
            <div className="layout">
                <div className="stack">
                    <section className="panel seats">
                        <h2><UsersRound/>玩家席位 <em>{players.length} / {room.maxPlayers}</em></h2>
                        <div className="seat-list">
                            {Array.from({length: room.maxPlayers}, (_,i) => {
                                const p = players[i];
                                const record = p && (records?.[p.id] ?? p);
                                const offline = p && presence?.[p.id]?.isOnline === false;
                                const host = p?.id === room.hostId;
                                return p ? <div key={p.id} className="seat row">
                                    <div className="avatar">{p.name[0]}</div>
                                    <div className="seat-name">
                                        <b>{p.name}{p.id === currentUser.id && '（你）'}</b>
                                        <small>{offline && <strong className="offline">離線 · </strong>}{record.wins || 0} 勝 · {record.losses || 0} 敗</small>
                                    </div>
                                    <span className={host ? 'host tag' : p.isReady ? 'ready tag' : 'tag'}>
                                        {host ? <><Crown size={14}/>房主</> : p.isReady ? '已準備' : '未準備'}
                                    </span>
                                    {kick(p)}
                                </div> : <div key={i} className="seat vacancy row">
                                    {room.fillWithBots ? <><Bot/>電腦補位</> : <><UserRoundPlus/>等待玩家加入</>}
                                </div>;
                            })}
                        </div>
                        {room.allowSpectators && <div className="watchers row">
                            <Eye size={17}/>觀戰 {spectators.length}
                            {spectators.map(p => <span key={p.id} className="row">{p.name}{presence?.[p.id]?.isOnline === false && <small className="offline">離線</small>}{kick(p)}</span>)}
                        </div>}
                        <div className="bar start">
                            <p>{!me ? '你正在觀戰' : short ? `還差 ${short} 位玩家` : waiting ? `還有 ${waiting} 人未準備` : '準備就緒'}</p>
                            {isHost ? <button className="btn gold" disabled={!!short || !!waiting || starting}
                                onClick={async () => {setStarting(true); try {await onStartGame();} finally {setStarting(false);}}}>
                                <Play size={17}/>{starting ? '開局中…' : '開始遊戲'}</button>
                                : me ? <button className={'btn ' + (me.isReady ? '' : 'gold')} onClick={onToggleReady}>
                                    {me.isReady ? '取消準備' : '準備'}</button>
                                : <button className="btn gold" onClick={onTakeSeat} disabled={players.length >= room.maxPlayers}>
                                    {players.length >= room.maxPlayers ? '已滿座' : '加入座位'}</button>}
                        </div>
                    </section>
                    {onChangeSettings && <GameSettings room={room} isHost={isHost} onChange={onChangeSettings}/>}
                </div>
                <RoomChat messages={messages} currentUser={currentUser} onSendMessage={onSendMessage}/>
            </div>
        </main>
        {removing && <Modal title="請出房間" onClose={() => setRemoving(undefined)}>
            <p>確定要請「{removing.name}」離開房間嗎？</p>
            <div className="actions row">
                <button className="btn" onClick={() => setRemoving(undefined)}>取消</button>
                <button className="btn gold" onClick={() => {onKickUser(removing.id); setRemoving(undefined);}}>確認請出</button>
            </div>
        </Modal>}
    </div>;
}
