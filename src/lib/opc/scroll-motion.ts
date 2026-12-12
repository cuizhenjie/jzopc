/** 保留后台原有小数位和分组格式。非数值文案、日期和超出精度的数直接静态展示。 */
export function statFrames(source: string): ((progress: number) => string) | null {
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(source)) return null;
  const digits = source.replaceAll(',', '');
  const precision = digits.split('.')[1]?.length ?? 0;
  const target = Number(digits);
  if (!target || precision > 10 || !Number.isSafeInteger(Number(digits.replace('.', '')))) return null;
  const format = new Intl.NumberFormat('en-US', {
    useGrouping: source.includes(','),
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
  });
  return (progress) => progress >= 1 ? source : format.format(target * (1 - (1 - progress) ** 3));
}

/** 只改数值所在的文本节点，保留相邻的 <i> 符号和下方独立的单位行。 */
export function countStat(stat: HTMLElement, delay: number, signal: AbortSignal) {
  const node = stat.querySelector('b')?.firstChild;
  if (!(node instanceof Text)) return;
  const source = node.data;
  const frame = statFrames(source);
  if (!frame) return;

  const start = performance.now() + delay;
  let id = 0;
  const finish = () => {
    cancelAnimationFrame(id);
    node.data = source;
    signal.removeEventListener('abort', finish);
  };
  const tick = (time: number) => {
    const progress = Math.max(0, (time - start) / 950);
    if (progress >= 1) return finish();
    const value = frame(progress);
    if (value !== node.data) node.data = value;
    id = requestAnimationFrame(tick);
  };
  signal.addEventListener('abort', finish, { once: true });
  tick(start);
}

/** 以区块内的顺序错开入场。手机分行或用户快速滚动时，不让延时随列表无限增长。 */
export function entranceDelay(el: HTMLElement): number {
  const position = (item: HTMLElement) => Array.prototype.indexOf.call(item.parentElement?.children, item);
  if (el.matches('.hstat')) return Math.min(position(el), 3) * 75;
  if (el.matches('.hlist li')) {
    const i = position(el);
    return Math.floor(i / 2) * 40 + (i % 2) * 55;
  }
  if (el.matches('.ncard__ph,.ncard__bd') && el.parentElement) {
    return (position(el.parentElement) % 4) * 55 + (el.matches('.ncard__bd') ? 95 : 0);
  }
  if (el.matches('.cta__in > :last-child, #health .hacts, #eight .eight')) return 90;
  return 0;
}
