import { memo, useId } from 'react';
import { guide, POCKETS, R, type Ball, type Point } from './physics';
import './pool-table.css';

type TableProps = {
    balls: Ball[];
    angle: number;
    power: number;
    aiming: boolean;
    placing: boolean;
    valid: boolean;
    portrait: boolean;
    /** 貓哥提示的一桿（人馬王開了貓哥才有） */
    hint?: { point: Point; angle: number; power: number } | null;
};

const colors = ['#fffef2', '#ffce13', '#225bf5', '#f32634', '#8532cd', '#ff7611', '#00a86b', '#9e2240', '#11131d'];
const stripeAngles = [-14, 19, 4, -27, 12, -3, 24];
const paint = (prefix: string, name: string) => `url(#${prefix}-${name})`;

// 計分板與桌上的球共用同一個球面。光影與號碼分層，雙位數不受反光干擾。
function BallFinish({ prefix }: { prefix: string }) {
    return (
        <radialGradient id={prefix + '-finish'} cx="50%" cy="48%" fx="36%" fy="21%" r="52%">
            <stop stopColor="#fff" stopOpacity=".47" />
            <stop offset=".39" stopColor="#fff" stopOpacity=".02" />
            <stop offset=".56" stopColor="#060514" stopOpacity="0" />
            <stop offset=".89" stopColor="#030510" stopOpacity=".39" />
            <stop offset=".97" stopColor="#052120" stopOpacity=".50" />
            <stop offset="1" stopColor="#bde6d8" stopOpacity=".29" />
        </radialGradient>
    );
}

const BallFace = memo(function BallFace({ id, prefix }: { id: number; prefix: string }) {
    const striped = id > 8;
    const color = colors[striped ? id - 8 : id];
    return (
        <>
            <circle r={R} fill={striped ? '#fffef5' : color} />
            {striped && (
                <path transform={`rotate(${stripeAngles[id - 9]})`} fill={color}
                    d="M-11 -8.66 Q0 -7 11 -8.66 A14 14 0 0 1 11 8.66 Q0 7 -11 8.66 A14 14 0 0 1 -11 -8.66Z" />
            )}
            <circle r={R} fill={paint(prefix, 'finish')} stroke="#020914" strokeOpacity=".32" strokeWidth=".55" />
            <path fill="none" stroke="#bdf6df" strokeOpacity=".32" strokeWidth=".85" strokeLinecap="round"
                d="M-.5 12.6Q6.5 13 10.4 7" />
            {id !== 0 && (
                <>
                    <circle r={striped ? 7.25 : 8.15} fill="#fffdf3" stroke="#111421" strokeWidth=".25" strokeOpacity=".42" />
                    <text textAnchor="middle" y={id < 10 ? 4.5 : 3.85} className="pool-number" fontSize={id < 10 ? 13.1 : 10.9}>{id}</text>
                    {(id === 6 || id === 9) && <path d="M-2.4 5.7h4.8" stroke="#151724" strokeWidth=".9" />}
                </>
            )}
            <ellipse cx="-3" cy="-10" rx="3.8" ry="1.4" transform="rotate(-19)" fill="#fff" opacity=".83" />
            <ellipse cx="1" cy="-11.2" rx="1.65" ry=".78" fill="#fff" opacity=".63" />
            <path d="M-12.2 -2.2Q-11.5 -5.2 -10 -6.5" stroke="#fff" strokeOpacity=".52" fill="none" strokeLinecap="round" />
        </>
    );
});

export function PoolBall({ id }: { id: number }) {
    const prefix = useId();
    return (
        <svg className="pool-ball-icon" viewBox="-15 -15 30 30" role="img" aria-label={id ? `${id} 號球` : '母球'}>
            <defs><BallFinish prefix={prefix} /></defs>
            <BallFace prefix={prefix} id={id} />
        </svg>
    );
}

