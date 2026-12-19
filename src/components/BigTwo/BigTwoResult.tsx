import { useModalKeys } from '../Mahjong/useModalKeys';
import React, { useEffect, useState } from 'react';
import { ArrowRight, Crown, DoorOpen, Eye, RotateCcw } from 'lucide-react';
import type { BigTwoGameState } from '../../types';
import { isMatchOver, sortCards } from '../../utils/bigTwoEngine';
import { RESULT_LIMIT_MS, type BigTwoTurn } from '../../hooks/useBigTwoController';
import { PlayingCard } from './PlayingCard';
import { formatScore, isBotId } from './tableLayout';

interface ResultProps {
    state: BigTwoGameState;
    userId: string;
    /** 還坐在這一局（可以按下一局） */
    seated: boolean;
    isHost: boolean;
    turn: BigTwoTurn | null;
    onNextGame: () => Promise<unknown>;
    onRestart: () => void;
    onBackToRoom: () => void;
    onLeave: () => void;
    onHide: () => void;
}

function useSecondsLeft(turn: BigTwoTurn | null) {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const id = setInterval(() => setNow(Date.now()), 500);
        return () => clearInterval(id);
    }, []);
    if (!turn || turn.phase !== 'result') return null;
    return Math.max(0, Math.ceil((turn.startedAt + RESULT_LIMIT_MS - now) / 1000));
}

const MEDALS = ['#f5c443', '#c9d1d9', '#d08a4e', '#6b7a88'];
const TIER_NOTE: Record<number, string> = { 2: '剩 8～9 張', 3: '剩 10 張以上', 4: '一張都沒出' };
const TWOS_NOTE = ['', '有一張 2', '有兩張 2', '有三張 2', '四張 2 都在手上'];

