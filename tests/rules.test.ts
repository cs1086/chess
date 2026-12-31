import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { databaseRulesJson, rulesVersion, scoredBoards } from '../scripts/database-rules';
import { BOARD_KIND_OF, boardModuleOfKind } from '../src/games/registry';

const source = readFileSync('database.rules.json', 'utf8').replaceAll('\r\n', '\n');

test('後台用的 JSON 與產生腳本一致', () => {
    assert.ok(source === databaseRulesJson(), '請執行 npm run rules 並一起更新 database.rules.json');
});

test('公開版本取自其餘規則的 SHA-256 前 12 碼', () => {
    const file = JSON.parse(source);
    const version = file.rules.v2.version;
    delete file.rules.v2.version;
    const hash = createHash('sha256').update(JSON.stringify(file, null, 2) + '\n').digest('hex');
    assert.equal(rulesVersion, hash.slice(0, 12));
    assert.deepEqual(version, { $version: { '.read': `$version === '${rulesVersion}'` } });
});

test('計分棋種與網站註冊表一致，每一種棋都啟用戰績', () => {
    assert.deepEqual(scoredBoards, BOARD_KIND_OF);
    for (const kind of Object.values(scoredBoards)) {
        assert.equal(boardModuleOfKind(kind)?.recordsStats, true, kind);
    }
});

test('資料庫規則是標準 JSON，僅定義 v2，沒有無條件放行', () => {
    const file = JSON.parse(source);
    assert.deepEqual(Object.keys(file), ['rules']);
    assert.deepEqual(Object.keys(file.rules), ['v2']);
    assert.ok(file.rules.v2.accounts && file.rules.v2.rooms && file.rules.v2.users);

    function inspect(node: Record<string, unknown>, path: string) {
        for (const [key, value] of Object.entries(node)) {
            const location = path + '/' + key;
            if (key.startsWith('.')) {
                assert.notEqual(value, true, location);
                assert.doesNotMatch(String(value), /^[\s(]*true[\s)]*$/, location);
            } else {
                assert.ok(value && typeof value === 'object' && !Array.isArray(value), location);
                inspect(value as Record<string, unknown>, location);
            }
        }
    }
    inspect(file.rules, '');
});
