/**
 * 在 repo 根目錄執行 npm run rules。規則使用 Realtime Database 的表達式，
 * root、data 是寫入前的值，newData 及其父層包含同一次 update 的全部變更。
 */
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { basename } from 'node:path';

/** 只在這裡列出計分房種與棋局 kind，測試另與網站註冊表核對。 */
export const scoredBoards = {
    chinese_checkers_2: 'xiangqi',
    chinese_dark_chess: 'darkchess',
    army_chess: 'army',
    gomoku: 'gomoku',
    go: 'go',
    chess: 'chess',
} as const;

const all = (...conditions: string[]) => conditions.join(' && ');
const validate = (condition: string) => ({ '.validate': condition });
const noOtherFields = { '.validate': false };
const text = (limit: number) => `newData.isString() && newData.val().length > 0 && newData.val().length <= ${limit}`;
const matches = (pattern: string) => `newData.isString() && newData.val().matches(/^${pattern}$/)`;
const playerId = '[一-龥a-zA-Z0-9_-]{1,15}';
const humanId = all(matches(playerId), "!newData.val().toLowerCase().beginsWith('bot_')", "newData.val() !== '__proto__'");
const key = '[A-Za-z0-9_-]{1,64}';
const timestamp = 'newData.val() === now';
const createOnly = '!data.exists() && newData.exists()';
const deleting = '!newData.exists()';

// 每個 .write / .validate 都從目前路徑開始。例如 games/$r/$g 要往上三層才是 v2。
const v2After = (depth: number) => 'newData' + '.parent()'.repeat(depth);
const roomAfter = (depth: number) => `${v2After(depth)}.child('rooms').child($r)`;
const membersAfter = (depth: number) => `${v2After(depth)}.child('members').child($r)`;

const signedIn = "auth != null && auth.token.firebase.sign_in_provider === 'google.com'";
const hasId = all(signedIn, "root.child('v2/accounts').child(auth.uid).isString()");
const me = "root.child('v2/accounts').child(auth.uid).val()";
const isAdmin = `${me} === 'mouse530'`;
const myAccount = all(signedIn, '$uid === auth.uid');
const room = "root.child('v2/rooms').child($r)";
const members = "root.child('v2/members').child($r)";
const hostId = `${room}.child('hostId').val()`;
const gameType = `${room}.child('gameType').val()`;
const isWerewolf = `${gameType} === 'werewolf'`;
const isBoard = `${gameType}.matches(/^(${Object.keys(scoredBoards).join('|')})$/)`;
const currentGame = `${room}.child('match/gameId').val()`;
const nextGame = `${roomAfter(3)}.child('match/gameId').val()`;
const waiting = `!${room}.child('match').exists()`;
const role = (id: string) => `${members}.child(${id}).child('role').val()`;
const isPlayer = (id: string) => `${role(id)} === 'player'`;
const isHost = all(`${me} === ${hostId}`, isPlayer(me));
const hasSeat = (id: string) => `${room}.child('match/seats').child(${id}).val() === true`;
const seated = (id: string) => all(isPlayer(id), hasSeat(id));
const canView = `(${role(me)} === 'watch' || (${seated(me)}))`;
const canReadGame = all(hasId, `${room}.exists()`, `${currentGame} === $g`, canView);
const canReadVoice = all(canReadGame, isWerewolf);
const profile = (id: string) => `root.child('v2/users').child(${id})`;

function offlineFor(id: string, ms: number | string) {
    const user = profile(id);
    const expired = all(`${user}.child('isOnline').val() !== true`, `${user}.child('lastOnline').val() < now - ${ms}`);
    return `(!${user}.exists() || (${expired}))`;
}