// 木紋、毛氈和拋光金屬皆由固定的向量圖樣構成，重播擊球時僅移動球心。
function TableMaterials({ prefix }: { prefix: string }) {
    return (
        <defs>
            <BallFinish prefix={prefix} />
            <radialGradient id={prefix + '-shadow'}>
                <stop stopColor="#02070b" stopOpacity=".84" />
                <stop offset=".63" stopColor="#00100f" stopOpacity=".66" />
                <stop offset="1" stopColor="#000" stopOpacity="0" />
            </radialGradient>
            <radialGradient id={prefix + '-cloth'} cx=".49" cy=".45" r=".72">
                <stop stopColor="#198567" />
                <stop offset=".5" stopColor="#0c7358" />
                <stop offset=".86" stopColor="#09533f" />
                <stop offset="1" stopColor="#062d26" />
            </radialGradient>
            <pattern id={prefix + '-weave'} width="5" height="5" patternUnits="userSpaceOnUse">
                <path d="M-1 1L1 -1M-1 6L6 -1M4 6L6 4" stroke="#fff" strokeOpacity=".042" strokeWidth="1.2" />
                <path d="M-1 4L1 6M-1 -1L6 6M4 -1L6 1" stroke="#000" strokeOpacity=".06" />
            </pattern>
            <linearGradient id={prefix + '-brass'} x2=".8" y2=".82">
                <stop stopColor="#805027" />
                <stop offset=".25" stopColor="#e4b575" />
                <stop offset=".37" stopColor="#fff0bb" />
                <stop offset=".47" stopColor="#b8793e" />
                <stop offset=".69" stopColor="#714126" />
                <stop offset=".85" stopColor="#e7ba7b" />
                <stop offset="1" stopColor="#744326" />
            </linearGradient>
            <linearGradient id={prefix + '-walnut'} x2="0" y2="1">
                <stop stopColor="#2e1510" />
                <stop offset=".1" stopColor="#96532c" />
                <stop offset=".22" stopColor="#814429" />
                <stop offset=".49" stopColor="#6e3320" />
                <stop offset=".86" stopColor="#442114" />
                <stop offset="1" stopColor="#240e09" />
            </linearGradient>
            <pattern id={prefix + '-grain'} patternUnits="userSpaceOnUse" width="410" height="33">
                {Array.from({ length: 29 }, (_, i) => {
                    const y = i * 1.14;
                    const arc = Math.sin(i * .51) * 3.2;
                    return <path key={i} d={`M0 ${y} c85 ${arc} 91 ${-arc} 162 0 S272 ${y + arc} 410 ${y}`}
                        stroke={i % 4 ? '#1e0700' : '#f9ad6a'} strokeOpacity=".24" strokeWidth={i % 3 ? '.45' : '1.1'} fill="none" />;
                })}
            </pattern>
            <linearGradient id={prefix + '-rail'} x2="0" y2="1">
                <stop stopColor="#084335" />
                <stop offset=".3" stopColor="#1a8564" />
                <stop offset=".61" stopColor="#229877" />
                <stop offset=".78" stopColor="#117554" />
                <stop offset=".88" stopColor="#084433" />
                <stop offset="1" stopColor="#04241e" />
            </linearGradient>
            <linearGradient id={prefix + '-shade'} x2="0" y2="1">
                <stop stopColor="#001414" stopOpacity=".66" />
                <stop offset="1" stopColor="#031e18" stopOpacity="0" />
            </linearGradient>
            <radialGradient id={prefix + '-pocket'} cx=".5" cy=".63" r=".65">
                <stop stopColor="#030608" offset=".61" />
                <stop stopColor="#111618" offset=".85" />
                <stop stopColor="#000305" offset="1" />
            </radialGradient>
            <linearGradient id={prefix + '-cue'} x2="0" y2="1">
                <stop stopColor="#673414" />
                <stop offset=".2" stopColor="#e5b76a" />
                <stop offset=".36" stopColor="#fff1bb" />
                <stop offset=".7" stopColor="#ce9953" />
                <stop offset="1" stopColor="#573214" />
            </linearGradient>
            <clipPath id={prefix + '-field'}><rect x="0" y="0" width="1000" height="500" /></clipPath>
        </defs>
    );
}

