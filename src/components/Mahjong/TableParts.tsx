import React, { useLayoutEffect, useRef, useState } from 'react';
import { Bot, Hand } from 'lucide-react';
import type { MahjongMeld, MahjongPlayer, MahjongTile as Tile } from '../../types';
import { kindIndex } from '../../utils/mahjongLogic';
import { MahjongTile } from './MahjongTile';
import { ROTATION, WIND_CHARS, dealStyle, formatScore, isBotId, type SeatPos, type SeatTimer, type TileSize } from './tableLayout';

// ---------- 牌河 ----------

const RIVER_DIRS: Record<SeatPos, { outer: React.CSSProperties['flexDirection']; inner: React.CSSProperties['flexDirection'] }> = {
    bottom: { outer: 'column', inner: 'row' },
    top: { outer: 'column-reverse', inner: 'row-reverse' },
    left: { outer: 'row-reverse', inner: 'column' },
    right: { outer: 'row', inner: 'column-reverse' },
};

/** 一家打出的牌：靠近桌子中央的是第一排，越後面越往外 */
interface RiverProps {
    tiles: Tile[];
    pos: SeatPos;
    lastId?: string | null;
    /** 和滑鼠指著的手牌同一種的牌要亮起來 */
    focusKind?: number | null;
    perLine?: number;
}

export const River = React.memo(function River({ tiles, pos, lastId, focusKind = null, perLine = 6 }: RiverProps) {
    const rot = ROTATION[pos];
    const lines: Tile[][] = [];
    for (let i = 0; i < tiles.length; i += perLine) lines.push(tiles.slice(i, i + perLine));
    const dirs = RIVER_DIRS[pos];
    const crowded = lines.length > 4;
    return (
        <div style={{ display: 'flex', flexDirection: dirs.outer, gap: crowded ? 0 : 3 }}>
            {lines.map((line, li) => {
                const overlap: React.CSSProperties = {};
                if (crowded && li > 0) {
                    if (pos === 'bottom') overlap.marginTop = -8;
                    if (pos === 'top') overlap.marginBottom = -8;
                    if (pos === 'left') overlap.marginRight = -4;
                    if (pos === 'right') overlap.marginLeft = -4;
                }
                return (
                    <div key={li} style={{ display: 'flex', flexDirection: dirs.inner, gap: pos === 'left' || pos === 'right' ? 3 : 1, position: 'relative', zIndex: pos === 'top' ? 50 - li : li, ...overlap }}>
                        {line.map(t => (
                            <MahjongTile
                                key={t.id} tile={t} size="river" rotate={rot} isNew={t.id === lastId} lastArrow={t.id === lastId}
                                highlight={t.id === lastId ? 'gold' : focusKind !== null && kindIndex(t) === focusKind ? 'blue' : null}
                            />
                        ))}
                    </div>
                );
            })}
        </div>
    );
});

// ---------- 副露（吃碰槓） ----------

interface MeldsProps {
    melds: MahjongMeld[];
    pos: SeatPos;
    size: TileSize;
    /** 自己看自己的暗槓：中間兩張翻開 */
    isOwner: boolean;
    reveal?: boolean;
    focusKind?: number | null;
}

const LINE_DIR: Record<SeatPos, React.CSSProperties['flexDirection']> = { bottom: 'row', top: 'row-reverse', left: 'column', right: 'column-reverse' };

export const Melds = React.memo(function Melds({ melds, pos, size, isOwner, reveal, focusKind = null }: MeldsProps) {
    if (melds.length === 0) return null;
    const rot = ROTATION[pos];
    const vertical = pos === 'left' || pos === 'right';
    return (
        <div style={{ display: 'flex', flexDirection: LINE_DIR[pos], gap: vertical ? 8 : 10 }}>
            {melds.map((m, mi) => (
                <div key={mi} style={{ display: 'flex', flexDirection: LINE_DIR[pos], gap: vertical ? 2 : 1 }}>
                    {m.tiles.map((t, ti) => {
                        const hidden = m.concealed && !reveal && (!isOwner || ti === 0 || ti === 3);
                        const focus = !hidden && focusKind !== null && kindIndex(t) === focusKind;
                        return <MahjongTile key={t.id} tile={hidden ? null : t} size={size} rotate={rot} highlight={focus ? 'blue' : null} />;
                    })}
                </div>
            ))}
        </div>
    );
});

// ---------- 別家的手牌 ----------

