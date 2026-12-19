/** 桌面內緣的座標，速度以每秒移動的桌面單位表示。 */
export const W = 1000;
export const H = 500;
export const R = 14;
export type Point = { x: number; y: number };
export type Ball = Point & { id: number; down: boolean };
export type SoundEvent = { at: number; type: 'hit' | 'rail' | 'pot'; strength: number };
export interface Simulation {
    balls: Ball[];
    duration: number;
    frames: Ball[][];
    first: number | null;
    potted: number[];
    /** 白球碰到第一顆子球之後，是否有球碰庫。 */
    rail: boolean;
    events: SoundEvent[];
}

export const POCKETS: readonly (Point & { r: number })[] = [
    { x: 0, y: 0, r: 28 }, { x: W / 2, y: 0, r: 26 }, { x: W, y: 0, r: 28 },
    { x: 0, y: H, r: 28 }, { x: W / 2, y: H, r: 26 }, { x: W, y: H, r: 28 },
];

const CORNER = 40;
const SIDE = 34;
const DIAMETER = 2 * R;
const MAX_SPEED = 1850;
const DRAG = 245;
const TICK_MS = 5;
const DT = TICK_MS / 1000;
const FRAME_TICKS = 4;
const EPS = 1e-8;

// 庫邊端點是圓弧袋角。白球中心碰到端點半徑 R 的圓時，依接觸法線反彈。
const JAWS = [0, H].flatMap(y => [
    { x: CORNER, y }, { x: W / 2 - SIDE, y }, { x: W / 2 + SIDE, y }, { x: W - CORNER, y },
    { x: 0, y: y === 0 ? CORNER : H - CORNER }, { x: W, y: y === 0 ? CORNER : H - CORNER },
]);

export function rack(): Ball[] {
    // 8 號置中，底排兩角一花一色。保留極小間隙，避免開球前就互相擠壓。
    const ids = [1, 10, 2, 3, 8, 11, 12, 4, 13, 5, 6, 14, 7, 15, 9];
    const pitch = DIAMETER + 0.05;
    const balls: Ball[] = [{ id: 0, x: W / 4, y: H / 2, down: false }];
    let i = 0;
    for (let row = 0; row < 5; row++) {
        for (let col = 0; col <= row; col++) {
            const id = ids[i++];
            balls[id] = {
                id, down: false,
                x: 710 + row * pitch * Math.sqrt(3) / 2,
                y: H / 2 + (col - row / 2) * pitch,
            };
        }
    }
    return balls;
}

export function canPlace(balls: Ball[], point: Point): boolean {
    const { x, y } = point;
    if (!(x >= R && x <= W - R && y >= R && y <= H - R)) return false;
    if (POCKETS.some(p => (x - p.x) ** 2 + (y - p.y) ** 2 <= p.r ** 2)) return false;
    return !balls.some(b => b.id !== 0 && !b.down && (x - b.x) ** 2 + (y - b.y) ** 2 < DIAMETER ** 2 - EPS);
}

/** 直線滾動、不碰球或庫邊時，依 v² = 2as 算出最低力道。 */
export function powerForDistance(distance: number): number {
    const speed = Math.sqrt(2 * DRAG * Math.max(0, distance)) / MAX_SPEED;
    return Math.min(1, (Math.sqrt(0.84 ** 2 + 0.64 * speed) - 0.84) / 0.32);
}

function direction(angle: number): Point {
    const a = Number.isFinite(angle) ? angle : 0;
    // 消去垂直、水平射線的浮點尾數，瞄準輔助和實際擊球使用同一方向。
    return { x: Math.round(Math.cos(a) * 1e12) / 1e12, y: Math.round(Math.sin(a) * 1e12) / 1e12 };
}

type Body = Ball & { vx: number; vy: number };
type Contact =
    | { time: number; type: 'hit'; a: Body; b: Body }
    | { time: number; type: 'rail'; a: Body; nx: number; ny: number }
    | { time: number; type: 'pot'; a: Body; pocket: Point };

/**
 * 連續碰撞偵測。以相對速度解 |d - vt|² = r² 的較小正根，
 * 用等價分式避免兩顆球已貼近時相減損失精度。擦邊且沒有靠近速度時不反彈。
 */
function toCircle(dx: number, dy: number, vx: number, vy: number, r: number, limit: number): number {
    const dot = dx * vx + dy * vy;
    if (dot <= EPS) return Infinity;
    const gap = dx * dx + dy * dy - r * r;
    if (gap <= 0) return 0;
    if (gap > 2 * dot * limit) return Infinity;
    const speed2 = vx * vx + vy * vy;
    const det = dot * dot - speed2 * gap;
    if (det <= EPS * speed2) return Infinity;
    const t = gap / (dot + Math.sqrt(det));
    return t <= limit ? t : Infinity;
}

