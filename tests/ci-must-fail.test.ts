import { test } from 'node:test';
import assert from 'node:assert/strict';

// 驗收用，不會合併：這項測試固定失敗，用來確認 ci 沒過時不能合併。
test('固定失敗，確認檢查沒過時不能合併', () => {
    assert.fail('驗收用的固定失敗');
});
