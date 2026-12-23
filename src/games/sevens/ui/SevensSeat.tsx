import React, { useState } from 'react';
import { Bot, Hand, WifiOff } from 'lucide-react';
import { pointsOf, sortCards, type SevensCard as Card, type SevensSeatView } from '..';
import { SevensCard } from './SevensCard';
import { formatScore, type SeatPos, type SeatStatus, type SeatTimer } from './layout';

const AVATAR_COLORS: Record<SeatPos, string> = {
    bottom: 'linear-gradient(140deg,#f6d365,#d4892a)',
    right: 'linear-gradient(140deg,#6fb7ff,#2f5fd0)',
    top: 'linear-gradient(140deg,#ff8a80,#c62f3a)',
    left: 'linear-gradient(140deg,#c792ff,#6d3bc4)',
};

/** 頭像外圈的倒數（CSS 動畫，不用每秒重畫）。每個回合重新掛載一次 */
function TimerRing({ timer }: { timer: SeatTimer }) {
    // 正數：還沒開始（等發牌動畫）；負數：已經跑了一段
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

interface SeatPanelProps {
    seat: SevensSeatView;
    pos: SeatPos;
    isMe: boolean;
    timer: SeatTimer | null;
    status: SeatStatus;
    playing: boolean;
}

/** 座位：頭像、名字、總分、手牌張數、蓋牌張數（♠7 的標記在頭像角落） */
export const SeatPanel = React.memo(function SeatPanel({ seat, pos, isMe, timer, status, playing }: SeatPanelProps) {
    return (
        <div className={`mj-panel mj-seat sv-seat rounded-2xl px-3 py-2 flex items-center gap-3 ${seat.isTurn ? 'is-active' : ''}`} style={{ width: 210 }}>
            <div className="relative shrink-0" style={{ width: 48, height: 48 }}>
                <div className="w-12 h-12 rounded-full grid place-items-center text-xl font-black text-white shadow-inner" style={{ background: AVATAR_COLORS[pos], textShadow: '0 1px 2px rgba(0,0,0,.4)' }}>
                    {status === 'bot' ? <Bot size={24} /> : (seat.name || '?').slice(0, 1)}
                </div>
                {seat.isTurn && timer && <TimerRing key={`${timer.startedAt}-${timer.limitMs}`} timer={timer} />}
                {seat.isStarter && playing && <span className="sv-starter" title="這一局拿到 ♠7、先出的人">♠7</span>}
            </div>
            <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-1 min-w-0">
                    <span className="truncate font-bold text-[15px] text-[#fff6df]" title={seat.name}>{seat.name}</span>
                    {isMe && <span className="shrink-0 text-[13px] font-bold text-[#ffd54a]">（我）</span>}
                </div>
                <div className={`text-[15px] font-black tabular-nums leading-tight ${seat.score > 0 ? 'text-[#7dff9b]' : seat.score < 0 ? 'text-[#ff8b80]' : 'text-[#f3e9d2]'}`}>
                    {formatScore(seat.score)}
                </div>
                <div className="flex items-center gap-1 mt-0.5">
                    {playing && seat.done
                        ? <span className="sv-chip is-done" data-chip="hand">出完</span>
                        : <span className="sv-chip" data-chip="hand" title="手牌張數">手 {seat.handCount}</span>}
                    <span key={seat.coverCount} className={`sv-chip is-cover ${seat.coverCount ? 'sv-pop' : ''}`} data-chip="cover" title="蓋牌張數（牌面只有本人看得到）">蓋 {seat.coverCount}</span>
                    {status === 'bot' && <span className="sv-chip is-bot">電腦</span>}
                    {status === 'auto' && <span className="sv-chip is-auto"><Hand size={10} />託管</span>}
                    {status === 'standIn' && <span className="sv-chip is-away"><WifiOff size={10} />代打</span>}
                    {status === 'away' && <span className="sv-chip is-away"><WifiOff size={10} />離線</span>}
                </div>
            </div>
        </div>
    );
});

interface OpponentCardsProps {
    count: number;
    dealing: boolean;
    /** 貓哥透視：這家的手牌和蓋牌（只有人馬王的畫面）；inline 是蓋牌排在手牌右邊（上家位置沒有往下的空間） */
    peek?: { hand: Card[]; covered: Card[]; inline: boolean } | null;
}

/** 貓哥透視：別家的手牌與蓋牌翻開，蓋牌另外標出點數 */
function PeekCards({ hand, covered, inline }: { hand: Card[]; covered: Card[]; inline: boolean }) {
    const cards = sortCards(hand);
    const cov = sortCards(covered);
    if (!cards.length && !cov.length) return null;
    return (
        <div className={`cat-peeked flex ${inline ? 'items-center gap-3' : 'flex-col items-start gap-1'}`} data-peek={cards.length}>
            {cards.length > 0 && (
                <div className="relative flex items-center" style={{ height: 46 }}>
                    {cards.map((c, i) => <SevensCard key={c.id} card={c} size="xs" style={{ marginLeft: i === 0 ? 0 : -16 }} />)}
                    <span className="absolute -top-2 -right-3 min-w-[26px] h-[26px] px-1.5 rounded-full grid place-items-center text-[14px] font-black border-2 shadow bg-[#13283c] border-[#e9c46a] text-[#ffe7a8]">
                        {cards.length}
                    </span>
                </div>
            )}
            {cov.length > 0 && (
                <div className="flex items-center gap-1.5" data-peek-covered={cov.length}>
                    <span className="cat-peek-tag">蓋 {pointsOf(cov)} 點</span>
                    <div className="flex" style={{ height: 42 }}>
                        {cov.map((c, i) => <SevensCard key={c.id} card={c} size="xs" style={{ marginLeft: i === 0 ? 0 : -16, opacity: 0.85 }} />)}
                    </div>
                </div>
            )}
        </div>
    );
}

/** 別家手上的牌：一疊牌背加上張數 */
export const OpponentCards = React.memo(function OpponentCards({ count, dealing, peek }: OpponentCardsProps) {
    if (peek) return <PeekCards {...peek} />;
    if (count === 0) return null;
    const step = count > 13 ? 5 : 6;
    return (
        <div className="relative flex items-center" style={{ height: 46 }}>
            {Array.from({ length: count }, (_, i) => (
                <SevensCard
                    key={i}
                    card={null}
                    size="xs"
                    className={dealing ? 'bt-deal-in' : undefined}
                    style={{ marginLeft: i === 0 ? 0 : step - 30, ...(dealing ? { animationDelay: `${300 + i * 45}ms` } : {}) }}
                />
            ))}
            <span className="absolute -top-2 -right-3 min-w-[26px] h-[26px] px-1.5 rounded-full grid place-items-center text-[14px] font-black border-2 shadow bg-[#13283c] border-[#e9c46a] text-[#ffe7a8]">
                {count}
            </span>
        </div>
    );
});

/** 我的蓋牌：牌面只有自己看得到，局末才攤開 */
export const MyCovered = React.memo(function MyCovered({ cards }: { cards: Card[] }) {
    const sorted = sortCards(cards);
    const n = sorted.length;
    const step = n > 1 ? Math.min(20, (176 - 30) / (n - 1)) : 0;
    return (
        <div data-zone="my-covered" className="mj-panel rounded-xl px-3 pt-1.5 pb-2" style={{ width: 200 }}>
            <div className="flex items-baseline justify-between text-[12.5px] font-bold text-[#cfc3a3]">
                <span>我的蓋牌</span>
                <span className="tabular-nums">{n ? `${n} 張・${pointsOf(sorted)} 點` : '還沒蓋牌'}</span>
            </div>
            {n > 0 && (
                <div className="flex mt-1" style={{ height: 42 }}>
                    {sorted.map((c, i) => <SevensCard key={c.id} card={c} size="xs" style={{ marginLeft: i === 0 ? 0 : step - 30 }} />)}
                </div>
            )}
        </div>
    );
});
