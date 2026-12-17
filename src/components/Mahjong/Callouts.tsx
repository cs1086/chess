import React from 'react';
import { CALLOUT_POINTS, type SeatPos } from './tableLayout';

export type CalloutTone = 'gold' | 'blue' | 'green' | 'purple' | 'pink' | 'gray';

export interface Callout {
    id: number;
    text: string;
    pos: SeatPos | 'center';
    tone: CalloutTone;
    size: 'small' | 'normal' | 'big';
}

const TONES: Record<CalloutTone, { color: string; glow: string; edge: string }> = {
    gold: { color: '#ffe066', glow: 'rgba(255,190,60,.95)', edge: '#6b2f00' },
    blue: { color: '#9fd3ff', glow: 'rgba(80,160,255,.9)', edge: '#0d2f66' },
    green: { color: '#a8f5b8', glow: 'rgba(60,200,110,.9)', edge: '#0b4a22' },
    purple: { color: '#dcb8ff', glow: 'rgba(170,100,255,.9)', edge: '#3a1470' },
    pink: { color: '#ffc4dc', glow: 'rgba(255,120,170,.85)', edge: '#6a1236' },
    gray: { color: '#eef1f4', glow: 'rgba(200,210,220,.6)', edge: '#2b3239' },
};

const SIZES = { small: 34, normal: 78, big: 112 };

type CalloutPoints = Record<SeatPos | 'center', [number, number]>;

export const Callouts = React.memo(function Callouts({ items, points = CALLOUT_POINTS }: { items: Callout[]; points?: CalloutPoints }) {
    return (
        <>
            {items.map(c => {
                const [x, y] = points[c.pos];
                const tone = TONES[c.tone];
                const size = SIZES[c.size];
                return (
                    <div key={c.id} className="mj-callout" style={{ left: x, top: y }}>
                        {c.size !== 'small' && <div className="mj-burst" style={c.tone === 'gold' ? undefined : { filter: 'hue-rotate(160deg) saturate(.7)' }} />}
                        <span
                            className="mj-callout-text"
                            style={{
                                fontSize: size,
                                color: tone.color,
                                textShadow: `0 0 3px ${tone.edge}, 0 3px 0 ${tone.edge}, 0 0 ${size / 4}px ${tone.glow}, 0 8px 18px rgba(0,0,0,.75)`,
                                WebkitTextStroke: c.size === 'small' ? '1px rgba(0,0,0,.6)' : `2px ${tone.edge}`,
                            }}
                        >
                            {c.text}
                        </span>
                    </div>
                );
            })}
        </>
    );
});
