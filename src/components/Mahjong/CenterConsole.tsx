import React, { useEffect, useRef, useState } from 'react';
import type { MahjongGameState } from '../../types';
import { drawableCount } from '../../utils/mahjongEngine';
import { playSound } from '../../utils/mahjongSound';
import { WIND_CHARS, type SeatPos, type SeatTimer } from './tableLayout';

/** 開局骰子動畫的長度（電腦會等它播完才出手） */
const DICE_MS = 1700;

const PIPS: Record<number, [number, number][]> = {
    1: [[50, 50]],
    2: [[28, 28], [72, 72]],
    3: [[25, 25], [50, 50], [75, 75]],
    4: [[28, 28], [72, 28], [28, 72], [72, 72]],
    5: [[26, 26], [74, 26], [50, 50], [26, 74], [74, 74]],
    6: [[28, 24], [72, 24], [28, 50], [72, 50], [28, 76], [72, 76]],
};

function Die({ value, delay }: { value: number; delay: number }) {
    return (
        <div className="mj-dice" style={{ animationDelay: `${delay}ms` }}>
            <svg viewBox="0 0 100 100" width="100%" height="100%">
                {(PIPS[value] ?? []).map(([x, y], i) => (
                    <circle key={i} cx={x} cy={y} r={value === 1 ? 15 : 10} fill={value === 1 || value === 4 ? '#d32f2f' : '#1b1b1b'} />
                ))}
            </svg>
        </div>
    );
}

/** 開局擲骰子的動畫，播完就換成 children；每局重新掛載一次 */
function DiceIntro({ dice, children }: { dice: number[]; children: React.ReactNode }) {
    const [done, setDone] = useState(false);
    useEffect(() => {
        const id = setTimeout(() => setDone(true), DICE_MS);
        return () => clearTimeout(id);
    }, []);
    if (done) return <>{children}</>;
    return (
        <div className="flex gap-2">
            {dice.map((d, i) => <Die key={i} value={d} delay={i * 90} />)}
        </div>
    );
}

/** 我的回合倒數：最後 5 秒滴答提醒 */
function Countdown({ timer, warn }: { timer: SeatTimer; warn: boolean }) {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const id = setInterval(() => setNow(Date.now()), 250);
        return () => clearInterval(id);
    }, []);
    const left = Math.min(Math.ceil(timer.limitMs / 1000), Math.max(0, Math.ceil((timer.startedAt + timer.limitMs - now) / 1000)));
    const prev = useRef(left);
    useEffect(() => {
        if (warn && left !== prev.current && left > 0 && left <= 5) playSound('tick');
        prev.current = left;
    }, [left, warn]);
    return (
        <div className={`text-[38px] font-black tabular-nums leading-none ${left <= 5 ? 'text-[#ff7a6b]' : 'text-[#ffe08a]'}`} style={{ textShadow: '0 2px 8px rgba(0,0,0,.6)' }}>
            {left}
        </div>
    );
}

interface ConsoleProps {
    state: MahjongGameState;
    seatPos: SeatPos[];
    activeSeat: number | null;
    myTurn: boolean;
    myTimer: SeatTimer | null;
    handKey: string;
}

const EDGE_STYLE: Record<SeatPos, React.CSSProperties> = {
    bottom: { left: '50%', bottom: 8, transform: 'translateX(-50%)' },
    top: { left: '50%', top: 8, transform: 'translateX(-50%)' },
    left: { top: '50%', left: 8, transform: 'translateY(-50%)' },
    right: { top: '50%', right: 8, transform: 'translateY(-50%)' },
};
const GLOW_STYLE: Record<SeatPos, React.CSSProperties> = {
    bottom: { left: 24, right: 24, bottom: 0, height: 4 },
    top: { left: 24, right: 24, top: 0, height: 4 },
    left: { top: 24, bottom: 24, left: 0, width: 4 },
    right: { top: 24, bottom: 24, right: 0, width: 4 },
};

export const CenterConsole = React.memo(function CenterConsole({ state, seatPos, activeSeat, myTurn, myTimer, handKey }: ConsoleProps) {
    const n = state.players.length;
    const fresh = state.gameStatus === 'playing' && state.players.every(p => (p.discardCount || 0) === 0 && (p.melds || []).length === 0);

    const left = drawableCount(state);
    const status = myTurn ? (
        <>
            {myTimer && <Countdown key={myTimer.startedAt} timer={myTimer} warn />}
            <div className={myTimer ? "text-[12px] font-bold text-[#e9d9b0]" : "text-[20px] font-bold text-[#ffe9b0]"}>輪到你了</div>
        </>
    ) : (
        <>
            <div className="text-[12px] text-[#bfae86] font-bold tracking-widest">剩餘</div>
            <div className="text-[34px] leading-none font-black tabular-nums text-[#ffe9b0]" style={{ textShadow: '0 2px 6px rgba(0,0,0,.6)' }}>{left}</div>
        </>
    );
    const handName = `${WIND_CHARS[state.prevailingWind] ?? '東'}風${WIND_CHARS[(state.round - 1) % n] ?? ''}局`;
    return (
        <div
            className="relative rounded-[26px]"
            style={{
                width: 180,
                height: 180,
                background: 'radial-gradient(circle at 50% 35%, #22443c, #102a28 60%, #0b211f)',
                boxShadow: '0 0 0 2px #cead72, 0 0 0 5px #0e2925, 0 12px 30px #051d18a0, inset 0 0 0 8px #0b211f, inset 0 0 0 9px #cead7240',
            }}
        >
            {activeSeat !== null && seatPos[activeSeat] && (
                <div className="absolute rounded-full" style={{ ...GLOW_STYLE[seatPos[activeSeat]], background: '#ffd54a', boxShadow: '0 0 12px 3px rgba(255,213,74,.8)' }} />
            )}
            {state.players.map((p, i) => {
                const pos = seatPos[i];
                if (!pos) return null;
                const dealer = i === state.dealer;
                const active = i === activeSeat;
                return (
                    <div
                        key={p.id}
                        className={`absolute grid place-items-center rounded-full text-[15px] font-black ${dealer ? 'bg-[#c62f2a] text-white' : 'bg-[#26342d] text-[#f3e3b5]'}`}
                        style={{ ...EDGE_STYLE[pos], width: 30, height: 30, boxShadow: active ? '0 0 0 2px #ffd54a, 0 0 10px rgba(255,213,74,.8)' : '0 0 0 1px rgba(233,196,106,.45)' }}
                        title={`${p.name}：${WIND_CHARS[p.wind]}${dealer ? '（莊家）' : ''}`}
                    >
                        {WIND_CHARS[p.wind]}
                    </div>
                );
            })}
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 pointer-events-none">
                {fresh ? <DiceIntro key={handKey} dice={state.dice?.length ? state.dice : [1, 1, 1]}>{status}</DiceIntro> : status}
                <div className="text-[13px] font-bold text-[#f3e3b5] mt-1">{handName}</div>
                <div className="text-[11px] text-[#b9a77c]">
                    第 {Math.min(state.round, state.totalRounds)} / {state.totalRounds} 局{(state.lianZhuangCount || 0) > 0 ? ` · 連${state.lianZhuangCount}` : ''}
                </div>
            </div>
        </div>
    );
});
