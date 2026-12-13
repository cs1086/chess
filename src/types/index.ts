export type PieceType = 'king' | 'advisor' | 'elephant' | 'rook' | 'knight' | 'cannon' | 'pawn';
export type PieceColor = 'red' | 'black';

export interface Piece {
  id: string;
  type: PieceType;
  color: PieceColor;
  isFlipped: boolean;
  position: number; // 0-31
}

export interface GameState {
  board: (Piece | null)[];
  currentPlayer: PieceColor | null;
  players: {
    red?: PlayerInfo;
    black?: PlayerInfo;
  };
  gameStatus: 'waiting' | 'playing' | 'ended';
  winner?: PieceColor;
  lastMove?: {
    from: number;
    to: number;
    type: 'move' | 'capture' | 'flip';
  };
  turnStartTime?: number;
  capturedPieces?: {
    red: Piece[];
    black: Piece[];
  };
  rematch?: {
    red?: boolean;
    black?: boolean;
  };
  spectators?: UserProfile[];
  endReason?: 'normal' | 'surrender' | 'runaway';
  isColorAssigned?: boolean;
}

export interface PlayerInfo {
  id: string;
  name: string;
  wins: number;
  losses: number;
}

export interface UserProfile {
  id: string;
  name: string;
  wins: number;
  losses: number;
  surrenders: number;
  runaways: number;
  rejections: number;
  lastOnline: number;
  inChatRoom: boolean;
  isOnline: boolean;
  activeGameId?: string;
  sessionId?: string;
  isReady?: boolean;
}

export interface ChatMessage {
  id: string;
  from: string;
  fromName: string;
  content: string;
  timestamp: number;
  to?: string; // If present, it's a private message
}

export interface Challenge {
  id: string;
  fromId: string;
  fromName: string;
  toId: string;
  status: 'pending' | 'accepted' | 'rejected';
  timestamp: number;
}

export type GameType =
  | 'chinese_dark_chess'
  | 'chinese_checkers_2'
  | 'gomoku'
  | 'go'
  | 'army_chess'
  | 'chess'
  | 'big_two'
  | 'sevens'
  | 'show_hand'
  | 'mahjong';

export interface Room {
  id: string;
  hostId: string;
  gameType: GameType;
  password?: string;
  allowSpectators: boolean;
  fillWithBots: boolean;
  players: UserProfile[];
  spectators: UserProfile[];
  maxPlayers: number;
  minPlayers: number;
  status: 'waiting' | 'playing' | 'ended';
  createdAt: number;
  name?: string; // Optional room name
  activeGameId?: string;
}

// --- Mahjong Types ---

/** flower 花牌：1 春 2 夏 3 秋 4 冬 5 梅 6 蘭 7 竹 8 菊 */
export type MahjongSuit = 'wan' | 'tong' | 'tiao' | 'wind' | 'dragon' | 'flower';

export interface MahjongTile {
  id: string;
  suit: MahjongSuit;
  value: number; // 萬筒條 1-9；風 1-4（東南西北）；三元 1-3（中發白）；花 1-8
  index: number; // 0-143
}

export interface MahjongMeld {
  type: 'pong' | 'kong' | 'chow';
  tiles: MahjongTile[];
  fromPlayer?: string; // 吃、碰、明槓：這張牌是誰打的
  concealed?: boolean; // 暗槓
  added?: boolean;     // 加槓（碰了之後自己摸到第四張）
}

export interface MahjongPlayer {
  id: string;
  name: string;
  wind: number; // 門風 0 東 1 南 2 西 3 北
  hand: MahjongTile[];
  melds: MahjongMeld[];
  discarded: MahjongTile[];
  flowers: MahjongTile[]; // 補花亮出來的花牌
  score: number;
  discardCount?: number; // 這一局打出過幾張牌（判斷天胡、地胡、人胡）
  auto?: boolean;        // 托管：由電腦代打
  timeouts?: number;     // 連續超時的次數，太多次就自動托管
}

/** 等誰回應：discard 別人打的牌、self 自己摸到可以胡、robKong 別人加槓的那張牌 */
export type MahjongClaimKind = 'discard' | 'self' | 'robKong';

export interface MahjongClaimOption {
  playerId: string;
  canChi?: boolean;
  canPong?: boolean;
  canKong?: boolean;
  canHu?: boolean;
}

