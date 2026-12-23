import React from 'react';
import { BOMB, FLAG, MARSHAL, MINE, TYPE_NAME, TYPE_SHORT, UNKNOWN } from '../pieces';

interface ArmyPieceProps {
    /** 0 紅方、1 黑方 */
    side: number;
    /** 棋子種類；UNKNOWN（或 0）是背面 */
    type: number;
    /** 自己對這顆暗子的猜測（例如「司？」） */
    guess?: string | null;
    /** 從已知資訊可以確定的身份（畫在背面） */
    deduced?: number | null;
    /** 貓哥透視看到的種類（畫在背面，只有人馬王的畫面） */
    peek?: number | null;
    /** 小尺寸（座位卡、兵力表） */
    mini?: boolean;
    className?: string;
}

/** 陸軍棋的棋子：直立的長方形棋子，正面寫字；看不到的敵子只畫背面 */
export const ArmyPiece = React.memo(function ArmyPiece({ side, type, guess, deduced, peek, mini, className = '' }: ArmyPieceProps) {
    const back = !type || type === UNKNOWN;
    const special = type === FLAG ? 'is-flag' : type === MARSHAL ? 'is-marshal' : type === BOMB || type === MINE ? 'is-trap' : '';
    return (
        <div className={`ap-tile side-${side} ${back ? 'is-back' : 'is-face'} ${special} ${mini ? 'is-mini' : ''} ${className}`} data-type={back ? 'x' : type}>
            <div className="ap-face">
                {back ? (
                    peek ? <span className="ap-peek">{TYPE_NAME[peek]}</span>
                        : deduced ? <span className="ap-deduced" title="從已知的資訊可以確定">{TYPE_SHORT[deduced]}</span> : <span className="ap-emblem">★</span>
                ) : (
                    <span className="ap-name">{mini ? TYPE_SHORT[type] : TYPE_NAME[type]}</span>
                )}
            </div>
            {guess && <span className="ap-guess">{guess}</span>}
        </div>
    );
});
