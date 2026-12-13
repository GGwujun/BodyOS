import { Router } from 'express';
import { prisma } from '../db';
import { getUserId } from '../lib/currentUser';
import { ok } from '../lib/http';
import { toDate, todayStr, toDateStr, addDays, ageFromBirth } from '../lib/date';
import { recomputeDaily } from '../engine';
import { macroTargetView } from '../engine/nutrition';
import { detectPlateau } from '../engine/plateau';
import { evaluateCalibration } from '../engine/calibration';
import { countRecordedDays } from '../lib/recordedDays';
import { observedWeightChange } from '../lib/weightChange';
import { measurementWindow } from '../lib/trendWindow';

/**
 * GET /trends?range=7|30|90
 * 一次返回近 N 天的每日汇总 + 体重序列,供前端趋势页。
 * 今日(若缺失)触发重算保证新鲜。
 */
const trendsRouter = Router();

/**
 * DailySummary.nutrition 是 Json 列,老行的默认值里只有前三个字段,新字段是后来加的 ——
 * 形状统一在这儿收口,客户端不做兜底(它要是自己 `?? 0`,这层契约就等于没有)。
 */
function macroOf(raw: unknown): { proteinG: number; carbG: number; fatG: number } {
  const o = (raw ?? {}) as Record<string, unknown>;
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : 0);
  return { proteinG: n(o.proteinG), carbG: n(o.carbG), fatG: n(o.fatG) };
}

