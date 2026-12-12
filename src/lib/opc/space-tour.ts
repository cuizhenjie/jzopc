import type { BannerRow } from './blocks-runtime';

export type Scene = {
  image: string;
  title: string;
  alt: string;
  /** 竖屏裁切焦点；可见区域内通往相邻空间的入口。 */
  focus: number;
  link?: { to: number; x: number; y: number };
};

const rooms: Scene[] = [
  { image: '/images/community/desks.jpg', title: '开放工位', alt: '开放办公区，工位右侧是玻璃隔断的独立办公室', focus: 64, link: { to: 1, x: 76, y: 43 } },
  { image: '/images/community/offices.jpg', title: '独立办公室', alt: '一排带有渐变玻璃门的办公室，尽头连接开放办公区', focus: 62, link: { to: 2, x: 68, y: 60 } },
  { image: '/images/community/corridor.jpg', title: '共创长廊', alt: '写有超级个体和集智 AI OPC 社区的长廊，远处是活动区', focus: 38, link: { to: 3, x: 77, y: 49 } },
  { image: '/images/community/forum.jpg', title: '路演空间', alt: '路演空间内的座椅与周围的独立办公室', focus: 49, link: { to: 4, x: 70, y: 40 } },
  { image: '/images/community/lobby.jpg', title: '社区展厅', alt: '集智 AI OPC 社区入口与品牌展示墙', focus: 29, link: { to: 0, x: 74, y: 56 } },
];

export function getTourScenes(banners: readonly BannerRow[]): Scene[] {
  const seen = new Set(rooms.map(room => room.image));
  const scenes = [...rooms];
  for (const { image_url, alt } of banners) {
    if (!image_url?.trim() || seen.has(image_url)) continue;
    seen.add(image_url);
    const title = alt?.trim() || '社区现场';
    scenes.push({ image: image_url, title, alt: title, focus: 50 });
  }
  return scenes;
}

/** 仅明确的横向手势翻页，纵向滑动交还页面。 */
export function swipeDirection(dx: number, dy: number) {
  return Math.abs(dx) > Math.max(44, Math.abs(dy) * 1.4) ? (dx < 0 ? 1 : -1) : 0;
}

export type Point = { x: number; y: number };
export type Size = { width: number; height: number };
export type Camera = Point & { zoom: number };
export const neutralCamera: Camera = { x: 0, y: 0, zoom: 1 };

const clamp = (value: number, limit: number) => Math.min(limit, Math.max(-limit, value));

const hotspotInset = 30;

/** 所有坐标都相对视窗中心。竖屏仅对已标注焦点的实拍图做构图。 */
export function photoFrame(view: Size, ratio: number, focus?: number, hotspotX?: number) {
  const fitHeight = Math.min(view.height, view.width / ratio);
  const height = focus !== undefined && view.width < view.height
    ? Math.max(fitHeight, view.height * .45) : fitHeight;
  const width = height * ratio;
  const overflow = Math.max(0, width - view.width);
  if (!overflow || view.width >= view.height || focus === undefined) return { width, height, x: 0 };
  let x = overflow * (.5 - focus / 100);
  if (hotspotX !== undefined) {
    // 仅平移超出安全区的部分，照片两侧始终覆盖窗口。
    const anchor = width * (hotspotX / 100 - .5);
    const safe = Math.max(0, view.width / 2 - hotspotInset);
    x = clamp(clamp(x + anchor, safe) - anchor, overflow / 2);
  }
  return { width, height, x };
}

/** 保持手势中心下的原图位置不变，越界时让图片边缘贴住窗口。 */
export function moveCamera(
  view: Size, frame: ReturnType<typeof photoFrame>, start: Camera,
  from: Point, to: Point, zoom: number,
): Camera {
  const scale = Math.min(3, Math.max(1, zoom));
  if (scale === 1) return neutralCamera;
  const factor = scale / start.zoom;
  return {
    zoom: scale,
    x: clamp(to.x - (from.x - start.x - frame.x) * factor, Math.max(0, frame.width * scale - view.width) / 2) - frame.x,
    y: clamp(to.y - (from.y - start.y) * factor, Math.max(0, frame.height * scale - view.height) / 2),
  };
}

export function touchSpan(a: Point, b: Point) {
  return {
    center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
  };
}

/** 将实拍坐标映射到可见照片，约束圆点而非整块标签。 */
export function projectHotspot(frame: ReturnType<typeof photoFrame>, view: Size, x: number) {
  const width = Math.min(view.width, frame.width);
  const projected = width / 2 + frame.x + frame.width * (x / 100 - .5);
  const dot = Math.max(hotspotInset, Math.min(width - hotspotInset, projected));
  return { x: dot, reverse: width - dot < (view.width <= 760 ? 150 : 190) };
}
