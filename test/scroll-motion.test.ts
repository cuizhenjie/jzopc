import assert from 'node:assert/strict';
import { test } from 'node:test';
import { statFrames } from '@/lib/opc/scroll-motion';

test('统计计数保留未分组、分组和小数位，结尾逐字恢复原值', () => {
  for (const [source, halfway] of [['3000', '2625'], ['3,000', '2,625'], ['3,000.00', '2,625.00'], ['1.6', '1.4']]) {
    const frame = statFrames(source);
    assert.ok(frame);
    assert.equal(frame(.5), halfway);
    assert.equal(frame(1), source);
    assert.equal(frame(1.1), source);
  }
});

test('不对日期、混合文案、非规范分组和超出精度的值计数', () => {
  for (const value of ['2026-11-02', '12 月', '40+', '0', '2,50', '1e7', '', '9007199254740992']) {
    assert.equal(statFrames(value), null);
  }
});
