import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db';
import { getUserId } from '../lib/currentUser';
import { ok, err } from '../lib/http';
import { toDate, todayStr } from '../lib/date';
import { wrap } from '../lib/asyncHandler';
import { env } from '../env';

const router = Router();

const TrackSchema = z.object({
  name: z.string().min(1).max(64),
  category: z.enum(['activation', 'home', 'record', 'ai', 'datasource', 'other']).default('other'),
  props: z.record(z.unknown()).optional(),
  /** 客户端发生时间(ISO)。缺省时退回入库时间 —— 老版本客户端没有这个字段。 */
  ts: z.string().datetime().optional()
});

const MAX_EVENT_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_EVENT_FUTURE_MS = 5 * 60 * 1000;

/**
 * 用客户端时间入库,但只接受合理区间:离线队列最多留 30 天,未来只容 5 分钟时钟误差。
 * 超出区间就按现在记 —— 宁可丢一点精度,也不让一条坏时间把整段漏斗排到别处。
 */
function occurredAtOf(ts?: string): Date {
  if (!ts) return new Date();
  const time = new Date(ts).getTime();
  if (!Number.isFinite(time)) return new Date();
  const now = Date.now();
  if (time < now - MAX_EVENT_AGE_MS || time > now + MAX_EVENT_FUTURE_MS) return new Date();
  return new Date(time);
}

/** POST /analytics/track — 单条事件 */
router.post('/track', wrap(async (req, res) => {
  const parsed = TrackSchema.safeParse(req.body);
  if (!parsed.success) return err(res, 400, '参数错误');
  const event = await prisma.analyticsEvent.create({
    data: {
      userId: getUserId(res),
      name: parsed.data.name,
      category: parsed.data.category,
      props: (parsed.data.props ?? null) as never,
      occurredAt: occurredAtOf(parsed.data.ts)
    }
  });
  return ok(res, event);
}));

/** POST /analytics/track-batch — 批量上报(减少请求次数) */
router.post('/track-batch', wrap(async (req, res) => {
  const arr = z.array(TrackSchema).max(50).safeParse(req.body);
  if (!arr.success) return err(res, 400, '参数错误');
  await prisma.analyticsEvent.createMany({
    data: arr.data.map((e) => ({
      userId: getUserId(res),
      name: e.name,
      category: e.category,
      props: (e.props ?? null) as never,
      occurredAt: occurredAtOf(e.ts)
    }))
  });
  return ok(res, { accepted: arr.data.length });
}));

/**
 * GET /analytics/metrics — 关键产品指标(docs/03)
 * D1/D7 留存、每周有效记录天数、AI 采纳率/确认率、同步成功率、首页复访率。
 */
