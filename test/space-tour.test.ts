import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyHomeNews, prepareHome } from '@/lib/opc/blocks-runtime';
import { getReplicaPage } from '@/lib/opc/content';
import { getTourScenes, swipeDirection } from '@/lib/opc/space-tour';

const home = getReplicaPage('/')!;
const stats = [{ value: 123, suffix: '+', label: '开放席位' }];
const news = [{
  slug: 'tour', title: '开放日预告', category: '活动', summary: '欢迎参观',
  published_at: '2026-12-01',
}];

test('真实首页仅移除旧封面，保留单份新统计和完整动态正文', () => {
  const { html } = prepareHome(home, stats, news, { status: 'ready', rows: [] });
  const body = home.html.slice(home.html.indexOf('</section>') + '</section>'.length);
  assert.ok(html.endsWith(applyHomeNews(body, news)));
  assert.match(html, /^<div class="community-stats wrap" id="overview"/);
  assert.equal(html.match(/data-opc-block="home-stats"/g)?.length, 1);
  assert.match(html, /123<i>\+<\/i>.*开放席位/);
  assert.match(html, /<h3>开放日预告<\/h3>/);
  assert.doesNotMatch(html, /class="hero"|data-opc-block="home-banners"/);
});

test('后台清空时保留空数组，查询失败才使用快照附图', () => {
  const empty = prepareHome(home, [], [], { status: 'ready', rows: [] });
  assert.deepEqual(empty.tourBanners, []);
  assert.doesNotMatch(empty.html, /class="hstat"|class="ncard /);
  const unavailable = prepareHome(home, [], news, { status: 'unavailable' });
  assert.deepEqual(unavailable.tourBanners?.map(row => row.image_url), [
    '/opc/reference/img/hero-banner-2.jpg', '/opc/reference/img/hero-banner-1.jpg',
  ]);
  assert.match(unavailable.html, /开放日预告/);
});

test('导览附图仅接收站内绝对路径和无凭据 HTTPS 地址', () => {
  const rows = [
    '/uploads/tour.jpg', 'https://images.example.org/photo.jpg',
    '//example.org/test', 'http://example.org/test', 'javascript:void(0)',
    'https://user@example.org/test', '/\\example.org/test', '',
  ].map(image_url => ({ image_url, alt: '参观' }));
  assert.deepEqual(prepareHome(home, [], [], { status: 'ready', rows }).tourBanners, rows.slice(0, 2));
});

test('快照结构变化时保留旧封面，继续更新统计、新闻和可用图片', () => {
  const changed = { ...home, html: home.html.replace('class="hero"', 'class="hero revised"') };
  const result = prepareHome(changed, stats, news, {
    status: 'ready', rows: [{ image_url: '/custom.jpg', alt: '活动' }],
  });
  assert.equal(result.tourBanners, undefined);
  assert.match(result.html, /class="hero revised"/);
  assert.match(result.html, /src="\/custom.jpg"/);
  assert.match(result.html, /开放席位/);
  assert.match(result.html, /开放日预告/);
  const unavailable = prepareHome(changed, stats, news, { status: 'unavailable' });
  assert.match(unavailable.html, /hero-banner-2.jpg/);
  assert.match(unavailable.html, /开放日预告/);
});

test('五个拍摄点的热点形成单环，最后返回开放工位', () => {
  const scenes = getTourScenes([]);
  assert.equal(scenes.length, 5);
  assert.equal(scenes[0].title, '开放工位');
  const visited = new Set<number>();
  let index = 0;
  for (let i = 0; i < scenes.length; i++) {
    visited.add(index);
    const link = scenes[index]?.link;
    assert.ok(link);
    assert.ok(link.x > 0 && link.x < 100 && link.y > 0 && link.y < 100);
    index = link.to;
  }
  assert.equal(visited.size, scenes.length);
  assert.equal(index, 0);
});

test('导览按图片去重，保留首次配置的标题并为留白提供默认标题', () => {
  const rooms = getTourScenes([]);
  const scenes = getTourScenes([
    { image_url: rooms[0].image, alt: '重复工位' },
    { image_url: '/meeting.jpg', alt: ' 会议 ' },
    { image_url: '/meeting.jpg', alt: '重复会议' },
    { image_url: '/new.jpg', alt: ' ' },
  ]);
  assert.deepEqual(scenes.slice(0, rooms.length), rooms);
  assert.deepEqual(scenes.slice(rooms.length).map(scene => scene.title), ['会议', '社区现场']);
});

test('仅明确的左右滑动翻页，短距离、纵向和斜向手势交给页面', () => {
  assert.equal(swipeDirection(-45, 0), 1);
  assert.equal(swipeDirection(45, 0), -1);
  assert.equal(swipeDirection(44, 0), 0);
  assert.equal(swipeDirection(70, -50), 0);
  assert.equal(swipeDirection(-50, 95), 0);
});
