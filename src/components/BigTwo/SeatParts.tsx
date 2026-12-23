import React, { useState } from 'react';
import { Bot, Hand, WifiOff } from 'lucide-react';
import type { BigTwoCard, BigTwoPlayer, BigTwoShown } from '../../types';
import { describeCards } from '../../utils/bigTwoEngine';
import { PlayingCard } from './PlayingCard';
import { PLAY_FROM, formatScore, type SeatPos, type SeatStatus, type SeatTimer } from './tableLayout';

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
    player: BigTwoPlayer;
    pos: SeatPos;
    isMe: boolean;
    active: boolean;
    timer: SeatTimer | null;
    status: SeatStatus;
    /** 這一局還在打（顯示剩一張的警示） */
    playing: boolean;
}

export const SeatPanel = React.memo(function SeatPanel({ player, pos, isMe, active, timer, status, playing }: SeatPanelProps) {
    const left = player.hand.length;
    const warn = playing && left === 1;
    return (
        <div className={`mj-panel mj-seat rounded-2xl px-3 py-2 flex items-center gap-3 ${active ? 'is-active' : ''}`} style={{ width: 200 }}>
            <div className="relative shrink-0" style={{ width: 48, height: 48 }}>
                <div className="w-12 h-12 rounded-full grid place-items-center text-xl font-black text-white shadow-inner" style={{ background: AVATAR_COLORS[pos], textShadow: '0 1px 2px rgba(0,0,0,.4)' }}>
                    {status === 'bot' ? <Bot size={24} /> : (player.name || '?').slice(0, 1)}
                </div>
                {active && timer && <TimerRing key={`${timer.startedAt}-${timer.limitMs}`} timer={timer} />}
            </div>
            <div className="min-w-0 flex-1">
                <div className="truncate font-bold text-[15px] text-[#fff6df]" title={player.name}>
                    {player.name}{isMe && <span className="text-[#ffd54a]">（我）</span>}
                </div>
                <div className={`text-[15px] font-black tabular-nums ${player.score > 0 ? 'text-[#7dff9b]' : player.score < 0 ? 'text-[#ff8b80]' : 'text-[#f3e9d2]'}`}>
                    {formatScore(player.score)}
                </div>
                <div className="flex flex-wrap gap-1 mt-0.5">
                    {status === 'bot' && <span className="px-1.5 rounded text-[11px] font-bold bg-[#2f4a3c] text-[#bfe8cf]">電腦</span>}
                    {status === 'auto' && <span className="px-1.5 rounded text-[11px] font-bold bg-[#5b6b7a] text-white flex items-center gap-0.5"><Hand size={10} />托管</span>}
                    {status === 'standIn' && <span className="px-1.5 rounded text-[11px] font-bold bg-[#7a5b2f] text-white flex items-center gap-0.5"><WifiOff size={10} />代打</span>}
                    {warn && <span className="px-1.5 rounded text-[11px] font-black bg-[#e5393a] text-white bt-pulse-red">剩 1 張</span>}
                </div>
            </div>
        </div>
    );
});

interface OpponentCardsProps {
    cards: BigTwoCard[];
    /** 一局結束：牌翻開 */
    reveal: boolean;
    dealing: boolean;
    /** 貓哥透視：牌面朝上、保留張數（只有人馬王的畫面） */
    peek?: boolean;
}

/** 別家手上的牌：一疊牌背加上張數；一局結束時翻開 */
export const OpponentCards = React.memo(function OpponentCards({ cards, reveal, dealing, peek }: OpponentCardsProps) {
    const n = cards.length;
    if (n === 0) return null;
    if (reveal) {
        return (
            <div className="flex mj-fade-in" style={{ paddingTop: 2 }}>
                {cards.map((c, i) => (
                    <PlayingCard key={c.id} card={c} size="xs" style={{ marginLeft: i === 0 ? 0 : -16 }} />
                ))}
            </div>
        );
    }
    const step = n > 13 ? 5 : 6;
    return (
        <div className={`relative flex items-center ${peek ? 'cat-peeked' : ''}`} style={{ height: 46 }} data-peek={peek ? n : undefined}>
            {cards.map((c, i) => (
                <PlayingCard
                    key={c.id}
                    card={peek ? c : null}
                    size="xs"
                    className={dealing ? 'bt-deal-in' : undefined}
                    style={{ marginLeft: i === 0 ? 0 : peek ? -16 : step - 30, ...(dealing ? { animationDelay: `${300 + i * 45}ms` } : {}) }}
                />
            ))}
            <span
                className={`absolute -top-2 -right-3 min-w-[26px] h-[26px] px-1.5 rounded-full grid place-items-center text-[14px] font-black border-2 shadow ${n === 1 ? 'bg-[#e5393a] border-[#ffd2c8] text-white bt-pulse-red' : 'bg-[#13283c] border-[#e9c46a] text-[#ffe7a8]'}`}
            >
                {n}
            </span>
        </div>
    );
});

interface ShownPlayProps {
    shown: BigTwoShown | null | undefined;
    passed: boolean;
    pos: SeatPos;
    /** 桌上目前最大的就是這一手 */
    isTop: boolean;
}

/** 擺在玩家前面的牌（這一輪他最後出的那一手），喊過的人顯示「過」 */
export const ShownPlay = React.memo(function ShownPlay({ shown, passed, pos, isTop }: ShownPlayProps) {
    const cards = shown?.cards ?? [];
    const big = cards.length > 5;
    const step = big ? 20 : 30;
    const size = big ? 'sm' : 'md';
    const [fx, fy] = PLAY_FROM[pos];
    const label = shown && shown.handType !== 'single' ? describeCards(cards) : '';
    return (
        <div className="flex flex-col items-center gap-1.5" style={{ transform: 'translate(-50%, -50%)' }}>
            {cards.length > 0 && (
                <div key={cards.map(c => c.id).join(',')} className="flex" style={{ filter: passed ? 'brightness(.62) saturate(.6)' : undefined }}>
                    {cards.map((c, i) => (
                        <PlayingCard
                            key={c.id}
                            card={c}
                            size={size}
                            top={isTop}
                            className="bt-play-in"
                            style={{
                                marginLeft: i === 0 ? 0 : step - (big ? 44 : 62),
                                animationDelay: `${i * 35}ms`,
                                '--from-x': `${fx}px`,
                                '--from-y': `${fy}px`,
                            } as React.CSSProperties}
                        />
                    ))}
                </div>
            )}
            {label && !passed && (
                <span className={`px-2.5 py-0.5 rounded-full text-[13px] font-bold whitespace-nowrap ${isTop ? 'bg-[#ffd54a] text-[#3a2500]' : 'bg-black/45 text-[#f3e9d2]'}`}>{label}</span>
            )}
            {passed && (
                <span className="bt-pass-in mj-panel rounded-full px-4 py-1 text-[20px] font-black text-[#d7e2ee] tracking-widest" style={cards.length > 0 ? { marginTop: -44, position: 'relative' } : undefined}>
                    過
                </span>
            )}
        </div>
    );
});
