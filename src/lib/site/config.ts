/** 站点常量。文案以已确认内容为准，公开导航从轻量模块共享。 */
import aboutCopy from './about-copy.json' with { type: 'json' };
import { publicNavigation } from '@/lib/site/navigation';
export type { NavChild, NavItem } from '@/lib/site/navigation';

const publicSecurityCode = '11010602203856';

export const site = {
  name: '集智 AI OPC 社区',
  shortName: '集智 AI',
  latin: 'JIZHI · AI',
  slogan: '集众智之力，启 AI 未来',
  tagline: '一站式 AI 应用综合赋能平台',
  company: '北京集美科技有限公司',
  address: '北京市丰台区集美家居大红门店3号厅2层 集智OPC社区',
  area: '3000+ ㎡',
  launch: '2026 年 10 月',
  // 生产根地址（用户确认）。本地开发可用 NEXT_PUBLIC_SITE_URL 覆盖。
  url: process.env.NEXT_PUBLIC_SITE_URL ?? 'https://www.jizhiai.net.cn',
  description:
    '集美科技旗下，面向 AI 创业团队的一站式 AI 应用综合赋能平台。位于北京市丰台区集美家居大红门店3号厅2层 集智OPC社区，首期 3000 余平米，以六大赋能体系为核心，整合产业资源，赋能 AI 创业团队。',
  /**
   * 联系方式（PRD FR-HOME-09 要求页脚展示）。
   *
   * 2026-10-22 业务方已提供电话与邮箱，此处如实填写。
   * 2026-11-10 业务方提供 ICP 备案号，页脚按工信部格式展示。
   * 2026-12-10 业务方要求撤下原 400 号码 → `phone` 置空。
   * 2026-12-11 P0 决策：本期**不渲染电话**（保持空值）；邮箱照常展示。
   *   按 docs/01 §10.2「有值才渲染」：空值即页脚不出现电话行。
   *   若以后要恢复，只改 `phone` 一行即可。
   */
  contact: {
    /** 站点对外电话。本期故意留空（不展示）；恢复时填这里。 */
    phone: '' as string,
    email: 'developer@jimei.com.cn',
  },
  /** ICP 备案号（页脚展示；业务方 2026-11-10 提供，2026-11-13 更新为 -16 分号） */
  icp: '京ICP备2023030613号-16',
  publicSecurityFiling: {
    label: `京公网安备${publicSecurityCode}号`,
    href: `https://beian.mps.gov.cn/#/query/webSearch?code=${publicSecurityCode}`,
  },
} as const;

/** 品牌色（logo.svg 实测），供 canvas/shader 与内联样式使用 */
export const brand = {
  navy: '#142F59',
  navyDeep: '#0E3769',
  blue: '#1D7FBA',
  teal: '#57B6A5',
  cyan: '#1AA8D3',
  cyanLight: '#1FABBE',
  gradientFrom: '#0968AB',
  gradientTo: '#64C4D9',
  ink: '#4D5153',
} as const;

export const brandArray = [
  brand.navy,
  brand.blue,
  brand.teal,
  brand.cyan,
] as const;

/** 历史内容就绪标记。公开菜单按 agent 全量契约展示，不再依此过滤。
 * 关于集智的四个子页已下线（2026-10-23），此表不再有条目。 */
export const contentReady: Record<string, boolean> = {};

/** 与 React 公共头部共用的规范导航；不再维护第二套链接。 */
export const nav = publicNavigation;

/** 已确认的三版简介，与关于页生成器共用一份数据。 */
export const intros = aboutCopy.intros;