/** 找這一段直線內最先撞到的桌邊、袋角或袋口。 */
function tableContact(a: Body, limit: number): Contact | null {
    const { x, y, vx, vy } = a;
    const dx = vx * limit;
    const dy = vy * limit;
    if (x > 28 && x < W - 28 && y > 28 && y < H - 28 &&
        x + dx > 28 && x + dx < W - 28 && y + dy > 28 && y + dy < H - 28) return null;

    let contact: Contact | null = null;
    let best = limit;
    if (vy !== 0) {
        const t = ((vy > 0 ? H - R : R) - y) / vy;
        const at = x + vx * t;
        if (t >= 0 && t <= best && at >= CORNER && at <= W - CORNER && Math.abs(at - W / 2) >= SIDE) {
            contact = { time: t, type: 'rail', a, nx: 0, ny: vy > 0 ? -1 : 1 };
            best = t;
        }
    }
    if (vx !== 0) {
        const t = ((vx > 0 ? W - R : R) - x) / vx;
        const at = y + vy * t;
        if (t >= 0 && t <= best && at >= CORNER && at <= H - CORNER) {
            contact = { time: t, type: 'rail', a, nx: vx > 0 ? -1 : 1, ny: 0 };
            best = t;
        }
    }
    for (const tip of JAWS) {
        const t = toCircle(tip.x - x, tip.y - y, vx, vy, R, best);
        if (t === Infinity) continue;
        const nx = x + t * vx - tip.x;
        const ny = y + t * vy - tip.y;
        const length = Math.sqrt(nx * nx + ny * ny);
        if (length <= EPS) continue;
        contact = { time: t, type: 'rail', a, nx: nx / length, ny: ny / length };
        best = t;
    }
    for (const pocket of POCKETS) {
        // 中袋落袋線略退到庫邊後方，貼庫平行走過袋口時不會直接被吸進去。
        const cy = pocket.x === W / 2 ? pocket.y + (pocket.y === 0 ? -12 : 12) : pocket.y;
        const t = toCircle(pocket.x - x, cy - y, vx, vy, pocket.r, best);
        if (t === Infinity) continue;
        contact = { time: t, type: 'pot', a, pocket };
        best = t;
    }
    return contact;
}

function nextContact(bodies: Body[], limit: number): Contact | null {
    let hit: Contact | null = null;
    let best = limit;
    for (let i = 0; i < bodies.length; i++) {
        const a = bodies[i];
        if (a.down) continue;
        const moving = a.vx !== 0 || a.vy !== 0;
        if (moving) {
            const edge = tableContact(a, best);
            if (edge && (!hit || edge.time < best)) {
                hit = edge;
                best = edge.time;
            }
        }
        for (let j = i + 1; j < bodies.length; j++) {
            const b = bodies[j];
            if (b.down || (!moving && b.vx === 0 && b.vy === 0)) continue;
            const t = toCircle(b.x - a.x, b.y - a.y, a.vx - b.vx, a.vy - b.vy, DIAMETER, best);
            if (t !== Infinity && (!hit || t < best)) {
                hit = { time: t, type: 'hit', a, b };
                best = t;
            }
        }
    }
    return hit;
}

function prepare(balls: Ball[]): Body[] {
    return balls.map(b => ({ ...b, vx: 0, vy: 0 })).sort((a, b) => a.id - b.id);
}

export function guide(balls: Ball[], angle: number): { end: Point; target: number | null } {
    const bodies = prepare(balls);
    const cue = bodies[0];
    const dir = direction(angle);
    cue.vx = dir.x;
    cue.vy = dir.y;
    const hit = nextContact(bodies, W + H);
    const t = hit?.time ?? 0;
    return { end: { x: cue.x + dir.x * t, y: cue.y + dir.y * t }, target: hit?.type === 'hit' ? hit.b.id : null };
}

const snapshot = (bodies: Body[]): Ball[] => bodies.map(({ id, x, y, down }) => ({ id, x, y, down }));

function slow(b: Body, amount: number) {
    const speed = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
    if (speed <= amount) {
        b.vx = b.vy = 0;
    } else {
        const scale = 1 - amount / speed;
        b.vx *= scale;
        b.vy *= scale;
    }
}

/**
 * 開球時整組球同時受力，逐對交換速度會把衝量幾乎全送到三角形的兩個底角。
 * 對緊密球組用短時間彈簧阻尼模型估算合成衝量。只採用釋放後的速度，
 * 暫時的彈性形變不改變球位，之後仍交由連續碰撞偵測處理。
 */
function scatterRack(bodies: Body[]): boolean {
    if (bodies.some(b => b.down)) return false;
    const group = bodies.map(b => ({ ...b }));
    const pairs: [Body, Body][] = [];
    for (const a of group) {
        for (const b of group) {
            if (a.id < b.id && (a.x - b.x) ** 2 + (a.y - b.y) ** 2 < (DIAMETER + 0.2) ** 2) {
                pairs.push([a, b]);
            }
        }
    }
    // 完整三角陣有 30 對相鄰子球，另加白球撞擊的那一對。
    if (pairs.length < 31) return false;
    const dt = 1 / 35000;
    for (let i = 0; i < 150; i++) {
        for (const [a, b] of pairs) {
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const d = Math.sqrt(dx * dx + dy * dy);
            if (d >= DIAMETER || d < EPS) continue;
            const nx = dx / d;
            const ny = dy / d;
            const closing = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
            const impulse = Math.max(0, 1e7 * (DIAMETER - d) + 45 * closing) * dt;
            a.vx -= impulse * nx;
            a.vy -= impulse * ny;
            b.vx += impulse * nx;
            b.vy += impulse * ny;
        }
        for (const b of group) {
            b.x += b.vx * dt;
            b.y += b.vy * dt;
        }
    }
    for (const b of bodies) {
        b.vx = group[b.id].vx;
        b.vy = group[b.id].vy;
    }
    return true;
}

