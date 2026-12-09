import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db';
import { getUserId } from '../lib/currentUser';
import { ok, err } from '../lib/http';
import { wrap } from '../lib/asyncHandler';

const router = Router();

const ComboItemSchema = z.object({
  name: z.string().trim().min(1).max(40),
  amount: z.string().trim().max(24).default('1 份'),
  calories: z.number().finite().min(0).max(5000),
  proteinG: z.number().finite().min(0).max(500).default(0),
  carbG: z.number().finite().min(0).max(1000).default(0),
  fatG: z.number().finite().min(0).max(500).default(0)
});

const CreateComboSchema = z.object({
  name: z.string().trim().min(1, '请给套餐起个名字').max(24, '套餐名最多 24 字'),
  mealHint: z.enum(['breakfast', 'lunch', 'dinner', 'snack']).optional(),
  items: z.array(ComboItemSchema).min(1, '至少包含 1 样食物').max(20)
});

/** GET /meal-combos — 列出用户的固定套餐（按常用次数与更新时间排序） */
router.get('/', wrap(async (_req, res) => {
  const userId = getUserId(res);
  const items = await prisma.mealCombo.findMany({
    where: { userId },
    orderBy: [{ useCount: 'desc' }, { updatedAt: 'desc' }],
    take: 30
  });
  return ok(res, { items });
}));

/** POST /meal-combos — 创建或按同名覆盖更新固定套餐 */
router.post('/', wrap(async (req, res) => {
  const parsed = CreateComboSchema.safeParse(req.body);
  if (!parsed.success) return err(res, 400, parsed.error.issues[0]?.message || '参数错误');

  const userId = getUserId(res);
  const { name, mealHint, items } = parsed.data;
  const totalCalories = Math.round(items.reduce((s, it) => s + it.calories, 0));
  const proteinG = Math.round(items.reduce((s, it) => s + it.proteinG, 0) * 10) / 10;
  const carbG = Math.round(items.reduce((s, it) => s + it.carbG, 0) * 10) / 10;
  const fatG = Math.round(items.reduce((s, it) => s + it.fatG, 0) * 10) / 10;

  const combo = await prisma.mealCombo.upsert({
    where: { userId_name: { userId, name } },
    create: {
      userId,
      name,
      mealHint: mealHint ?? null,
      items: items as never,
      totalCalories,
      proteinG,
      carbG,
      fatG
    },
    update: {
      mealHint: mealHint ?? null,
      items: items as never,
      totalCalories,
      proteinG,
      carbG,
      fatG
    }
  });
  return ok(res, combo);
}));

/** POST /meal-combos/:id/use — 记录一次套餐使用次数（用于常用排序） */
router.post('/:id/use', wrap(async (req, res) => {
  const userId = getUserId(res);
  const existing = await prisma.mealCombo.findFirst({
    where: { id: req.params.id, userId }
  });
  if (!existing) return err(res, 404, '套餐不存在');
  const updated = await prisma.mealCombo.update({
    where: { id: existing.id },
    data: { useCount: { increment: 1 } }
  });
  return ok(res, updated);
}));

/** DELETE /meal-combos/:id — 删除固定套餐 */
router.delete('/:id', wrap(async (req, res) => {
  const userId = getUserId(res);
  const existing = await prisma.mealCombo.findFirst({
    where: { id: req.params.id, userId }
  });
  if (!existing) return err(res, 404, '套餐不存在');
  await prisma.mealCombo.delete({ where: { id: existing.id } });
  return ok(res, { deleted: true });
}));

export default router;
