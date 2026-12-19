import { typeOf } from '../board';
import type { PieceKind } from './ChessPieces';

const KIND: PieceKind[] = ['p', 'p', 'n', 'b', 'r', 'q', 'k'];

/** 棋子代碼 → 畫圖用的種類 */
export const kindOf = (code: number): PieceKind => KIND[typeOf(code)];
