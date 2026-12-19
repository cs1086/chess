import React from 'react';
import type { MahjongTile as MahjongTileType } from '../../types';
import { tileName } from '../../utils/mahjongLogic';
import { TileFace, type TileRotation } from './TileFace';
import { tileBox, type TileSize } from './tableLayout';

/*
 * 一張麻將牌：象牙色牌面加上翠綠色牌背的厚度。
 * tile 為 null 或 faceDown 時畫牌背。rotate 90/270 是橫放的牌（寬高互換）。
 */


interface TileProps {
    tile?: MahjongTileType | null;
    size?: TileSize;
    rotate?: TileRotation;
    faceDown?: boolean;
    selected?: boolean;
    /** gold：最後打出的牌、選中；red：警示；blue：和滑鼠指著的手牌同一種 */
    highlight?: 'gold' | 'red' | 'blue' | null;
    dim?: boolean;
    marker?: string | null;
    interactive?: boolean;
    leaving?: boolean;
    isNew?: boolean;
    drawn?: boolean;
    lastArrow?: boolean;
    className?: string;
    style?: React.CSSProperties;
    onClick?: (e: React.MouseEvent) => void;
    onDoubleClick?: (e: React.MouseEvent) => void;
    onMouseEnter?: () => void;
    onMouseLeave?: () => void;
}

export const MahjongTile = React.memo(function MahjongTile({
    tile, size = 'md', rotate = 0, faceDown, selected, highlight, dim, marker, interactive, leaving, isNew, drawn, lastArrow,
    className = '', style, onClick, onDoubleClick, onMouseEnter, onMouseLeave,
}: TileProps) {
    const { w, h, d } = tileBox(size, rotate);
    const hidden = faceDown || !tile;
    const classes = [
        'mj-tile',
        interactive ? 'is-interactive' : '',
        selected ? 'is-selected' : '',
        highlight ? `hl-${highlight}` : '',
        dim ? 'is-dim' : '',
        leaving ? 'is-leaving' : '',
        isNew ? 'is-new' : '',
        drawn ? 'is-drawn' : '',
        className,
    ].join(' ');
    const vars = { '--w': `${w}px`, '--h': `${h}px`, '--d': `${d}px`, '--r': `${Math.round(Math.min(w, h) * 0.14)}px`, ...style } as React.CSSProperties;
    return (
        <div
            className={classes}
            style={vars}
            title={hidden ? undefined : tileName(tile)}
            role={interactive ? 'button' : undefined}
            aria-pressed={interactive ? !!selected : undefined}
            tabIndex={interactive ? 0 : undefined}
            onKeyDown={interactive ? e => {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                e.preventDefault();
                e.stopPropagation();
                if (!e.repeat) e.currentTarget.click();
            } : undefined}
            aria-label={interactive && !hidden ? tileName(tile) : undefined}
            onClick={onClick}
            onDoubleClick={onDoubleClick}
            onMouseEnter={onMouseEnter}
            onMouseLeave={onMouseLeave}
        >
            <div className="mj-edge" />
            <div className={hidden ? 'mj-face mj-back' : 'mj-face'}>
                {!hidden && <TileFace suit={tile.suit} value={tile.value} rotate={rotate} />}
            </div>
            {marker && <span className="mj-marker">{marker}</span>}
            {lastArrow && <span className="mj-last-arrow" />}
        </div>
    );
});