function Rail({ prefix, length, transform }: { prefix: string; length: 500 | 1000; transform: string }) {
    // 角袋讓出 40，腰袋兩側各讓出 34，台呢的前緣即物理引擎的碰撞線。
    const cushions = length === 500 ? [[40, 460]] : [[40, 466], [534, 960]];
    const diamonds = length === 500 ? [125, 250, 375] : [125, 250, 375, 625, 750, 875];
    return (
        <g transform={transform}>
            <rect x="0" y="-53" width={length} height="32" fill={paint(prefix, 'walnut')} />
            <rect x="0" y="-53" width={length} height="32" fill={paint(prefix, 'grain')} />
            <path d={`M0 -51h${length}M0 -25h${length}`} stroke="#e7b379" strokeOpacity=".52" />
            <path d={`M0 -23h${length}`} stroke="#21140e" strokeWidth="2" />
            {diamonds.map(x => (
                <g key={x} transform={`translate(${x} -38)`}>
                    <path d="M0 -7L4.7 0 0 7 -4.7 0Z" fill={paint(prefix, 'brass')} stroke="#361608" strokeWidth="1.2" />
                    <path d="M0 -5L3 0 0 5 -3 0Z" fill="#fff5d7" />
                </g>
            ))}
            {cushions.map(([a,b]) => {
                const left = a === 40 ? 20 : a - 10;
                const right = b === length - 40 ? b + 20 : b + 10;
                const shape = `M${left} -22H${right}L${b + 3} -3Q${b + 2} 0 ${b} 0H${a}Q${a - 2} 0 ${a - 3} -3Z`;
                return (
                    <g key={a}>
                        <path d={`M${a - 4} 0H${b + 4}L${b} 17H${a}Z`} fill={paint(prefix, 'shade')} />
                        <path d={shape} fill={paint(prefix, 'rail')} stroke="#082a20" strokeWidth=".8" />
                        <path d={shape} fill={paint(prefix, 'weave')} />
                        <path d={`M${a} -6H${b}`} stroke="#b9f4ce" strokeOpacity=".2" strokeWidth="1.4" />
                        <path d={`M${left} -22L${a + 1} -1M${right} -22L${b - 1} -1`} stroke="#02271f" strokeOpacity=".6" strokeWidth="3" />
                    </g>
                );
            })}
        </g>
    );
}

function Pocket({ x, y, r, prefix }: { x: number; y: number; r: number; prefix: string }) {
    const middle = x === 500;
    const rotation = middle ? (y === 0 ? 0 : 180) : y === 0 ? (x === 0 ? 0 : 90) : x === 0 ? -90 : 180;
    return (
        <g transform={`translate(${x} ${y})`}>
            <g transform={`rotate(${rotation})`}>
                <path fill={paint(prefix, 'brass')} stroke="#321a11" strokeWidth="1.4"
                    d={middle ? 'M-44 -55H44V-23L28 -19H-28L-44 -23Z' : 'M50 -57V-23L-23 50H-57V-5Q-57 -57 -5 -57Z'} />
                <path fill="#341d16" stroke="#693f29" strokeWidth="1.4"
                    d={middle ? 'M-36 -48H36V-23L24 -16H-24L-36 -23Z' : 'M39 -49V-22L-22 39H-49V-5Q-49 -49 -5 -49Z'} />
                {[-1, 1].map(side => (
                    <circle key={side} cx={middle ? side * 39.8 : side === -1 ? -42 : 43}
                        cy={middle ? -41 : side === -1 ? 43 : -42} r="2.2" fill="#785432" stroke="#efc384" />
                ))}
            </g>
            <circle r={r + 16} fill={paint(prefix, 'shadow')} />
            <circle r={r + 6} fill="#251814" stroke="#120f0e" strokeWidth="1.3" />
            <circle r={r + 4} fill="none" stroke="#b5885e" strokeOpacity=".55" strokeDasharray="2.5 3.6" />
            <circle r={r} fill={paint(prefix, 'pocket')} stroke="#080504" strokeWidth="1.6" />
            <path d={`M${-r + 5} 15Q0 ${r + 11} ${r - 5} 15`} fill="none" stroke="#f5dab1" strokeOpacity=".19" strokeWidth="1.5" />
        </g>
    );
}