// 上層的 .write 也會授權子路徑。只剩最後一房時，用同次遞增的序號區分手動清除與單房整理。
const roomData = ['members', 'secrets', 'knocks', 'chat', 'games', 'voice', 'results'];
const clearRev = {
    '.write': all(
        hasId, isAdmin, 'newData.val() === (data.exists() ? data.val() + 1 : 1)',
        ...['rooms', ...roomData].map(path => `!newData.parent().child('${path}').exists()`),
    ),
};
const clearCollection = all(hasId, isAdmin, deleting, "!newData.parent().child('rooms').exists()");
const clearRooms = all(clearCollection,
    "(!root.child('v2/rooms').exists() || newData.parent().child('clearRev').val() !== root.child('v2/clearRev').val())");
const clearRoomData = all(hasId, deleting, `!${roomAfter(2)}.exists()`);
const clearOldGame = all(deleting, `${nextGame} !== $g`);

// 取名是唯一能用寫入後的帳號對照授權建立玩家檔案的操作。
const accountAfter = `${v2After(2)}.child('accounts').child(auth.uid).val()`;
const accounts = {
    $uid: {
        '.read': myAccount,
        '.write': all(myAccount, createOnly),
        '.validate': all(
            humanId,
            `${v2After(2)}.child('names').child(newData.val().toLowerCase()).val() === auth.uid`,
            `${v2After(2)}.child('users').child(newData.val()).exists()`,
        ),
    },
};
const names = {
    $key: {
        '.write': all(signedIn, '!data.exists()', 'newData.val() === auth.uid', "!root.child('v2/accounts').child(auth.uid).exists()"),
        '.validate': all(
            `${accountAfter}.toLowerCase() === $key`,
            "(($key !== 'mouse530' && $key !== '人馬王') || root.child('v2/reserved').child($key).val() === auth.uid)",
        ),
    },
};

// 由 users/$id 下的計數或 last 反查本次結算。results 也會反向檢查雙方增量。
const resultPath = "child('results').child(newData.parent().child('last/room').val()).child(newData.parent().child('last/game').val())";
const newResult = `${v2After(3)}.${resultPath}`;
const resultCreated = all(`!root.child('v2').${resultPath}.exists()`, `${newResult}.exists()`);
const sameLast = all(
    "newData.child('room').val() === data.child('room').val()",
    "newData.child('game').val() === data.child('game').val()",
);
const inResult = `(${newResult}.child('winner').val() === $id || ${newResult}.child('loser').val() === $id)`;

function counter(side?: 'winner' | 'loser', reason?: 'resign' | 'abandon') {
    const plusOne = 'newData.val() === data.val() + 1';
    const reset = `(${isAdmin} && newData.val() === 0)`;
    const allowed = ['newData.val() === data.val()', reset];
    if (side) {
        const increment = [plusOne, resultCreated, `${newResult}.child('${side}').val() === $id`];
        if (reason) increment.push(`${newResult}.child('reason').val() === '${reason}'`);
        allowed.push(`(${all(...increment)})`);
    }
    // 本人可交易整份 users/$id，因此 .validate 也要限制計數，包含保留原值的情況。
    return {
        '.write': all(
            side ? hasId : all(hasId, isAdmin), 'data.exists()', 'newData.isNumber()',
            side ? `(${plusOne} || ${reset})` : 'newData.val() === 0',
        ),
        '.validate': all(
            'newData.isNumber()',
            `((!data.exists() && newData.val() === 0) || (data.exists() && (${allowed.join(' || ')})))`,
        ),
    };
}

const users = {
    '.read': hasId,
    $id: {
        '.write': all(signedIn, 'newData.exists()', `${accountAfter} === $id`),
        '.validate': all(
            "newData.hasChildren(['wins', 'losses', 'surrenders', 'runaways', 'rejections', 'isOnline', 'lastOnline'])",
            "(!data.child('last').exists() || newData.child('last').exists())",
        ),
        isOnline: validate('newData.isBoolean()'),
        lastOnline: validate(`newData.isNumber() && (${timestamp} || newData.val() === data.val())`),
        sessionId: validate(text(128)),
        wins: counter('winner'),
        losses: counter('loser'),
        surrenders: counter('loser', 'resign'),
        runaways: counter('loser', 'abandon'),
        rejections: counter(),
        last: {
            '.write': all(hasId, 'data.parent().exists()', 'newData.exists()', resultCreated),
            '.validate': all("newData.hasChildren(['room', 'game'])", `((${sameLast}) || (${resultCreated} && ${inResult}))`),
            room: validate(matches(key)),
            game: validate(matches(key)),
            $other: noOtherFields,
        },
        $other: noOtherFields,
    },
};

