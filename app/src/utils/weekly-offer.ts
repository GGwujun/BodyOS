/**
 * 周报订阅的「攒授权」与续航 —— 练完总结卡 & 首页本周达成卡共用。
 *
 * 规则：
 * - requestSubscribeMessage 必须在点击同步链里调用，模板 id 须提前拉取；
 * - 练完总结卡走 loadWeeklyOffer()（带 14 天冷却），支持首次开启或额度耗尽（grants === 0）续订；
 * - 首页「本周达成」卡底走 loadWeeklyStatus()（非侵入式小胶囊，不弹打扰窗，点按即续 1 次）。
 */
import Taro from '@tarojs/taro';
import { weeklyPushApi } from '@/services';

const ASK_KEY = 'bodyos.weekly.push.askAt';
const ASK_COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000;

/** 微信订阅消息的申请结果:每个模板 id 一个 'accept' | 'reject' | 'ban' */
type SubResult = Record<string, string>;

export interface WeeklyOffer {
  tmplId: string;
  /** true 表示之前开过但额度已用完，本次为续订 */
  isRenew?: boolean;
}

export interface WeeklyPushState {
  enabled: boolean;
  grants: number;
  tmplId: string;
}

function askedRecently(): boolean {
  try {
    const ts = Number(Taro.getStorageSync(ASK_KEY)) || 0;
    return Date.now() - ts < ASK_COOLDOWN_MS;
  } catch {
    return false;
  }
}

function markAsked(): void {
  try { Taro.setStorageSync(ASK_KEY, Date.now()); } catch { /* 存不上也不拦着这次 */ }
}

/**
 * 总结卡出现时调:该不该摆这行字。
 * 修复原版 enabled && grants === 0 早退 Bug：未开启或剩余额度归零均可温和提示。
 */
export async function loadWeeklyOffer(): Promise<WeeklyOffer | null> {
  try {
    const dto = await weeklyPushApi.getWeeklyPush();
    if (!dto.tmplId || askedRecently()) return null;
    if (dto.enabled && dto.grants > 0) return null;
    return { tmplId: dto.tmplId, isRenew: dto.enabled && dto.grants <= 0 };
  } catch {
    return null;
  }
}

/**
 * 首页「本周达成」卡底非阻塞读取当前周报订阅状态（不走冷却，仅做温和按钮展示）。
 */
export async function loadWeeklyStatus(): Promise<WeeklyPushState | null> {
  try {
    const dto = await weeklyPushApi.getWeeklyPush();
    if (!dto.tmplId) return null;
    return { enabled: dto.enabled, grants: dto.grants, tmplId: dto.tmplId };
  } catch {
    return null;
  }
}

/**
 * 点「开启 / 续订」:顶层必须同步进入(点之前不能 await,模板 id 已在 WeeklyOffer 里)。
 */
export function askWeekly(offer: WeeklyOffer, onGranted?: () => void): void {
  markAsked();
  const fn = (Taro as unknown as {
    requestSubscribeMessage?: (o: { tmplIds: string[] }) => Promise<SubResult>;
  }).requestSubscribeMessage;
  if (!fn) return;
  fn.call(Taro, { tmplIds: [offer.tmplId] })
    .then((res) => {
      if (res?.[offer.tmplId] !== 'accept') return;
      return weeklyPushApi.putWeeklyPush({ enabled: true })
        .then(() => weeklyPushApi.grantWeeklyPush(1))
        .then(() => { onGranted?.(); });
    })
    .catch(() => {
      /* 失败静默兜底，不打断主流程 */
    });
}