export type MahjongEventType =
  | 'flower' | 'discard' | 'chi' | 'pong' | 'kong' | 'concealedKong' | 'addedKong'
  | 'hu' | 'zimo' | 'robKong' | 'eightFlowers' | 'sevenRobOne' | 'exhaustiveDraw' | 'auto' | 'manual';

/** 牌局裡發生的事（畫面用來播動畫和音效）；seq 一直遞增 */
export interface MahjongEvent {
  seq: number;
  type: MahjongEventType;
  player: string;
  tiles?: MahjongTile[];
}

export interface MahjongScoreItem {
  name: string;
  fan: number;
  description: string;
}

export interface MahjongScoring {
  totalFan: number;
  items: MahjongScoreItem[];
  basePoints: number;   // 底
  pointsPerFan: number; // 每台多少
  totalPoints: number;  // 每一家要付的：底 + 台數 × 每台
  // 閒家自摸時，莊家要多付莊家台、連莊台
  dealerExtra?: { fan: number; points: number };
}

export interface MahjongGameState {
  players: MahjongPlayer[];
  wallCount: number;
  wall: MahjongTile[];
  currentTurn: string; // playerId
  dice: number[];
  prevailingWind: number; // 圈風 0 東 1 南 2 西 3 北
  dealer: number; // 莊家的座位
  round: number;
  totalRounds: number; // 一將的局數（3 人 12 局、4 人 16 局，連莊不算）
  gameStatus: 'waiting' | 'playing' | 'ended';
  endReason?: 'hu' | 'zimo' | 'exhaustive_draw'; // why this round ended
  /** 特殊的胡法：搶槓、八仙過海、七搶一 */
  winType?: 'robKong' | 'eightFlowers' | 'sevenRobOne';
  lastDiscard?: {
    tile: MahjongTile;
    player: string;
    timestamp: number;
  };
  winner?: string;
  /** 放槍（付錢）的人；自摸、八仙過海時沒有 */
  loser?: string;
  winningHand?: MahjongTile[];
  winningTile?: MahjongTile;
  roundDeltas?: number[]; // score change of this hand, aligned with players[]
  pendingAction?: {
    kind?: MahjongClaimKind;
    tile: MahjongTile;
    fromPlayer: string; // discard：打牌的人；self：自己；robKong：加槓的人
    targetPlayers: string[];
    actions: MahjongClaimOption[];
    /**
     * 有人選了優先權比較低的動作（例如別家還能胡，他選碰）：先記下來，
     * 等優先權更高的人都決定不要之後才執行
     */
    deferred?: { playerId: string; type: 'pong' | 'kong' | 'chi'; optionIndex?: number };
  };
  scoringResult?: MahjongScoring;
  isZimo?: boolean;
  isLastTile?: boolean;
  /** 剛槓完或補完花、補了一張牌（這時自摸算槓上開花） */
  isKongDraw?: boolean;
  lastDrawnTileId?: string | null;
  discardedTiles?: MahjongTile[];
  lianZhuangCount?: number;
  /** 這局有沒有人吃、碰、槓過（天胡、地胡、人胡要沒有） */
  anyClaim?: boolean;
  /** 過水：放棄胡牌的人，在自己再摸牌之前不能胡別人的牌 */
  passedHu?: string[];
  events?: MahjongEvent[];
  eventSeq?: number;
  /** 結算畫面已經按「下一局」的玩家 */
  readyNext?: string[];
}

// --- Big Two Types ---

export type BigTwoSuit = 'clubs' | 'diamonds' | 'hearts' | 'spades';

export interface BigTwoCard {
  id: string;
  suit: BigTwoSuit;
  rank: number; // 3=3, 4=4, ..., 13=K, 14=A, 15=2
}

export type BigTwoHandType = 'single' | 'pair' | 'triple' | 'straight' | 'full_house' | 'four_of_a_kind' | 'straight_flush';

export interface BigTwoPlay {
  cards: BigTwoCard[];
  handType: BigTwoHandType;
  playerId: string;
}

export interface BigTwoPlayer {
  id: string;
  name: string;
  hand: BigTwoCard[];
  cardCount: number;
}

export interface BigTwoGameState {
  players: BigTwoPlayer[];
  currentTurn: string; // playerId
  turnOrder: string[]; // ordered playerIds
  lastPlay?: BigTwoPlay;
  lastPlayerId?: string;
  consecutivePasses: number;
  gameStatus: 'playing' | 'ended';
  winner?: string;
  centerCards?: BigTwoCard[]; // cards displayed in center
  roundStarter?: string; // who started the current round
  rankings?: string[]; // ordered player IDs from 1st to last
}

