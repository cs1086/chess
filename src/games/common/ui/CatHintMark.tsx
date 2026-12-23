/**
 * 貓哥提示畫在棋盤上：起點虛線圈、箭頭、終點發光圈（落子的棋只有終點）。
 * 座標用各棋盤自己的畫面座標（棋子中心），疊在棋子上面、不擋操作。
 */
export function CatHintMark({ width, height, from, to, r }: {
    width: number;
    height: number;
    from?: [number, number] | null;
    to: [number, number];
    r: number;
}) {
    let arrow: string | null = null;
    if (from) {
        const dx = to[0] - from[0];
        const dy = to[1] - from[1];
        const len = Math.hypot(dx, dy);
        if (len > r * 2) {
            const ux = dx / len;
            const uy = dy / len;
            const sx = from[0] + ux * r;
            const sy = from[1] + uy * r;
            const ex = to[0] - ux * (r + 2);
            const ey = to[1] - uy * (r + 2);
            const hx = ex - ux * 14;
            const hy = ey - uy * 14;
            arrow = `M${sx} ${sy}L${hx} ${hy}M${ex} ${ey}L${hx - uy * 9} ${hy + ux * 9}L${hx + uy * 9} ${hy - ux * 9}Z`;
        }
    }
    return (
        <svg className="cat-hint" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" data-hint={from ? 'move' : 'point'}>
            {from && <circle className="cat-hint-from" cx={from[0]} cy={from[1]} r={r} />}
            {arrow && <path className="cat-hint-shadow" d={arrow} />}
            {arrow && <path className="cat-hint-arrow" d={arrow} />}
            <circle className="cat-hint-to" cx={to[0]} cy={to[1]} r={r} />
        </svg>
    );
}
