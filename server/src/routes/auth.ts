/**
 * 微信静默登录。
 *
 * POST /auth/wechat { code }
 * - 已配置 WECHAT_APPID/SECRET:code2session 换 openid → 找/建用户 → 签发 token
 * - 未配置:回落开发用户 u_1(返回 dev 标记),本地调试不依赖真实凭据
 */
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db';
import { env } from '../env';
import { ok, err } from '../lib/http';
import { issueToken, DEV_USER_ID } from '../lib/currentUser';
import { logError, logInfo, logWarn } from '../lib/log';

const router = Router();

const WechatLoginSchema = z.object({ code: z.string().min(1, '缺少登录凭证') });

interface Code2SessionResponse {
  openid?: string;
  session_key?: string;
  unionid?: string;
  errcode?: number;
  errmsg?: string;
}

async function code2Session(code: string): Promise<Code2SessionResponse> {
  const url = new URL('https://api.weixin.qq.com/sns/jscode2session');
  url.searchParams.set('appid', env.wechatAppId);
  url.searchParams.set('secret', env.wechatAppSecret);
  url.searchParams.set('js_code', code);
  url.searchParams.set('grant_type', 'authorization_code');
  const res = await fetch(url, { method: 'GET' });
  return res.json() as Promise<Code2SessionResponse>;
}

router.post('/wechat', async (req, res, next) => {
  const parsed = WechatLoginSchema.safeParse(req.body);
  if (!parsed.success) return err(res, 400, parsed.error.issues[0]?.message || '参数错误', { affectsData: false });

  try {
    // 本地开发回落:未配置微信凭据时签发开发用户令牌,保证链路可联调(生产禁用)
    if (!env.wechatAppId || !env.wechatAppSecret) {
      if (env.nodeEnv === 'production') {
        console.error('生产环境未配置 WECHAT_APPID/WECHAT_APP_SECRET,无法登录');
        return err(res, 503, '登录服务暂不可用', { affectsData: false });
      }
      console.warn('⚠️  未配置 WECHAT_APPID/WECHAT_APP_SECRET,/auth/wechat 回落开发用户 u_1');
      await prisma.user.upsert({
        where: { id: DEV_USER_ID },
        update: {},
        create: { id: DEV_USER_ID, nickname: '本地用户', timezone: 'Asia/Shanghai' }
      });
      const token = await issueToken(DEV_USER_ID);
      return ok(res, { token, userId: DEV_USER_ID, dev: true });
    }

    const session = await code2Session(parsed.data.code);
    if (!session.openid || session.errcode) {
      // 微信 errmsg 含 rid 等服务端调试串,只留日志,客户端统一文案
      logWarn('auth', 'code2session 失败', { errcode: session.errcode ?? null, errmsg: session.errmsg ?? null });
      return err(res, 401, '微信登录失败，请重新进入小程序', { affectsData: false });
    }

    // openid → 用户(首次登录自动建号,空目标会引导进目标设置)
    const user = await prisma.user.upsert({
      where: { openid: session.openid },
      update: {},
      create: { openid: session.openid, nickname: '微信用户', timezone: 'Asia/Shanghai' }
    });
    const isNewUser = user.createdAt.getTime() > Date.now() - 60 * 1000;

    // 内部号:配在 INTERNAL_USER_IDS 里的账号在下次登录时打标,分析默认排除
    if (env.internalUserIds.includes(user.id) && !user.isInternal) {
      await prisma.user.update({ where: { id: user.id }, data: { isInternal: true } })
        .catch((e) => logError('auth', '内部号标记失败', e));
    }

    const token = await issueToken(user.id, session.session_key);
    // 登录即落一条 activation 事件:有用户在启动遮罩阶段就退出,客户端埋点一条都发不出来,
    // 只有服务端看得见 —— 这条是活跃漏斗的分母(独立于客户端的 DAU 口径)。失败不阻塞登录。
    prisma.analyticsEvent.create({
      data: { userId: user.id, name: 'login', category: 'activation', props: { new: isNewUser } }
    }).catch((e) => logError('auth', '登录事件落库失败', e));
    // 每次登录都会轮换 session_key —— 线上同步失败时,先看这里是不是刚轮换过
    logInfo('auth', '微信登录成功', {
      userId: user.id,
      isNewUser,
      sessionKeyPresent: Boolean(session.session_key),
      sessionKeyLength: session.session_key ? session.session_key.length : 0
    });
    return ok(res, { token, userId: user.id, isNewUser });
  } catch (error) {
    logError('auth', '登录处理异常', error);
    next(error);
  }
});

export default router;
