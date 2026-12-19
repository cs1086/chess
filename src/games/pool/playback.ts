import { useEffect, useMemo, useState } from 'react';
import { getAudio, noiseHit, tone } from '../../utils/gameAudio';
import { simulate, type Simulation } from './physics';
import type { PoolState } from './game';

function sound(kind: 'cue' | 'hit' | 'rail' | 'pot', strength: number) {
    const audio = getAudio();
    if (!audio) return;
    const { ac, out } = audio;
    const t = ac.currentTime;
    const peak = Math.min(1, Math.max(.08, strength));
    if (kind === 'pot') {
        tone(ac, out, 185, t, .18, 'sine', .58, 66);
        noiseHit(ac, out, t + .04, .14, .32, 440);
    } else if (kind === 'rail') {
        tone(ac, out, 235, t, .08, 'sine', peak * .36, 106);
    } else {
        const freq = kind === 'cue' ? 920 : 1860;
        tone(ac, out, freq, t, .04, 'sine', peak * .37, freq * .7);
        noiseHit(ac, out, t, .045, peak * .48, freq * 2.2);
    }
}

function frame({ frames }: Simulation, progress: number) {
    const index = Math.max(0, Math.min(1, progress)) * (frames.length - 1);
    const i = Math.floor(index);
    const next = frames[i + 1];
    if (!next) return frames[i];
    return frames[i].map((ball, n) => ({
        ...ball, x: ball.x + (next[n].x - ball.x) * (index - i),
        y: ball.y + (next[n].y - ball.y) * (index - i),
    }));
}

// 每桿只同步一次靜止球位和起始資料。觀眾中途加入時從相同的伺服器時間開始播放。
export function usePlayback(state: PoolState, offset: number) {
    const last = state.last;
    const [now, setNow] = useState(() => Date.now());
    const simulation = useMemo(() => last && last.duration > 0 ? simulate(last.balls, last.angle, last.power, true) : null, [last]);
    const elapsed = last ? now + offset - last.at : Infinity;
    const active = !!last && elapsed < last.duration && !!simulation;
    useEffect(() => {
        if (!last || !simulation) return;
        let handle = 0;
        let event = 0;
        let prev = Date.now() + offset - last.at - 90;
        const animate = () => {
            const current = Date.now();
            const ms = current + offset - last.at;
            setNow(current);
            if (prev <= 0 && ms >= 0 && ms < 120) sound('cue', last.power);
            while (event < simulation.events.length && simulation.events[event].at <= ms) {
                const e = simulation.events[event++];
                if (e.at > prev && ms - e.at < 80) sound(e.type, e.strength);
            }
            prev = ms;
            if (ms < last.duration) handle = requestAnimationFrame(animate);
        };
        handle = requestAnimationFrame(animate);
        return () => cancelAnimationFrame(handle);
    }, [last, simulation, offset]);
    return { rolling: active, balls: active ? frame(simulation, elapsed / last.duration) : state.balls };
}
