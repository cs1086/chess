
import React, { useState, useEffect } from 'react';
import { useFirebase, SESSION_KICKED_KEY, USER_ID_KEY } from './hooks/useFirebase';
import { Auth } from './components/Auth/Auth';
import { SessionKicked } from './components/Auth/SessionKicked';
import { Toast } from './components/Common/Toast';
import { Lobby } from './components/Home/Lobby';
import { RoomWaiting } from './components/Room/RoomWaiting';
import { Game } from './components/Game/Game';
import { MahjongGame } from './components/Mahjong/MahjongGame';
import { BigTwoGame } from './components/BigTwo/BigTwoGame';


const App: React.FC = () => {
  const [storedUserId, setStoredUserId] = useState<string | null>(() => localStorage.getItem(USER_ID_KEY));
  // 這個分頁的帳號被別的裝置或分頁接手了：不連線，只顯示提示
  const [sessionKicked] = useState(() => !!storedUserId && sessionStorage.getItem(SESSION_KICKED_KEY) === storedUserId);
  const {
    user,
    leaderboard,
    messages,
    gameState,
    mahjongState,
    bigTwoState,
    isAdmin,
    currentRoom,
    isInLobby,
    lobbyRooms,
    notice,
    clearNotice,
    logout,
    leaveSpectating,
    leaveBigTwoMatch,
    restartBigTwoMatch,
    bigTwoAwayIds,
    createRoom,
    joinRoom,
    leaveRoom,
    kickPlayer,
    startGame,
    sendMessage,
    handleMove,
    handleFlip,
    surrender,
    requestRematch,
    exitGame,
    clearGames,
    clearUsers,
    clearStats,
    currentGameId,
    restartMahjongMatch,
    leaveMahjongMatch,
    toggleReady
  } = useFirebase(sessionKicked ? null : storedUserId);

  useEffect(() => {
    if (storedUserId) {
      localStorage.setItem(USER_ID_KEY, storedUserId);
    }
  }, [storedUserId]);

  const handleLogin = (id: string) => {
    setStoredUserId(id);
  };

  if (sessionKicked && storedUserId) {
    return (
      <SessionKicked
        userId={storedUserId}
        onResume={() => { sessionStorage.removeItem(SESSION_KICKED_KEY); window.location.reload(); }}
        onLogout={() => { sessionStorage.removeItem(SESSION_KICKED_KEY); localStorage.removeItem(USER_ID_KEY); window.location.reload(); }}
      />
    );
  }

  const toast = notice && <Toast key={notice.id} text={notice.text} onDone={clearNotice} />;
  const withToast = (view: React.ReactNode) => <>{view}{toast}</>;

  if (!storedUserId || !user) {
    return withToast(<Auth onLogin={handleLogin} leaderboard={leaderboard} />);
  }

  // Game Mode
  if (currentRoom && (currentRoom.status === 'playing' || currentRoom.status === 'ended')) {
    if (currentRoom.gameType === 'chinese_dark_chess' && gameState) {
      const seated = gameState.players.red?.id === user.id || gameState.players.black?.id === user.id;
      return withToast(
        <Game
          gameState={gameState}
          currentUserId={user.id}
          spectators={currentRoom.spectators}
          onMove={handleMove}
          onFlip={handleFlip}
          onSurrender={surrender}
          onRematch={requestRematch}
          onExit={seated ? exitGame : leaveSpectating}
        />
      );
    } else if (currentRoom.gameType === 'mahjong' && mahjongState && currentGameId) {
      return withToast(
        <MahjongGame
          key={currentGameId}
          state={mahjongState}
          gameId={currentGameId}
          roomId={currentRoom.id}
          hostId={currentRoom.hostId}
          userId={user.id}
          spectating={!currentRoom.players.some(p => p.id === user.id)}
          presentIds={(currentRoom.players || []).map(p => p.id)}
          onLeave={leaveMahjongMatch}
          onRestart={restartMahjongMatch}
          onBackToRoom={exitGame}
        />
      );
    } else if (currentRoom.gameType === 'big_two' && bigTwoState && currentGameId) {
      return withToast(
        <BigTwoGame
          key={currentGameId}
          state={bigTwoState}
          gameId={currentGameId}
          roomId={currentRoom.id}
          hostId={currentRoom.hostId}
          userId={user.id}
          spectating={!currentRoom.players.some(p => p.id === user.id)}
          presentIds={(currentRoom.players || []).map(p => p.id)}
          awayIds={bigTwoAwayIds}
          onLeave={leaveBigTwoMatch}
          onRestart={restartBigTwoMatch}
          onBackToRoom={exitGame}
        />
      );
    } else {
      // Placeholder for other games
      return withToast(
        <div className="flex flex-col items-center justify-center min-h-screen bg-[#f8f1e7] text-[#5c3a1e]">
          <h1 className="text-3xl font-bold mb-4">開發中</h1>
          <p className="mb-8">此遊戲模式尚未實作。</p>
          <button
            onClick={() => {
              console.log("App: Exit button clicked");
              exitGame();
            }}
            className="px-6 py-2 bg-[#8b5a2b] text-white rounded-lg hover:bg-[#6d4621]"
          >
            離開遊戲
          </button>
        </div>
      );
    }
  }

  // Room Waiting Mode
  if (currentRoom && !isInLobby) {
    return withToast(
      <RoomWaiting
        room={currentRoom}
        currentUser={user}
        messages={messages}
        onLeave={leaveRoom}
        onStartGame={startGame}
        onKickUser={kickPlayer}
        onSendMessage={sendMessage}
        onToggleReady={toggleReady}
        onTakeSeat={() => joinRoom(currentRoom.id)}
      />
    );
  }

  // Lobby Mode
  return withToast(
    <Lobby
      user={user}
      rooms={lobbyRooms}
      onCreateRoom={createRoom}
      onJoinRoom={joinRoom}
      onClearGames={clearGames}
      onClearUsers={clearUsers}
      onClearStats={clearStats}
      onLogout={logout}
      isAdmin={isAdmin}
    />
  );
};

export default App;
