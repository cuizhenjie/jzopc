import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { getReplicaPage } from '@/lib/opc/content';
import { splitServiceShowcase } from '@/lib/opc/service-showcase';

const html = getReplicaPage('/')!.html;

test('首页六大赋能使用快照原文与站内链接，图片存在，前后区块完整保留', () => {
  const services = splitServiceShowcase(html);
  assert.ok(services);
  assert.match(services.title, /为创业者提供全方位支持/);
  assert.match(services.eyebrow, /六大赋能/);
  assert.deepEqual(services.items.map(item => item.href), [
    '/empower#space', '/agent', '/empower#compute', '/market', '/academy', '/empower#capital',
  ]);
  assert.deepEqual(services.items.map(item => item.title), [
    '集智空间', '智能体', '算力超市', '供需订单', '集智商学院', '企服资本',
  ]);
  assert.deepEqual(services.items[1].keywords, ['AI 数字员工 · 智能客服', '企业知识库 · 办公自动化']);
  for (const item of services.items) {
    assert.ok(existsSync('public' + item.image));
    assert.ok(item.benefit);
  }
  const start = html.indexOf('<section class="sec" id="eight">');
  assert.equal(services.before, html.slice(0, start));
  assert.equal(services.after, html.slice(html.indexOf('</section>', start) + '</section>'.length));
});

test('结构、数量或链接不可信时让首页使用完整快照', () => {
  const start = html.indexOf('<section class="sec" id="eight">');
  const section = html.slice(start);
  for (const changed of [
    section.replace('class="eight"', 'class="other"'),
    section.replace('/empower#space', '/agent'),
    section.replace('/empower#space', 'https://example.com'),
    section.replace('<h3>智能体</h3>', '<h3></h3>'),
    section.replace('</section>', ''),
    section + section,
  ]) {
    assert.equal(splitServiceShowcase(changed), null);
  }
});
