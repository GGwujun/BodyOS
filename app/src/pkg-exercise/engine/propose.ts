/**
 * 「帮我排」——胶囊屏背后的排程引擎。
 *
 * 从 coach.ts 瘦身而来:教练的对话记录、方案存档、一句话改参数(refineProfile)
 * 全拆了 —— 那三样是把「排计划」包成聊天所带来的行李。留下的只有这条纯函数链:
 *
 *   四个回答(全有默认值) → generatePlan → 避开动作 → 一份带日程的 TrainingPlan
 *
 * 上次的回答存在本机(键 `bodyos.training.tune`),下次进来还是自己的数 ——
 * 计划本身也在本机(store.ts),同一套道理:没导入就什么都没发生,没有要同步的东西。
 *
 * **红线**:界面文案里不许出现「AI/智能/大模型/智谱」——用户看见的是四个问题和一份计划。
 */
import Taro from '@tarojs/taro';
import { START_NOTE, estMinutes, findExercise, generatePlan } from './generator';
import { WEEKDAY_ZH } from './schedule';
import type { EquipAccess, Goal, Level, TrainingPlan } from './types';
import { ACCESS_ZH, GOAL_ZH, LEVEL_ZH } from './types';

const KEY = 'bodyos.training.tune';
/** 一句话能带回多少条限制:再多就不该靠匹配,应该去动作库自己删 */
const LIMIT_MAX = 10;

/** 胶囊屏的四个问题(外加两个可不答的)——和生成器吃进去的参数一一对应 */
export interface TuneProfile {
  goal: Goal;
  level: Level;
  access: EquipAccess;
  daysPerWeek: number;
  sessionMin: number;
  /** 想排哪几天(0 = 周一 … 6 = 周日)。空 = 按天数铺开 */
  preferredDays: number[];
  /** 想避开的动作名(逗号/顿号隔开),比如「引体向上、硬拉」 */
  limitations: string;
}

/** 进来就能按下去的那套默认回答 —— 没有任何前置问题 */
export function defaultTune(): TuneProfile {
  return {
    goal: 'fatloss',
    level: 'beginner',
    access: 'body',
    daysPerWeek: 3,
    sessionMin: 45,
    preferredDays: [],
    limitations: ''
  };
}

/* ============================ 上次的回答 ============================ */

const GOALS: Goal[] = ['fatloss', 'muscle', 'endurance'];
const LEVELS: Level[] = ['beginner', 'intermediate'];
const ACCESSES: EquipAccess[] = ['body', 'dumbbell', 'home', 'gym'];

/** 存储里的回答先过一遍摸底:坏了退回默认,而不是把页面卡在半个对象上 */
function saneProfile(raw: unknown): TuneProfile | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as TuneProfile;
  if (!GOALS.includes(p.goal) || !LEVELS.includes(p.level) || !ACCESSES.includes(p.access)) return null;
  const days = Math.min(6, Math.max(2, Math.round(Number(p.daysPerWeek) || 3)));
  const min = Math.min(120, Math.max(15, Math.round(Number(p.sessionMin) || 45)));
  const preferred = Array.isArray(p.preferredDays)
    ? [...new Set(p.preferredDays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b)
    : [];
  return {
    goal: p.goal,
    level: p.level,
    access: p.access,
    daysPerWeek: days,
    sessionMin: min,
    preferredDays: preferred,
    limitations: typeof p.limitations === 'string' ? p.limitations.slice(0, 120) : ''
  };
}

export function loadTune(): TuneProfile {
  try {
    return saneProfile(Taro.getStorageSync(KEY)) ?? defaultTune();
  } catch {
    return defaultTune();
  }
}

export function saveTune(p: TuneProfile): void {
  try {
    Taro.setStorageSync(KEY, p);
  } catch {
    // 写不进去只影响下次进来要重答 —— 不该把正在调参的人卡住
  }
}

/* ============================ 排一版 ============================ */

/** 常见的每周铺法(2-6 练),没指定哪几天时用 */
const DEFAULT_WEEK: Record<number, number[]> = {
  2: [0, 3],
  3: [0, 2, 4],
  4: [0, 1, 3, 4],
  5: [0, 1, 2, 4, 5],
  6: [0, 1, 2, 3, 4, 5]
};

/**
 * 把几套训练日排进一周。
 * 点过的日子优先;不够的按默认铺法补,不把两套硬塞进同一天 ——
 * 合并训练是计划页的功能,初版应该先给出最清楚的一周。
 */
