import { resignPool, shootPool, type PoolState } from './game';
import { canPlace, type Point } from './physics';

export type Aim = { angle: number; power: number; point: Point; placing: boolean };
export type Action = { type: 'shoot'; shot: number; aim: Aim } | { type: 'resign' } | { type: 'claim' };
export const disconnectGrace = 60_000;

// 以最新的座位與桿數覆核，避免連點、斷線前的舊操作或觀戰者操作影響比賽。
export function play(state: PoolState, actor: string, action: Action, now: number, away = 0) {
    const seat = state.players.findIndex(p => p.id === actor);
    if (state.status !== 'playing' || seat < 0) return null;
    if (action.type === 'claim') {
        const opponent = state.players[1 - seat];
        if (!Number.isFinite(away) || away < disconnectGrace || opponent.id.startsWith('bot_')) return null;
        return { ...state, winner: seat, turn: seat, status: 'ended' as const,
            message: `${opponent.name} 離線超過一分鐘，${state.players[seat].name} 獲勝` };
    }
    if (action.type === 'resign') return resignPool(state, actor);
    const {angle, power, point, placing} = action.aim;
    return placing ? null : shootPool(state, actor, action.shot, angle, power, point, now);
}

export function readAim(raw: unknown, state: PoolState): Aim | undefined {
    const a = raw as Aim & { shot: number; actor: string };
    if (!a || a.actor !== state.players[state.turn].id || a.shot !== state.shot
        || ![a.angle, a.power, a.point?.x, a.point?.y].every(Number.isFinite)
        || a.power > 1 || a.power < .05 || (state.inHand && !canPlace(state.balls, a.point))) return;
    return { angle: a.angle, power: a.power, point: state.inHand ? a.point : {x: state.balls[0].x, y: state.balls[0].y}, placing: state.inHand && !!a.placing };
}
