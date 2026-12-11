-- 集智 AI OPC 社区 · 迁移 0011：八大赋能 → 六大赋能（2026-11-19 对齐参考站）
--
-- 参考站 /empower 已从八模块收敛为六模块：
--   供需市场 + 流量赋能 → 供需订单（market）
--   企服超市 + 资本政策 → 企服资本（capital）
-- 与 src/lib/data/empower.ts 的内置静态内容逐字一致；旧详情页
-- /empower/traffic、/empower/enterprise 由 next.config.ts 308 收敛。
--
-- 幂等策略：
--   1) 六个保留模块 on conflict (slug) do update —— 本次发布的目的就是
--      把六模块文案对齐参考站，属**有意覆盖**（后台若已改过会被冲回
--      站点口径，发布说明需提示运营）；重复执行结果不变。
--   2) 被合并的 enterprise / traffic 仅下架（published=false），不删行，
--      保留历史追溯；后台仍可见，重新发布即可恢复（但前台路由已 308）。

-- ── 1) 六模块 upsert（与 empower.ts 同步）─────────────────────────────────

insert into empower_modules (slug, index_no, title, tagline, hero_desc, values, items, highlights, lead_type, pending, related, sort_order, published)
values
('space', '01', '集智空间', '拎包入驻的工位与独立办公室，会议、直播、路演一站配齐。',
 '首期 3000 余平米，位于北京市丰台区集美家居大红门店3号厅2层 集智OPC社区。工位、独立办公室、会议室、路演厅与直播影棚一站配齐，工商财税法务办事窗口就在楼里。',
 '[{"title":"拎包入驻","desc":"工位与独立办公室即刻可用，不需要等待装修与采购周期，先把产品做出来。"},{"title":"会议与路演","desc":"共享会议室与路演厅按需预约，客户来了有地方见，投资人来了有地方讲。"},{"title":"直播影棚","desc":"带绿幕的直播影棚在楼内，AIGC 内容产能与真人出镜可以同日完成。"},{"title":"办事窗口在楼里","desc":"丰台区人力资源服务中心与青创会已驻场，工商、财税、法务不用再跑几个地方。"}]'::jsonb,
 '["开放工位与独立办公室","共享会议室与洽谈区","路演厅与直播影棚","工商注册 / 财税 / 法务一站式","园区班车与生活配套"]'::jsonb,
 '[{"label":"首期面积","value":"3000+ ㎡"},{"label":"位置","value":"北京市丰台区集美家居大红门店3号厅2层 集智OPC社区"},{"label":"启动运营","value":"2026 年 10 月"}]'::jsonb,
 'space', null, '{academy,capital,market}', 1, true),
('agents', '02', '智能体', '把大模型封装成能直接干活的数字员工，不用自己搭技术栈。',
 '汇聚覆盖办公、写作、编程、设计、图像、视频、音频等场景的 AI 智能体，帮你把重复的活儿交出去。',
 '[{"title":"不开技术门槛","desc":"按场景挑就行，不用理解模型、不用配环境，选中就能用。"},{"title":"场景全覆盖","desc":"从写文档到出视频，从写代码到做设计，一个人常用的工具基本都在这里。"},{"title":"持续更新","desc":"智能体目录持续扩充，新增条目会同步到社区市场与本页面。"}]'::jsonb,
 '["办公协同","写作与长文","编程与代码","设计出图","图像生成","视频生成","音频与配音"]'::jsonb,
 '[]'::jsonb,
 null, null, '{academy,market,capital}', 2, true),
('compute', '03', '算力超市', 'GPU 按需租用，大模型与工具集一次接入，还能对接算力券补贴。',
 '把分散的算力供应商接到一个入口上。社区团队按你的项目阶段与月度预算给建议，不鼓励一上来就囤算力。',
 '[{"title":"按需取用","desc":"训练与推理的常见规格都接进来了，用多少付多少，不必提前签年框。"},{"title":"一次接入","desc":"大模型 API 统一入口，不用逐个去和各家云厂商谈合同与适配。"},{"title":"算力券对接","desc":"社区协助对接算力券与相关补贴，按项目情况分档申报。"}]'::jsonb,
 '["GPU 按需租用","大模型 API 统一接入","算力券与补贴对接","优先渲染通道申请","成本优化建议"]'::jsonb,
 '[]'::jsonb,
 'compute', '具体 GPU 型号、单价与到账周期以社区团队给出的方案为准，正在整理中。', '{agents,capital,market}', 3, true),
