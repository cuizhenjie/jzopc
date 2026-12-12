/** 只为已知的站内入口配图。文案、顺序和锚点取自同一版首页快照。 */
const visuals = new Map([
  ['/empower#space', { image: '/images/community/offices.jpg', effect: 'space' }],
  ['/agent', { image: '/opc/visual/hero-city-11-1920.webp', effect: 'agent' }],
  ['/empower#compute', { image: '/opc/visual/computing-banner-1920.webp', effect: 'compute' }],
  ['/market', { image: '/opc/visual/reference-city-blue.webp', effect: 'market' }],
  ['/academy', { image: '/opc/visual/activity-classroom-one.webp', effect: 'academy' }],
  ['/empower#capital', { image: '/opc/visual/reference-city-window.webp', effect: 'capital' }],
]);

export type Service = {
  title: string;
  href: string;
  keywords: string[];
  benefit: string;
  image: string;
  effect: string;
};

/** 只拆分完整、独立的六大赋能区块。遇到不同的结构、重复或未知链接时整页沿用原快照。 */
export function splitServiceShowcase(html: string) {
  const marker = '<section class="sec" id="eight">';
  const start = html.indexOf(marker);
  const end = html.indexOf('</section>', start);
  if (start < 0 || start !== html.lastIndexOf(marker) || end < 0) return null;
  const body = html.slice(start + marker.length, end);
  if (body.includes('<section')) return null;

  const heading = body.match(/<span class="eyebrow"[^>]*>([^<]+)<\/span>\s*<h2[^>]*>([^<]+)<\/h2>/);
  const grid = body.match(/<div class="eight">([\s\S]*?)<\/div>/)?.[1];
  const benefits = Array.from(body.matchAll(/<span class="chain__it">([^<]+)<\/span>/g), m => m[1]);
  if (!heading || !grid || benefits.length !== visuals.size) return null;

  const items: Service[] = [];
  const card = /\s*<a class="card [^"]*" data-d="\d+" href="([^"]+)">\s*<span class="card__no">\d+<\/span>\s*<h3>([^<]+)<\/h3>\s*<p class="card__kw">([^<]+)<br\s*\/?>\s*([^<]+)<\/p>\s*<\/a>\s*/y;
  while (card.lastIndex < grid.length) {
    const match = card.exec(grid);
    if (!match) return null;
    const [, href, title, first, second] = match;
    const visual = visuals.get(href);
    if (!visual || items.some(item => item.href === href)) return null;
    items.push({ ...visual, href, title, keywords: [first, second], benefit: benefits[items.length] });
  }
  if (items.length !== visuals.size) return null;
  return {
    before: html.slice(0, start),
    after: html.slice(end + '</section>'.length),
    eyebrow: heading[1],
    title: heading[2],
    items,
  };
}