// 房號不能沿用前一個房間的名單、聊天或計分紀錄。
const noRoomData = roomData.map(path => `!root.child('v2/${path}').child($r).exists()`);
const createRoom = all(
    createOnly, `$r.matches(/^${key}$/)`, `newData.child('hostId').val() === ${me}`,
    `${membersAfter(2)}.child(${me}).child('role').val() === 'player'`, ...noRoomData,
    "!newData.hasChild('match')", "!newData.hasChild('closed')", "!newData.hasChild('kicked')",
    "newData.child('rev').val() === 0",
    `newData.child('locked').val() === ${v2After(2)}.child('secrets').child($r).exists()`,
);
const deleteRoom = all('data.exists()', deleting, `!${membersAfter(2)}.exists()`);
const takeOver = all(
    `newData.val() === ${me}`, `${profile(me)}.child('isOnline').val() === true`,
    `(${role(hostId)} !== 'player' || ${offlineFor(hostId, 20000)})`,
);
const changeSettings = all(
    hasId, isHost, "!data.parent().child('match').exists()", "!newData.parent().child('match').exists()",
    "newData.parent().child('rev').val() === data.parent().child('rev').val() + 1",
);
const tableSize = 'newData.isNumber() && newData.val() >= 2 && newData.val() <= 12 && newData.val() % 1 === 0';

// 對局切換只在 match 層授權，變更單局的結算標記另在 ended 授權。
const oldId = "data.child('gameId').val()";
const newId = "newData.child('gameId').val()";
const gamesAfter = `${v2After(3)}.child('games').child($r)`;
const startMatch = all(
    isHost, `newData.child('seats').child(${me}).val() === true`, 'newData.exists()',
    `${newId} !== ${oldId}`, `${newId} !== data.parent().child('closed').val()`,
    `newData.child('prev').val() === ${oldId}`, "!newData.child('ended').exists()",
    `${gamesAfter}.child(${newId}).exists()`,
    `!root.child('v2/games').child($r).child(${newId}).exists()`,
    `!root.child('v2/results').child($r).child(${newId}).exists()`,
);
const returnToRoom = all(
    seated(me), deleting, 'data.exists()', `newData.parent().child('closed').val() === ${oldId}`,
);
const oldGameGone = `(!data.exists() || !${gamesAfter}.child(${oldId}).exists())`;

// 從 rooms/$r/match/seats/$id 核對同次建立的棋局座位。
const openedGame = `${v2After(5)}.child('games').child($r).child(newData.parent().parent().child('gameId').val())`;
const match = {
    '.write': all(hasId, `((${startMatch}) || (${returnToRoom}))`, oldGameGone),
    '.validate': "newData.hasChildren(['gameId', 'seats'])",
    gameId: validate(matches(key)),
    prev: validate(matches(key)),
    seats: {
        '.validate': 'newData.hasChildren()',
        $id: validate(all(
            'newData.val() === true', isPlayer('$id'), `${membersAfter(5)}.child($id).child('role').val() === 'player'`,
            `(!${isBoard} || ${openedGame}.child('seats/0/id').val() === $id || ${openedGame}.child('seats/1/id').val() === $id)`,
        )),
    },
    ended: {
        '.write': all(hasId, seated(me), `(newData.val() === ${currentGame} || ${deleting})`),
        '.validate': "newData.val() === newData.parent().child('gameId').val()",
    },
    $other: noOtherFields,
};