('market', '04', '供需订单', '一边是流量，一边是订单，产品做出来就有人看见、有人买。',
 '社区内撮合与 AIGC 流量生产基地放在同一条链路上——集团生态与商会需求优先匹配，产品做出来就有人看见、有人买。',
 '[{"title":"流量赋能与客户导入","desc":"AIGC 流量生产基地就在社区里，让产品先被看见，再谈成交。"},{"title":"业务撮合与共创落地","desc":"集团生态与商会需求优先匹配，社区内优先撮合产业合作机会。"},{"title":"订单变现与资源对接","desc":"做完就能卖、卖了能复购，把能力直接变成收入。"}]'::jsonb,
 '["需求发布与承接","能力与案例展示","社区内优先撮合","外部企业需求对接","AIGC 内容生产","投放与账号运营"]'::jsonb,
 '[]'::jsonb,
 'market', null, '{agents,capital,space}', 4, true),
('academy', '05', '集智商学院', '从课程到就业一站式打通，也能为企业定制团队培训。',
 '学AI技能拿高薪Offer让未来，从这里开始。提供AI人才培养与就业服务，助力个人成长与企业数字化升级。',
 '[{"title":"实战教学","desc":"线下授课 + 真实项目，不用拿练习题糊弄人。"},{"title":"AIGC 认证","desc":"面向已有实操经验、希望对外证明能力的学员。"},{"title":"研学班","desc":"面向刚起步、需要完成一个完整项目的学员。"},{"title":"就业推荐","desc":"课程结束后进入岗位推荐与入职跟踪环节。"}]'::jsonb,
 '["AI 电商","AIGC","AI 漫剧","大数据工程师","短视频运营"]'::jsonb,
 '[]'::jsonb,
 'course', null, '{space,agents,capital}', 5, true),
('capital', '06', '企服资本', '人财税法在楼里办完，投融资与政策补贴把资金接上。',
 '创业早期最花时间的两类后台事务——工商财税法务与融资政策申报——社区把它们放在同一张桌子上办完。',
 '[{"title":"人财税法","desc":"社保公积金、记账报税、税务合规与商事法律的基础事务打包，交给专业的人。"},{"title":"投融资对接","desc":"对接关注 AI 与一人公司的投资机构，集团创投基金直投早期项目。"},{"title":"政策申报协助","desc":"协助理解并申报 AI OPC 相关政策，算力券、场地补贴一站申报。"},{"title":"把时间还给产品","desc":"跑腿的事交给社区，创业者把时间花在打磨产品和接客户上。"}]'::jsonb,
 '["工商注册与变更","代理记账与报税","合同与法务顾问","人事社保代办","创投机构对接","AI OPC 政策申报协助","算力券与数据券通道"]'::jsonb,
 '[]'::jsonb,
 'capital', '具体政策清单、申报流程与对接机构名单正在整理中。', '{compute,space,market}', 6, true)
on conflict (slug) do update set
  index_no   = excluded.index_no,
  title      = excluded.title,
  tagline    = excluded.tagline,
  hero_desc  = excluded.hero_desc,
  values     = excluded.values,
  items      = excluded.items,
  highlights = excluded.highlights,
  lead_type  = excluded.lead_type,
  pending    = excluded.pending,
  related    = excluded.related,
  sort_order = excluded.sort_order,
  published  = excluded.published;

-- ── 2) 被合并模块下架（保留行）────────────────────────────────────────────

update empower_modules
   set published = false
 where slug in ('enterprise', 'traffic') and published;

-- ── 3) 首页统计数字墙同步：赋能体系 8+ → 6+ ────────────────────────────────
-- site_stats 由 blocks-runtime 运行时替换首页 hero 数字墙（烘焙初始值已是 6+，
-- 此处把 0005 种子的旧行对齐，否则线上仍显示 8+）。

update site_stats
   set value = 6
 where key = 'courses' and label = '赋能体系' and value = 8;

-- ── 4) 校验：已发布模块必须恰好 6 个，被合并模块已下架，统计数字已对齐 ─────

do $$
declare
  n_pub int;
  n_merged_live int;
  n_stat int;
begin
  select count(*) into n_pub from empower_modules where published;
  if n_pub <> 6 then
    raise exception '[FAIL] empower_modules 已发布模块应为 6 个（实际 % 个）', n_pub;
  end if;

  select count(*) into n_merged_live
    from empower_modules
   where slug in ('enterprise', 'traffic') and published;
  if n_merged_live > 0 then
    raise exception '[FAIL] 被合并模块（enterprise/traffic）仍有 % 条处于发布状态', n_merged_live;
  end if;

  select value into n_stat from site_stats where key = 'courses';
  if n_stat is distinct from 6 then
    raise exception '[FAIL] site_stats 赋能体系数字应为 6（实际 %）', n_stat;
  end if;

  raise notice '[OK] empower_modules 六大赋能就绪（已发布 % 个，enterprise/traffic 已下架，赋能体系 6+）', n_pub;
end $$;
