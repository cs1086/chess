import { useState } from 'react';
import type { Room, UserProfile, GameType } from '../../types';
import { GAME_CONFIGS } from '../../utils/gameConfig';
import { ArrowRight, DoorOpen, Eye, Lock, Plus, Search, UsersRound } from 'lucide-react';
import { ClubHeader, GameShelf, Modal, Piece } from '../Common/Club';
import { CreateRoomModal, type CreateRoomModalProps } from './CreateRoomModal';

interface LobbyProps {
    user: UserProfile;
    leaderboard: UserProfile[];
    rooms: Room[];
    onCreateRoom: CreateRoomModalProps['onCreate'];
    onJoinRoom: (roomId: string, password?: string, watch?: boolean) => void;
    onClearGames: () => void;
    onClearUsers: () => void;
    onClearStats: () => void;
    onLogout: () => void;
    isAdmin: boolean;
}

export function Lobby({user, rooms, leaderboard, onCreateRoom, onJoinRoom, onClearGames, onClearUsers, onClearStats, onLogout, isAdmin}: LobbyProps) {
    const [creating, create] = useState<GameType>();
    const [game, filter] = useState('');
    const [search, setSearch] = useState('');
    const [locked, unlock] = useState<{room: Room; watch: boolean}>();
    const list = rooms.filter(r => (!game || r.gameType === game) &&
        [r.name, r.hostId, GAME_CONFIGS[r.gameType].name, ...r.players.map(p => p.name)]
            .some(s => s?.toLowerCase().includes(search.trim().toLowerCase())))
        .sort((a, b) => b.createdAt - a.createdAt);
    const enter = (room: Room, watch: boolean) => room.password ? unlock({room, watch}) : onJoinRoom(room.id, undefined, watch);
    const newRoom = () => create((game || 'chinese_dark_chess') as GameType);
    return <div className="club">
        <ClubHeader user={user} logout={onLogout} leaderboard={leaderboard}/>
        <main className="frame hall">
            <section>
                <div className="bar">
                    <div><h1>遊戲大廳</h1><p>選擇遊戲開桌，或加入下方的房間。</p></div>
                    <button className="btn gold" onClick={newRoom}><Plus size={18}/>建立房間</button>
                </div>
                <GameShelf onSelect={create}/>
            </section>
            <section className="rooms">
                <div className="bar tools">
                    <h2>線上房間 <em>{list.length}</em></h2>
                    <div className="row">
                        <div className="field"><Search size={17}/><input type="search" value={search} aria-label="搜尋房間"
                            onChange={e => setSearch(e.target.value)} placeholder="搜尋玩家或房間"/></div>
                        <select aria-label="篩選遊戲" value={game} onChange={e => filter(e.target.value)}>
                            <option value="">全部遊戲</option>
                            {Object.entries(GAME_CONFIGS).map(([id, cfg]) => <option key={id} value={id}>{cfg.name.split(' ')[0]}</option>)}
                        </select>
                    </div>
                </div>
                {!list.length ? <div className="empty panel">
                    <DoorOpen size={36}/>
                    <h3>{rooms.length ? '找不到符合的房間' : '目前沒有開放的房間'}</h3>
                    {rooms.length ? <button onClick={() => {filter('');setSearch('');}}>清除篩選</button> :
                        <button onClick={newRoom}>開第一桌，邀請好友或與電腦對戰 <ArrowRight size={15}/></button>}
                </div> : <div className="room-list">
                    {list.map(r => {
                        const canJoin = r.status === 'waiting' && r.players.length < r.maxPlayers;
                        return <article className="panel" key={r.id}>
                            <div className="bar">
                                <div className="row"><Piece game={r.gameType}/><div>
                                    <h3>{GAME_CONFIGS[r.gameType].name.split(' ')[0]} {r.password && <Lock size={15}/>}</h3>
                                    <p>{r.name || r.hostId}</p>
                                </div></div>
                                <span className={'tag' + (canJoin ? ' ready' : '')}>{canJoin ? '等待中' : r.status === 'playing' ? '對局中' : r.status === 'ended' ? '已結束' : '已滿座'}</span>
                            </div>
                            <div className="row people"><UsersRound size={16}/>{r.players.length}/{r.maxPlayers}
                                <span>{r.players.map(p => p.name).join('、')}</span></div>
                            <div className="row">
                                {r.allowSpectators && <button className="btn" onClick={() => enter(r,true)}><Eye size={17}/>觀戰 {r.spectators.length}</button>}
                                {(canJoin || !r.allowSpectators) && <button className="btn jade" disabled={!canJoin}
                                    onClick={() => enter(r,false)}>{canJoin ? '加入房間' : '未開放觀戰'}</button>}
                            </div>
                        </article>;
                    })}
                </div>}
            </section>
            {isAdmin && <div className="row admin">
                <button className="btn" onClick={onClearGames}>清除遊戲</button>
                <button className="btn" onClick={onClearUsers}>清除用戶</button>
                <button className="btn" onClick={onClearStats}>重置戰績</button>
            </div>}
        </main>
        {creating && <CreateRoomModal initial={creating} onClose={() => create(undefined)} onCreate={onCreateRoom}/>}
        {locked && <Modal title="輸入房間密碼" onClose={() => unlock(undefined)}>
            <form className="stack" onSubmit={e => {
                e.preventDefault();
                onJoinRoom(locked.room.id, String(new FormData(e.currentTarget).get('password')), locked.watch);
                unlock(undefined);
            }}>
                <label>{locked.room.name}<input aria-label="房間密碼" name="password" type="password" required autoFocus placeholder="房間密碼"/></label>
                <button className="btn gold">{locked.watch ? '進入觀戰' : '加入房間'}</button>
            </form>
        </Modal>}
    </div>;
}