export const OpponentHand = React.memo(function OpponentHand({ hand, pos, reveal, hasDrawn, size: sizeProp, dealing }: { hand: Tile[]; pos: SeatPos; reveal: boolean; hasDrawn: boolean; size?: TileSize; dealing?: boolean }) {
    const rot = ROTATION[pos];
    const size: TileSize = sizeProp ?? (pos === 'top' ? 'sm' : 'xs');
    const vertical = pos === 'left' || pos === 'right';
    const main = hasDrawn ? hand.slice(0, -1) : hand;
    const drawn = hasDrawn ? hand[hand.length - 1] : null;
    const gapStyle: React.CSSProperties = vertical ? { [pos === 'left' ? 'marginTop' : 'marginBottom']: 8 } : { marginRight: 10 };
    return (
        <div style={{ display: 'flex', flexDirection: LINE_DIR[pos], alignItems: 'center' }}>
            <div style={{ display: 'flex', flexDirection: LINE_DIR[pos], gap: vertical ? 1 : 1 }}>
                {main.map((t, i) => {
                    const deal = dealing ? dealStyle(i) : null;
                    return (
                        <div key={t.id} className={deal?.className} style={deal?.style}>
                            <MahjongTile tile={reveal ? t : null} size={size} rotate={rot} />
                        </div>
                    );
                })}
            </div>
            {drawn && (
                <div className={dealing ? dealStyle(main.length).className : undefined} style={{ ...gapStyle, ...(dealing ? dealStyle(main.length).style : {}) }}>
                    <MahjongTile key={drawn.id} tile={reveal ? drawn : null} size={size} rotate={rot} drawn />
                </div>
            )}
        </div>
    );
});

// ---------- 貓哥透視：牌牆 ----------

/** 牌牆接下來的牌：一般摸牌從牌牆尾端拿，補花、槓從前端補（只有人馬王的畫面） */
export const WallPeek = React.memo(function WallPeek({ wall }: { wall: Tile[] }) {
    const next = wall.slice(-8).reverse();
    const back = wall.slice(0, 2);
    if (!next.length) return null;
    return (
        <div className="mj-panel rounded-xl px-2.5 pt-1.5 pb-2 cat-peeked" data-peek-wall={wall.length} style={{ width: 150 }}>
            <div className="flex items-center justify-between gap-1">
                <span className="cat-peek-tag">貓哥・牌牆</span>
                <span className="text-[11px] font-bold text-[#cfe9e4]">依序摸到</span>
            </div>
            <div className="grid grid-cols-4 gap-1 mt-1.5 justify-items-center">
                {next.map(t => <MahjongTile key={t.id} tile={t} size="sm" />)}
            </div>
            {back.length > 0 && (
                <div className="flex items-center justify-between mt-1.5">
                    <span className="text-[11px] font-bold text-[#cfe9e4] leading-tight">補花、槓<br />補到</span>
                    <div className="flex gap-1">{back.map(t => <MahjongTile key={t.id} tile={t} size="sm" />)}</div>
                </div>
            )}
        </div>
    );
});

// ---------- 太長就縮小 ----------

/**
 * 內容超過 maxW × maxH 時等比例縮小（例如別家副露很多、手牌很長）。
 * 用量的，不用算；只改 transform，不會觸發 React 重畫。
 */
export function FitBox({ maxW, maxH, origin, zone, children }: { maxW?: number; maxH?: number; origin: string; zone?: string; children: React.ReactNode }) {
    const ref = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;
        const fit = () => {
            const k = Math.min(1, maxW ? maxW / Math.max(1, el.offsetWidth) : 1, maxH ? maxH / Math.max(1, el.offsetHeight) : 1);
            el.style.transform = k < 0.999 ? `scale(${k.toFixed(3)})` : '';
        };
        fit();
        const observer = new ResizeObserver(fit);
        observer.observe(el);
        return () => observer.disconnect();
    }, [maxW, maxH]);
    return <div ref={ref} data-zone={zone} style={{ transformOrigin: origin }}>{children}</div>;
}

// ---------- 花牌 ----------

export const Flowers = React.memo(function Flowers({ flowers, max = 8, dealing }: { flowers: Tile[]; max?: number; dealing?: boolean }) {
    if (flowers.length === 0) return null;
    return (
        <div className="flex flex-wrap gap-[3px]" style={{ maxWidth: max * 23 }}>
            {flowers.map((f, i) => {
                const deal = dealing ? dealStyle(18 + i) : null;
                return (
                    <div key={f.id} className={deal?.className} style={deal?.style}>
                        <MahjongTile tile={f} size="xs" />
                    </div>
                );
            })}
        </div>
    );
});

