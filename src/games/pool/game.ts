import { asRecord, toArray } from '../../utils/firebaseValue';
import { rack, simulate, canPlace, type Ball, type Point, type Simulation } from './physics';

type Player = { id: string; name: string };
export type PoolGroup = 'solid' | 'stripe' | 'open';

export interface PoolState {
    kind: 'pool';
    players: Player[];
    balls: Ball[];
    turn: number;
    groups: PoolGroup[];
    inHand: boolean;
    /** 開球進黑 8 要重新排球，仍保留已用的桿數，以免收到重複操作。 */
    breakShot: boolean;
    shot: number;
    status: 'playing' | 'ended';
    winner: number | null;
    message: string;
    /** 保留擊球前的位置供所有裝置重播，主狀態的 balls 一律是靜止後的結果。 */
    last?: {
        balls: Ball[];
        by: number;
        angle: number;
        power: number;
        at: number;
        duration: number;
        potted: number[];
    };
}

const groupName = { solid: '實色球', stripe: '花色球', open: '未分色' };

export function groupOf(id: number): PoolGroup {
    if (id >= 1 && id <= 7) return 'solid';
    if (id >= 9 && id <= 15) return 'stripe';
    return 'open';
}

export function onEight(s: PoolState, seat: number): boolean {
    const group = s.groups[seat];
    return group !== 'open' && !s.balls.some(ball => !ball.down && groupOf(ball.id) === group);
}

function readPlayers(value: unknown): Player[] {
    const players = toArray<unknown>(value).map(raw => {
        const { id, name } = asRecord(raw);
        if (typeof id !== 'string' || !id) throw new Error('缺少玩家 ID');
        return { id, name: typeof name === 'string' && name ? name : id };
    });
    if (players.length !== 2 || players[0].id === players[1].id) throw new Error('8 號球需要兩名不同的玩家');
    return players;
}

export function createPool(players: Player[], first = 0): PoolState {
    const seats = readPlayers(players);
    const turn = first === 1 ? 1 : 0;
    return {
        kind: 'pool', players: seats, balls: rack(), turn, groups: ['open', 'open'],
        inHand: false, breakShot: true, shot: 0, status: 'playing', winner: null,
        message: `由 ${seats[turn].name} 開球，先合法打進的球決定球色`,
    };
}

/** 除了 Firebase 可能把陣列存成物件，也要保證白球與每一顆號碼球都在自己的索引上。 */
function readBalls(raw: unknown): Ball[] {
    const balls = toArray<unknown>(raw).map(value => {
        const { id, x, y, down } = asRecord(value);
        if (typeof id !== 'number' || typeof x !== 'number' || typeof y !== 'number'
            || !Number.isFinite(x) || !Number.isFinite(y)) throw new Error('球位資料錯誤');
        return { id, x, y, down: down === true };
    }).sort((a, b) => a.id - b.id);
    if (balls.length !== 16 || balls.some((ball, i) => ball.id !== i)) throw new Error('球號缺失或重複');
    return balls;
}

export function normalizePool(raw: unknown): PoolState {
    const data = asRecord(raw);
    const players = readPlayers(data.players);
    const groups = toArray<unknown>(data.groups);
    const group = groups[0];
    const turn = data.turn === 1 ? 1 : 0;
    const shot = typeof data.shot === 'number' && Number.isSafeInteger(data.shot) && data.shot >= 0 ? data.shot : 0;
    const winner = data.status === 'ended' && (data.winner === 0 || data.winner === 1) ? data.winner : null;
    const state: PoolState = {
        kind: 'pool', players, balls: readBalls(data.balls), turn, shot,
        groups: group === 'solid' ? ['solid', 'stripe'] : group === 'stripe' ? ['stripe', 'solid'] : ['open', 'open'],
        inHand: data.inHand === true, breakShot: data.breakShot === true || shot === 0,
        status: data.status === 'ended' ? 'ended' : 'playing', winner,
        message: typeof data.message === 'string' ? data.message : '',
    };
    if (data.last) {
        const last = asRecord(data.last);
        const { by, at, duration, angle, power } = last;
        if (typeof at === 'number' && typeof duration === 'number' && typeof angle === 'number' && typeof power === 'number'
            && [at, duration, angle, power].every(Number.isFinite) && duration >= 0) {
            state.last = {
                balls: readBalls(last.balls), by: by === 1 ? 1 : 0, angle, power, at, duration,
                potted: toArray<unknown>(last.potted).filter((id): id is number =>
                    typeof id === 'number' && Number.isInteger(id) && id >= 0 && id <= 15),
            };
        }
    }
    return state;
}

type ShotEvents = Pick<Simulation, 'first' | 'rail' | 'potted'>;
type Ruling = Pick<PoolState, 'turn' | 'groups' | 'inHand' | 'breakShot' | 'status' | 'winner' | 'message'>;

