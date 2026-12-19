/** 牌桌一律保存伺服器的回合開始時間。舊牌局沒有時間戳時只在本機記一次。 */
const legacyTurns = new Map<string, number>();

export function tableTurnStart(key: string, timestamp: number | undefined, serverOffset: number): number {
    if (typeof timestamp === 'number' && Number.isFinite(timestamp) && timestamp > 0) return timestamp - serverOffset;
    let value = legacyTurns.get(key);
    if (value === undefined) {
        value = Date.now();
        legacyTurns.set(key, value);
        if (legacyTurns.size > 500) {
            const oldest = legacyTurns.keys().next().value;
            if (oldest !== undefined) legacyTurns.delete(oldest);
        }
    }
    return value;
}

/** 同一回合的其他更新（託管、等待其他人選牌或按下一局）不應重置倒數。 */
export function nextTurnStamp(previous: number | undefined, before: string, after: string, stamp: () => object) {
    return before === after && previous ? previous : stamp();
}
