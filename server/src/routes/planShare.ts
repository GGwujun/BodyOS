import { Router } from 'express';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { prisma } from '../db';
import { getUserId } from '../lib/currentUser';
import { ok, err } from '../lib/http';
import { wrap } from '../lib/asyncHandler';

const MAX_PLAN_BYTES = 64 * 1024;
const CODE_RE = /^[A-Z0-9]{6,12}$/;

const CreateShareSchema = z.object({
  title: z.string().trim().min(1).max(40),
  summary: z.string().trim().max(80).default(''),
  payload: z.record(z.unknown())
});

function makeShortCode(creatorId: string, rawJson: string): string {
  const hash = createHash('sha256').update(`${creatorId}:${rawJson}`).digest();
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  let out = '';
  for (let i = 0; i < 8; i++) {
    out += alphabet[hash[i] % alphabet.length];
  }
  return out;
}

/**
 * 公开路由(挂在 attachUser 之前):
 * 好友点开微信卡片后无需注册/登录即可预览整套课表与动作,并统计导入次数。
 */
export const planSharePublicRouter = Router();

/** GET /training/share/:code — 公开预览分享的训练计划 */
planSharePublicRouter.get('/:code', wrap(async (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  if (!CODE_RE.test(code)) return err(res, 400, '分享码格式不正确');

  const row = await prisma.sharedPlan.findUnique({
    where: { code },
    select: {
      code: true,
      title: true,
      summary: true,
      payload: true,
      importCount: true,
      createdAt: true
    }
  });
  if (!row) return err(res, 404, '这份训练计划已失效或不存在');
  return ok(res, row);
}));

/** POST /training/share/:code/import — 好友一键导入计数 +1 */
planSharePublicRouter.post('/:code/import', wrap(async (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  if (!CODE_RE.test(code)) return err(res, 400, '分享码格式不正确');

  const existing = await prisma.sharedPlan.findUnique({ where: { code }, select: { code: true } });
  if (!existing) return err(res, 404, '这份训练计划已失效或不存在');

  const updated = await prisma.sharedPlan.update({
    where: { code },
    data: { importCount: { increment: 1 } },
    select: { code: true, importCount: true }
  });
  return ok(res, updated);
}));

/**
 * 需登录路由(挂在 attachUser 之后):
 * 用户点击「发给好友练」时生成幂等 8 位短码。
 */
const router = Router();

/** POST /training/share — 生成计划分享短码(同人同内容幂等复用) */
router.post('/', wrap(async (req, res) => {
  const parsed = CreateShareSchema.safeParse(req.body);
  if (!parsed.success) return err(res, 400, '计划参数不完整');

  const rawJson = JSON.stringify(parsed.data.payload);
  if (Buffer.byteLength(rawJson, 'utf8') > MAX_PLAN_BYTES) {
    return err(res, 413, '计划内容过大,无法分享');
  }

  const creatorId = getUserId(res);
  const code = makeShortCode(creatorId, rawJson);

  const existing = await prisma.sharedPlan.findUnique({
    where: { code },
    select: { code: true, title: true, summary: true, importCount: true, createdAt: true }
  });
  if (existing) return ok(res, existing);

  const created = await prisma.sharedPlan.create({
    data: {
      code,
      creatorId,
      title: parsed.data.title,
      summary: parsed.data.summary,
      payload: parsed.data.payload as never
    },
    select: { code: true, title: true, summary: true, importCount: true, createdAt: true }
  });
  return ok(res, created);
}));

export default router;
