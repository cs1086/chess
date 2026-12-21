import { Suspense, lazy, useState, type ReactNode } from 'react';
import { useFirebase, SESSION_KICKED_KEY, USER_ID_KEY } from './hooks/useFirebase';
import { useDatabaseHealth } from './hooks/useDatabaseHealth';
import { Auth } from './components/Auth/Auth';
import { Connection, SessionKicked } from './components/Auth/SessionKicked';
import { Toast } from './components/Common/Toast';
import { Lobby } from './components/Home/Lobby';
import { RoomWaiting } from './components/Room/RoomWaiting';
import { BoardGameView } from './games/BoardGameView';
import { isBoardGame } from './games/registry';
import { GameLoading } from './components/GameLoading';

const PoolGame = lazy(() => import('./games/pool/PoolGame').then(m => ({ default: m.PoolGame })));
const LocalPool = lazy(() => import('./games/pool/PoolGame').then(m => ({ default: m.LocalPool })));
const SevensGame = lazy(() => import('./games/sevens/ui/SevensGame').then(m => ({ default: m.SevensGame })));
const ShowHandGame = lazy(() => import('./games/showhand/ui/ShowHandGame').then(m => ({ default: m.ShowHandGame })));
const WerewolfGame = lazy(() => import('./games/werewolf/ui/WerewolfGame').then(m => ({ default: m.WerewolfGame })));
const MahjongGame = lazy(() => import('./components/Mahjong/MahjongGame').then(m => ({ default: m.MahjongGame })));
const BigTwoGame = lazy(() => import('./components/BigTwo/BigTwoGame').then(m => ({ default: m.BigTwoGame })));

export default function App() {
  const [practice, setPractice] = useState(() => new URLSearchParams(location.search).get('practice') === 'pool');
  if (practice) return <Suspense fallback={<div className="club curtain">準備球桌中…</div>}>
    <LocalPool onExit={() => {
      const url = new URL(location.href);
      url.searchParams.delete('practice');
      location.replace(url);
    }} />
  </Suspense>;
  return <OnlineSession onPractice={() => setPractice(true)} />;
}

function OnlineSession({onPractice}: {onPractice: () => void}) {
  const [id, setId] = useState(() => localStorage.getItem(USER_ID_KEY));
  const kicked = !!id && sessionStorage.getItem(SESSION_KICKED_KEY) === id;
  const session = useFirebase(kicked ? null : id);
  const { user, connected, roomsLoaded, loginError, notice, currentRoom, leaderboard, logout } = session;
  const disabled = useDatabaseHealth(!id || kicked ? true : connected);

  if (kicked) {
    return <SessionKicked userId={id} onResume={() => {
      sessionStorage.removeItem(SESSION_KICKED_KEY);
      location.reload();
    }} onLogout={logout} />;
  }

  if (!id) return <Auth onLogin={value => {
    localStorage.setItem(USER_ID_KEY, value);
    setId(value);
  }} leaderboard={leaderboard} onPractice={onPractice} />;

  if (disabled) return <Connection unavailable error="線上對戰資料庫已停用，需由管理員重新啟用。留在此頁會自動重試，也可以先玩單機撞球。" onLogout={logout} onPractice={onPractice} />;
  if (!user || !roomsLoaded) return <Connection error={loginError ?? (connected === false ? '暫時無法連上伺服器，系統會繼續嘗試連線。' : null)}
    onLogout={logout} onPractice={connected === false ? onPractice : undefined} />;

  const blocked = !connected || !!loginError;
  return <>
    <div inert={blocked}>
      {currentRoom ? currentRoom.status === 'waiting' ?
        <RoomWaiting room={currentRoom} currentUser={user} records={session.records} presence={session.presence}
          messages={session.messages} onLeave={session.leaveRoom} onStartGame={session.startGame}
          onKickUser={session.kickPlayer} onSendMessage={session.sendMessage} onToggleReady={session.toggleReady}
          onTakeSeat={() => session.joinRoom(currentRoom.id)} onChangeSettings={session.updateRoomSettings} />
        : <Match session={session} />
        : <Lobby user={user} rooms={session.lobbyRooms} leaderboard={leaderboard}
            onCreateRoom={session.createRoom} onJoinRoom={session.joinRoom}
            onClearGames={session.clearGames} onClearUsers={session.clearUsers}
            onClearStats={session.clearStats} onLogout={logout} isAdmin={session.isAdmin} />}
    </div>
    {notice && <Toast key={notice.id} text={notice.text} onDone={session.clearNotice} />}
    {blocked && <Connection reconnecting error={loginError} onLogout={logout} />}
  </>;
}

function Match({ session: s }: { session: ReturnType<typeof useFirebase> }) {
  const { currentRoom: room, currentGameId: gameId, user, serverOffset, connected } = s;
  if (!room || !user) return null;
  const presentIds = room.players.map(p => p.id);
  const seated = presentIds.includes(user.id);
  const loading = <GameLoading key={gameId} missing={!gameId || s.gameMissing} legacy={s.legacyGame}
    seated={seated} onBack={seated ? s.exitGame : s.leaveSpectating} />;
  if (!gameId) return loading;
  const common = {
    gameId, userId: user.id, serverOffset, connected: connected === true && !s.loginError,
    onBackToRoom: seated ? s.exitGame : s.leaveSpectating,
  };
  const table = { ...common, roomId: room.id, hostId: room.hostId, spectating: !seated, presentIds };
  let view: ReactNode = loading;
  if (room.gameType === 'pool' && s.poolState) {
    view = <PoolGame {...table} state={s.poolState} remote={s.poolAim} spectators={room.spectators.length}
      presence={s.presence} serverNow={s.serverNow} onLeave={s.leaveRoom} />;
  } else if (room.gameType === 'mahjong' && s.mahjongState) {
    view = <MahjongGame {...table} timed={room.options?.clock === 'standard'} state={s.mahjongState} awayIds={s.mahjongAwayIds}
      onLeave={s.leaveMahjongMatch} onRestart={s.restartMahjongMatch} />;
  } else if (room.gameType === 'big_two' && s.bigTwoState) {
    view = <BigTwoGame {...table} timed={room.options?.clock === 'standard'} state={s.bigTwoState} awayIds={s.bigTwoAwayIds}
      onLeave={s.leaveBigTwoMatch} onRestart={s.restartBigTwoMatch} />;
  } else if (room.gameType === 'sevens' && s.sevensState) {
    view = <SevensGame {...table} state={s.sevensState} awayIds={s.sevensAwayIds}
      onLeave={s.leaveSevensMatch} onRestart={s.restartSevensMatch} />;
  } else if (room.gameType === 'show_hand' && s.showHandState) {
    view = <ShowHandGame {...table} state={s.showHandState} awayIds={s.showHandAwayIds}
      onLeave={s.leaveShowHandMatch} onRestart={s.restartShowHandMatch} />;
  } else if (room.gameType === 'werewolf' && s.werewolfState) {
    view = <WerewolfGame {...table} state={s.werewolfState} chat={s.werewolfChat ?? []} awayIds={s.werewolfAwayIds}
      onLeave={s.leaveWerewolfMatch} onRestart={s.restartWerewolfMatch} />;
  } else if (isBoardGame(room.gameType) && s.boardState) {
    view = <BoardGameView {...common} room={room} state={s.boardState} awayMs={s.boardAwayMs}
      onLeave={s.leaveBoardGame} onRestart={s.restartBoardGame} />;
  }
  return <Suspense key={gameId} fallback={loading}>{view}</Suspense>;
}
