import assert from 'node:assert/strict';
import { ui } from './login.mjs';

// 由開桌的瀏覽器呼叫實際控制器，使用目前座位的合法代打動作。管理連線只核對結果。
export async function playStep(page, me) {
    const rooms = await ui.admin('v2/rooms');
    const [r, room] = Object.entries(rooms).find(([, room]) => room.hostId === me);
    const game = r + '/' + room.match.gameId;
    const type = room.gameType;
    if (type === 'army_chess') {
        await page.getByRole('button', { name: '推薦陣型', exact: true }).click();
        await page.getByRole('button', { name: '佈好了', exact: true }).click();
        await page.locator('.ab-board[data-mode="play"]').waitFor();
    }
    const read = () => ui.admin('v2/games/' + game);
    let before = await read();
    if (before.seats && before.ply !== undefined) {
        const until = Date.now() + 40000;
        while (before.seats[before.turn].id !== me && Date.now() < until) {
            await page.waitForTimeout(100);
            before = await read();
        }
        assert.equal(before.seats[before.turn].id, me);
    }
    const moved = await page.evaluate(async ({ type, r, game, me, before }) => {
        if (type === 'big_two') {
            const { commitBigTwoAction } = await import('/chess/src/hooks/useBigTwoController.ts');
            const { runBotStep } = await import('/chess/src/utils/bigTwoEngine.ts');
            return !!await commitBigTwoAction(game, r, s => runBotStep(s, s.currentTurn));
        }
        if (type === 'mahjong') {
            const { commitMahjongAction } = await import('/chess/src/hooks/useMahjongController.ts');
            const { runBotStep, getPendingActorId } = await import('/chess/src/utils/mahjongEngine.ts');
            return !!await commitMahjongAction(game, r, s => runBotStep(s, getPendingActorId(s)));
        }
        if (type === 'sevens') {
            const { commitSevensAction } = await import('/chess/src/games/sevens/ui/useSevensController.ts');
            const { runBotStep } = await import('/chess/src/games/sevens/control.ts');
            return !!await commitSevensAction(game, r, s => runBotStep(s, s.currentTurn));
        }
        if (type === 'show_hand') {
            const { commitShowHandAction } = await import('/chess/src/games/showhand/ui/useShowHandController.ts');
            const { runBotStep, turnInfo } = await import('/chess/src/games/showhand/game.ts');
            return !!await commitShowHandAction(game, r, s => runBotStep(s, turnInfo(s).actors[0]));
        }
        const { boardModuleFor } = await import('/chess/src/games/registry.ts');
        const { db } = await import('/chess/src/firebase/config.ts');
        const { commitBoardAction } = await import('/chess/src/firebase/board.ts');
        const board = boardModuleFor(type);
        const state = board.normalize(before);
        const move = await board.botMove(state, state.turn);
        if (!move) return false;
        return !!await commitBoardAction(db, me, game, r, board.normalize, s => move(s, Date.now()));
    }, { type, r, game, me, before });
    assert.ok(moved, type + ' 未能提交第一步');
    const after = await read();
    if (before.ply !== undefined) assert.ok(after.ply > before.ply);
    else assert.notDeepEqual(after, before);
    console.log(type, '已從瀏覽器提交動作並核對伺服器資料');
}
