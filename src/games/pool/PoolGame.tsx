import { useCallback, useEffect, useRef, useState } from 'react';
import { transactGame, commitPoolAction } from '../../firebase/gameSync';
import { db } from '../../firebase/config';
import type { UserMap } from '../../firebase/roomPresence';
import { createPool, type PoolState } from './game';
import { play, type Action, type Aim } from './match';
import { PoolView } from './PoolView';

interface PoolGameProps {
    state: PoolState;
    gameId: string;
    presentIds: string[];
    userId: string;
    hostId: string;
    spectating: boolean;
    spectators: number;
    serverOffset: number;
    connected: boolean;
    remote?: Aim;
    serverNow: number;
    presence?: UserMap;
    onLeave: () => Promise<void>;
    onBackToRoom: () => void;
}

export function PoolGame({state, gameId, presentIds, userId, hostId, spectating, spectators, connected,
    serverOffset, remote, presence, serverNow, onLeave, onBackToRoom}: PoolGameProps) {
    const seat = spectating ? -1 : state.players.findIndex(p => p.id === userId);
    const opponent = state.players[1 - seat];
    const human = opponent && !opponent.id.startsWith('bot_');
    const left = human && !presentIds.includes(opponent.id);
    const profile = human ? presence?.[opponent.id] : undefined;
    const since = left ? Infinity : profile?.isOnline === false && profile.lastOnline > 0 ? profile.lastOnline : 0;
    const away = left ? Infinity : since ? Math.max(0, serverNow - since) : 0;
    const offlineSince = useRef(0);
    useEffect(() => {
        offlineSince.current = connected ? since : 0;
        return () => { offlineSince.current = 0; };
    }, [connected, since]);
    const bot = hostId === userId && seat >= 0 && state.players[state.turn].id.startsWith('bot_');

    const preview = useCallback((aim: Aim) => {
        if (!connected || seat !== state.turn) return;
        void transactGame(db, gameId, raw => {
            if (raw?.kind !== 'pool' || raw.status !== 'playing' || raw.shot !== state.shot
                || raw.players[raw.turn].id !== userId) return;
            return { ...raw, aim: { ...aim, actor: userId, shot: state.shot } };
        }, {applyLocally:false}).catch(() => { /* 瞄準提示遺失時，實際擊球仍能正常同步。 */ });
    }, [connected, gameId, seat, state.shot, state.turn, userId]);

    const send = useCallback(async (action: Action) => {
        if (!connected || seat < 0) return false;
        if (action.type === 'claim') {
            if (!opponent) return false;
            return commitPoolAction(db, gameId, userId, {
                ...action, opponentId: opponent.id, shot: state.shot, since, away,
                isCurrent: () => offlineSince.current === since,
            }, serverOffset);
        }
        const actor = bot && action.type === 'shoot' ? state.players[state.turn].id : userId;
        return commitPoolAction(db, gameId, actor, action, serverOffset);
    }, [connected, gameId, serverOffset, state, userId, seat, away, bot, opponent, since]);

    return <PoolView gameId={gameId} userId={userId} state={state} seat={seat} connected={connected} spectators={spectators} offset={serverOffset}
        remote={remote} preview={preview} send={send} bot={bot} away={away} exit={onLeave} back={onBackToRoom} />;
}

// 單機對局完全留在瀏覽器，沒有遊戲 ID，也不會寫入線上戰績。
export function LocalPool({onExit}: {onExit: () => void}) {
    const [duo, setDuo] = useState(false);
    const [state, setState] = useState(() => localRack(false));
    const [round, setRound] = useState(0);
    function reset(two: boolean) {
        setDuo(two);
        setState(localRack(two));
        setRound(r => r + 1);
    }
    const send = useCallback(async (action: Action) => {
        const next = play(state, state.players[state.turn].id, action, Date.now());
        if (!next) return false;
        setState(next);
        return true;
    }, [state]);
    return <PoolView key={round} state={state} seat={duo ? state.turn : 0} spectators={0} connected offset={0}
        send={send} bot={!duo && state.turn === 1} away={0} exit={onExit} back={() => reset(duo)}
        local={duo ? 'duo' : 'solo'} switchMode={() => reset(!duo)}/>;
}

function localRack(two: boolean) {
    return createPool([{id:'one', name:two ? '玩家一' : '你'}, {id:two ? 'two' : 'bot_pool',name:two ? '玩家二' : '電腦'}]);
}
