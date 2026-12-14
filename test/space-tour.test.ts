import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyHomeNews, prepareHome } from '@/lib/opc/blocks-runtime';
import { getReplicaPage } from '@/lib/opc/content';
import { getTourScenes, moveCamera, neutralCamera, photoFrame, projectHotspot, swipeDirection, touchSpan } from '@/lib/opc/space-tour';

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

test('五个拍摄点的热点形成单环，首图是社区展厅并回到展厅', () => {
  const scenes = getTourScenes([]);
  assert.equal(scenes.length, 5);
  assert.equal(scenes[0].title, '社区展厅');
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

test('实拍点带 4K 主图、响应式候选与独立缩略图', () => {
  for (const scene of getTourScenes([])) {
    assert.match(scene.image, /^\/images\/community\/[a-z]+-3840\.webp$/);
    assert.match(scene.srcSet ?? '', /^\/images\/community\/[a-z]+-1920\.webp 1920w, \/images\/community\/[a-z]+-3840\.webp 3840w$/);
    assert.match(scene.thumb ?? '', /^\/images\/community\/[a-z]+-480\.webp$/);
  }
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

test('竖屏焦点构图保留实拍比例，全图模式和横屏完整显示照片', () => {
  const portrait = { width: 375, height: 667 };
  const frame = photoFrame(portrait, 16 / 9, 64);
  assert.equal(frame.height, portrait.height * .45);
  assert.equal(frame.width, frame.height * (16 / 9));
  assert.ok(frame.x < 0);
  assert.ok(Math.abs((frame.width - portrait.width) / 2 - frame.x - (frame.width - portrait.width) * .64) < 1e-6);
  assert.deepEqual(photoFrame(portrait, 16 / 9), { width: 375, height: 210.9375, x: 0 });
  const landscape = { width: 844, height: 390 };
  assert.deepEqual(photoFrame(landscape, 16 / 9, 29), photoFrame(landscape, 16 / 9));
  assert.equal(photoFrame(landscape, 16 / 9).height, landscape.height);
});

test('双指缩放跟随移动中点，保持焦点下方的原图坐标', () => {
  const view = { width: 375, height: 812 };
  const frame = photoFrame(view, 16 / 9, 64);
  const a = touchSpan({ x: -120, y: 0 }, { x: 20, y: 0 });
  const b = touchSpan({ x: -90, y: 0 }, { x: 190, y: 0 });
  const camera = moveCamera(view, frame, neutralCamera, a.center, b.center, b.distance / a.distance);
  assert.equal(camera.zoom, 2);
  assert.ok(Math.abs((b.center.x - frame.x - camera.x) / camera.zoom - (a.center.x - frame.x)) < 1e-6);
  assert.equal(touchSpan(a.center, a.center).distance, 1);
});

test('拖动受可见边缘约束，缩放限定于 1 至 3 倍，重置回实拍构图', () => {
  const view = { width: 375, height: 812 };
  const frame = photoFrame(view, 16 / 9, 29);
  const target = { x: 9000, y: -9000 };
  const moved = moveCamera(view, frame, neutralCamera, neutralCamera, target, 5);
  assert.equal(moved.zoom, 3);
  assert.equal(moved.x + frame.x, (frame.width * 3 - view.width) / 2);
  assert.equal(moved.y, -(frame.height * 3 - view.height) / 2);
  assert.deepEqual(moveCamera(view, frame, moved, target, target, .5), neutralCamera);
  const small = moveCamera(view, frame, neutralCamera, neutralCamera, target, 1.5);
  assert.equal(Math.abs(small.y), 0);
});

test('热点按实拍焦点映射到视口，边缘时标签翻转且圆点保留安全间距', () => {
  const view = { width: 390, height: 844 };
  const desks = photoFrame(view, 16 / 9, 64);
  const dot = projectHotspot(desks, view, 76);
  assert.ok(Math.abs(dot.x - (195 + desks.x + .26 * desks.width)) < 1e-6);
  assert.equal(dot.reverse, true);
  const corridor = photoFrame(view, 16 / 9, 38);
  assert.deepEqual(projectHotspot(corridor, view, 77), { x: 360, reverse: true });
  assert.deepEqual(projectHotspot(desks, view, 0), { x: 30, reverse: false });
  const full = photoFrame(view, 16 / 9);
  assert.equal(projectHotspot(full, view, 77).x, 390 * .77);
});

test('五个实拍点竖屏仅按需平移照片，真实入口与热点重合，左右不露底', () => {
  for (const view of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 430, height: 932 }]) {
    for (const scene of getTourScenes([])) {
      const { x } = scene.link!;
      const original = photoFrame(view, 16 / 9, scene.focus);
      const framed = photoFrame(view, 16 / 9, scene.focus, x);
      const projected = (frame: typeof framed) => (view.width - frame.width) / 2 + frame.x + frame.width * x / 100;
      const expected = Math.max(30, Math.min(view.width - 30, projected(original)));
      assert.ok(Math.abs(projected(framed) - expected) < 1e-6, scene.title);
      assert.ok(Math.abs(projectHotspot(framed, view, x).x - projected(framed)) < 1e-6, scene.title);
      assert.ok(Math.abs(framed.x) <= (framed.width - view.width) / 2);
      const wide = { width: view.height, height: view.width };
      assert.deepEqual(photoFrame(wide, 16 / 9, scene.focus, x), photoFrame(wide, 16 / 9));
    }
  }
});