export const BigTwoResult: React.FC<ResultProps> = ({ state, userId, seated, isHost, turn, onNextGame, onRestart, onBackToRoom, onLeave, onHide }) => {
    const dialogRef = useModalKeys(onHide);
    const [busy, setBusy] = useState(false);
    const secondsLeft = useSecondsLeft(turn);
    const matchOver = isMatchOver(state);
    const players = state.players;
    const winner = players.find(p => p.id === state.winner);
    const deltas = state.roundDeltas || players.map(() => 0);
    const settlement = state.settlement || [];
    const iWon = !!winner && winner.id === userId;
    const total = deltas.reduce((sum, d) => sum + Math.max(0, d), 0);

    // 本局：贏家在最上面，輸家照輸的分數由少到多；整場結束：照總分排名
    const order = players.map((p, i) => ({ p, i }));
    const rows = matchOver
        ? [...order].sort((a, b) => b.p.score - a.p.score)
        : [...order].sort((a, b) => (deltas[b.i] || 0) - (deltas[a.i] || 0));
    const ready = state.readyNext || [];
    const voters = players.filter(p => !isBotId(p.id) && !p.auto);
    const iAmReady = ready.includes(userId);

    const goNext = () => {
        if (busy) return;
        setBusy(true);
        onNextGame().finally(() => setBusy(false));
    };

    return (
        <div className="absolute inset-0 z-50 bg-black/55 grid place-items-center mj-fade-in">
            <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="大老二結算" className="mj-panel mj-slide-up rounded-[22px] w-[980px] max-h-[680px] flex flex-col overflow-hidden">
                {/* 標題 */}
                <div className="px-7 pt-5 pb-3 flex items-end gap-4 border-b border-[#e9c46a]/20">
                    <div className="text-[44px] leading-none font-black" style={{ color: iWon ? '#ffd54a' : '#f3e9d2', fontFamily: "'Kaiti TC','BiauKai','DFKai-SB','STKaiti','KaiTi',serif", textShadow: '0 3px 0 rgba(60,30,0,.8), 0 0 18px rgba(255,190,60,.4)' }}>
                        {matchOver ? '整場結束' : iWon ? '你贏了！' : `${winner?.name ?? ''} 出完了`}
                    </div>
                    <div className="pb-1">
                        <div className="text-[17px] font-bold text-[#fff1c8]">
                            {winner ? `${winner.name} 贏得 ${total.toLocaleString()} 分` : ''}
                        </div>
                        <div className="text-[13px] text-[#bfae86]">第 {state.round} / {state.totalRounds} 局 · 輸家剩幾張就付幾分，張數多、手上有 2 要加倍</div>
                    </div>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto mj-scroll px-7 py-4">
                    <div className="text-[13px] font-bold text-[#bfae86] mb-1.5 tracking-widest">{matchOver ? '最終排名' : '本局輸贏'}</div>
                    <div className="flex flex-col gap-2">
                        {rows.map(({ p, i }, rank) => {
                            const d = deltas[i] || 0;
                            const s = settlement.find(x => x.playerId === p.id);
                            const mine = p.id === userId;
                            const won = p.id === state.winner;
                            const twosMul = s ? 2 ** s.twos : 1;
                            return (
                                <div key={p.id} className={`rounded-xl px-3 py-2 flex items-center gap-3 border ${mine ? 'bg-[#e9c46a]/15 border-[#e9c46a]/60' : 'bg-black/30 border-white/5'}`}>
                                    {matchOver ? (
                                        <div className="w-8 h-8 shrink-0 rounded-full grid place-items-center font-black text-[#1b1b1b]" style={{ background: MEDALS[rank] ?? MEDALS[3] }}>
                                            {rank === 0 ? <Crown size={17} /> : rank + 1}
                                        </div>
                                    ) : (
                                        <div className={`w-8 h-8 shrink-0 rounded-full grid place-items-center ${won ? 'bg-[#f5c443] text-[#3a2500]' : 'bg-[#22313f] text-[#9fb3c8]'}`}>
                                            {won ? <Crown size={17} /> : <span className="text-[13px] font-black">{s?.cards ?? 0}</span>}
                                        </div>
                                    )}
                                    <div className="w-[150px] shrink-0 min-w-0">
                                        <div className="truncate font-bold text-[15px] text-[#fff6df]">
                                            {p.name}{mine ? '（我）' : ''}{isBotId(p.id) ? <span className="text-[12px] text-[#9fbfae]"> 電腦</span> : null}
                                        </div>
                                        {!matchOver && won && <div className="text-[12px] text-[#ffd54a] font-bold">出完了</div>}
                                        {!matchOver && !won && s && <div className="text-[12px] text-[#cfc3a3]">剩 {s.cards} 張</div>}
                                        {!matchOver && ready.includes(p.id) && <div className="text-[12px] text-[#7dff9b] font-bold">已準備</div>}
                                    </div>
                                    {/* 剩下的牌與倍數 */}
                                    <div className="flex-1 min-w-0 flex items-center gap-3">
                                        {!matchOver && p.hand.length > 0 && (
                                            <div className="flex shrink-0">
                                                {sortCards(p.hand).map((c, k) => <PlayingCard key={c.id} card={c} size="xs" style={{ marginLeft: k === 0 ? 0 : p.hand.length > 10 ? -19 : -14 }} />)}
                                            </div>
                                        )}
                                        {!matchOver && s && !won && (
                                            <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                                                {s.tier > 1 && <span className="px-1.5 py-0.5 rounded bg-[#e5393a]/25 text-[#ffb3a8] font-bold">×{s.tier} {TIER_NOTE[s.tier]}</span>}
                                                {s.twos > 0 && <span className="px-1.5 py-0.5 rounded bg-[#d9a93a]/25 text-[#ffe08a] font-bold">×{twosMul} {TWOS_NOTE[s.twos]}</span>}
                                                <span className="text-[#bfae86] tabular-nums whitespace-nowrap">
                                                    {s.cards}{s.tier > 1 ? ` × ${s.tier}` : ''}{s.twos > 0 ? ` × ${twosMul}` : ''} = {s.points}
                                                </span>
                                            </div>
                                        )}
                                    </div>
                                    <div className={`w-[92px] shrink-0 text-right text-[17px] font-black tabular-nums ${d > 0 ? 'text-[#7dff9b]' : d < 0 ? 'text-[#ff8b80]' : 'text-[#9aa3ad]'}`}>{matchOver ? '' : formatScore(d)}</div>
                                    <div className={`w-[96px] shrink-0 text-right text-[15px] font-bold tabular-nums ${p.score > 0 ? 'text-[#c9f7d3]' : p.score < 0 ? 'text-[#ffc2bb]' : 'text-[#e9dcc0]'}`}>{formatScore(p.score)}</div>
                                </div>
                            );
                        })}
                    </div>
                    <div className="flex justify-end gap-[60px] pr-3 mt-1 text-[11px] text-[#8f8468]">{!matchOver && <span>本局</span>}<span>總分</span></div>
                </div>

                {/* 按鈕 */}
                <div className="px-7 py-4 border-t border-[#e9c46a]/20 flex items-center gap-3">
                    <button className="mj-icon-btn" onClick={onHide}><Eye size={17} />看牌桌</button>
                    {matchOver ? (
                        <>
                            <span className="flex-1" />
                            <button className="mj-btn mj-btn-pass h-11 px-5 text-[16px] gap-2" onClick={onBackToRoom}><DoorOpen size={18} />{userId ? '回到房間' : '離開觀戰'}</button>
                            {isHost && <button className="mj-btn mj-btn-hu h-11 px-6 text-[16px] gap-2" onClick={onRestart}><RotateCcw size={18} />再來一場</button>}
                        </>
                    ) : (
                        <>
                            <button className="mj-icon-btn" onClick={onLeave}><DoorOpen size={17} />離開</button>
                            <span className="flex-1 text-right text-[14px] text-[#cfc3a3]">
                                {iAmReady && voters.length > 1 ? `等待其他玩家（${ready.length}/${voters.length}）· ` : ''}
                                {secondsLeft !== null && secondsLeft > 0 ? `${secondsLeft} 秒後自動開始下一局` : '準備開始下一局…'}
                            </span>
                            {seated && (
                                <button className="mj-btn mj-btn-hu h-11 px-6 text-[17px] gap-2" onClick={goNext} disabled={busy || iAmReady}>
                                    {iAmReady ? '已準備' : <>下一局<ArrowRight size={18} /></>}
                                </button>
                            )}
                        </>
                    )}
                </div>
            </div>
        </div>
    );
};
