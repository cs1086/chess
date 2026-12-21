import type { WwCamp, WwRole } from './types';

/*
 * 角色與板子。
 * 12 人標準局是「預女獵白」：4 狼、4 平民、預言家、女巫、獵人、白痴；也可以把白痴換成守衛（預女獵守）。
 * 人數比較少時依比例縮編：狼人約三分之一，神職、平民各占其餘的一半左右。
 */

export const MIN_PLAYERS = 6;
export const MAX_PLAYERS = 12;

export const ROLE_NAME: Record<WwRole, string> = {
    wolf: '狼人',
    villager: '平民',
    seer: '預言家',
    witch: '女巫',
    hunter: '獵人',
    idiot: '白痴',
    guard: '守衛',
};

export const ROLE_CAMP: Record<WwRole, WwCamp> = {
    wolf: 'wolf',
    villager: 'villager',
    seer: 'god',
    witch: 'god',
    hunter: 'god',
    idiot: 'god',
    guard: 'god',
};

export const CAMP_NAME: Record<WwCamp, string> = { wolf: '狼人陣營', god: '神職', villager: '平民' };

/** 角色說明（發身分、規則畫面用） */
export const ROLE_HELP: Record<WwRole, string> = {
    wolf: '每晚和隊友一起選一名玩家擊殺，也可以空刀。白天發言時可以自爆，當天直接進入黑夜。',
    villager: '沒有夜晚技能。仔細聽發言、看票型，投票放逐狼人。',
    seer: '每晚查驗一名玩家，得知他是好人還是狼人。',
    witch: '有一瓶解藥、一瓶毒藥，整局各用一次，同一晚只能用一瓶。解藥還在時會知道當晚誰被殺。',
    hunter: '出局時可以開槍帶走一名玩家；被女巫毒死時不能開槍。',
    idiot: '被投票放逐時翻牌免死，之後仍可發言，但不能投票。夜晚被殺照常出局。',
    guard: '每晚守護一名玩家（可以守自己），使他不被狼人殺死；不能連續兩晚守同一人。被守又被救的人仍會死亡。',
};

/** 神職的順序（板子名稱、規則畫面用） */
const GOD_ORDER: WwRole[] = ['seer', 'witch', 'hunter', 'idiot', 'guard'];
const GOD_SHORT: Partial<Record<WwRole, string>> = { seer: '預', witch: '女', hunter: '獵', idiot: '白', guard: '守' };

/** 第四位神職（10 人以上才有）：白痴或守衛 */
export type FourthGod = 'idiot' | 'guard';

/** 每種人數的狼人、平民數量；神職依序是預言家、女巫、獵人，10 人以上再加白痴或守衛 */
const SIZES: Record<number, { wolves: number; villagers: number; gods: number }> = {
    6: { wolves: 2, villagers: 2, gods: 2 },
    7: { wolves: 2, villagers: 2, gods: 3 },
    8: { wolves: 2, villagers: 3, gods: 3 },
    9: { wolves: 3, villagers: 3, gods: 3 },
    10: { wolves: 3, villagers: 3, gods: 4 },
    11: { wolves: 3, villagers: 4, gods: 4 },
    12: { wolves: 4, villagers: 4, gods: 4 },
};

/** n 人局的角色（未洗牌）：狼人、神職、平民 */
export function boardRoles(n: number, fourth: FourthGod = 'idiot'): WwRole[] {
    const size = SIZES[n];
    if (!size) throw new Error(`狼人殺需要 ${MIN_PLAYERS}～${MAX_PLAYERS} 位玩家，目前是 ${n} 位`);
    const gods: WwRole[] = (['seer', 'witch', 'hunter', fourth] as WwRole[]).slice(0, size.gods);
    return [
        ...Array<WwRole>(size.wolves).fill('wolf'),
        ...gods,
        ...Array<WwRole>(size.villagers).fill('villager'),
    ];
}

/** 板子名稱，例如「預女獵白」 */
export function boardName(roles: WwRole[]): string {
    return GOD_ORDER.filter(r => roles.includes(r)).map(r => GOD_SHORT[r]).join('');
}

/** 板子的角色組成，例如「4 狼人、預言家、女巫、獵人、白痴、4 平民」 */
export function boardSummary(roles: WwRole[]): string {
    const wolves = roles.filter(r => r === 'wolf').length;
    const villagers = roles.filter(r => r === 'villager').length;
    const gods = GOD_ORDER.filter(r => roles.includes(r)).map(r => ROLE_NAME[r]);
    return [`${wolves} 狼人`, ...gods, `${villagers} 平民`].join('、');
}

export const isGod = (role: WwRole) => ROLE_CAMP[role] === 'god';
export const isWolfRole = (role: WwRole) => role === 'wolf';
