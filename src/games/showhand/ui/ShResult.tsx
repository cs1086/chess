import { useModalKeys } from '../../../components/Mahjong/useModalKeys';
import React, { useEffect, useState } from 'react';
import { Crown, Eye, LogOut, Medal, RotateCcw, Trophy } from 'lucide-react';
import { matchStandings, startChipsOf, type ShowHandGameState } from '..';
import type { ShowHandTurnView } from './useShowHandController';
import { formatChips, formatDelta } from './timing';

function useCountdown(turn: ShowHandTurnView | null) {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        if (!turn) return;
        const id = setInterval(() => setNow(Date.now()), 250);
        return () => clearInterval(id);
    }, [turn]);
    if (!turn || turn.phase !== 'result') return null;
    return Math.max(0, Math.ceil((turn.startedAt + turn.limitMs - now) / 1000));
}

interface HandResultProps {
    state: ShowHandGameState;
    userId: string;
    seated: boolean;
    turn: ShowHandTurnView | null;
    canReveal: boolean;
    onNext: () => void;
    onReveal: () => void;
    onHide: () => void;
}

/** 一手結束：誰贏、各人的牌型、付了多少、收回多少；「下一手」倒數 */
export const ShHandResult = React.memo(function ShHandResult({ state, userId, seated, turn, canReveal, onNext, onReveal, onHide }: HandResultProps) {
    const r = state.result;
    const seconds = useCountdown(turn);
    if (!r) return null;
    const nameOf = (id: string) => state.players.find(p => p.id === id)?.name ?? '';
    const winner = r.winner;
    const myRow = r.seats.find(s => s.playerId === userId);
    const ready = state.readyNext.includes(userId);
    const title = winner === userId ? '你贏了這一手！' : `${nameOf(winner)} 贏了這一手`;
    const how = r.showdown ? `開牌：${r.seats.find(s => s.playerId === winner)?.hand ?? ''}` : '其他人都棄牌了';
    const rows = [...r.seats].sort((a, b) => b.delta - a.delta);
    const me = state.players.find(p => p.id === userId);
    const waiting = state.players.filter(p => !p.id.startsWith('bot_') && !p.auto && !p.left && !p.botControl && !p.out && !state.readyNext.includes(p.id)).length;
    return (
        <div data-zone="result" className="absolute z-40 mj-pop" style={{ left: 640, top: 150, transform: 'translateX(-50%)' }}>
            <div className="mj-panel sh-result rounded-2xl px-5 pt-3.5 pb-3" style={{ width: 560 }}>
                <div className="flex items-center gap-2.5">
                    <Trophy size={22} className="text-[#ffd54a] shrink-0" />
                    <div className="min-w-0">
                        <div className="text-[20px] font-black text-[#ffe7a8] truncate">{title}</div>
                        <div className="text-[13px] font-bold text-[#cfe9d8]">第 {r.handNo} 手 · {how}</div>
                    </div>
                    {myRow && (
                        <div className={`ml-auto text-[24px] font-black tabular-nums ${myRow.delta > 0 ? 'text-[#7dff9b]' : myRow.delta < 0 ? 'text-[#ff8b80]' : 'text-[#f3e9d2]'}`}>
                            {formatDelta(myRow.delta)}
                        </div>
                    )}
                </div>
                <div className="mt-2.5 rounded-xl bg-black/25 px-3 py-1.5">
                    <div className="grid text-[12px] font-bold text-[#cfc3a3] pb-1 border-b border-white/10" style={{ gridTemplateColumns: '1fr 120px 78px 78px 84px' }}>
                        <span>玩家</span><span>牌型</span><span className="text-right">下注</span><span className="text-right">收回</span><span className="text-right">輸贏</span>
                    </div>
                    {rows.map(s => (
                        <div
                            key={s.playerId}
                            data-row={s.playerId}
                            className={`grid items-center text-[14px] py-1 ${s.playerId === winner ? 'text-[#fff1c8]' : 'text-[#e9dcc0]'}`}
                            style={{ gridTemplateColumns: '1fr 120px 78px 78px 84px' }}
                        >
                            <span className="flex items-center gap-1 min-w-0 font-bold">
                                {s.playerId === winner && <Crown size={14} className="text-[#ffd54a] shrink-0" />}
                                <span className="truncate">{nameOf(s.playerId)}</span>
                                {s.playerId === userId && <span className="shrink-0 text-[12px] text-[#ffd54a]">（我）</span>}
                            </span>
                            <span className={`truncate ${s.folded ? 'text-[#9aa3ad]' : ''}`}>{s.folded ? '棄牌' : s.hand || '不必亮牌'}</span>
                            <span className="text-right tabular-nums">{formatChips(s.paid)}</span>
                            <span className="text-right tabular-nums">{formatChips(s.won)}</span>
                            <span className={`text-right font-black tabular-nums ${s.delta > 0 ? 'text-[#7dff9b]' : s.delta < 0 ? 'text-[#ff8b80]' : ''}`}>{formatDelta(s.delta)}</span>
                        </div>
                    ))}
                </div>
                {r.pots.length > 1 && (
                    <div className="mt-1.5 text-[12.5px] font-bold text-[#d9ccad] leading-relaxed">
                        {r.pots.map((p, i) => (
                            <span key={i} className="mr-3 whitespace-nowrap">
                                {i === 0 ? '主池' : `邊池 ${i}`} {formatChips(p.amount)} → {p.refund ? `退回 ${nameOf(p.winners[0])}` : p.winners.map(nameOf).join('、')}
                            </span>
                        ))}
                    </div>
                )}
                <div className="mt-3 flex items-center gap-2">
                    <button className="mj-icon-btn" onClick={onHide} title="收起結算，看牌桌"><Eye size={16} />看牌桌</button>
                    {canReveal && (
                        <button className="mj-icon-btn" onClick={onReveal} title="把你的底牌亮給大家看（只是展示）">亮底牌</button>
                    )}
                    <div className="ml-auto flex items-center gap-2">
                        {seconds !== null && (
                            <span className="text-[13px] font-bold text-[#cfc3a3] whitespace-nowrap">
                                {waiting > 0 && ready ? `等 ${waiting} 人 · ` : ''}{seconds} 秒後發下一手
                            </span>
                        )}
                        {seated && me && !me.out && (
                            <button className="mj-btn mj-btn-hu h-10 px-5 text-[16px] whitespace-nowrap" disabled={ready} onClick={onNext} data-act="next">
                                {ready ? '已準備' : '下一手'}
                            </button>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
});

interface MatchResultProps {
    state: ShowHandGameState;
    userId: string;
    isHost: boolean;
    onRestart: () => void;
    onBackToRoom: () => void;
    onHide: () => void;
}

const MEDAL = ['#ffd54a', '#d7dde4', '#e0a36b'];

/** 整場結束：排名、籌碼、輸贏 */
export const ShMatchResult = React.memo(function ShMatchResult({ state, userId, isHost, onRestart, onBackToRoom, onHide }: MatchResultProps) {
    const dialogRef = useModalKeys(onHide);
    const standings = matchStandings(state);
    const start = startChipsOf(state.rules);
    const casual = state.rules.mode === 'casual';
    const myPlace = standings.find(s => s.playerId === userId);
    const title = myPlace?.rank === 1 ? '恭喜！你是這一場的冠軍' : '整場結束';
    return (
        <div data-zone="result" className="absolute inset-0 z-50 bg-black/55 grid place-items-center mj-fade-in">
            <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="梭哈結算" className="mj-panel mj-pop sh-result rounded-2xl px-6 pt-5 pb-4" style={{ width: 620 }}>
                <div className="text-center">
                    <div className="text-[26px] font-black text-[#ffe7a8]">{title}</div>
                    <div className="text-[13.5px] font-bold text-[#cfe9d8] mt-0.5">
                        打了 {state.handNo} 手 · {state.rules.mode === 'knockout' ? '淘汰制' : casual ? '休閒（不計排名）' : `局數制 ${state.rules.totalHands} 手`} · 起始籌碼 {formatChips(start)}
                    </div>
                </div>
                <div className="mt-4 rounded-xl bg-black/25 px-3 py-2">
                    <div className="text-[12px] font-bold text-[#cfc3a3] font-bold mb-1">最終排名</div>
                    {standings.map(s => {
                        const p = state.players.find(x => x.id === s.playerId);
                        const net = s.chips - start - (p?.refilled ?? 0);
                        return (
                            <div key={s.playerId} data-row={s.playerId} className="flex items-center gap-3 py-1.5 border-t border-white/5 first:border-t-0">
                                <span className="w-8 h-8 shrink-0 rounded-full grid place-items-center font-black text-[15px]" style={{ background: s.rank <= 3 && !casual ? MEDAL[s.rank - 1] : 'rgba(255,255,255,.1)', color: s.rank <= 3 && !casual ? '#2a1a05' : '#f3e9d2' }}>
                                    {s.rank === 1 && !casual ? <Medal size={17} /> : s.rank}
                                </span>
                                <span className="flex-1 min-w-0 font-bold text-[15.5px] text-[#fff6df] truncate">
                                    {s.name}{s.playerId === userId && <span className="text-[#ffd54a] text-[13px]">（我）</span>}
                                </span>
                                {s.left && !s.playerId.startsWith('bot_') && <span className="sh-chip is-away shrink-0"><LogOut size={10} />中途離開</span>}
                                {s.out && <span className="sh-chip is-out shrink-0">第 {p?.outHand} 手出局</span>}
                                <span className="w-24 text-right font-black tabular-nums text-[#ffe7a8]">{formatChips(s.chips)}</span>
                                <span className={`w-24 text-right font-black tabular-nums ${net > 0 ? 'text-[#7dff9b]' : net < 0 ? 'text-[#ff8b80]' : 'text-[#f3e9d2]'}`}>{formatDelta(net)}</span>
                            </div>
                        );
                    })}
                </div>
                <div className="mt-4 flex items-center gap-2">
                    <button className="mj-icon-btn" onClick={onHide} title="收起，看最後一手的牌桌"><Eye size={16} />看牌桌</button>
                    <div className="ml-auto flex gap-2">
                        <button className="mj-btn mj-btn-pass h-11 px-5 text-[16px]" onClick={onBackToRoom}>{userId ? '回到房間' : '離開觀戰'}</button>
                        {isHost && (
                            <button className="mj-btn mj-btn-hu h-11 px-5 text-[16px] gap-1" onClick={onRestart} data-act="restart">
                                <RotateCcw size={16} />再來一場
                            </button>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
});