router.get('/metrics', wrap(async (req, res) => {
  // 平台级产品指标,不对外:须配置 ADMIN_API_KEY 并携带 x-admin-key 才可读;
  // 生产未配置则直接 404(当接口不存在),开发环境无密钥时放行便于本地核对。
  if (env.adminApiKey) {
    if (req.headers['x-admin-key'] !== env.adminApiKey) return err(res, 403, '无权访问');
  } else if (env.nodeEnv === 'production') {
    return err(res, 404, '接口不存在');
  }

  const today = toDate(todayStr());
  const day1 = new Date(today);
  day1.setDate(day1.getDate() - 1);
  const day7 = new Date(today);
  day7.setDate(day7.getDate() - 7);
  const weekAgo = new Date(today);
  weekAgo.setDate(weekAgo.getDate() - 7);

  /* 内部号默认不进指标:作者自己的测试量能占到总事件的一半以上,
     留着它算出来的「留存/转化」是失真的。环境变量和库里的标记两条都认,
     标记还没落到库里的账号(刚配好 env、还没重新登录)也能立刻排除。 */
  const internalUsers = await prisma.user.findMany({
    where: {
      OR: [
        { isInternal: true },
        ...(env.internalUserIds.length ? [{ id: { in: env.internalUserIds } }] : [])
      ]
    },
    select: { id: true }
  });
  const internalIds = internalUsers.map((u) => u.id);
  const scope = internalIds.length ? { userId: { notIn: internalIds } } : {};

  const [
    activation, d1Active, d7Active, weekFoodDays, aiParses, aiConfirms, aiAdopts, syncSuccess, syncErrors, homeViews,
    recordViews, trainingViews, trendsViews, profileViews, weeklyReportViews,
    copyYesterdayMeals, freeWorkouts, liveTrackViews, trendsSwitches,
    planCardShares, planCardOpens, planCardImports, stagePosterViews,
    starterStepClicks, starterCompletes, ingredientLogFoods, waterQuickAdds,
    calibrationApplies, calibrationResets, weeklyBudgetViews,
    trendsDualCurveToggles, workoutPrHits,
    libraryGridViews, planBatchAdds, tplDirectStarts, trainingDayTaps, quickSportClicks, onboardingSkips, recipeLogFoods, recordToolShortcuts,
    recentLaunches, recentClientErrors,
    topEventsRaw
  ] = await Promise.all([
    count('onboarding_complete'),
    prisma.analyticsEvent.count({ where: { name: 'home_view', occurredAt: { gte: day1 }, ...scope } }),
    prisma.analyticsEvent.count({ where: { name: 'home_view', occurredAt: { gte: day7 }, ...scope } }),
    prisma.foodLog.groupBy({
      by: ['date'],
      where: { deletedAt: null, date: { gte: weekAgo }, ...scope },
      _count: { _all: true }
    }),
    countSince('ai_food_parse_start', weekAgo),
    countSince('ai_food_parse_confirm', weekAgo),
    countSince('daily_action_click', weekAgo),
    countSince('datasource_sync_success', weekAgo),
    countSince('datasource_sync_error', weekAgo),
    countSince('home_view', weekAgo),
    countSince('record_view', weekAgo),
    countSince('training_tab_view', weekAgo),
    countSince('trends_view', weekAgo),
    countSince('profile_view', weekAgo),
    countSince('weekly_report_view', weekAgo),
    countSince('record_copy_yesterday_meal', weekAgo),
    countSince('training_free_start', weekAgo),
    countSince('live_track_view', weekAgo),
    countSince('trends_window_switch', weekAgo),
    countSince('plan_card_share', weekAgo),
    countSince('plan_card_open', weekAgo),
    countSince('plan_card_import', weekAgo),
    countSince('daily_share_stage_view', weekAgo),
    countSince('home_starter_step_click', weekAgo),
    countSince('home_starter_complete', weekAgo),
    countSince('ingredient_log_food', weekAgo),
    countSince('record_water_quick', weekAgo),
    countSince('calibration_apply', weekAgo),
    countSince('calibration_reset', weekAgo),
    countSince('record_weekly_budget_view', weekAgo),
    countSince('trends_dual_curve_toggle', weekAgo),
    countSince('workout_pr_hit', weekAgo),
    countSince('library_grid_view', weekAgo),
    countSince('plan_build_batch_add', weekAgo),
    countSince('tpl_direct_start', weekAgo),
    countSince('training_day_tap', weekAgo),
    countSince('training_quick_sport_click', weekAgo),
    countSince('onboarding_skip', weekAgo),
    countSince('recipe_log_food', weekAgo),
    countSince('record_tool_shortcut', weekAgo),
    prisma.analyticsEvent.findMany({
      where: { name: 'app_launch', occurredAt: { gte: weekAgo }, ...scope },
      select: { props: true },
      take: 2000
    }),
    prisma.analyticsEvent.findMany({
      where: { name: 'client_error', occurredAt: { gte: weekAgo } },
      select: { props: true },
      take: 1000
    }),
    prisma.analyticsEvent.groupBy({
      by: ['name'],
      where: { occurredAt: { gte: weekAgo }, ...scope },
      _count: { _all: true },
      orderBy: { _count: { name: 'desc' } },
      take: 30
    })
  ]);

  async function count(name: string) {
    return prisma.analyticsEvent.count({ where: { name, ...scope } });
  }
  async function countSince(name: string, since: Date) {
    return prisma.analyticsEvent.count({ where: { name, occurredAt: { gte: since }, ...scope } });
  }

  // 每周有效记录天数(至少1条食物)
  const activeRecordDays = new Set(weekFoodDays.map((d) => d.date.toISOString())).size;

  // 近 7 天拉新与分享来源归因汇总(按 app_launch.props.ref / ch 聚合)
  const byRef: Record<string, { launches: number; newUsers: number }> = {};
  for (const row of recentLaunches) {
    const p = (row.props && typeof row.props === 'object' ? row.props : {}) as Record<string, unknown>;
    const ref = typeof p.ref === 'string' && p.ref ? p.ref : (typeof p.ch === 'string' && p.ch ? p.ch : 'direct');
    if (!byRef[ref]) byRef[ref] = { launches: 0, newUsers: 0 };
    byRef[ref].launches += 1;
    if (p.newUser === true) byRef[ref].newUsers += 1;
  }

  // 近 7 天客户端报错与接口卡点按类型聚合
  const errorByKind: Record<string, number> = {};
  for (const row of recentClientErrors) {
    const p = (row.props && typeof row.props === 'object' ? row.props : {}) as Record<string, unknown>;
    const k = typeof p.kind === 'string' && p.kind ? p.kind : 'unknown';
    errorByKind[k] = (errorByKind[k] ?? 0) + 1;
  }

  const metrics = {
    onboardingComplete: activation,
    // 事件计数,非留存率(无分母/去重);字段名如实标注,待埋点补全后再算真留存
    homeViews24h: d1Active,
    homeViews7d: d7Active,
    weeklyRecordDays: activeRecordDays,
    aiParseAttempts: aiParses,
    aiConfirmRate: aiParses > 0 ? +(aiConfirms / aiParses).toFixed(2) : 0,
    aiAdoptionRate: homeViews > 0 ? +(aiAdopts / homeViews).toFixed(2) : 0,
    syncSuccessRate: syncSuccess + syncErrors > 0 ? +(syncSuccess / (syncSuccess + syncErrors)).toFixed(2) : 0,
    homeViews7dTotal: homeViews,
    /** V1.0 五大主 Tab 与高频核心功能 7 日漏斗（直接用于产品迭代优先级决策） */
    v1Funnel7d: {
      homeViews,
      recordViews,
      trainingViews,
      trendsViews,
      profileViews,
      weeklyReportViews,
      copyYesterdayMeals,
      freeWorkouts,
      liveTrackViews,
      trendsSwitches
    },
    /** 近 7 天分享与拉新归因（按 ref/场景聚合 + 计划直分享漏斗） */
    shareAttribution7d: {
      planCardShares,
      planCardOpens,
      planCardImports,
      stagePosterViews,
      byRef
    },
    /** v1.4.0 激活、工具闭环与自适应校准 7 日漏斗 */
    v14Funnel7d: {
      starterStepClicks,
      starterCompletes,
      ingredientLogFoods,
      waterQuickAdds,
      calibrationApplies,
      calibrationResets,
      weeklyBudgetViews,
      trendsDualCurveToggles,
      workoutPrHits
    },
    /** v1.5.0 运动计划体验与轻工具 7 日漏斗 */
    v15Funnel7d: {
      libraryGridViews,
      planBatchAdds,
      tplDirectStarts,
      trainingDayTaps,
      quickSportClicks,
      onboardingSkips,
      recipeLogFoods,
      recordToolShortcuts
    },
    /** 近 7 天客户端异常与接口卡点分布（js / promise / api / ux_block / page_not_found） */
    clientErrorStats7d: {
      total: recentClientErrors.length,
      byKind: errorByKind
    },
    /** 近 7 天全站事件 Top 30（含各工具点击、训练、饮食、分享分布） */
    topEvents7d: topEventsRaw.map((e) => ({ name: e.name, count: e._count._all })),
    /** 这次统计排除了几个内部号 —— 指标突然变了时先看这个数 */
    internalUsersExcluded: internalIds.length
  };

  return ok(res, metrics);
}));