const rooms = {
    '.read': hasId,
    '.write': clearRooms,
    $r: {
        '.write': all(hasId, `((${createRoom}) || (${deleteRoom}))`),
        '.validate': all(
            "newData.hasChildren(['hostId', 'gameType', 'allowSpectators', 'fillWithBots', 'minPlayers', 'maxPlayers', 'createdAt', 'rev', 'locked'])",
            "newData.child('minPlayers').val() <= newData.child('maxPlayers').val()",
        ),
        hostId: {
            '.write': all(
                hasId, 'data.exists()', isPlayer('newData.val()'),
                `${membersAfter(3)}.child(newData.val()).child('role').val() === 'player'`,
                `((${isHost}) || (${takeOver}))`,
            ),
            '.validate': matches(playerId),
        },
        gameType: validate(matches('[a-z0-9_]{1,32}')),
        createdAt: validate(timestamp),
        locked: validate('newData.isBoolean()'),
        rev: { '.write': changeSettings, '.validate': 'newData.isNumber()' },
        minPlayers: { '.write': changeSettings, '.validate': tableSize },
        maxPlayers: { '.write': changeSettings, '.validate': tableSize },
        allowSpectators: { '.write': changeSettings, '.validate': 'newData.isBoolean()' },
        fillWithBots: { '.write': changeSettings, '.validate': 'newData.isBoolean()' },
        options: {
            '.write': changeSettings,
            '.validate': 'newData.hasChildren()',
            $option: validate(all('$option.matches(/^[A-Za-z0-9_]{1,32}$/)', text(64))),
        },
        kicked: {
            $id: {
                '.write': all(
                    hasId, isHost, `!${room}.hasChild('match')`, `$id !== ${me}`,
                    `${members}.child($id).exists()`, `!${membersAfter(4)}.child($id).exists()`, timestamp,
                ),
                '.validate': timestamp,
            },
        },
        closed: {
            '.write': all(hasId, seated(me), `${currentGame} === newData.val()`, "!newData.parent().hasChild('match')"),
            '.validate': matches(key),
        },
        match,
        $other: noOtherFields,
    },
};

