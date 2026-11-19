export type EmpowerDetail = {
  slug: string;
  index: string;
  title: string;
  tagline: string;
  /** 页面主视觉的一句话副标题 */
  heroDesc: string;
  /** 核心价值点 */
  values: { title: string; desc: string }[];
  /** 清单区条目 */
  items: string[];
  /** 数据指标（可选） */
  highlights?: { label: string; value: string; note?: string }[];
  /** 内容缺口说明（若有） */
  pending?: string;
  /** 相关推荐 slug */
  related: string[];
};

/* 六大赋能（2026-11-19 对齐参考站 /empower：八模块收敛为六模块——
 * 供需市场+流量赋能 → 供需订单（market），企服超市+资本政策 → 企服资本（capital））。 */
export const empowerDetails: EmpowerDetail[] = [
  {
    slug: 'space',
    index: '01',
    title: '集智空间',
    tagline: '拎包入驻的工位与独立办公室，会议、直播、路演一站配齐。',
    heroDesc:
      '首期 3000 余平米，位于北京市丰台区集美家居大红门店3号厅2层 集智OPC社区。工位、独立办公室、会议室、路演厅与直播影棚一站配齐，工商财税法务办事窗口就在楼里。',
    values: [
      { title: '拎包入驻', desc: '工位与独立办公室即刻可用，不需要等待装修与采购周期，先把产品做出来。' },
      { title: '会议与路演', desc: '共享会议室与路演厅按需预约，客户来了有地方见，投资人来了有地方讲。' },
      { title: '直播影棚', desc: '带绿幕的直播影棚在楼内，AIGC 内容产能与真人出镜可以同日完成。' },
      { title: '办事窗口在楼里', desc: '丰台区人力资源服务中心与青创会已驻场，工商、财税、法务不用再跑几个地方。' },
    ],
    items: [
      '开放工位与独立办公室',
      '共享会议室与洽谈区',
      '路演厅与直播影棚',
      '工商注册 / 财税 / 法务一站式',
      '园区班车与生活配套',
    ],
    highlights: [
      { label: '首期面积', value: '3000+ ㎡' },
      { label: '位置', value: '北京市丰台区集美家居大红门店3号厅2层 集智OPC社区' },
      { label: '启动运营', value: '2026 年 10 月' },
    ],
    related: ['academy', 'capital', 'market'],
  },
  {
    slug: 'agents',
    index: '02',
    title: '智能体',
    tagline: '把大模型封装成能直接干活的数字员工，不用自己搭技术栈。',
    heroDesc:
      '汇聚覆盖办公、写作、编程、设计、图像、视频、音频等场景的 AI 智能体，帮你把重复的活儿交出去。',
    values: [
      { title: '不开技术门槛', desc: '按场景挑就行，不用理解模型、不用配环境，选中就能用。' },
      { title: '场景全覆盖', desc: '从写文档到出视频，从写代码到做设计，一个人常用的工具基本都在这里。' },
      { title: '持续更新', desc: '智能体目录持续扩充，新增条目会同步到社区市场与本页面。' },
    ],
    items: ['办公协同', '写作与长文', '编程与代码', '设计出图', '图像生成', '视频生成', '音频与配音'],
    related: ['academy', 'market', 'capital'],
  },
  {
    slug: 'compute',
    index: '03',
    title: '算力超市',
    tagline: 'GPU 按需租用，大模型与工具集一次接入，还能对接算力券补贴。',
    heroDesc:
      '把分散的算力供应商接到一个入口上。社区团队按你的项目阶段与月度预算给建议，不鼓励一上来就囤算力。',
    values: [
      { title: '按需取用', desc: '训练与推理的常见规格都接进来了，用多少付多少，不必提前签年框。' },
      { title: '一次接入', desc: '大模型 API 统一入口，不用逐个去和各家云厂商谈合同与适配。' },
      { title: '算力券对接', desc: '社区协助对接算力券与相关补贴，按项目情况分档申报。' },
    ],
    items: ['GPU 按需租用', '大模型 API 统一接入', '算力券与补贴对接', '优先渲染通道申请', '成本优化建议'],
    pending: '具体 GPU 型号、单价与到账周期以社区团队给出的方案为准，正在整理中。',
    related: ['agents', 'capital', 'market'],
  },
  {
    slug: 'academy',
    index: '05',
    title: '集智商学院',
    tagline: '从课程到就业一站式打通，也能为企业定制团队培训。',
    heroDesc:
      '学AI技能拿高薪Offer让未来，从这里开始。提供AI人才培养与就业服务，助力个人成长与企业数字化升级。',
    values: [
      { title: '实战教学', desc: '线下授课 + 真实项目，不用拿练习题糊弄人。' },
      { title: 'AIGC 认证', desc: '面向已有实操经验、希望对外证明能力的学员。' },
      { title: '研学班', desc: '面向刚起步、需要完成一个完整项目的学员。' },
      { title: '就业推荐', desc: '课程结束后进入岗位推荐与入职跟踪环节。' },
    ],
    items: ['AI 电商', 'AIGC', 'AI 漫剧', '大数据工程师', '短视频运营'],
    related: ['space', 'agents', 'capital'],
  },
  {
    slug: 'market',
    index: '04',
    title: '供需订单',
    tagline: '一边是流量，一边是订单，产品做出来就有人看见、有人买。',
    heroDesc:
      '社区内撮合与 AIGC 流量生产基地放在同一条链路上——集团生态与商会需求优先匹配，产品做出来就有人看见、有人买。',
    values: [
      { title: '流量赋能与客户导入', desc: 'AIGC 流量生产基地就在社区里，让产品先被看见，再谈成交。' },
      { title: '业务撮合与共创落地', desc: '集团生态与商会需求优先匹配，社区内优先撮合产业合作机会。' },
      { title: '订单变现与资源对接', desc: '做完就能卖、卖了能复购，把能力直接变成收入。' },
    ],
    items: ['需求发布与承接', '能力与案例展示', '社区内优先撮合', '外部企业需求对接', 'AIGC 内容生产', '投放与账号运营'],
    related: ['agents', 'capital', 'space'],
  },
  {
    slug: 'capital',
    index: '06',
    title: '企服资本',
    tagline: '人财税法在楼里办完，投融资与政策补贴把资金接上。',
    heroDesc:
      '创业早期最花时间的两类后台事务——工商财税法务与融资政策申报——社区把它们放在同一张桌子上办完。',
    values: [
      { title: '人财税法', desc: '社保公积金、记账报税、税务合规与商事法律的基础事务打包，交给专业的人。' },
      { title: '投融资对接', desc: '对接关注 AI 与一人公司的投资机构，集团创投基金直投早期项目。' },
      { title: '政策申报协助', desc: '协助理解并申报 AI OPC 相关政策，算力券、场地补贴一站申报。' },
      { title: '把时间还给产品', desc: '跑腿的事交给社区，创业者把时间花在打磨产品和接客户上。' },
    ],
    items: ['工商注册与变更', '代理记账与报税', '合同与法务顾问', '人事社保代办', '创投机构对接', 'AI OPC 政策申报协助', '算力券与数据券通道'],
    pending: '具体政策清单、申报流程与对接机构名单正在整理中。',
    related: ['compute', 'space', 'market'],
  },
];