/**
 * GET /analytics/client-errors — 最近的客户端报错(排查用)。
 *
 * 小程序端的 onError/onUnhandledRejection/onPageNotFound 都汇成 `client_error`
 * 事件落在这里(见 app/src/services/errorReport.ts);没有这个接口,
 * 那张表里的报错只能登库裸查。鉴权同 /metrics:须配置 ADMIN_API_KEY
 * 并携带 x-admin-key,生产未配置则 404。
 */
router.get('/client-errors', wrap(async (req, res) => {
  if (env.adminApiKey) {
    if (req.headers['x-admin-key'] !== env.adminApiKey) return err(res, 403, '无权访问');
  } else if (env.nodeEnv === 'production') {
    return err(res, 404, '接口不存在');
  }

  const today = toDate(todayStr());
  const since = new Date(today);
  since.setDate(since.getDate() - 7);

  const [total, recent] = await Promise.all([
    prisma.analyticsEvent.count({ where: { name: 'client_error', occurredAt: { gte: since } } }),
    prisma.analyticsEvent.findMany({
      where: { name: 'client_error', occurredAt: { gte: since } },
      orderBy: { occurredAt: 'desc' },
      take: 100,
      select: { occurredAt: true, userId: true, props: true }
    })
  ]);

  return ok(res, { days: 7, total, recent });
}));

export default router;
