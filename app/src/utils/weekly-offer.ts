/**
 * 周报订阅的「攒授权」—— 练完总结卡里那行「每周一发一份上周小结」。
 *
 * 周报页里本来有开关,但没人会专门去找它:全站订阅额度是 0。授权要攒在
 * **用户刚得到好处的那一刻**(练完看着成绩单),那一下答应的概率最高。
 *
 * 和 utils/reminder-grant.ts 是同一套规矩的两份实现(两个模板、两份额度):
 *   - requestSubscribeMessage 只能出现在**点击的同步链**里,点之前不能 await ——
 *     所以模板 id 在弹层出现时就先取好(loadWeeklyOffer),点「开启」那一刻才调;
 *   - 拒绝也算「问过了」:14 天内不再拿同一句劝人,订阅消息的口碑是这么攒住的。
 */
import Taro from '@tarojs/taro';
import { weeklyPushApi } from '@/services';

const ASK_KEY = 'bodyos.weekly.push.askAt';
const ASK_COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000;

/** 微信订阅消息的申请结果:每个模板 id 一个 'accept' | 'reject' | 'ban' */
type SubResult = Record<string, string>;

export interface WeeklyOffer {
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
 * 三个条件全满足才问:还没开过周报推送 / 后台配了模板 / 近 14 天没问过。
 * 任何失败都按「别问」处理 —— 劝人开推送的行,只在万无一失时出现。
 */
export async function loadWeeklyOffer(): Promise<WeeklyOffer | null> {
  try {
    const dto = await weeklyPushApi.getWeeklyPush();
    if (dto.enabled || !dto.tmplId || askedRecently()) return null;
    return { tmplId: dto.tmplId };
  } catch {
    return null;
  }
}

/**
 * 点「开启」:顶层必须同步进入(点之前不能 await,模板 id 已在 WeeklyOffer 里)。
 * 不抛异常:这是练完收尾路上的顺路动作,挡在「回到计划」前面就本末倒置了。
 */
export function askWeekly(offer: WeeklyOffer): void {
  markAsked();
  // 基础库太老没有这个接口 → 当作没问过成功,下次有机会再问
  const fn = (Taro as unknown as {
    requestSubscribeMessage?: (o: { tmplIds: string[] }) => Promise<SubResult>;
  }).requestSubscribeMessage;
  if (!fn) return;
  fn.call(Taro, { tmplIds: [offer.tmplId] })
    .then((res) => {
      if (res?.[offer.tmplId] !== 'accept') return;
      return weeklyPushApi.putWeeklyPush({ enabled: true })
        .then(() => weeklyPushApi.grantWeeklyPush(1));
    })
    .catch(() => {
      /* 授权拿到了但没存上(网络断了):开关没开成,额度也没记 ——
         下次进周报页还能再开,不在这里弹错误打断刚练完的人 */
    });
}