export function buildWeek(keys: string[], preferred: number[]): string[][] {
  const n = keys.length;
  let slots = [...new Set(preferred)].filter((d) => d >= 0 && d <= 6).sort((a, b) => a - b);
  if (slots.length > n) slots = slots.slice(0, n);
  if (slots.length < n) {
    for (const dow of DEFAULT_WEEK[n] ?? [0, 2, 4, 5, 6, 1, 3]) {
      if (slots.length >= n) break;
      if (!slots.includes(dow)) slots.push(dow);
    }
    slots.sort((a, b) => a - b);
  }
  const week = Array.from({ length: 7 }, () => [] as string[]);
  keys.forEach((key, i) => {
    if (slots[i] != null) week[slots[i]].push(key);
  });
  return week;
}

/** 「引体向上、硬拉,深蹲不能做」→ ['引体向上','硬拉','深蹲'] */
export function parseLimitations(text: string): string[] {
  return text
    .split(/[,，、;；\n/]+/)
    .map((s) => s
      .trim()
      // 「不要硬拉」和「硬拉不能做」是同一句话 —— 头尾的口癖都剥掉,剩下的才是动作名
      .replace(/^(不要|不能做|不想练|避开|别做)\s*/g, '')
      .replace(/\s*(不能做|做不了|不想练|别做|不要)$/g, ''))
    .filter((s) => s.length >= 2 && s.length <= 20)
    .slice(0, LIMIT_MAX);
}

const limitHits = (name: string, limits: string[]): boolean =>
  limits.some((x) => name.includes(x) || x.includes(name));

/**
 * 想避开的动作:优先在同槽备选里换一个,没有备选就从这一天拿掉。
 * 这不是医生,读不懂「膝盖不舒服」—— 所以界面上写的是**动作名**:
 * 能照着做的事就老实做,读不懂的不假装懂。
 */
function applyLimitations(plan: TrainingPlan, limits: string[]): TrainingPlan {
  if (!limits.length) return plan;
  const days = plan.days.map((d) => {
    const items = d.items.flatMap((it) => {
      if (!limitHits(it.nameZh, limits)) return [it];
      const alt = (it.alternates ?? [])
        .map((id) => findExercise(id))
        .find((ex) => ex && !limitHits(ex.nameZh, limits));
      // 备选沿用这一项的处方:组数/次数/休息是为这个槽位定的,不是动作自带的
      if (alt) return [{ ...it, exerciseId: alt.id, nameZh: alt.nameZh }];
      return [];
    });
    return { ...d, items, estMin: estMinutes(items) };
  }).filter((d) => d.items.length > 0); // 全被避开的日子不输出 —— 生成器本来就滤过,避开之后要再滤一次
  return { ...plan, days, daysPerWeek: days.length };
}

/**
 * 四个回答 → 一版计划。同回答永远同排法(variant 除外)——
 * 第 1 版和第 2 版只差用户改掉的那一项,不会每次都换一批动作让人没法比较。
 */
export function makeDraft(p: TuneProfile, variant = 0): TrainingPlan {
  const limits = parseLimitations(p.limitations);
  const plan = applyLimitations(generatePlan({
    goal: p.goal,
    level: p.level,
    access: p.access,
    daysPerWeek: p.daysPerWeek,
    sessionMin: p.sessionMin,
    variant
  }), limits);
  const keys = plan.days.map((d) => d.key);
  return {
    ...plan,
    // 随机尾巴:同一毫秒连排两版会撞 id(日志按 planId 挂)
    id: `gen-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: new Date().toISOString(),
    lastNote: `${START_NOTE}${limits.length ? ` 已避开:${limits.join('、')}。` : ''}`,
    schedule: { mode: 'week', week: buildWeek(keys, p.preferredDays), rotation: keys }
  };
}

/* ============================ 拍板屏用的两行字 ============================ */

/** 「减脂 · 每周 3 练(周一、周三、周五) · 单次约 45 分钟」 */
export function tuneSummary(p: TuneProfile, plan: TrainingPlan): string {
  const week = plan.schedule?.mode === 'week' ? plan.schedule.week : [];
  const days = week
    .map((ks, dow) => (ks.length ? WEEKDAY_ZH[dow] : ''))
    .filter(Boolean)
    .join('、');
  return `${GOAL_ZH[p.goal]} · 每周 ${plan.days.length} 练${days ? `(${days})` : ''} · 单次约 ${p.sessionMin} 分钟`;
}

/** 输入卡上那几行「我的回答」(拍板屏顶部回显用) */
export function tuneLines(p: TuneProfile): string[] {
  const limits = parseLimitations(p.limitations);
  const days = p.preferredDays.length ? `(${p.preferredDays.map((d) => WEEKDAY_ZH[d]).join('、')})` : '';
  return [
    `目标:${GOAL_ZH[p.goal]}`,
    `经验:${LEVEL_ZH[p.level]}`,
    `每周 ${p.daysPerWeek} 练${days} · 单次约 ${p.sessionMin} 分钟`,
    `器械:${ACCESS_ZH[p.access]}`,
    ...(limits.length ? [`避开:${limits.join('、')}`] : [])
  ];
}