/** 六大赋能：编号 / 标题 / 一句话（与参考站 /empower 及 empowerDetails 对齐） */
export const empowerModules = [
  {
    slug: 'space',
    index: '01',
    title: '集智空间',
    tagline: '拎包入驻的工位与独立办公室，会议、直播、路演一站配齐。',
    href: '/empower/space',
    leadType: 'space',
  },
  {
    slug: 'agents',
    index: '02',
    title: '智能体',
    tagline: '把大模型封装成能直接干活的数字员工，不用自己搭技术栈。',
    href: '/empower/agents',
    leadType: null,
  },
  {
    slug: 'compute',
    index: '03',
    title: '算力超市',
    tagline: 'GPU 按需租用，大模型与工具集一次接入，还能对接算力券补贴。',
    href: '/empower/compute',
    leadType: 'compute',
  },
  {
    slug: 'market',
    index: '04',
    title: '供需订单',
    tagline: '一边是流量，一边是订单，产品做出来就有人看见、有人买。',
    href: '/empower/market',
    leadType: null,
  },
  {
    slug: 'academy',
    index: '05',
    title: '集智商学院',
    tagline: '从课程到就业一站式打通，也能为企业定制团队培训。',
    href: '/empower/academy',
    leadType: null,
  },
  {
    slug: 'capital',
    index: '06',
    title: '企服资本',
    tagline: '人财税法在楼里办完，投融资与政策补贴把资金接上。',
    href: '/empower/capital',
    leadType: 'capital',
  },
] as const;

/** 与关于页共用的优势与愿景；保留普通业务语义中的「订单」。 */
export const advantages = aboutCopy.advantages;
export const visions = aboutCopy.visions;

/** 集智商学院文案已随原生 /academy 页下线（2026-10-26）删除——
 *  /center 复刻页的课程卡由 courses 表运行时化（blocks-runtime），不再需要静态 tracks/steps。 */

/** 智能体分类（后台资源模块的选项来源，与 agents 表 FK 对齐；/agent 运行时化的分区名同源）。
 *
 * ⚠️ **slug 必须与数据库 `agent_categories` 表逐字一致** —— 后台分类是事实源：
 * 前台 chips 的 `data-cat`、卡片的 `data-opc-categories` 与后台表单选项
 * 都以这份 slug 串起来；slug 对不上，前台 chips 就会显示英文原文而不是中文名。
 *
 * 2026-11-10 全站复刻后对齐数据库实际值（参考站的 18 个分类，
 * 其中 office/writing/coding/design/image/video/audio 是早期 7 类的历史 slug）。
 * 前台只渲染**后台有已发布条目**的分类，因此空分类不会出现在页面上。
 */
export const agentCategories = [
  { slug: 'hot', name: '热门工具' },
  { slug: 'agent', name: 'AI智能体' },
  { slug: 'office', name: '办公' },
  { slug: 'writing', name: '写作' },
  { slug: 'search', name: 'AI搜索工具' },
  { slug: 'coding', name: '编程' },
  { slug: 'chat', name: 'AI聊天对话' },
  { slug: 'audio', name: '音频' },
  { slug: 'video', name: '视频' },
  { slug: 'image', name: '图像' },
  { slug: 'design', name: '设计' },
  { slug: 'prompt', name: 'AI指令提示' },
  { slug: 'translate', name: 'AI翻译工具' },
  { slug: 'detect', name: 'AI内容检测' },
  { slug: 'legal', name: 'AI法律助手' },
  { slug: 'opensource', name: 'AI开源模型' },
  { slug: 'learning', name: 'AI学习网站' },
  { slug: 'framework', name: 'AI开发框架' },
] as const;

/** 合作企业名单曾以内嵌数组维护；现已改为 DB `partners` 表，
 *  由 blocks-runtime 在 `/about` 伙伴墙运行时注入。后台无 CRUD 页，
 *  运维改表见 docs/17 §7。 */

/** 页脚 */
export const footerNav = [
  {
    title: '关于集智',
    links: [
      { label: '集智简介', href: '/about' },
    ],
  },
  {
    title: '六大赋能',
    links: empowerModules.map((m) => ({ label: m.title, href: m.href })),
  },
  {
    title: '社区',
    links: [
      { label: '智能体', href: '/agent' },
      { label: '供需市场', href: '/market' },
      { label: '集智商学院', href: '/center' },
      { label: '社区动态', href: '/newslist' },
    ],
  },
] as const;