const TableBed = memo(function TableBed({ prefix, portrait }: { prefix: string; portrait: boolean }) {
    return (
        <>
            <TableMaterials prefix={prefix} />
            <rect x="-59" y="-59" width="1118" height="618" rx="56" fill="#21150f" stroke="#100c09" />
            <rect x="-56" y="-56" width="1112" height="612" rx="52" fill="#281711" stroke={paint(prefix, 'brass')} strokeWidth="3" />
            <rect x="-22" y="-22" width="1044" height="544" fill={paint(prefix, 'cloth')} />
            <rect x="-22" y="-22" width="1044" height="544" fill={paint(prefix, 'weave')} />
            <path d="M250 0V500" stroke="#f7ffdc" strokeOpacity=".18" />
            {[250, 710].map(x => <circle key={x} cx={x} cy="250" r="4" fill="#04332c" stroke="#e3e3ba" strokeOpacity=".48" />)}
            <g transform={`translate(500 250) rotate(${portrait ? -90 : 0})`} opacity=".075">
                <image href={import.meta.env.BASE_URL + 'mark.svg'} x="-47" y="-47" width="94" height="94" />
                <circle r="59" fill="none" stroke="#efe6b0" strokeWidth="1.5" />
                <circle r="65" fill="none" stroke="#efe6b0" strokeDasharray="1 4" strokeWidth="3" />
            </g>
            <Rail prefix={prefix} length={1000} transform="translate(0 0)" />
            <Rail prefix={prefix} length={1000} transform="translate(1000 500) rotate(180)" />
            <Rail prefix={prefix} length={500} transform="translate(1000 0) rotate(90)" />
            <Rail prefix={prefix} length={500} transform="translate(0 500) rotate(-90)" />
            {POCKETS.map(p => <Pocket key={`${p.x}-${p.y}`} {...p} prefix={prefix} />)}
        </>
    );
});


// 目標球的延長線只畫到下一個碰撞點，避免指引穿過另一顆球或袋角。
function ObjectGuide({ balls, object, direction }: { balls: Ball[]; object: Ball; direction: number }) {
    const projection = balls.filter(b => b.id !== 0).map(b => b === object ? { ...b, id: 0 } : b);
    const { end } = guide(projection, direction);
    const reach = Math.min(115, Math.hypot(end.x - object.x, end.y - object.y));
    return (
        <g transform={`translate(${object.x} ${object.y}) rotate(${direction * 180 / Math.PI})`}>
            {reach > 28 && (
                <>
                    <path d={`M14 0H${reach}`} stroke="#33210b" strokeOpacity=".44" strokeWidth="4" />
                    <path d={`M14 0H${reach}m-9 -5l9 5 -9 5`} fill="none" stroke="#ffdc82" strokeWidth="2.6" strokeLinejoin="round" />
                </>
            )}
            <circle r="16.2" fill="none" stroke="#ffde8e" strokeWidth="1.6" />
        </g>
    );
}

function AimGuide({ balls, angle, cue, prefix }: { balls: Ball[]; angle: number; cue: Ball; prefix: string }) {
    const { end, target } = guide(balls, angle);
    const object = target === null ? undefined : balls.find(b => b.id === target);
    // 物件球沿兩球球心的連線前進；虛球標明母球第一個接觸位置。
    const direction = object ? Math.atan2(object.y - end.y, object.x - end.x) : 0;
    return (
        <>
            <g clipPath={paint(prefix, 'field')} strokeLinecap="round">
                <line x1={cue.x} y1={cue.y} x2={end.x} y2={end.y} stroke="#092c24" strokeOpacity=".44" strokeWidth="4" />
                <line x1={cue.x} y1={cue.y} x2={end.x} y2={end.y} stroke="#fbffef" strokeOpacity=".94" strokeWidth="2.1" strokeDasharray="9 8" />
                {object && <ObjectGuide balls={balls} object={object} direction={direction} />}
            </g>
            <circle cx={end.x} cy={end.y} r={R} fill="#fff" fillOpacity=".14" stroke="#fffef2" strokeWidth="1.7" />
            <circle cx={end.x} cy={end.y} r="2.5" fill="#fffef2" />
        </>
    );
}

function CueStick({ x, y, angle, power, prefix }: { x: number; y: number; angle: number; power: number; prefix: string }) {
    return (
        <g transform={`translate(${x} ${y}) rotate(${angle * 180 / Math.PI}) translate(${-21 - 48 * power} 0)`}>
            <path d="M-5 0L-567 -3V16L-5 8Z" fill="#021711" opacity=".38" />
            <path d="M0 -3.7L-565 -8.6V8.6L0 3.7Z" fill={paint(prefix, 'cue')} stroke="#411f0e" strokeWidth=".9" />
            <path d="M-244 -1L-105 -2 -232 -2M-296 0L-82 2 -226 2" fill="#773317" opacity=".22" />
            <path d="M-565 -8.5L-314 -6.5 -260 -5 -312 0 -260 5 -314 6.5 -565 8.5Z" fill="#1f1520" />
            <path d="M-552 0L-478 -5 -440 0 -478 5ZM-394 0L-373 -4 -328 0 -373 4Z" fill="#12674f" stroke="#ddb26e" />
            <path d="M-560 -8V8M-431 -7V7M-423 -7V7M-317 -6V6M-313 -6V6M-26 -4V4" stroke="#d19a52" strokeWidth="2.4" />
            <path d="M-560 -4L-313 -3" stroke="#fff" strokeOpacity=".35" />
            <rect x="-24" y="-4" width="5" height="8" fill="#181824" />
            <rect x="-19" y="-3.6" width="15" height="7.2" fill="#faf4dc" />
            <rect x="-4" y="-3.8" width="4" height="7.6" rx="1.7" fill="#62b7ce" stroke="#133448" strokeWidth=".8" />
        </g>
    );
}

