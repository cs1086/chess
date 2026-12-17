/*
 * 牌局存進 Firebase、讀回來時共用的小工具。
 * Firebase 會把陣列存成物件、把空陣列和 null 整個刪掉，也不接受 undefined。
 */

export type Raw = Record<string, unknown>;

export const asRecord = (v: unknown): Raw => (v !== null && typeof v === 'object' ? (v as Raw) : {});

export const asNumber = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** 讀回來時一律轉回陣列（被刪掉的空陣列變成 []） */
export function toArray<T>(value: unknown): T[] {
    if (Array.isArray(value)) return value.filter(v => v !== null && v !== undefined) as T[];
    if (value !== null && typeof value === 'object') return Object.values(value as Record<string, T>);
    return [];
}

/** 寫入前拿掉 undefined（陣列裡的 undefined 改成 null） */
export function toFirebaseValue<T>(value: T): T {
    if (Array.isArray(value)) return value.map(v => (v === undefined ? null : toFirebaseValue(v))) as T;
    if (value !== null && typeof value === 'object') {
        const out: Raw = {};
        for (const [k, v] of Object.entries(value)) {
            if (v !== undefined) out[k] = toFirebaseValue(v);
        }
        return out as T;
    }
    return value;
}