// 密碼只和寫入前的猜測比對，先送出猜測才可另行加入。
const secret = "root.child('v2/secrets').child($r)";
const guess = "root.child('v2/knocks').child($r).child($id).child('guess').val()";
const passwordMatches = all(`${secret}.isString()`, `${guess} === ${secret}.val()`);
const joinRoom = all(
    'newData.exists()', `$id === ${me}`, `${roomAfter(3)}.exists()`,
    `(data.exists() || !${room}.exists() || ${room}.child('locked').val() === false || (${passwordMatches}))`,
);
const awayLimit = `(data.child('role').val() === 'watch' || ${waiting} ? 60000 : 600000)`;
// 關房時不能沿用等待室的請出權。開局後搶位未成的 player 也可能還沒轉為觀戰。
const closingAsHost = all(isHost, `!${roomAfter(3)}.exists()`);
const unseated = `(data.child('role').val() === 'watch' || (${room}.hasChild('match') && !(${hasSeat('$id')})))`;
// 請出與逾時整理都會移除成員。只有同筆更新請出時間，才能使用房主的請出權。
const kickedAt = (source: string) => `${source}.child('kicked').child($id).val()`;
const kick = all(isHost, waiting, `${kickedAt(roomAfter(3))} === now`, `${kickedAt(roomAfter(3))} !== ${kickedAt(room)}`);
const kickOrExpired = `((${kick}) || ${offlineFor('$id', awayLimit)})`;
const removeMember = all(
    deleting, 'data.exists()', `($id === ${me} || (${closingAsHost} ? ${unseated} : ${kickOrExpired}))`,
);
const playerRole = all(
    "newData.child('role').val() === 'player'",
    `(data.child('role').val() === 'player' || (${waiting} && !${roomAfter(3)}.child('match').exists()))`,
);
const watchRole = all("newData.child('role').val() === 'watch'", `${roomAfter(3)}.child('allowSpectators').val() === true`);
const readyMark = `${room}.child('rev').val() + ':' + (${room}.hasChild('closed') ? ${room}.child('closed').val() : '')`;
// 換身分必須重新排隊。檢查放在成員層，單寫 role 也必須通過。
const sameRole = "newData.child('role').val() === data.child('role').val()";
const sameTime = "newData.child('at').val() === data.child('at').val()";
const newTime = "newData.child('at').val() === now && newData.child('at').val() !== data.child('at').val()";
const roomMembers = {
    '.read': hasId,
    '.write': clearRooms,
    $r: {
        // 只有寫入前房間就不存在時，才能整份清理殘留名單。
        '.write': all(hasId, deleting, `!${room}.exists()`),
        $id: {
            '.write': all(hasId, `((${joinRoom}) || (${removeMember}))`),
            '.validate': all(
                "newData.hasChildren(['role', 'at'])",
                `((${playerRole}) || (${watchRole}))`,
                `(${sameRole} ? ${sameTime} : (${newTime}))`,
            ),
            role: validate('newData.isString()'),
            at: validate('newData.isNumber()'),
            ready: validate(all(
                'newData.isString()', waiting, "newData.parent().child('role').val() === 'player'", `newData.val() === ${readyMark}`,
            )),
            $other: noOtherFields,
        },
    },
};
const createSecret = all(
    createOnly, `!${room}.exists()`, `${roomAfter(2)}.child('hostId').val() === ${me}`,
    `${roomAfter(2)}.child('locked').val() === true`,
);
const secrets = {
    '.write': clearCollection,
    $r: {
        '.write': all(hasId, `((${createSecret}) || (${deleting} && !${roomAfter(2)}.exists()))`),
        '.validate': text(64),
    },
};
const knocks = {
    '.write': clearCollection,
    $r: {
        '.write': clearRoomData,
        $id: {
            '.write': all(
                hasId, `$id === ${me}`, `${room}.child('locked').val() === true`, 'newData.exists()',
                "(!data.exists() || data.child('at').val() <= now - 2000)",
            ),
            '.validate': "newData.hasChildren(['guess', 'at']) && newData.child('at').val() === now",
            guess: validate(text(64)),
            at: validate(timestamp),
            $other: noOtherFields,
        },
    },
};

const inRoom = all(hasId, `${room}.exists()`, `${members}.child(${me}).exists()`);
const sender = validate(`newData.val() === ${me}`);
const chat = {
    '.write': clearCollection,
    $r: {
        '.read': inRoom,
        '.write': clearRoomData,
        $m: {
            '.write': all(inRoom, createOnly),
            '.validate': "newData.hasChildren(['from', 'content', 'timestamp'])",
            from: sender,
            content: validate(text(300)),
            timestamp: validate(timestamp),
            $other: noOtherFields,
        },
    },
};

function boardMatches(snapshot: string) {
    return Object.entries(scoredBoards).map(([type, kind]) =>
        `(${gameType} === '${type}' && ${snapshot}.child('kind').val() === '${kind}')`
    ).join(' || ');
}

function validSeat(index: number) {
    const id = `newData.child('seats/${index}/id').val()`;
    return `(${id}.beginsWith('bot_') || ${roomAfter(3)}.child('match/seats').child(${id}).val() === true)`;
}

const sameOutcome = all(
    "newData.child('status').val() === 'ended'",
    "newData.child('end/winner').val() === data.child('end/winner').val()",
    "newData.child('end/reason').val() === data.child('end/reason').val()",
);
const updateBoard = all(
    "newData.child('seats/0/id').val() === data.child('seats/0/id').val()",
    "newData.child('seats/1/id').val() === data.child('seats/1/id').val()",
    `(data.child('status').val() !== 'ended' || (${sameOutcome}))`,
);
const validBoard = all(
    `(${boardMatches('newData')})`, "newData.hasChildren(['seats', 'status'])",
    "newData.child('status').val().matches(/^(playing|ended)$/)",
    "newData.child('seats/0/id').val() !== newData.child('seats/1/id').val()",
    validSeat(0), validSeat(1),
    `(data.exists() ? (${updateBoard}) : newData.child('status').val() === 'playing')`,
);
// 非計分遊戲可以自行定義 state、seats 等欄位。局內 chat 仍只有狼人殺能寫。
const validGame = all(
    'newData.hasChildren()',
    `(!${isBoard} || (${validBoard}))`,
    `(${gameType} !== 'werewolf' || newData.hasChild('state/players'))`,
);