/**
 * 每 5ms 積分，先後各扣一半滾動阻力。每次碰撞都解出發生時刻，
 * 更新速度後走完剩餘時間，避免高速穿球，也讓開球能把衝量傳完整排。
 * 無隨機數、不依賴畫面更新率。record=false 給 AI 試算時省略影格與聲音。
 */
export function simulate(balls: Ball[], angle: number, power: number, record = false): Simulation {
    const bodies = prepare(balls);
    const cue = bodies[0];
    const frames: Ball[][] = record ? [snapshot(bodies)] : [];
    const events: SoundEvent[] = [];
    const potted: number[] = [];
    let first: number | null = null;
    let rail = false;
    let tick = 0;
    const dir = direction(angle);
    const force = Number.isFinite(power) ? Math.min(1, Math.max(0, power)) : 0;
    const speed = cue.down ? 0 : MAX_SPEED * force * (0.84 + 0.16 * force);
    cue.vx = dir.x * speed;
    cue.vy = dir.y * speed;

    // 開球同時會有很多撞擊聲，將極短時間內的同類撞擊合併。
    const sound = (type: SoundEvent['type'], time: number, impulse: number) => {
        if (!record || (type !== 'pot' && impulse < 18)) return;
        const strength = Math.min(1, Math.sqrt(impulse / MAX_SPEED));
        const last = events[events.length - 1];
        if (last?.type === type && time - last.at < 18) {
            last.strength = Math.max(last.strength, strength);
        } else {
            events.push({ at: Math.round(time), type, strength });
        }
    };

    let moving = speed > 0;
    while (moving && tick < 10_000 / TICK_MS) {
        for (const body of bodies) slow(body, DRAG * DT / 2);
        let remaining = DT;
        // 上限僅用於防止壞資料造成零時間碰撞迴圈。超出時不讓球穿過彼此。
        for (let i = 0; remaining > 0 && i < 96; i++) {
            const collision = nextContact(bodies, remaining);
            const step = collision?.time ?? remaining;
            for (const b of bodies) {
                b.x += b.vx * step;
                b.y += b.vy * step;
            }
            if (!collision) break;
            remaining -= step;
            const now = (tick + 1) * TICK_MS - remaining * 1000;
            const a = collision.a;
            if (collision.type === 'pot') {
                sound('pot', now, Math.max(180, Math.sqrt(a.vx * a.vx + a.vy * a.vy)));
                a.down = true;
                a.x = collision.pocket.x;
                a.y = collision.pocket.y;
                a.vx = a.vy = 0;
                potted.push(a.id);
            } else if (collision.type === 'rail') {
                const { nx, ny } = collision;
                const normal = a.vx * nx + a.vy * ny;
                // 法向反彈保留 80%，沿庫方向只減少少量速度。
                a.vx = 0.985 * (a.vx - normal * nx) - 0.8 * normal * nx;
                a.vy = 0.985 * (a.vy - normal * ny) - 0.8 * normal * ny;
                if (first !== null) rail = true;
                sound('rail', now, Math.abs(normal));
            } else {
                const b = collision.b;
                const dx = b.x - a.x;
                const dy = b.y - a.y;
                const distance = Math.sqrt(dx * dx + dy * dy);
                const nx = dx / distance;
                const ny = dy / distance;
                // 等質量球：只交換碰撞法線方向的動量，恢復係數為 0.97。
                const impulse = 0.985 * ((a.vx - b.vx) * nx + (a.vy - b.vy) * ny);
                sound('hit', now, impulse);
                if (a.id === 0 && first === null) {
                    first = b.id;
                    if (scatterRack(bodies)) continue;
                }
                a.vx -= impulse * nx;
                a.vy -= impulse * ny;
                b.vx += impulse * nx;
                b.vy += impulse * ny;
            }
        }
        tick++;
        moving = false;
        for (const body of bodies) {
            slow(body, DRAG * DT / 2);
            if (body.vx !== 0 || body.vy !== 0) moving = true;
        }
        if (record && tick % FRAME_TICKS === 0) frames.push(snapshot(bodies));
    }
    if (record && tick % FRAME_TICKS !== 0) frames.push(snapshot(bodies));
    const duration = Math.ceil(tick / FRAME_TICKS) * FRAME_TICKS * TICK_MS;
    return { balls: snapshot(bodies), duration, frames, first, potted, rail, events };
}
