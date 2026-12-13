import { Router } from 'express';
import { prisma } from '../db';
import { getUserId } from '../lib/currentUser';
import { ok, err } from '../lib/http';
import { toDate, todayStr, toDateStr, addDays, isValidDateStr, ageFromBirth } from '../lib/date';
import { recomputeDaily } from '../engine';
import { missingEnergyFields } from '../engine/dataAvailability';
import { macroTargetView } from '../engine/nutrition';
import { summaryNeedsRefresh } from '../lib/summaryFreshness';
import { wrap } from '../lib/asyncHandler';

const router = Router();

/**
 * 今日重算去抖缓存:60s 内重复请求直接返回缓存,避免多页面并发触发全量重算。
 * 写入端点(增删食物/运动)不受此缓存影响 —— 它们直接调 recomputeDaily 并刷新 DB,
 * 下次 GET 会读到最新 recalculatedAt,缓存自动失效。
 * key 必须含 userId:只按日期缓存会把 A 用户刚算完的汇总错给 B 用户(串数据)。
 */
const RECOMPUTE_TTL_MS = 60_000;
const recomputeCache = new Map<string, { at: number }>();

function recentlyRecomputed(userId: string, dateStr: string): boolean {
  const hit = recomputeCache.get(`${userId}:${dateStr}`);
  return !!hit && Date.now() - hit.at < RECOMPUTE_TTL_MS;
}

async function computeStreak(userId: string, today: string) {
  const from = addDays(today, -59);
  const [summaries, weights] = await Promise.all([
    prisma.dailySummary.findMany({
      where: {
        userId,
        date: { gte: toDate(from), lte: toDate(today) },
        OR: [{ intakeCalories: { gt: 0 } }, { activeCalories: { gt: 0 } }]
      },
      select: { date: true }
    }),
    prisma.bodyMeasurement.findMany({
      where: {
        userId,
        weightKg: { not: null },
        measuredAt: { gte: toDate(from) }
      },
      select: { measuredAt: true }
    })
  ]);

  const activeSet = new Set<string>();
  for (const s of summaries) activeSet.add(toDateStr(s.date));
  for (const w of weights) activeSet.add(toDateStr(w.measuredAt));

  const todayActive = activeSet.has(today);
  const yesterday = addDays(today, -1);
  const yesterdayActive = activeSet.has(yesterday);
  const dayBefore = addDays(today, -2);
  const dayBeforeActive = activeSet.has(dayBefore);

  // 当前连续天数：从今天（若今天未记则从昨天）往前数
  let currentDays = 0;
  let cursor = todayActive ? today : yesterdayActive ? yesterday : '';
  while (cursor && activeSet.has(cursor)) {
    currentDays++;
    cursor = addDays(cursor, -1);
  }

  // 断签温和挽回窗口：昨天漏记、但前天有记（补记昨天 1 笔即可无缝接续）
  let canRecoverYesterday = false;
  let recoverableDays = 0;
  if (!yesterdayActive && dayBeforeActive) {
    let run = 0;
    let c = dayBefore;
    while (activeSet.has(c)) {
      run++;
      c = addDays(c, -1);
    }
    if (run >= 1) {
      canRecoverYesterday = true;
      recoverableDays = run + 1 + (todayActive ? 1 : 0);
    }
  }

  // 近 60 天最长连记
  let longestDays = currentDays;
  let tmp = 0;
  for (let i = 0; i < 60; i++) {
    const d = addDays(from, i);
    if (activeSet.has(d)) {
      tmp++;
      if (tmp > longestDays) longestDays = tmp;
    } else {
      tmp = 0;
    }
  }

  return { currentDays, longestDays, canRecoverYesterday, recoverableDays };
}

/**
 * GET /daily-summary?date=YYYY-MM-DD
 * 当日无汇总,或今日(且 60s 内未重算)时触发重算后返回。
 */
router.get('/', wrap(async (req, res) => {
  const dateStr = (req.query.date as string) || todayStr();
  if (!isValidDateStr(dateStr)) return err(res, 400, 'date 格式应为 YYYY-MM-DD');
  const date = toDate(dateStr);
  const userId = getUserId(res);

  let summary = await prisma.dailySummary.findUnique({
    where: { userId_date: { userId, date } }
  });

  const isToday = dateStr === todayStr();
  const profile = await prisma.userProfile.findUnique({
    where: { userId },
    select: { updatedAt: true, birthDate: true, heightCm: true, weightKg: true, gender: true, activityLevel: true, stepGoal: true, waterGoalMl: true, customCalorieTarget: true }
  });
  // 无汇总 → 必须重算;今日且超过 TTL → 重算保持新鲜;其余直接用缓存值
  if (summaryNeedsRefresh(summary?.recalculatedAt ?? null, profile?.updatedAt ?? null, isToday, recentlyRecomputed(userId, dateStr))) {
    summary = await recomputeDaily(userId, dateStr);
    if (recomputeCache.size > 5000) recomputeCache.clear(); // 容量保护:正常量级(用户×日期)远达不到
    recomputeCache.set(`${userId}:${dateStr}`, { at: Date.now() });
  }

  const goal = await prisma.goal.findFirst({
    where: { userId, isActive: true },
    orderBy: { createdAt: 'desc' }
  });

  /**
   * 分数/消耗为空时,客户端得说得出**为什么**:
   * 「记录饮食、运动后可查看」对没填身高体重的人是句错话 —— 他记了也不会有。
   * 这里把还缺哪几项一并返回,首页据此把用户直接送去补资料。
   */
  const missingProfile = missingEnergyFields({
    age: ageFromBirth(profile?.birthDate ?? null),
    heightCm: profile?.heightCm ?? null,
    weightKg: profile?.weightKg ?? null
  });

  /**
   * 每日宏量目标 —— 和 /trends 同一份公式(engine/nutrition.macroTargetView)。
   * 饮食页的「今天的营养」卡要拿它对当日摄入,不能只在趋势页给回顾视角。
   * goal 的 type 直接用上面查到的那条 active goal。
   */
  const macroTarget = goal
    ? macroTargetView(
        {
          gender: (profile?.gender ?? '') as string,
          age: ageFromBirth(profile?.birthDate ?? null),
          heightCm: profile?.heightCm ?? null,
          weightKg: profile?.weightKg ?? null
        },
        profile?.activityLevel ?? 'moderate',
        goal.type,
        profile?.customCalorieTarget ?? null
      )
    : null;

  const streak = isToday ? await computeStreak(userId, dateStr) : undefined;

  return ok(res, { ...summary, goal, profileReady: missingProfile.length === 0, missingProfile, macroTarget, stepGoal: profile?.stepGoal ?? 8000, waterGoalMl: profile?.waterGoalMl ?? 2000, ...(streak ? { streak } : {}) });
}));

export default router;
