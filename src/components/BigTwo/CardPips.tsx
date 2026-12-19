/** 數字牌的花色布局。座標採牌面百分比，中央區域留出左右牌角。 */
const layouts: Record<number, [number, number][]> = {
    2: [[50, 24], [50, 76]],
    3: [[50, 22], [50, 50], [50, 78]],
};
const pair = (y: number): [number, number][] => [[38, y], [62, y]];
layouts[4] = [...pair(29), ...pair(71)];
layouts[5] = [...layouts[4], [50, 50]];
layouts[6] = [...pair(29), ...pair(50), ...pair(71)];
layouts[7] = [...layouts[6], [50, 39]];
layouts[8] = [...layouts[7], [50, 61]];
layouts[9] = [...pair(26), ...pair(42), ...pair(58), ...pair(74), [50, 50]];
layouts[10] = [...layouts[9].slice(0, 8), [50, 34], [50, 66]];

export function CardPips({ rank, suit }: { rank: number; suit: string }) {
    return (
        <div className="absolute inset-0" aria-hidden>
            {layouts[rank]?.map(([x, y]) => (
                <span key={`${x}-${y}`} className="absolute leading-none" style={{
                    left: `${x}%`, top: `${y}%`, transform: `translate(-50%, -50%) rotate(${y > 50 ? 180 : 0}deg)`,
                    fontSize: rank < 4 ? '.29em' : rank > 8 ? '.155em' : '.17em',
                }}>{suit}</span>
            ))}
        </div>
    );
}
