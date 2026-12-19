import type { AnyBoardState, BoardKind, Seat, Series } from './types';

/** 電腦想好的一步：在 transaction 裡套用到最新的牌局上，已經不合法就回傳 null */
export type BotAction<S> = (s: S, now: number) => S | null;

/**
 * 每個雙人棋類遊戲提供給共用框架的純函式（不碰 DOM，Node 測試也能用）。
 * 畫面元件另外在 views.tsx 對應。
 */
export interface BoardModule<S extends AnyBoardState = AnyBoardState> {
    kind: BoardKind;
    /** 開一盤新棋；seats[0] 先走 */
    create(seats: Seat[], options: Record<string, string>, now: number, series?: Series): S;
    normalize(raw: unknown): S;
    /** 把盤面退回 plies 步之前（悔棋用）；不能悔棋的遊戲回傳 null */
    undo(s: S, plies: number): S | null;
    /** 超時判負前檢查：另一方還有沒有可能贏（沒有就判和） */
    canStillWin?(s: S, side: number): boolean;
    /** 認輸、對手離線判負時也用 canStillWin 檢查（西洋棋：對方不可能將死就判和） */
    lossNeedsWinner?: boolean;
    /** 電腦想下一步棋（可能在 Web Worker 裡想）；想不出來回傳 null */
    botMove(s: S, side: number): Promise<BotAction<S> | null>;
    /** 電腦要不要接受和棋 */
    botAcceptsDraw(s: S, side: number): boolean;
    /** 這個遊戲允許悔棋 */
    allowUndo: boolean;
    /** 只能在輪到自己的時候提和（象棋規則） */
    drawOnOwnTurn?: boolean;
    /** 提和之後不能收回（象棋規則；對方回應或走棋才算結束） */
    drawFinal?: boolean;
    /** 現在能不能請求悔棋（例如五子棋的開局階段不行）；沒有就看外框的規則 */
    canUndo?(s: S, by: number): boolean;
    /** 真人對真人的勝負記進玩家戰績（排行榜）；和電腦下的不算 */
    recordsStats?: boolean;
    /** 再來一盤時的座位（座位 0 先走）；沒有就交換先後手 */
    nextSeats?(s: S): Seat[];
    /** 這一手的截止時間（伺服器時間）；沒有就用棋鐘算（陸軍棋的佈陣階段另外計時） */
    deadline?(s: S): number | null;
    /** 時間到的處理；沒有就判超時負（陸軍棋：跳過這一步，累計 5 次才判負） */
    onTimeout?(s: S, now: number): S | null;
    /** 棋鐘暫停中（圍棋的數子階段）：畫面上的時間停住，也不會滴答 */
    clockPaused?(s: S): boolean;
    /** 這一盤能不能請求悔棋（房間設定）；沒有就看 allowUndo */
    undoEnabled?(s: S): boolean;
    /** 這個遊戲沒有求和（圍棋貼半目，一定分出勝負）：不顯示求和按鈕 */
    noDraw?: boolean;
    /** 開局時的座位（座位 0 先走），例如圍棋由房主選執黑或執白；沒有就隨機決定誰先 */
    arrangeSeats?(pair: Seat[], options: Record<string, string>, hostId: string | undefined): Seat[];
}