// 每層的 .validate 都會各自執行，因此在座位層先判斷房種，再檢查座號和身分。
const seatId = "newData.child('id').val()";
const seatName = "newData.child('name').val()";
const validBoardSeat = all(
    '$i.matches(/^[01]$/)',
    "newData.child('id').isString()",
    `${seatId}.matches(/^(${playerId}|bot_[a-zA-Z0-9_-]{1,50})$/)`,
    "newData.child('name').isString()",
    `(${seatId}.beginsWith('bot_') || ${seatName} === ${seatId})`,
);
const boardSeats = {
    '.validate': `!${isBoard} || newData.hasChildren(['0','1'])`,
    $i: validate(`!${isBoard} || (${validBoardSeat})`),
};

const openGame = all(createOnly, isHost, `${nextGame} === $g`, `${currentGame} !== $g`, "!newData.hasChild('chat')");
const canPlay = all(`${currentGame} === $g`, seated(me));
const playGame = all('data.exists()', 'newData.exists()', canPlay, `${gameType} !== 'werewolf'`);
const games = {
    '.write': clearCollection,
    $r: {
        '.write': clearRoomData,
        $g: {
            '.read': canReadGame,
            // 狼人殺要把 state 與聊天分開授權，不能在整局放行後再限制子節點。
            '.write': all(hasId, `((${openGame}) || (${playGame}) || (${clearOldGame}))`),
            '.validate': validGame,
            state: {
                '.write': all(hasId, canPlay, isWerewolf, 'newData.exists()'),
            },
            chat: {
                '.validate': isWerewolf,
                $m: {
                    '.write': all(canReadGame, isWerewolf, createOnly),
                    '.validate': "newData.hasChildren(['from', 'channel', 'text', 'after', 'at', 'day'])",
                    from: sender,
                    channel: validate(matches('(public|wolf|dead)')),
                    text: validate(text(200)),
                    after: validate('newData.isNumber()'),
                    at: validate(timestamp),
                    day: validate('newData.isNumber()'),
                    $other: noOtherFields,
                },
            },
            seats: boardSeats,
        },
    },
};

// 本人可在語音節點不存在時先登記 onDisconnect.remove()。
const ownVoice = all(hasId, `$id === ${me}`, `(${deleting} || (${isWerewolf} && ${currentGame} === $g && ${canView}))`);
const ownInbox = all(canReadVoice, `$id === ${me}`);
const recipient = `((${seated('$id')}) || ${role('$id')} === 'watch')`;
const sendSignal = all(canReadVoice, recipient, createOnly);
const voice = {
    '.write': clearCollection,
    $r: {
        '.write': clearRoomData,
        $g: {
            '.write': all(hasId, clearOldGame),
            peers: {
                '.read': canReadVoice,
                $id: {
                    '.write': ownVoice,
                    '.validate': "newData.hasChildren(['session', 'speaker', 'at'])",
                    session: validate(text(128)),
                    speaker: validate(`newData.val() === (${seated(me)})`),
                    at: validate(timestamp),
                    $other: noOtherFields,
                },
            },
            talk: {
                '.read': canReadVoice,
                $id: {
                    '.write': ownVoice,
                    '.validate': all(
                        seated(me), 'newData.isString()',
                        "newData.val() === root.child('v2/voice').child($r).child($g).child('peers').child($id).child('session').val()",
                    ),
                },
            },
            inbox: {
                $id: {
                    '.read': ownInbox,
                    '.write': all(hasId, `$id === ${me}`, deleting),
                    $m: {
                        '.write': `${sendSignal} || (${ownInbox} && ${deleting})`,
                        '.validate': all(
                            "newData.hasChildren(['from', 'fs', 'ts', 'kind'])",
                            "(newData.child('kind').val() === 'ice' ? (newData.hasChild('cand') && !newData.hasChild('sdp')) : (newData.hasChild('sdp') && !newData.hasChild('cand')))",
                        ),
                        from: sender,
                        fs: validate(text(128)),
                        ts: validate(text(128)),
                        kind: validate(matches('(offer|answer|ice)')),
                        sdp: validate(text(65536)),
                        cand: validate(text(8192)),
                        $other: noOtherFields,
                    },
                },
            },
        },
    },
};