// 貓哥提示：青色虛線標出建議的出桿方向、母球碰到的位置與目標球的走向；自由球時另外圈出建議的白球位置。
function HintGuide({ balls, shot, prefix }: { balls: Ball[]; shot: { point: Point; angle: number }; prefix: string }) {
    const layout = balls.map(b => (b.id === 0 ? { ...b, x: shot.point.x, y: shot.point.y, down: false } : b));
    const { end, target } = guide(layout, shot.angle);
    const object = target === null ? undefined : layout.find(b => b.id === target);
    const direction = object ? Math.atan2(object.y - end.y, object.x - end.x) : 0;
    const cue = balls.find(b => b.id === 0);
    const moved = !cue || Math.hypot(cue.x - shot.point.x, cue.y - shot.point.y) > 1;
    return (
        <g className="pool-cat-hint" data-hint="shot" pointerEvents="none" strokeLinecap="round">
            <g clipPath={paint(prefix, 'field')}>
                <line x1={shot.point.x} y1={shot.point.y} x2={end.x} y2={end.y} stroke="#062a33" strokeOpacity=".5" strokeWidth="6" />
                <line x1={shot.point.x} y1={shot.point.y} x2={end.x} y2={end.y} stroke="#7cf4ff" strokeWidth="3" strokeDasharray="5 8" />
                {object && (
                    <g transform={`translate(${object.x} ${object.y}) rotate(${direction * 180 / Math.PI})`}>
                        <path d="M20 0H96m-10 -6l10 6 -10 6" fill="none" stroke="#7cf4ff" strokeWidth="3" strokeLinejoin="round" />
                    </g>
                )}
            </g>
            <circle cx={end.x} cy={end.y} r={R} fill="#7cf4ff" fillOpacity=".16" stroke="#7cf4ff" strokeWidth="2" />
            {moved && <circle cx={shot.point.x} cy={shot.point.y} r={R + 5} fill="none" stroke="#7cf4ff" strokeWidth="2.4" strokeDasharray="6 5" />}
        </g>
    );
}

export function PoolTable({ balls, angle, power, aiming, placing, valid, portrait, hint }: TableProps) {
    const prefix = useId();
    const visible = balls.filter(ball => !ball.down || (placing && ball.id === 0));
    const cue = visible.find(ball => ball.id === 0);
    const aim = aiming && !placing && cue;
    return (
        <svg className="pool-table-svg" viewBox="-60 -60 1120 620" aria-label="8 號球球桌" role="img">
            <TableBed prefix={prefix} portrait={portrait} />
            {visible.map(b => <ellipse key={b.id} cx={b.x + 1.4} cy={b.y + 4} rx="19" ry="16.3" fill={paint(prefix, 'shadow')} />)}
            {hint && <HintGuide balls={balls} shot={hint} prefix={prefix} />}
            {aim && <AimGuide cue={aim} balls={balls} angle={angle} prefix={prefix} />}
            {visible.map(b => (
                <g key={b.id} data-ball={b.id} transform={`translate(${b.x} ${b.y}) rotate(${portrait ? -90 : 0})`}>
                    <BallFace prefix={prefix} id={b.id} />
                </g>
            ))}
            {placing && cue && (
                <g transform={`translate(${cue.x} ${cue.y})`} fill="none" stroke={valid ? '#9fffd6' : '#ff5e62'} strokeWidth="2.6" strokeLinecap="round">
                    <circle r="20" />
                    <path d="M0 -26V-32 M0 26V32 M-26 0H-32 M26 0H32" />
                    {!valid && <path d="M-6 -6L6 6 M-6 6L6 -6" stroke="#ce1927" strokeWidth="4" />}
                </g>
            )}
            {aim && <CueStick x={aim.x} y={aim.y} angle={angle} power={power} prefix={prefix} />}
        </svg>
    );
}
