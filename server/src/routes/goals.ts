import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db';
import { getUserId } from '../lib/currentUser';
import { ok, err } from '../lib/http';
import { wrap } from '../lib/asyncHandler';
import { recomputeDaily } from '../engine';

const router = Router();

const CreateGoalSchema = z.object({
  type: z.enum(['fat_loss', 'muscle_gain', 'maintain', 'endurance']),
  targetValue: z.number().positive().max(10_000),
  unit: z.string().max(10),
  durationWeeks: z.number().int().positive().optional(),
  startDate: z.string().datetime().refine(value => new Date(value).getTime() <= Date.now() + 60_000, '开始日期不能晚于今天').optional(),
  isActive: z.boolean().optional()
});

/** GET /goals — ?all=1 时包含已归档的历史方案 */
router.get('/', wrap(async (req, res) => {
  const includeArchived = req.query.all === '1';
  const goals = await prisma.goal.findMany({
    where: { userId: getUserId(res), ...(includeArchived ? {} : { isActive: true }) },
    orderBy: { createdAt: 'desc' }
  });
  return ok(res, goals);
}));

/** POST /goals */
router.post('/', wrap(async (req, res) => {
  const parsed = CreateGoalSchema.safeParse(req.body);
  if (!parsed.success) return err(res, 400, '参数错误');
  const { startDate, ...rest } = parsed.data;
  const goal = await prisma.$transaction(async tx => {
    if (rest.isActive !== false) {
      await tx.goal.updateMany({where:{userId:getUserId(res),isActive:true},data:{isActive:false}});
    }
    return tx.goal.create({
    data: {
      userId: getUserId(res),
      startDate: startDate ? new Date(startDate) : new Date(),
      ...rest
    }
    });
  });
  // 新目标立刻算一次进度:否则首页目标卡要等到下一次称重/记饭才有数
  await recomputeDaily(getUserId(res));
  return ok(res, goal);
}));

/** PUT /goals/:id */
router.put('/:id', wrap(async (req, res) => {
  const existing = await prisma.goal.findUnique({ where: { id: req.params.id } });
  if (!existing || existing.userId !== getUserId(res)) {
    return err(res, 404, '目标不存在', { affectsData: false });
  }
  const parsed = CreateGoalSchema.partial().safeParse(req.body);
  if (!parsed.success) return err(res, 400, '参数错误');
  const { startDate, ...rest } = parsed.data;
  const goal = await prisma.$transaction(async tx => {
    if (rest.isActive === true) {
      await tx.goal.updateMany({where:{userId:getUserId(res),isActive:true,id:{not:existing.id}},data:{isActive:false}});
    }
    return tx.goal.update({
    where: { id: req.params.id },
    data: { ...rest, ...(startDate ? { startDate: new Date(startDate) } : {}) }
    });
  });
  await recomputeDaily(getUserId(res));
  return ok(res, goal);
}));

/** DELETE /goals/:id — 归档(置 isActive=false) */
router.delete('/:id', wrap(async (req, res) => {
  const existing = await prisma.goal.findUnique({ where: { id: req.params.id } });
  if (!existing || existing.userId !== getUserId(res)) {
    return err(res, 404, '目标不存在', { affectsData: false });
  }
  await prisma.goal.update({ where: { id: req.params.id }, data: { isActive: false } });
  await recomputeDaily(getUserId(res));
  return ok(res, { archived: true });
}));

const CalibrateSchema = z.object({
  /** 目标热量(kcal),传 null 表示恢复公式自动计算 */
  calories: z.number().int().min(1000).max(5000).nullable()
});

/** POST /goals/calibrate — 应用或重置自适应热量校准目标 */
router.post('/calibrate', wrap(async (req, res) => {
  const parsed = CalibrateSchema.safeParse(req.body);
  if (!parsed.success) return err(res, 400, '校准热量须在 1000-5000 kcal 之间');
  const userId = getUserId(res);
  const updated = await prisma.userProfile.upsert({
    where: { userId },
    update: { customCalorieTarget: parsed.data.calories },
    create: { userId, customCalorieTarget: parsed.data.calories },
    select: { customCalorieTarget: true }
  });
  await recomputeDaily(userId);
  return ok(res, { customCalorieTarget: updated.customCalorieTarget });
}));

export default router;
