import { useSyncExternalStore } from 'react';

/*
 * 貓哥透視：只有 ID 是「人馬王」的人，在有隱藏資訊的遊戲（暗棋、陸軍棋、大老二、牌七、梭哈、麻將、狼人殺）
 * 點貓哥可以開關透視。透視只改這台瀏覽器的畫面：開關存在 localStorage，不寫進資料庫，也不影響牌局和其他人。
 */

export const CAT_BOSS = '人馬王';
const KEY = 'cat_peek';

const listeners = new Set<() => void>();
// 無痕模式等寫不進 localStorage 時，至少在這一頁有效
let memory = false;

function readPeek(): boolean {
    try {
        return localStorage.getItem(KEY) === '1';
    } catch {
        return memory;
    }
}

function writePeek(on: boolean) {
    memory = on;
    try {
        if (on) localStorage.setItem(KEY, '1');
        else localStorage.removeItem(KEY);
    } catch {
        // 只留在記憶體
    }
    listeners.forEach(fn => fn());
}

function subscribe(fn: () => void) {
    listeners.add(fn);
    const onStorage = (e: StorageEvent) => {
        if (e.key === KEY || e.key === null) fn();
    };
    window.addEventListener('storage', onStorage);
    return () => {
        listeners.delete(fn);
        window.removeEventListener('storage', onStorage);
    };
}

const togglePeek = () => writePeek(!readPeek());

export interface CatPeek {
    /** 這個人可以用透視 */
    allowed: boolean;
    /** 透視開著 */
    on: boolean;
    toggle: () => void;
}

/** 只有人馬王會拿到 allowed；其他人 on 永遠是 false */
export function useCatPeek(userId: string | null | undefined): CatPeek {
    const stored = useSyncExternalStore(subscribe, readPeek, () => false);
    const allowed = userId === CAT_BOSS;
    return { allowed, on: allowed && stored, toggle: togglePeek };
}