trendsRouter.get('/', async (req, res, next) => {
  try {
  const range = Math.min(365, Math.max(1, Number(req.query.range) || 7));
  const end = todayStr();
  const start = addDays(end, -(range - 1));
  const days = Array.from({ length: range }, (_, i) => toDate(addDays(start, i)));

  // 确保今天有汇总
  await recomputeDaily(getUserId(res), end);

  const [summaries, measurements, foodDates, activityDates, latestWeight, profile, goal, plateauWeights, cardioRows, recent21Summaries] = await Promise.all([
    prisma.dailySummary.findMany({
      where: { userId: getUserId(res), date: { in: days } },
      orderBy: { date: 'asc' }
    }),
    prisma.bodyMeasurement.findMany({
      where: { userId: getUserId(res), measuredAt: measurementWindow(start, end) },
      orderBy: { measuredAt: 'asc' }
    }),
    prisma.foodLog.findMany({where:{userId:getUserId(res),deletedAt:null,date:{in:days}},select:{date:true},distinct:['date']}),
    prisma.activityRecord.findMany({where:{userId:getUserId(res),deletedAt:null,date:{in:days}},select:{date:true},distinct:['date']}),
    // 窗口外也要能显示"当前体重":取历史最新一条带体重的测量
    prisma.bodyMeasurement.findFirst({
      where: { userId: getUserId(res), weightKg: { not: null } },
      orderBy: { measuredAt: 'desc' }
    }),
    prisma.userProfile.findUnique({
      where: { userId: getUserId(res) },
      select: { weightKg: true, heightCm: true, gender: true, birthDate: true, activityLevel: true, customCalorieTarget: true }
    }),
    // 宏量目标跟目标类型走(减脂的蛋白要求比维持高,见 engine/constants.PROTEIN_PER_KG)
    prisma.goal.findFirst({
      where: { userId: getUserId(res), isActive: true },
      orderBy: { createdAt: 'desc' },
      select: { type: true, unit: true, targetValue: true }
    }),
    // 平台期判定看的是「最近三周」这个固定窗口,跟上面的 range 无关 ——
    // range=7 时曲线只画七天,但「这三周没掉秤」照样该提示。单独查一份
    prisma.bodyMeasurement.findMany({
      where: { userId: getUserId(res), weightKg: { not: null }, measuredAt: measurementWindow(addDays(end, -20), end) },
      orderBy: { measuredAt: 'asc' }
    }),
    // 有氧记录(力量训练回写的是 type='力量训练',排除掉)—— 趋势页「近 N 天有氧几次/多久/多远」。
    // 力量有自己的长程视图(客户端 training-progress),这一份只管有氧那一半
    prisma.activityRecord.findMany({
      where: { userId: getUserId(res), deletedAt: null, date: { in: days }, type: { not: '力量训练' } },
      select: { durationMin: true, distanceM: true }
    }),
    // 近 21 天每日摄入热量,专供自适应热量校准引擎评估
    prisma.dailySummary.findMany({
      where: {
        userId: getUserId(res),
        date: { gte: toDate(addDays(end, -20)), lte: toDate(end) }
      },
      select: { intakeCalories: true }
    })
  ]);

  const weights = measurements
    .filter((m) => m.weightKg != null)
    .map((m) => ({ date: toDateStr(m.measuredAt), weightKg: m.weightKg as number }));
  const waists = measurements
    .filter((m) => m.waistCm != null)
    .map((m) => ({ date: toDateStr(m.measuredAt), waistCm: m.waistCm as number }));
  const waistList = waists.map((w) => w.waistCm);
  const fatList = measurements.filter((m) => m.bodyFatPct != null).map((m) => m.bodyFatPct as number);
  const deltaOf = (arr: number[]) =>
    arr.length >= 2 ? Math.round((arr[arr.length - 1] - arr[0]) * 10) / 10 : null;

  /**
   * 每日宏量目标(该吃多少蛋白/碳水/脂肪)—— 公式收在 engine/nutrition.macroTargetView,
   * daily-summary 也返回同一份,两条路由不能各算各的(口径注释见那边)。
   */
  const formulaMacroTarget = goal
    ? macroTargetView(
        {
          gender: (profile?.gender ?? '') as string,
          age: ageFromBirth(profile?.birthDate ?? null),
          heightCm: profile?.heightCm ?? null,
          weightKg: profile?.weightKg ?? null
        },
        profile?.activityLevel ?? 'moderate',
        goal.type
      )
    : null;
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
  const calibration = goal && macroTarget && formulaMacroTarget
    ? evaluateCalibration({
        goalType: goal.type,
        gender: profile?.gender ?? 'male',
        currentTargetKcal: macroTarget.calories,
        formulaTargetKcal: formulaMacroTarget.calories,
        weights: plateauWeights.map((m) => ({ date: toDateStr(m.measuredAt), weightKg: m.weightKg as number })),
        dailyIntakes: recent21Summaries.map((s) => s.intakeCalories)
      })
    : null;

  // 聚合统计
  const currentWeight =
    weights[weights.length - 1]?.weightKg ?? latestWeight?.weightKg ?? profile?.weightKg ?? null;
  const validScores = summaries.filter((s) => s.bodyScore != null);
  const avgScore =
    validScores.length > 0
      ? validScores.reduce((s, x) => s + x.bodyScore!, 0) / validScores.length
      : null;

  /** 有氧合计:近 N 天几次/多久/多远。距离可空(没记距离的只进次数和分钟),公里留一位小数 */
  const cardioMinutes = cardioRows.reduce((sum, r) => sum + (r.durationMin ?? 0), 0);
  const cardioKm = cardioRows.reduce((sum, r) => sum + (r.distanceM ?? 0), 0) / 1000;

  return ok(res, {
    range,
    summaries: summaries.map((s) => ({
      date: toDateStr(s.date),
      bodyScore: s.bodyScore,
      energyScore: s.energyScore,
      nutritionScore: s.nutritionScore,
      activityScore: s.activityScore,
      recoveryScore: s.recoveryScore,
      goalScore: s.goalScore,
      intakeCalories: s.intakeCalories,
      burnCalories: s.burnCalories,
      netCalories: s.netCalories,
      steps: s.steps,
      sleepMinutes: s.sleepMinutes,
      waterMl: s.waterMl,
      nutrition: macroOf(s.nutrition)
    })),
    weights,
    waists,
    macroTarget,
    // 趋势页要按目标方向决定「掉秤」是好事还是坏事(增肌掉秤不该标绿)
    goal,
    // 有氧长程回话(docs/13 §五#4):一条都没有时为 null,趋势页据此给空态和去运动的门
    cardio: cardioRows.length
      ? { count: cardioRows.length, minutes: cardioMinutes, km: Math.round(cardioKm * 10) / 10 }
      : null,
    /** 平台期(纯规则判定,见 engine/plateau.ts):null = 没卡住或数据不够,不下结论 */
    plateau: detectPlateau(
      plateauWeights.map((m) => ({ date: toDateStr(m.measuredAt), weightKg: m.weightKg as number })),
      goal?.type ?? null
    ),
    /** 自适应热量校准建议(纯规则判定,见 engine/calibration.ts) */
    calibration,
    customCalorieTarget: profile?.customCalorieTarget ?? null,
    stats: {
      avgScore: avgScore == null ? null : Math.round(avgScore),
      currentWeight,
      weightChange: observedWeightChange(weights.map(row=>row.weightKg)),
      heightCm: profile?.heightCm ?? null,
      waistLatest: waistList.length ? waistList[waistList.length - 1] : null,
      waistChange: deltaOf(waistList),
      bodyFatLatest: fatList.length ? fatList[fatList.length - 1] : null,
      bodyFatChange: deltaOf(fatList),
      recordDays: countRecordedDays(
        foodDates.map(row=>toDateStr(row.date)),
        activityDates.map(row=>toDateStr(row.date)),
        measurements.map(row=>toDateStr(row.measuredAt))
      )
    }
  });
  } catch (error) {
    next(error);
  }
});

export default trendsRouter;
