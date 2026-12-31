import type { Room } from '../types';
import { createBigTwoGame } from '../utils/bigTwoEngine';
import { createMahjongGame } from '../utils/mahjongEngine';
import { createPool } from './pool/game';
import { createSevensGame, optionsFromRoom } from './sevens';
import { createShowHandGame, rulesFromRoom } from './showhand';
import { MAX_PLAYERS, MIN_PLAYERS } from './werewolf/roles';
import { rulesFromRoom as wolfRules } from './werewolf/rules';
import { LEVEL_OPTION, resolveOptions, tableSizeOf } from './options';
import { boardModuleFor } from './registry';

export function arrangePlayers(room: Room, now: number) {
    const seats = room.players.map(({ id, name }) => ({ id, name }));
    if (room.fillWithBots) {
        const needed = room.maxPlayers - seats.length;
        for (let i = 0; i < needed; i++) {
            seats.push({ id: 'bot_' + now + '_' + i, name: '電腦玩家 ' + (i + 1) });
        }
    }
    return seats;
}

export async function createMatch(room: Room, now: number): Promise<object | string> {
    if (room.players.some(p => p.id !== room.hostId && !p.isReady)) return '尚有玩家未準備';
    const seats = arrangePlayers(room, now);
    if (seats.length < room.minPlayers) return '人數不足，至少需要 ' + room.minPlayers + ' 人 (含電腦)';
    if (seats.length > room.maxPlayers) return '玩家人數超過桌位，請確認房間設定';

    const board = boardModuleFor(room.gameType);
    if (board) {
        const options = resolveOptions(room.gameType, room.options, seats.some(p => p.id.startsWith('bot_')));
        const level = LEVEL_OPTION.choices.find(c => c.value === options.level)?.label ?? '';
        const players = seats.map(p => p.id.startsWith('bot_') ? { ...p, name: '電腦（' + level + '）' } : p);
        const pair = board.arrangeSeats ? board.arrangeSeats(players, options, room.hostId)
            : Math.random() < 0.5 ? [...players].reverse() : players;
        return board.create(pair, options, now);
    }

    const spectators = room.allowSpectators;
    switch (room.gameType) {
        case 'pool': return createPool(seats);
        case 'mahjong': return createMahjongGame(seats);
        case 'big_two': return createBigTwoGame(seats);
        case 'sevens':
            if (seats.length !== tableSizeOf('sevens', room.options)) return '牌七桌的人數與設定不符，請重新確認';
            return createSevensGame(seats, { ...optionsFromRoom(room.options, seats.length), spectators });
        case 'show_hand':
            return createShowHandGame(seats, { ...rulesFromRoom(room.options, seats.length), spectators });
        case 'werewolf': {
            const size = tableSizeOf('werewolf', room.options);
            if (size && seats.length !== size) return '這一桌是 ' + size + ' 人局，目前有 ' + seats.length + ' 人';
            if (seats.length < MIN_PLAYERS || seats.length > MAX_PLAYERS) return '狼人殺需要 6～12 人';
            const engine = await import('./werewolf/engine').catch(() => null);
            if (!engine) return '載入狼人殺失敗，請重新整理頁面後再試';
            const rules = { ...wolfRules(room.options, seats.length), spectators };
            return { kind: 'werewolf', state: engine.createWerewolfGame(seats, rules) };
        }
        default: return '這個遊戲尚未開放';
    }
}
