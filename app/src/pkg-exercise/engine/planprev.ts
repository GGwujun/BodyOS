/**
 * 换计划前的「留底」—— 全站统一的撤回机制。
 *
 * 教练时代 prevPlan 挂在方案记录上:方案记录没了,撤回也就没了。现在换计划只有
 * 两条路(拍板屏「就用这套」/搭建器覆盖保存),留底也只有一个槽 —— **谁换谁写,
 * 撤回一次性**:点了撤回,槽就空了,不会出现「撤来撤去撤回三版之前」。
 *
 * 留底只存计划,不存日志 —— 日志是按 planId 挂的,计划回来了,历史就还在。
 */
import Taro from '@tarojs/taro';
import type { PlanDay, TrainingPlan } from './types';

const KEY = 'bodyos.training.planprev';
/** 留底保质期:超过 30 天不再提供撤回 —— 太旧的计划撤回去,多半已经和这两周的日志对不上 */
const EXPIRE_MS = 30 * 24 * 3600 * 1000;

/** 存储摸底:逐项摸 UI 会直接取用的字段,坏了整份不要(撤回成半份计划比不能撤回更糟) */
function sanePlan(raw: unknown): TrainingPlan | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as TrainingPlan;
  if (typeof p.id !== 'string' || !Array.isArray(p.days)) return null;
  const days = p.days.filter((d): d is PlanDay =>
    !!d && typeof d.key === 'string' && typeof d.title === 'string' && Array.isArray(d.items) && d.items.length > 0);
  if (!days.length) return null;
  for (const d of days) {
    for (const it of d.items) {
      if (!it || typeof it.exerciseId !== 'string' || typeof it.nameZh !== 'string') return null;
    }
  }
  return { ...p, days };
}

function readPrev(): TrainingPlan | null {
  let raw: unknown;
  try {
    raw = Taro.getStorageSync(KEY);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as { plan?: unknown; savedAt?: unknown };
  const plan = sanePlan(rec.plan);
  const savedAt = typeof rec.savedAt === 'string' ? Date.parse(rec.savedAt) : NaN;
  if (!plan || !Number.isFinite(savedAt)) return null;
  if (Date.now() - savedAt > EXPIRE_MS) return null; // 过期视同没有(不在这里删,写下一个覆盖)
  return plan;
}

/** 换计划前调用。写不进去只影响不能撤回 —— 不该把换计划这个动作卡住 */
export function savePrev(plan: TrainingPlan): void {
  try {
    Taro.setStorageSync(KEY, { plan, savedAt: new Date().toISOString() });
  } catch {
    // 静默:撤回是兜底,不是主流程
  }
}

/** 看一眼留底(决定要不要显示「撤回」入口)。只读不取走 */
export function peekPrev(): TrainingPlan | null {
  return readPrev();
}

/** 取走留底:撤回用。取走即清空 —— 撤回是一次性的 */
export function takePrev(): TrainingPlan | null {
  const plan = readPrev();
  if (plan) {
    try {
      Taro.removeStorageSync(KEY);
    } catch {
      // 删不掉顶多下次还能再撤回一次同一份 —— 无害
    }
  }
  return plan;
}
