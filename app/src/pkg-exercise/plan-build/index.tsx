import { useMemo, useRef, useState } from 'react';
import { View, Text, Input, Button, ScrollView } from '@tarojs/components';
import Taro from '@tarojs/taro';
import Screen from '@/components/Screen';
import { navigate } from '@/utils/nav';
import { track } from '@/services/analytics';
import { getDraft, setDraft, clearDraft } from '../engine/draft';
import * as E from '../engine/editor';
import { buildWeek } from '../engine/propose';
import { START_NOTE, findExercise } from '../engine/generator';
import { ACCESS_EQUIP } from '../engine/patterns';
import { EXERCISES, BODYPART_ZH, EQUIPMENT_ZH, type ExerciseEntry } from '../data/exercises';
import { matchesQuery } from '../engine/search';
import { planLoads, GROUP_ZH } from '../engine/muscles';
import { schemeText } from '../engine/timed';
import type { EquipAccess, TrainingPlan } from '../engine/types';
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
 * 加第一个动作的那一刻,整套计划就已经成立了,剩下的都是锦上添花。
 * 没有落库:搭完进拍板屏,「就用这套」按下去才动真格。
 */
export default function PlanBuild() {
  const [plan, setPlan] = useState<TrainingPlan>(() => {
    // 模版「先拿去改」的种子:当场吃掉,刷新进来不该还带着上次的种子
    const d = getDraft();
    if (d?.source === 'template') {
      clearDraft();
      return { ...d.plan, id: `bld-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` };
    }
    return blankPlan();
  });
  const [cur, setCur] = useState(0);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [q, setQ] = useState('');
  const [bp, setBp] = useState('all');
  const [eq, setEq] = useState('all');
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
  const renameDay = async () => {
    // editable 微信真支持,只是 Taro 的类型没跟上 —— 骗一下类型(和 app.config 的 borderStyle 同一招)
    const res = await Taro.showModal({
      title: '训练日起个名',
      editable: true,
      placeholderText: day.title,
      confirmText: '就好',
      cancelText: '算了'
    } as unknown as Taro.showModal.Option);
    const name = (res as unknown as { content?: string }).content?.trim();
    if (res.confirm && name) setPlan(E.renameDay(plan, cur, name));
  };

  /* ---------- 动作挑选器(底部弹层) ---------- */
  const results = useMemo(() => {
    const list = EXERCISES
      .filter((e) => bp === 'all' || e.bodyPart === bp)
      .filter((e) => eq === 'all' || e.equipment === eq)
      .filter((e) => matchesQuery(e, q));
    return list.slice(0, 80);
  }, [bp, eq, q]);
  const more = useMemo(() => {
    // 80 条往后就不铺了 —— 挑选器要的是「找到想要的」,不是「翻完整个库」
    let n = 0;
    for (const e of EXERCISES) {
      if ((bp === 'all' || e.bodyPart === bp) && (eq === 'all' || e.equipment === eq) && matchesQuery(e, q)) n++;
    }
    return n - results.length;
  }, [bp, eq, q, results.length]);

  const addExercise = (ex: ExerciseEntry) => {
    if (E.dayHasExercise(plan, cur, ex.id)) return; // 同一天不重复加;别的天里有是正常安排(一周两练腿)
    setPlan(E.addExerciseToDay(plan, day.key, ex));
    track('training_build_add', 'other', { id: ex.id });
  };

  /* ---------- 底部实时摘要 ---------- */
  const totalItems = plan.days.reduce((a, d) => a + d.items.length, 0);
  const maxEst = plan.days.reduce((a, d) => Math.max(a, d.estMin), 0);
  const coverage = useMemo(() => planLoads(plan.days)
    .filter((g) => g.sets > 0)
    .sort((a, b) => b.sets - a.sets)
    .slice(0, 4)
    .map((g) => GROUP_ZH[g.group])
    .join(' · '), [plan]);

  const save = () => {
    if (totalItems === 0) return;
    const keys = plan.days.map((d) => d.key);
    const final: TrainingPlan = {
      ...plan,
      daysPerWeek: plan.days.length,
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
        <Text className="fs-small text-secondary">
          挑动作就行 —— 组次、休息、排哪天都有默认,搭完先看整周再定
        </Text>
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
          <Text className="pb-op" onClick={renameDay}>改名</Text>
          {plan.days.length > 1 && <Text className="pb-op danger" onClick={removeDay}>删掉这一天</Text>}
        </View>
      </View>

      {day.items.length === 0 ? (
        <View className="card pb-emptyday">
          <Text className="fs-small text-secondary">想练什么,点下面加 —— 搜索、按部位、按器械都行</Text>
        </View>
      ) : (
        <View className="pb-items">
          {day.items.map((it, ii) => (
            <View key={it.exerciseId + ii} className="card pb-item">
              <View className="pb-item-top">
                <View className="pb-item-copy">
                  <Text className="pb-item-name">{it.nameZh}</Text>
                  <Text className="pb-item-scheme">{schemeText(it)}</Text>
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
        <Text className="fs-nano text-secondary">搜索 / 按部位 / 按器械,可以连着加不加回</Text>
      </View>

      {/* 三秒撤销条:删除不弹确认,给反悔的窗口 */}
      {undoState && (
        <View className="pb-undo">
          <Text className="pb-undo-label">{undoState.label}</Text>
          <Text className="pb-undo-btn" onClick={undo}>撤销</Text>
        </View>
      )}

      {/* 底部实时摘要 + 出口 */}
      <View className="pb-bar">
        <View className="pb-bar-copy">
          <Text className="pb-bar-line1">
            每周 {plan.days.length} 练 · {totalItems} 个动作 · 单次最长约 {maxEst || '--'} 分钟
          </Text>
          <Text className="pb-bar-line2">{coverage ? `这一周练到:${coverage}` : '先加第一个动作'}</Text>
        </View>
        <Button className="btn btn--primary pb-bar-btn" disabled={totalItems === 0} onClick={save}>
          保存,看整周
        </Button>
      </View>

      {/* 动作挑选器:弹层根必须是 ScrollView(小程序里 CSS overflow-y 不滚) */}
      {pickerOpen && (
        <View className="mask pb-picker-mask" onClick={() => setPickerOpen(false)}>
          <ScrollView
            className="pb-picker"
            scrollY
            onClick={(e) => e.stopPropagation()}
          >
            <View className="pb-picker__inner">
              <View className="sheet-handle" />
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

              <View className="pb-picker-list">
                {results.map((ex) => {
                  const added = E.dayHasExercise(plan, cur, ex.id);
                  return (
                    <View key={ex.id} className={`pb-prow${added ? ' added' : ''}`} onClick={() => !added && addExercise(ex)}>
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
    </Screen>
  );
}
