import { useMemo, useRef, useState } from 'react';
import { View, Text, Input, Button, ScrollView, Image } from '@tarojs/components';
import { useDidShow } from '@tarojs/taro';
import Screen from '@/components/Screen';
import { navigate } from '@/utils/nav';
import { mediaUrl } from '@/services/training';
import { demoUrl } from '../engine/ex-media';
import { track } from '@/services/analytics';
import { toast } from '@/utils/ui';
import { getDraft, setDraft, clearDraft } from '../engine/draft';
import * as E from '../engine/editor';
import { buildWeek } from '../engine/propose';
import { START_NOTE, buildItem, estMinutes, findExercise } from '../engine/generator';
import { ACCESS_EQUIP } from '../engine/patterns';
import { EXERCISES, BODYPART_ZH, EQUIPMENT_ZH, type ExerciseEntry } from '../data/exercises';
import { customEntries } from '../engine/custom';
import { matchesQuery } from '../engine/search';
import { planLoads, GROUP_ZH } from '../engine/muscles';
import { GOAL_ZH, type EquipAccess, type Goal, type TrainingPlan } from '../engine/types';
import './index.scss';

/* ---------- 挑选器的两排筛子(键是动作库的原值,见 data/exercises) ---------- */
const BP_CHIPS: { v: string; label: string }[] = [
  { v: 'all', label: '全部' },
  ...Object.entries(BODYPART_ZH).filter(([k]) => k !== 'neck').map(([v, label]) => ({ v, label }))
];
const EQ_CHIPS: { v: string; label: string }[] = [
  { v: 'all', label: '全部' },
  { v: 'body weight', label: EQUIPMENT_ZH['body weight'] },
  { v: 'dumbbell', label: EQUIPMENT_ZH.dumbbell },
  { v: 'barbell', label: EQUIPMENT_ZH.barbell },
  { v: 'kettlebell', label: EQUIPMENT_ZH.kettlebell },
  { v: 'cable', label: EQUIPMENT_ZH.cable },
  { v: 'leverage machine', label: EQUIPMENT_ZH['leverage machine'] },
  { v: 'band', label: EQUIPMENT_ZH.band }
];
const GOALS: Goal[] = ['muscle', 'fatloss', 'endurance'];

const ACCESS_RANK: Record<EquipAccess, number> = { body: 0, dumbbell: 1, home: 2, gym: 3 };

/** 按加进来的动作反推器械条件 —— 换动作的池子按它走,宁可升档也别把杠铃课标成徒手 */
function accessOfItems(plan: TrainingPlan): EquipAccess {
  let best: EquipAccess = 'body';
  for (const it of plan.days.flatMap((d) => d.items)) {
    const eq = findExercise(it.exerciseId)?.equipment;
    if (!eq) continue;
    for (const a of Object.keys(ACCESS_EQUIP) as EquipAccess[]) {
      if (ACCESS_EQUIP[a].has(eq) && ACCESS_RANK[a] > ACCESS_RANK[best]) best = a;
    }
  }
  return best;
}

