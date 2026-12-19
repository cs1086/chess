import React, { useState } from 'react';
import { Bot, Hand, LogOut, WifiOff } from 'lucide-react';
import type { ShowHandCard as Card } from '..';
import { ShCard } from './ShCard';
import { AVATAR_COLORS, SH_CARD_SIZES, type SeatTimer, type ShCardSize, type ShSeatStatus } from './layout';
import { formatChips } from './timing';

/** 頭像外圈的倒數：先跑每步秒數（金色），用完再跑延時額度（橘色）。每個回合重新掛載一次 */
function TimerRing({ timer }: { timer: SeatTimer }) {
    // 正數：還沒開始（等發牌動畫）；負數：已經跑了一段
    const [delay] = useState(() => timer.startedAt - Date.now());
    const c = 2 * Math.PI * 25;
    return (
        <svg className="absolute -inset-[5px] pointer-events-none" width={58} height={58} viewBox="0 0 58 58" style={{ transform: 'rotate(-90deg)' }}>
            <circle cx={29} cy={29} r={25} fill="none" stroke="rgba(0,0,0,.35)" strokeWidth={4} />
            {timer.bankMs > 0 && (
                <circle
                    cx={29} cy={29} r={25} fill="none" stroke="#ff7a3d" strokeWidth={4} strokeLinecap="round" strokeDasharray={c}
                    style={{ animation: `mj-ring ${timer.bankMs}ms linear ${delay + timer.limitMs}ms forwards` }}
                />
            )}
            <circle
                cx={29} cy={29} r={25} fill="none" stroke="#ffd54a" strokeWidth={4} strokeLinecap="round" strokeDasharray={c}
                style={{ animation: `mj-ring ${timer.limitMs}ms linear ${delay}ms forwards` }}
            />
        </svg>
    );
}

export interface SeatInfo {
    id: string;
    name: string;
    seat: number;
    chips: number;
    isMe: boolean;
    isTurn: boolean;
    isDealer: boolean;
    inHand: boolean;
    folded: boolean;
    allIn: boolean;
    out: boolean;
    choosing: boolean;
    status: ShSeatStatus;
    /** 這一手贏了（結算時） */
    winner: boolean;
}

interface SeatPanelProps {
    info: SeatInfo;
    timer: SeatTimer | null;
    width?: number;
}

/** 座位名牌：頭像（輪到時有倒數圈）、名字、籌碼、狀態標籤；莊家有「莊」 */
export const SeatPanel = React.memo(function SeatPanel({ info, timer, width = 208 }: SeatPanelProps) {
    const dim = info.out || (info.inHand && info.folded) || (!info.inHand && !info.out);
    return (
        <div
            className={`mj-panel mj-seat sh-seat rounded-2xl px-2.5 py-1.5 flex items-center gap-2.5 ${info.isTurn ? 'is-active' : ''} ${info.winner ? 'sh-winner' : ''} ${dim ? 'is-faded' : ''}`}
            style={{ width }}
        >
            <div className="relative shrink-0" style={{ width: 48, height: 48 }}>
                <div className="w-12 h-12 rounded-full grid place-items-center text-xl font-black text-white shadow-inner" style={{ background: AVATAR_COLORS[info.seat % AVATAR_COLORS.length], textShadow: '0 1px 2px rgba(0,0,0,.4)' }}>
                    {info.status === 'bot' ? <Bot size={24} /> : (info.name || '?').slice(0, 1)}
                </div>
                {info.isTurn && timer && <TimerRing key={`${timer.startedAt}-${timer.limitMs}-${timer.bankMs}`} timer={timer} />}
                {info.isDealer && <span className="sh-dealer" title="莊家（發牌位）">莊</span>}
            </div>
            <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-1 min-w-0">
                    <span className="truncate font-bold text-[15px] text-[#fff6df]" title={info.name}>{info.name}</span>
                    {info.isMe && <span className="shrink-0 text-[13px] font-bold text-[#ffd54a]">（我）</span>}
                </div>
                <div className="flex items-center gap-1 text-[15px] font-black tabular-nums leading-tight text-[#ffe7a8]" data-chips={info.chips}>
                    <span className="sh-coin" aria-hidden />
                    {formatChips(info.chips)}
                </div>
                <div className="flex items-center gap-1 mt-0.5 min-h-[18px]">
                    {info.out && <span className="sh-chip is-out">出局</span>}
                    {!info.out && info.inHand && info.folded && <span className="sh-chip is-fold">棄牌</span>}
                    {!info.out && !info.inHand && <span className="sh-chip is-out">本手未入局</span>}
                    {info.allIn && !info.folded && <span className="sh-chip is-allin">全下</span>}
                    {info.choosing && <span className="sh-chip is-choose">選牌中</span>}
                    {info.status === 'bot' && <span className="sh-chip is-bot">電腦</span>}
                    {info.status === 'takeover' && <span className="sh-chip is-bot"><Bot size={10} />接手</span>}
                    {info.status === 'auto' && <span className="sh-chip is-auto"><Hand size={10} />託管</span>}
                    {info.status === 'left' && <span className="sh-chip is-away"><LogOut size={10} />離開</span>}
                    {info.status === 'standIn' && <span className="sh-chip is-away"><WifiOff size={10} />代打</span>}
                </div>
            </div>
        </div>
    );
});