/**
 * 只用出桿前的球位判定目標；最後一顆己方球和黑 8 同桿進袋也算早進。
 * 開放球桌可先撞任一色，合法進兩色時依實際入袋順序決定，一旦分色便不再變。
 */
export function judgePoolShot(s: PoolState, { first, rail, potted }: ShotEvents): Ruling {
    const me = s.turn;
    const other = 1 - me;
    const mine = s.groups[me];
    const cleared = onEight(s, me);
    const incoming = s.players[other].name;
    const shooter = s.players[me].name;
    const next: Ruling = {
        turn: other, groups: [...s.groups], inHand: false, breakShot: false,
        status: 'playing', winner: null, message: '',
    };

    let foul = '';
    if (potted.includes(0)) foul = '白球落袋';
    else if (first === null) foul = '白球未碰到目標球';
    else if (cleared && first !== 8) foul = '未先碰黑 8';
    else if (!cleared && first === 8) foul = '先碰到黑 8';
    else if (!cleared && mine !== 'open' && groupOf(first) !== mine) foul = '先碰到對方的球';
    else if (!rail && !potted.length) foul = '碰球後沒有球進袋或碰庫';

    if (potted.includes(8)) {
        if (s.breakShot) {
            return {
                ...next, turn: foul ? other : me, breakShot: true, groups: ['open', 'open'], inHand: !!foul,
                message: foul ? `開球進黑 8 且${foul}，重新排球，由 ${incoming} 自由球開球`
                    : `開球進黑 8，重新排球，由 ${shooter} 再開球`,
            };
        }
        const winner = cleared && !foul ? me : other;
        const reason = foul ? `${foul}且黑 8 進袋` : cleared ? '合法打進黑 8' : '提前打進黑 8';
        return { ...next, status: 'ended', winner, turn: winner, message: `${reason}，${s.players[winner].name} 獲勝` };
    }
    if (foul) return { ...next, inHand: true, message: `${foul}，${incoming} 獲得自由球` };

    if (mine === 'open' && potted.length) {
        const group = groupOf(potted[0]);
        next.groups[me] = group;
        next.groups[other] = group === 'solid' ? 'stripe' : 'solid';
        return { ...next, turn: me, message: `${shooter} 打${groupName[group]}，繼續擊球` };
    }
    if (potted.some(id => groupOf(id) === mine)) {
        return { ...next, turn: me, message: `${shooter} 打進${groupName[mine]}，繼續擊球` };
    }
    return { ...next, message: potted.length ? `只打進對方的球，換 ${incoming} 擊球` : `換 ${incoming} 擊球` };
}

/** 自由球先保留仍合法的白球位置。落袋時從開球點開始搜尋，讓玩家能直接出桿。 */
function placeCue(balls: Ball[]): Ball[] {
    const cue = balls[0];
    if (!cue.down && canPlace(balls, cue)) return balls;
    const spot = rack()[0];
    if (canPlace(balls, spot)) return [{ ...spot, down: false }, ...balls.slice(1)];
    // 候選點間距大於四個球半徑，15 顆目標球最多擋住 15 個點。
    for (let y = 100; y <= 400; y += 100) {
        for (let x = 100; x <= 900; x += 100) {
            if (canPlace(balls, { x, y })) return [{ id: 0, x, y, down: false }, ...balls.slice(1)];
        }
    }
    throw new Error('無法放置白球');
}

export function shootPool(s: PoolState, id: string, shot: number, angle: number, power: number, point: Point, now: number): PoolState | null {
    if (s.status !== 'playing' || s.players[s.turn]?.id !== id || shot !== s.shot) return null;
    if (![angle, power, now].every(Number.isFinite) || power < 0.05 || power > 1 || now < 0) return null;
    if (s.last && now < s.last.at + s.last.duration) return null;

    const before = s.balls.map(b => ({ ...b }));
    if (s.inHand) {
        if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) || !canPlace(before, point)) return null;
        before[0] = { id: 0, x: point.x, y: point.y, down: false };
    }
    const result = simulate(before.map(b => ({ ...b })), angle, power);
    const ruling = judgePoolShot(s, result);
    const balls = ruling.breakShot ? rack() : result.balls;
    return {
        ...s, ...ruling, shot: s.shot + 1, balls: ruling.inHand ? placeCue(balls) : balls,
        last: { balls: before, by: s.turn, angle, power, at: now, duration: result.duration, potted: result.potted },
    };
}

export function resignPool(s: PoolState, id: string): PoolState | null {
    const seat = s.players.findIndex(p => p.id === id);
    if (s.status !== 'playing' || seat < 0) return null;
    const winner = 1 - seat;
    return {
        ...s, winner, turn: winner, inHand: false, status: 'ended',
        message: `${s.players[seat].name} 認輸，${s.players[winner].name} 獲勝`,
    };
}
