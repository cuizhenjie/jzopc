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