// ---------- 座位資訊 ----------

const AVATAR_COLORS: Record<SeatPos, string> = {
    bottom: 'linear-gradient(140deg,#f6d365,#d4892a)',
    right: 'linear-gradient(140deg,#6fb7ff,#2f5fd0)',
    top: 'linear-gradient(140deg,#ff8a80,#c62f3a)',
    left: 'linear-gradient(140deg,#c792ff,#6d3bc4)',
};

interface SeatPanelProps {
    player: MahjongPlayer;
    pos: SeatPos;
    isDealer: boolean;
    lian: number;
    active: boolean;
    isMe: boolean;
    timer: SeatTimer | null;
    online?: boolean;
}

/** 頭像外圈的倒數（用 CSS 動畫，不用每秒重畫）。每個回合重新掛載一次 */
function TimerRing({ timer }: { timer: SeatTimer }) {
    // 正數：還沒開始（等骰子）；負數：已經跑了一段
    const [delay] = useState(() => timer.startedAt - Date.now());
    const c = 2 * Math.PI * 25;
    return (
        <svg className="absolute -inset-[5px] pointer-events-none" width={58} height={58} viewBox="0 0 58 58" style={{ transform: 'rotate(-90deg)' }}>
            <circle cx={29} cy={29} r={25} fill="none" stroke="rgba(0,0,0,.35)" strokeWidth={4} />
            <circle
                cx={29} cy={29} r={25} fill="none" stroke="#ffd54a" strokeWidth={4} strokeLinecap="round"
                strokeDasharray={c}
                style={{ animation: `mj-ring ${timer.limitMs}ms linear ${delay}ms forwards` }}
            />
        </svg>
    );
}

export const SeatPanel = React.memo(function SeatPanel({ player, pos, isDealer, lian, active, isMe, timer }: SeatPanelProps) {
    const bot = isBotId(player.id);
    return (
        <div className={`mj-panel mj-seat rounded-2xl px-3 py-2 flex items-center gap-3 ${active ? 'is-active' : ''}`} style={{ width: 196 }}>
            <div className="relative shrink-0" style={{ width: 48, height: 48 }}>
                <div className="w-12 h-12 rounded-full grid place-items-center text-xl font-black text-white shadow-inner" style={{ background: AVATAR_COLORS[pos], textShadow: '0 1px 2px rgba(0,0,0,.4)' }}>
                    {bot ? <Bot size={24} /> : (player.name || '?').slice(0, 1)}
                </div>
                {active && timer && <TimerRing key={`${timer.startedAt}-${timer.limitMs}`} timer={timer} />}
                <div className={`absolute -bottom-1 -right-1 w-6 h-6 rounded-full grid place-items-center text-[13px] font-black border-2 ${isDealer ? 'bg-[#d6332a] border-[#ffd2a6] text-white' : 'bg-[#1c2a22] border-[#e9c46a] text-[#ffe7a8]'}`}>
                    {WIND_CHARS[player.wind] ?? '?'}
                </div>
            </div>
            <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                    <span className="truncate font-bold text-[15px] text-[#fff6df]" title={player.name}>{player.name}{isMe && <span className="text-[#ffd54a]">（我）</span>}</span>
                </div>
                <div className={`text-[15px] font-black tabular-nums ${player.score > 0 ? 'text-[#7dff9b]' : player.score < 0 ? 'text-[#ff8b80]' : 'text-[#f3e9d2]'}`}>
                    {formatScore(player.score)}
                </div>
                <div className="flex flex-wrap gap-1 mt-0.5">
                    {isDealer && <span className="px-1.5 rounded text-[11px] font-black bg-[#d6332a] text-white">莊{lian > 0 ? ` 連${lian}` : ''}</span>}
                    {player.auto && !bot && <span className="px-1.5 rounded text-[11px] font-bold bg-[#5b6b7a] text-white flex items-center gap-0.5"><Hand size={10} />托管</span>}
                    {bot && <span className="px-1.5 rounded text-[11px] font-bold bg-[#2f4a3c] text-[#bfe8cf]">電腦</span>}
                </div>
            </div>
        </div>
    );
});