/** 開牌時翻開的底牌：先是牌背，到時間翻面（延遲在掛載時算一次，重畫不會跳） */
function FlipHole({ card, size, flipAt, dim }: { card: Card; size: ShCardSize; flipAt: number; dim: boolean }) {
    const [delay] = useState(() => Math.max(0, flipAt - Date.now()));
    const [w, h] = SH_CARD_SIZES[size];
    return (
        <div className="relative shrink-0" style={{ width: w, height: h }}>
            <ShCard card={null} size={size} className="sh-flip-out absolute left-0 top-0" style={{ animationDelay: `${delay}ms` }} />
            <ShCard card={card} size={size} dim={dim} className="sh-flip-in" style={{ animationDelay: `${delay + 150}ms` }} />
        </div>
    );
}

export interface PodCard {
    key: string;
    /** null：牌背 */
    card: Card | null;
    isHole: boolean;
    /** 剛發的牌：從桌子中央飛過來，延遲幾毫秒 */
    dealDelay: number | null;
    /** 底牌要翻開（開牌、贏家亮牌）的時間 */
    flipAt: number | null;
}

interface PodCardsProps {
    cards: PodCard[];
    size: ShCardSize;
    /** 第二張起每張牌的 margin-left（負數：疊在前一張上） */
    step: number;
    dim: boolean;
    /** 發牌從哪裡飛過來（相對於牌的位移） */
    from: [number, number];
    /** 自己的底牌：牌面朝上、標「底」 */
    ownHole?: boolean;
    interactive?: boolean;
    onPick?: (id: string) => void;
}

/** 一位玩家桌上的牌：底牌（別人看是牌背）加上明牌，依發牌順序排 */
export const PodCards = React.memo(function PodCards({ cards, size, step, dim, from, ownHole, interactive, onPick }: PodCardsProps) {
    return (
        <div className="relative flex items-end">
            {cards.map((c, i) => {
                const style: React.CSSProperties = i > 0 ? { marginLeft: step } : {};
                if (c.isHole && c.card && c.flipAt !== null) {
                    return (
                        <div key={c.key} style={style}>
                            <FlipHole card={c.card} size={size} flipAt={c.flipAt} dim={dim} />
                        </div>
                    );
                }
                let className = '';
                if (c.dealDelay !== null) {
                    className = 'sh-deal-in';
                    Object.assign(style, { '--from-x': `${from[0]}px`, '--from-y': `${from[1]}px`, animationDelay: `${c.dealDelay}ms` });
                }
                const card = (
                    <ShCard
                        key={c.key}
                        card={c.card}
                        size={size}
                        hole={c.isHole && !!c.card && ownHole}
                        dim={dim}
                        interactive={interactive}
                        className={className}
                        style={style}
                    />
                );
                if (!interactive || !c.card || !onPick) return card;
                const id = c.card.id;
                return (
                    <button key={c.key} className="sh-pick" style={i > 0 ? { marginLeft: step } : undefined} onClick={() => onPick(id)} data-pick={id}>
                        <ShCard card={c.card} size={size} interactive className={className} style={c.dealDelay !== null ? { '--from-x': `${from[0]}px`, '--from-y': `${from[1]}px`, animationDelay: `${c.dealDelay}ms` } as React.CSSProperties : undefined} />
                    </button>
                );
            })}
        </div>
    );
});

/** 一疊籌碼（這一輪下注的金額） */
export const BetStack = React.memo(function BetStack({ amount, allIn }: { amount: number; allIn?: boolean }) {
    if (amount <= 0) return null;
    const coins = Math.min(6, 1 + Math.floor(Math.log10(Math.max(1, amount))));
    return (
        <div className={`sh-bet ${allIn ? 'is-allin' : ''}`} data-bet={amount}>
            <div className="sh-coins">
                {Array.from({ length: coins }, (_, i) => <span key={i} className="sh-coin-stack" style={{ bottom: i * 3 }} />)}
            </div>
            <span className="sh-bet-amount">{formatChips(amount)}</span>
        </div>
    );
});