export function getEmpowerDetail(slug: string): EmpowerDetail | undefined {
  return empowerDetails.find((m) => m.slug === slug);
}

/* ── DB 优先的运行时读取（2026-10-25 管理后台六大赋能模块接入）─────────────
 * empower_modules 表由管理后台维护（迁移 0005 已把内置详情种子化）。
 * 读取策略与 src/lib/queries 同款：DB 未配置 / 出错 / 该 slug 未发布 →
 * 回落静态 empowerDetails；「已配置且该 slug 在库里被下架」→ 返回 null
 * （页面 notFound() → 404，下架即不可见）。 */

import { getSupabaseAdmin } from '@/lib/supabase/server';

type EmpowerModuleRow = {
  slug: string;
  index_no: string;
  title: string;
  tagline: string;
  hero_desc: string | null;
  values: unknown;
  items: unknown;
  highlights: unknown;
  pending: string | null;
  related: string[] | null;
  published: boolean;
};

/** DB 行 → EmpowerDetail（逐字段形状守卫，坏数据只丢字段不 500） */
function mapEmpowerRow(row: EmpowerModuleRow): EmpowerDetail {
  const values = Array.isArray(row.values)
    ? row.values.filter(
        (v): v is { title: string; desc: string } =>
          !!v && typeof v === 'object' && typeof (v as { title?: unknown }).title === 'string' && typeof (v as { desc?: unknown }).desc === 'string',
      )
    : [];
  const items = Array.isArray(row.items) ? row.items.filter((i): i is string => typeof i === 'string') : [];
  const highlights = Array.isArray(row.highlights)
    ? row.highlights.filter(
        (h): h is { label: string; value: string; note?: string } =>
          !!h && typeof h === 'object' && typeof (h as { label?: unknown }).label === 'string' && typeof (h as { value?: unknown }).value === 'string',
      )
    : [];
  const related = Array.isArray(row.related) ? row.related.filter((r): r is string => typeof r === 'string') : [];
  return {
    slug: row.slug,
    index: row.index_no,
    title: row.title,
    tagline: row.tagline,
    heroDesc: row.hero_desc ?? row.tagline,
    values,
    items,
    highlights: highlights.length > 0 ? highlights : undefined,
    pending: row.pending ?? undefined,
    related,
  };
}

/** DB 优先读取单个赋能模块；无 DB / 出错 → null（调用方回落静态数据）。 */
export async function getEmpowerDetailLive(slug: string): Promise<EmpowerDetail | null> {
  const sb = getSupabaseAdmin();
  if (!sb) return null;
  try {
    const { data, error } = await sb.from('empower_modules').select('*').eq('slug', slug).eq('published', true).maybeSingle();
    if (error) {
      console.error(`[empower:live] 查询失败，回落内置内容：${error.message}`);
      return null;
    }
    return data ? mapEmpowerRow(data as EmpowerModuleRow) : null;
  } catch (e) {
    console.error('[empower:live] 查询异常，回落内置内容', e);
    return null;
  }
}

/** 已发布模块的 slug 列表（generateStaticParams 用，与静态详情并集）。 */
export async function listEmpowerSlugsLive(): Promise<string[]> {
  const sb = getSupabaseAdmin();
  if (!sb) return [];
  try {
    const { data, error } = await sb.from('empower_modules').select('slug').eq('published', true);
    if (error) return [];
    return (data ?? []).map((r) => (r as { slug: string }).slug);
  } catch {
    return [];
  }
}