// 只能對已寫入的終局計分，勝方索引必須對得上兩位當事人。
const game = "root.child('v2/games').child($r).child($g)";
const winner = "newData.child('winner').val()";
const loser = "newData.child('loser').val()";
const reason = "newData.child('reason').val()";
const profileAfter = (id: string) => `${v2After(3)}.child('users').child(${id})`;

function outcome(winningSeat: 0 | 1) {
    return all(
        `${game}.child('end/winner').val() === ${winningSeat}`,
        `${winner} === ${game}.child('seats/${winningSeat}/id').val()`,
        `${loser} === ${game}.child('seats/${1 - winningSeat}/id').val()`,
    );
}

function lastIsThisGame(id: string) {
    return all(
        `${profileAfter(id)}.child('last/room').val() === $r`,
        `${profileAfter(id)}.child('last/game').val() === $g`,
    );
}

function increased(id: string, field: string) {
    return `${profileAfter(id)}.child('${field}').val() === ${profile(id)}.child('${field}').val() + 1`;
}

// 開局時已核對雙方座位。對手離房後，仍在座的當事人可以補記這一局。
const results = {
    '.write': clearCollection,
    $r: {
        '.write': clearRoomData,
        $g: {
            '.write': all(hasId, createOnly, `${currentGame} === $g`, `${nextGame} === $g`, `(${boardMatches(game)})`),
            '.validate': all(
                "newData.hasChildren(['winner', 'loser', 'reason'])",
                `${winner} !== ${loser}`, `(${winner} === ${me} || ${loser} === ${me})`, seated(me),
                `${game}.child('status').val() === 'ended'`, `${reason} === ${game}.child('end/reason').val()`,
                `((${outcome(0)}) || (${outcome(1)}))`, hasSeat(winner), hasSeat(loser),
                lastIsThisGame(winner), lastIsThisGame(loser),
                increased(winner, 'wins'), increased(loser, 'losses'),
                `(${reason} !== 'resign' || ${increased(loser, 'surrenders')})`,
                `(${reason} !== 'abandon' || ${increased(loser, 'runaways')})`,
            ),
            winner: validate(humanId),
            loser: validate(humanId),
            reason: validate(text(64)),
            $other: noOtherFields,
        },
    },
};

const v2 = { accounts, names, users, rooms, members: roomMembers, secrets, knocks, chat, games, voice, results, clearRev };

// 版本取自不含 version 的規則全文，避免把版本本身算進去。這個路徑不存資料。
function serialize(paths: object) {
    return JSON.stringify({ rules: { v2: paths } }, null, 2) + '\n';
}

export const rulesVersion = createHash('sha256').update(serialize(v2)).digest('hex').slice(0, 12);

export function databaseRulesJson() {
    const version = { $version: { '.read': `$version === '${rulesVersion}'` } };
    return serialize({ ...v2, version });
}

// esbuild 會把這支腳本打包進測試，測試執行時只能比對，不能改寫規則檔。
if (basename(process.argv[1] ?? '') === 'database-rules.ts') {
    writeFileSync(new URL('../database.rules.json', import.meta.url), databaseRulesJson());
    console.log(`資料庫規則版本 ${rulesVersion}`);
}
