import { groupOf, onEight, type PoolState } from './game';
import { W, H, R, POCKETS, canPlace, guide, powerForDistance, simulate, type Point, type Ball } from './physics';

export type Shot = { point: Point; angle: number; power: number };
type Plan = { shot: Shot; cost: number };
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const angleTo = (a: Point, b: Point) => Math.atan2(b.y - a.y, b.x - a.x);
const byCost = (a: Plan, b: Plan) => a.cost - b.cost;

/** 球心沿線段移動，兩球心之間必須留出一個直徑。 */
function clear(balls: Ball[], start: Point, end: Point, target: number): boolean {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const d2 = dx * dx + dy * dy;
    for (const b of balls) {
        if (b.id === 0 || b.id === target || b.down) continue;
        const t = d2 ? Math.max(0, Math.min(1, ((b.x - start.x) * dx + (b.y - start.y) * dy) / d2)) : 0;
        if ((start.x + dx * t - b.x) ** 2 + (start.y + dy * t - b.y) ** 2 < (2 * R) ** 2) return false;
    }
    return true;
}

/** 貼庫進角袋要略向內瞄。斜進中袋時，瞄準較遠的一側，避開近側的袋角。 */
function pocketAim(b: Ball, pocket: Point): Point | null {
    const d = distance(b, pocket);
    if (d < 1) return null;
    const dx = (b.x - pocket.x) / d;
    const dy = (b.y - pocket.y) / d;
    if (pocket.x === W / 2) {
        if (Math.abs(dy) < 0.32) return null;
        return { x: pocket.x - (Math.abs(dy) < 0.46 ? 12 * Math.sign(dx) : 0), y: pocket.y };
    }
    const inset = (v: number) => Math.sign(v) * Math.max(0, R + 1 - Math.abs(v) * 40);
    return { x: pocket.x + inset(dx), y: pocket.y + inset(dy) };
}

/** 固定同一桿的瞄準誤差，重連時不重抽。近球較易進袋，長距離切球仍有失手機會。 */
function sightError(shot: number, ball: number, pocket: Point): number {
    const seed = shot * 97 + ball * 13 + pocket.x + pocket.y * 5;
    const fraction = (Math.imul(seed, 0x9e3779b1) >>> 0) / 2 ** 32;
    return (fraction - 0.5) * 0.028;
}

function potPlans(state: PoolState, targets: Ball[], cue: Point, exact: boolean): Plan[] {
    const plans: Plan[] = [];
    for (const b of targets) {
        for (const pocket of POCKETS) {
            const aim = pocketAim(b, pocket);
            if (!aim || !clear(state.balls, b, aim, b.id)) continue;
            const travel = distance(b, aim);
            const ux = (aim.x - b.x) / travel;
            const uy = (aim.y - b.y) / travel;
            // 子球朝袋口移動所需的碰撞瞬間白球中心。
            const hit = { x: b.x - 2 * R * ux, y: b.y - 2 * R * uy };
            if (!canPlace(state.balls, hit)) continue;
            const options = [cue];
            if (state.inHand) {
                for (const gap of [84, 36]) {
                    const spot = { x: hit.x - gap * ux, y: hit.y - gap * uy };
                    if (canPlace(state.balls, spot)) options.push(spot);
                }
            }
            for (const point of options) {
                const run = distance(point, hit);
                if (run < 0.01 || !clear(state.balls, point, hit, b.id)) continue;
                const cosine = ((hit.x - point.x) * ux + (hit.y - point.y) * uy) / run;
                if (cosine < 0.48) continue;
                // 正向速度傳遞約 98.5%，滾動距離與速度平方成正比。
                const power = powerForDistance(run + (travel + 65) / (0.97 * cosine ** 2));
                plans.push({
                    shot: { angle: angleTo(point, hit) + (exact ? 0 : sightError(state.shot, b.id, pocket)), point, power },
                    cost: travel + 0.7 * run + (1 - cosine) * 800,
                });
            }
        }
    }
    return plans.sort(byCost);
}

/** 無法直接得分時，先嘗試正面或擦側碰球，再利用鏡射點打一庫解球。 */
function safetyPlans(state: PoolState, targets: Ball[], point: Point): Plan[] {
    const plans: Plan[] = [];
    for (const b of targets) {
        const d = distance(point, b);
        const base = angleTo(point, b);
        for (const offset of [0, 0.65, -0.65, 0.9, -0.9]) {
            const angle = base + Math.asin(offset * 2 * R / Math.max(d, 2 * R));
            if (guide(state.balls, angle).target !== b.id) continue;
            plans.push({
                shot: { point, angle, power: powerForDistance(d + 850) },
                cost: d + Math.abs(offset) * 200,
            });
        }
        // 反彈法向速度保留 80%，沿庫速度保留 98.5%，故鏡射點須依比例拉遠。
        for (const axis of ['x', 'y'] as const) {
            for (const wall of [R, (axis === 'x' ? W : H) - R]) {
                const mirror = { x: b.x, y: b.y };
                mirror[axis] = wall + (wall - b[axis]) * 0.985 / 0.8;
                const angle = angleTo(point, mirror);
                const { end, target } = guide(state.balls, angle);
                if (target !== null || Math.abs(end[axis] - wall) > 0.001 || !clear(state.balls, end, b, b.id)) continue;
                const run = distance(point, end) + distance(end, b);
                plans.push({
                    shot: { point, angle, power: powerForDistance((run + 800) / 0.64) },
                    cost: 1500 + run,
                });
            }
        }
    }
    return plans.sort(byCost);
}

/** exact：不加電腦的瞄準誤差（貓哥提示用，給出最有把握的一桿） */
export function poolBot(state: PoolState, exact = false): Shot {
    const { balls, groups, turn } = state;
    const cue = { x: balls[0].x, y: balls[0].y };
    if (state.breakShot) return { point: cue, angle: angleTo(cue, balls[1]), power: 0.96 };
    const eight = onEight(state, turn);
    const targets = balls.filter(b => !b.down && b.id && (eight ? b.id === 8
        : b.id !== 8 && (groups[turn] === 'open' || groups[turn] === groupOf(b.id))));
    const legal = new Set(targets.map(b => b.id));

    // 每次最多試算四個進袋方案和四個解球方案（提示多試幾個），不記錄影格或聲音。
    // 提示時優先挑試算真的打進自己球（可以繼續打）的一桿，沒有才退回第一個不犯規的。
    const tryPlans = (plans: Plan[]): Shot | undefined => {
        let fallback: Shot | undefined;
        for (const { shot } of plans.slice(0, exact ? 10 : 4)) {
            const layout = state.inHand ? [{ ...balls[0], ...shot.point, down: false }, ...balls.slice(1)] : balls;
            const result = simulate(layout, shot.angle, shot.power);
            const { first, potted, rail } = result;
            if (first === null || !legal.has(first) || potted.includes(0) || (!eight && potted.includes(8))) continue;
            if (!rail && !potted.length) continue;
            if (!exact || potted.some(id => legal.has(id))) return shot;
            fallback ??= shot;
        }
        return fallback;
    };
    const scoring = tryPlans(potPlans(state, targets, cue, exact));
    if (scoring) return scoring;
    const safeties = safetyPlans(state, targets, cue);
    return tryPlans(safeties) ?? safeties[0]?.shot ??
        { point: cue, angle: angleTo(cue, targets[0] ?? balls[8]), power: 0.4 };
}