function blankPlan(): TrainingPlan {
  return {
    id: `bld-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: new Date().toISOString(),
    goal: 'muscle',
    level: 'beginner',
    access: 'body',
    daysPerWeek: 1,
    sessionMin: 45,
    days: [{ key: 'custom-1', title: '训练日 1', focus: '自由编排', estMin: 5, items: [] }],
    doneCount: 0,
    lastNote: START_NOTE
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** 动作缩略图 —— 挑动作是「看」的动作,一列纯名字认不出谁是谁(动作库同款做法) */
function Thumb({ id }: { id: string }) {
  const url = demoUrl(id);
  return url ? (
    <Image className="pb-thumb" src={mediaUrl(url)} mode="aspectFit" lazyLoad />
  ) : (
    <View className="pb-thumb pb-thumb--none"><Text className="pb-thumb-t">＋</Text></View>
  );
}

/** 迷你步进器(− 值 ＋) —— 行内改组次用,大号在计划编辑页 */
function Step({ text, onStep }: { text: string; onStep: (d: number) => void }) {
  return (
    <View className="pb-step">
      <Text className="pb-step-btn" onClick={() => onStep(-1)}>−</Text>
      <Text className="pb-step-val">{text}</Text>
      <Text className="pb-step-btn" onClick={() => onStep(1)}>＋</Text>
    </View>
  );
}

/**
 * 自己搭一套 —— 手动创建的唯一入口。
 *
 * 门槛只有一道:**挑动作**。别的(组数/次数/休息/名称/排程)全给默认 ——
 * 「手动创建」在老流程里是一面表单墙,这里反过来:进来就是训练日 1 的空列表,
 * 加第一个动作的那一刻,整套计划就已经成立了。
 * 唯一的例外是顶部那颗「练法」:增肌/减脂/耐力的组次配方不同,默认增肌,
 * 换一下只重算处方、不动你挑的动作。
 */
export default function PlanBuild() {
  const [plan, setPlan] = useState<TrainingPlan>(() => {
    // 模版「先拿去改」的种子:当场吃掉,刷新进来不该还带着上次的种子。
    // source='build' 是「去自建动作」前存的本页快照 —— 页面被回收时靠它接上。
    const d = getDraft();
    if (d && (d.source === 'template' || d.source === 'build')) {
      clearDraft();
      return { ...d.plan, id: `bld-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` };
    }
    return blankPlan();
  });
  const [cur, setCur] = useState(0);
  /** 自建动作也在这个池子里 —— 用户自己建的动作,加计划时找不到才是怪事 */
  const [mine, setMine] = useState(() => customEntries());
  const pool = useMemo(() => [...mine, ...EXERCISES], [mine]);

  // 从「自建动作」回来:刷新动作池(页面还活着时 state 不会自己变),顺手清掉快照
  useDidShow(() => {
    setMine(customEntries());
    if (getDraft()?.source === 'build') clearDraft();
  });
  const [pickerOpen, setPickerOpen] = useState(false);
  const [q, setQ] = useState('');
  const [bp, setBp] = useState('all');
  const [eq, setEq] = useState('all');
  /** 改名走自绘小弹层 —— showModal 的 editable 在部分基础库上静默失效 */
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  /** 三秒撤销条 —— 删动作/删日都走它,不弹确认框 */
  const [undoState, setUndoState] = useState<{ label: string; plan: TrainingPlan } | null>(null);
  const undoTimer = useRef<number>(0);

  const day = plan.days[Math.min(cur, plan.days.length - 1)];

  const undoable = (label: string, prev: TrainingPlan, next: TrainingPlan) => {
    setPlan(next);
    setUndoState({ label, plan: prev });
    if (undoTimer.current) clearTimeout(undoTimer.current);
    undoTimer.current = setTimeout(() => setUndoState(null), 3000) as unknown as number;
  };
  const undo = () => {
    if (!undoState) return;
    if (undoTimer.current) clearTimeout(undoTimer.current);
    setPlan(undoState.plan);
    setUndoState(null);
  };

  /**
   * 换练法:按新的目标把每一项的组次/休息重算一遍(动作、重量、你改过的名都不动)。
   * 只影响处方 —— 「减脂」把 8-12 次换成高次数短休息,正是这个开关存在的意义。
   */
  const setGoal = (g: Goal) => {
    if (g === plan.goal) return;
    const byId = new Map(pool.map((e) => [e.id, e]));
    const days = plan.days.map((d) => {
      const items = d.items.map((it) => {
        const ex = byId.get(it.exerciseId) ?? findExercise(it.exerciseId);
        if (!ex) return it;
        const base = buildItem(it.patternId, ex, g, plan.level);
        return {
          ...base,
          weightKg: it.weightKg ?? base.weightKg,
          progression: it.progression,
          alternates: it.alternates,
          superset: it.superset,
          note: it.note
        };
      });
      return { ...d, items, estMin: estMinutes(items) };
    });
    setPlan({ ...plan, goal: g, days });
    toast(`已按「${GOAL_ZH[g]}」重算组次`);
  };

  /* ---------- 行内步进:保区间宽度,别让 8-12 一步步变成 8-13 ---------- */
  const stepSets = (ii: number, d: number) => {
    const it = day.items[ii];
    setPlan(E.patchItem(plan, cur, ii, { sets: clamp(it.sets + d, 1, 10) }));
  };
  const stepReps = (ii: number, d: number) => {
    const it = day.items[ii];
    if (it.holdSec) {
      // 计时项:±15 秒,上限贴着进阶天花板(120 秒)—— 再长就该换个动作了
      const max = clamp(it.holdSec.max + d * 15, 15, 120);
      setPlan(E.patchItem(plan, cur, ii, { holdSec: { min: clamp(it.holdSec.min + d * 15, 10, max), max } }));
      return;
    }
    const w = it.repsMax - it.repsMin;
    const max = clamp(it.repsMax + d, 1, 50);
    setPlan(E.patchItem(plan, cur, ii, { repsMax: max, repsMin: clamp(max - w, 1, max) }));
  };
  const stepRest = (ii: number, d: number) => {
    const it = day.items[ii];
    setPlan(E.patchItem(plan, cur, ii, { restSec: clamp(it.restSec + d * 15, 15, 180) }));
  };

  const removeItem = (ii: number) => {
    undoable(`已删「${day.items[ii].nameZh}」`, plan, E.removeItem(plan, cur, ii));
  };
  const removeDay = () => {
    if (plan.days.length <= 1) return;
    undoable(`已删「${day.title}」`, plan, E.removeDay(plan, cur));
    setCur((c) => Math.max(0, Math.min(c, plan.days.length - 2)));
  };
  const addDay = () => {
    setPlan(E.addDay(plan));
    setCur(plan.days.length);
  };
  const openRename = () => {
    setRenameDraft(day.title);
    setRenameOpen(true);
  };
  const confirmRename = () => {
    const name = renameDraft.trim();
    if (name) setPlan(E.renameDay(plan, cur, name));
    setRenameOpen(false);
  };

  /* ---------- 动作挑选器(底部弹层) ---------- */
  const results = useMemo(() => {
    const list = pool
      .filter((e) => bp === 'all' || e.bodyPart === bp)
      .filter((e) => eq === 'all' || e.equipment === eq)
      .filter((e) => matchesQuery(e, q));
    return list.slice(0, 80);
  }, [pool, bp, eq, q]);
  const more = useMemo(() => {
    // 80 条往后就不铺了 —— 挑选器要的是「找到想要的」,不是「翻完整个库」
    let n = 0;
    for (const e of pool) {
      if ((bp === 'all' || e.bodyPart === bp) && (eq === 'all' || e.equipment === eq) && matchesQuery(e, q)) n++;
    }
    return n - results.length;
  }, [pool, bp, eq, q, results.length]);

  const addExercise = (ex: ExerciseEntry) => {
    if (E.dayHasExercise(plan, cur, ex.id)) return; // 同一天不重复加;别的天里有是正常安排(一周两练腿)
    setPlan(E.addExerciseToDay(plan, day.key, ex));
    track('training_build_add', 'other', { id: ex.id });
  };

  /** 库里没有的动作:存一份本页快照再去自建,回来接着加(页面被回收也能接上) */
  const goNewExercise = () => {
    setDraft({ plan, source: 'build' });
    navigate('/pkg-exercise/ex-new/index');
  };

  /* ---------- 全周摘要 ---------- */
  const totalItems = plan.days.reduce((a, d) => a + d.items.length, 0);
  const maxEst = plan.days.reduce((a, d) => Math.max(a, d.estMin), 0);
  const coverage = useMemo(() => planLoads(plan.days)
    .filter((g) => g.sets > 0)
    .sort((a, b) => b.sets - a.sets)
    .slice(0, 4)
    .map((g) => GROUP_ZH[g.group])
    .join(' · '), [plan]);

  const save = () => {
    // 空训练日不落库:拍板屏上不该出现「0 个动作 · 5 分钟」的一天
    const days = plan.days.filter((d) => d.items.length > 0);
    if (!days.length) { toast('先加一个动作'); return; }
    const keys = days.map((d) => d.key);
    const final: TrainingPlan = {
      ...plan,
      days,
      daysPerWeek: days.length,
      sessionMin: Math.max(20, maxEst),
      access: accessOfItems(plan),
      schedule: { mode: 'week', week: buildWeek(keys, []), rotation: keys }
    };
    setDraft({ plan: final, source: 'build' });
    track('training_build_submit', 'other', { days: final.days.length, items: totalItems });
    navigate('/pkg-exercise/plan-preview/index');
  };

  return (
    <Screen className="pbuild-page">
      <View className="pb-head">
        <Text className="fs-h1">自己搭一套</Text>
        <Text className="fs-small text-secondary">挑动作就行,组次和排哪天都有默认</Text>
      </View>

      {/* 练法:唯一的全局参数,默认增肌 —— 换一下重算组次,不动你挑的动作 */}
      <View className="pb-goalbar">
        <Text className="pb-goalbar-label">练法</Text>
        {GOALS.map((g) => (
          <Text key={g} className={`pb-goalchip${plan.goal === g ? ' active' : ''}`} onClick={() => setGoal(g)}>{GOAL_ZH[g]}</Text>
        ))}
      </View>

      {/* 训练日标签:横着滑,+ 日在末尾 */}
      <ScrollView className="pb-tabs" scrollX enhanced showScrollbar={false}>
        <View className="pb-tabs-inner">
          {plan.days.map((d, i) => (
            <Text
              key={d.key}
              className={`pb-tab${i === cur ? ' active' : ''}`}
              onClick={() => setCur(i)}
            >{d.title}</Text>
          ))}
          <Text className="pb-tab add" onClick={addDay}>＋ 日</Text>
        </View>
      </ScrollView>

      <View className="pb-daybar">
        <Text className="fs-mini text-secondary">
          {day.items.length ? `${day.items.length} 个动作 · 约 ${day.estMin} 分钟` : '还没加动作'}
        </Text>
        <View className="pb-daybar-ops">
          <Text className="pb-op" onClick={openRename}>改名</Text>
          {plan.days.length > 1 && <Text className="pb-op danger" onClick={removeDay}>删掉这一天</Text>}
        </View>
      </View>

      {day.items.length > 0 && (
        <View className="pb-items">
          {day.items.map((it, ii) => (
            <View key={it.exerciseId + ii} className="card pb-item">
              <View className="pb-item-top">
                <Thumb id={it.exerciseId} />
                <View className="pb-item-copy">
                  <Text className="pb-item-name">{it.nameZh}</Text>
                  {/* 组次在下面步进器里已经有了,这一行只补步进器说不出来的:
                      每侧多少、从多重起步 */}
                  {(it.sided || it.weightKg != null) && (
                    <Text className="pb-item-scheme">
                      {it.sided
                        ? (it.holdSec ? `每侧 ${it.holdSec.min}-${it.holdSec.max} 秒` : `每侧 ${it.repsMin}-${it.repsMax} 次`)
                        : `${it.weightKg} kg 起`}
                    </Text>
                  )}
                </View>
                <Text className="pb-item-del" onClick={() => removeItem(ii)}>×</Text>
              </View>
              <View className="pb-item-steps">
                <Step text={`${it.sets} 组`} onStep={(d) => stepSets(ii, d)} />
                <Step
                  text={it.holdSec ? `${it.holdSec.min}-${it.holdSec.max} 秒` : `${it.repsMin}-${it.repsMax} 次`}
                  onStep={(d) => stepReps(ii, d)}
                />
                <Step text={`${it.restSec} 秒休`} onStep={(d) => stepRest(ii, d)} />
              </View>
            </View>
          ))}
        </View>
      )}

      <View className="pb-add" onClick={() => setPickerOpen(true)}>
        <Text className="pb-add-t">＋ 加动作</Text>
        <Text className="fs-nano text-secondary">搜索 / 按部位 / 按器械,可以连着加</Text>
      </View>

      {/* 三秒撤销条:删除不弹确认,给反悔的窗口(浮在导航之上) */}
      {undoState && (
        <View className="pb-undo">
          <Text className="pb-undo-label">{undoState.label}</Text>
          <Text className="pb-undo-btn" onClick={undo}>撤销</Text>
        </View>
      )}

      {/* 全周摘要 + 出口 —— 放在流里,不和浮底导航抢位置;没动作时不占地方 */}
      {totalItems > 0 && (
        <View className="card pb-summary">
          <Text className="pb-summary-t">这一周</Text>
          <Text className="fs-small text-secondary">
            每周 {plan.days.filter((d) => d.items.length).length} 练 · {totalItems} 个动作 · 单次最长约 {maxEst} 分钟
          </Text>
          <Text className="fs-mini text-secondary">{coverage ? `练到:${coverage}` : '还没覆盖到主要肌群'}</Text>
          <Button className="btn btn--primary btn--block pb-save" onClick={save}>
            保存,看整周
          </Button>
        </View>
      )}

      {/* 动作挑选器:遮罩与底卡都 fixed,盖过浮底导航(固定层放页面类作用域外,见 library 先例) */}
      {pickerOpen && (
        <View className="pb-picker-mask" onClick={() => setPickerOpen(false)}>
          <ScrollView
            className="pb-picker"
            scrollY
            onClick={(e) => e.stopPropagation()}
          >
            <View className="pb-picker__inner">
              <View className="pb-grab" />
              <Text className="pb-picker-title">加进「{day.title}」</Text>
              <View className="pb-picker-search">
                <Input
                  className="pb-picker-input"
                  value={q}
                  placeholder="搜动作,比如:哑铃 卧推"
                  onInput={(e) => setQ(e.detail.value)}
                />
              </View>
              <ScrollView className="pb-chipscroll" scrollX enhanced showScrollbar={false}>
                <View className="pb-chiprow">
                  {BP_CHIPS.map((c) => (
                    <Text key={c.v} className={`pb-pchip${bp === c.v ? ' active' : ''}`} onClick={() => setBp(c.v)}>{c.label}</Text>
                  ))}
                </View>
              </ScrollView>
              <ScrollView className="pb-chipscroll" scrollX enhanced showScrollbar={false}>
                <View className="pb-chiprow">
                  {EQ_CHIPS.map((c) => (
                    <Text key={c.v} className={`pb-pchip${eq === c.v ? ' active' : ''}`} onClick={() => setEq(c.v)}>{c.label}</Text>
                  ))}
                </View>
              </ScrollView>

              {/* 库里没有的,就地自建 —— 先存快照,回来动作池里就能挑到 */}
              <View className="pb-new" onClick={goNewExercise}>
                <View className="pb-thumb pb-thumb--none"><Text className="pb-thumb-t">＋</Text></View>
                <View className="pb-new-copy">
                  <Text className="pb-new-t">自建一个动作</Text>
                  <Text className="fs-nano text-secondary">名字 + 部位就行,建完回来接着加</Text>
                </View>
                <Text className="pb-new-arrow">›</Text>
              </View>

              <View className="pb-picker-list">
                {results.map((ex) => {
                  const added = E.dayHasExercise(plan, cur, ex.id);
                  return (
                    <View key={ex.id} className={`pb-prow${added ? ' added' : ''}`} onClick={() => !added && addExercise(ex)}>
                      <Thumb id={ex.id} />
                      <View className="pb-prow-copy">
                        <Text className="pb-prow-name">{ex.nameZh}</Text>
                        <Text className="pb-prow-sub">{BODYPART_ZH[ex.bodyPart as keyof typeof BODYPART_ZH] ?? ex.bodyPart} · {EQUIPMENT_ZH[ex.equipment as keyof typeof EQUIPMENT_ZH] ?? ex.equipment}</Text>
                      </View>
                      <Text className="pb-prow-add">{added ? '已加' : '＋'}</Text>
                    </View>
                  );
                })}
                {results.length === 0 && (
                  <View className="pb-picker-none">
                    <Text className="fs-small text-secondary">没找到 —— 换个说法,或去掉一个筛选</Text>
                    <Text className="fs-nano text-secondary pb-picker-none2">
                      库里没有的动作,可以去动作库自建(「我的 → 动作库 → 新建」)
                    </Text>
                  </View>
                )}
                {more > 0 && <Text className="pb-picker-more">还有 {more} 条没列出 —— 再精确点搜</Text>}
              </View>
            </View>
          </ScrollView>
        </View>
      )}

      {/* 改名小弹层 */}
      {renameOpen && (
        <View className="pb-rename-mask" onClick={() => setRenameOpen(false)}>
          <View className="pb-rename" onClick={(e) => e.stopPropagation()}>
            <Text className="pb-rename-title">训练日起个名</Text>
            <View className="pb-rename-inputwrap">
              <Input
                className="pb-rename-input"
                value={renameDraft}
                maxlength={8}
                focus
                onInput={(e) => setRenameDraft(e.detail.value)}
                onConfirm={confirmRename}
              />
            </View>
            <View className="pb-rename-actions">
              <Text className="pb-rename-cancel" onClick={() => setRenameOpen(false)}>算了</Text>
              <Text className="pb-rename-ok" onClick={confirmRename}>就好</Text>
            </View>
          </View>
        </View>
      )}
    </Screen>
  );
}
