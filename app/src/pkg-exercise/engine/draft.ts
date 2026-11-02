/**
 * 页面之间传「一份还没拍板的计划」。
 *
 * 为什么不用 URL 参数:一份计划是几天 × 几项的 JSON,远超小程序页面参数的合理长度。
 * 为什么不进 store:它还没被拍板 —— 拍板(导入)才落库,落库才谈得上同步。
 * 所以它是**同一次导航流里的暂存**:模块单例,拍板或重新开始就清。
 *
 * 谁写谁清的约定:
 *   · 模版列表/胶囊屏 → 拍板屏:source = 'template' | 'tune'
 *   · 拍板屏「先拿去改」→ 搭建器:仍然 source = 'template'(搭建器认它当初始草稿)
 *   · 搭建器「保存并预览」→ 拍板屏:source = 'build'
 *   · 搭建器初始化时读到 template 草稿:吃掉并清空 —— 刷新进来不该还带着上次的种子
 */
import type { TrainingPlan } from './types';

export type DraftSource = 'template' | 'tune' | 'build';

export interface PlanDraft {
  plan: TrainingPlan;
  source: DraftSource;
  /** 模版来的:记下模版 id(回到模版列表、埋点归因都要用) */
  tplId?: string;
  /** 胶囊屏来的:当前第几版,「换个排法」要在此基础上 +1 */
  variant?: number;
}

let draft: PlanDraft | null = null;

export const setDraft = (d: PlanDraft | null): void => { draft = d; };
export const getDraft = (): PlanDraft | null => draft;
export const clearDraft = (): void => { draft = null; };
