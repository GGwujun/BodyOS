import { useEffect, useRef, useState } from 'react';
import { View, Text, Button, Image, ScrollView } from '@tarojs/components';
import Taro, { useDidShow } from '@tarojs/taro';
import Screen from '@/components/Screen';
import { THEME } from '@/constants/theme';
import planIcon from '@/assets/icons/plan.png';
import { track } from '@/services/analytics';
import { loadPlan, loadProgress, loadLogs, loadNotes, savePlan, type ExerciseNotes } from '../engine/store';
import { peekPrev, takePrev, savePrev } from '../engine/planprev';
import { backfillWorkoutEnergy } from '../engine/workout-energy';
import { ACCESS_ZH, type EquipAccess, type Goal, type PlanDay, type PlannedExercise, type ProgressState, type TrainingPlan, type WorkoutLog } from '../engine/types';
import { SETTYPE_ZH } from '../engine/settype';
import { schemeText } from '../engine/timed';
import { applyCycle, advanceCycle, cycleSummary, cycleWeeks, CYCLE_ZH } from '../engine/cycle';
import { loadText } from '../engine/load';
import { loadMaxes, pctOfWeight, tmOf, type MaxMap } from '../engine/max';
import { loadKit, loadHint, missingKitOf, type Kit } from '../engine/kit';
import { findExercise } from '../engine/generator';
import { TEMPLATES, templateToPlan, type PlanTemplate } from '../engine/templates';
import {
  assignOf, clearDayAssign, loadDayAssigns, resolveDayKey, setDayAssign, type DayAssigns
} from '../engine/dayassign';
import {
  WEEKDAY_ONE, WEEKDAY_ZH, dayForKeys, dayOfKey, moveInRotation, removeFromRotation,
  restartRotation, rotationState, scheduleDayKeys, scheduleOf, setRotation, setScheduleMode,
  setWeekday, splitDayKey, weekdaysOf, weekdayOf, weekPlan
} from '../engine/schedule';
import * as E from '../engine/editor';
import {
  clearDayNote, excusedRunLen, isExcused, loadDayNotes, noteOf, noteText, type DayNotes
} from '../engine/daynote';
import { editDayNoteText, recordDayOff } from '../engine/daynote-sheet';
import { saveTrainingDigest } from '@/utils/training-digest';
import { todayDigest } from '../engine/digest';
import { saveTrainingProgress } from '@/utils/training-progress';
import { progressOf } from '../engine/progress';
import { autoSync } from '../engine/sync';
import { addDays, mondayOf, todayStr } from '@/utils/date';
import { toast } from '@/utils/ui';
import { navigate } from '@/utils/nav';
import './index.scss';

const GOAL_SHORT: Record<Goal, string> = { fatloss: '减脂', muscle: '增肌', endurance: '耐力' };
const TPL_TYPE_ZH: Record<PlanTemplate['type'], string> = { strength: '力量', cardio: '有氧', mix: '混合' };
const TPL_FILTERS: { v: 'all' | EquipAccess; label: string }[] = [
  { v: 'all', label: '全部' },
  { v: 'body', label: '徒手居家' },
  { v: 'dumbbell', label: '一对哑铃' },
  { v: 'home', label: '居家器械' },
  { v: 'gym', label: '健身房' }
];

const TAB_KEY = 'bodyos.training.planTab';
type Tab = 'schedule' | 'routines' | 'templates';
const readTab = (): Tab => {
  try {
    const v = Taro.getStorageSync(TAB_KEY);
    if (v === 'routines' || v === 'templates') return v;
    return 'schedule';
  } catch {
    return 'schedule';
  }
};

function shortDayLabel(title: string): string {
  const clean = title.replace(/训练|日|计划/g, '').trim();
  const src = clean || title.trim();
  return src.length > 3 ? src.slice(0, 3) : src;
}

function liveTarget(item: PlannedExercise, prog: ProgressState) {
  const p = prog[item.exerciseId];
  return {
    weightKg: p ? p.weightKg : item.weightKg,
    repsMin: p ? p.repsMin : item.repsMin,
    repsMax: p ? p.repsMax : item.repsMax,
    holdSec: p?.holdSec ?? item.holdSec,
    streak: p ? p.successStreak : 0,
    suggestion: p?.suggestion ?? null
  };
}

/**
 * 训练计划总览 (v1.5.1 重构版)
 * - 聚焦「当前排期 · 训练日 · 官方模板」三大核心任务，彻底移除与运动首页重复的大卡/历史/9宫格
 * - 本周 7 日高亮今天 + 直接「开练 ›」，下周 7 格紧凑色块预览
 * - 官方模板增加场景筛选胶囊、色条视觉区分与分日动作高亮预览
 */
export default function PlanView() {
  const [plan, setPlan] = useState<TrainingPlan | null>(null);
  const [prog, setProg] = useState<ProgressState>({});
  const [logs, setLogs] = useState<WorkoutLog[]>([]);
  const [notes, setNotes] = useState<ExerciseNotes>({});
  const [maxes, setMaxes] = useState<MaxMap>({});
  const [kit, setKit] = useState<Kit>({});
  const [dayNotes, setDayNotes] = useState<DayNotes>({});
  const [assigns, setAssigns] = useState<DayAssigns>({});
  const offAsked = useRef(false);
  const [dayOpen, setDayOpen] = useState<Record<string, boolean>>({});
  const [tab, setTabState] = useState<Tab>(readTab);
  const [tplFilter, setTplFilter] = useState<'all' | EquipAccess>('all');
  const [editLoop, setEditLoop] = useState(false);
  const [assignSheet, setAssignSheet] = useState<{ dow: number; keys: string[] } | null>(null);
  const [addLoop, setAddLoop] = useState(false);
  const [editDays, setEditDays] = useState(false);
  const [tplPreviewId, setTplPreviewId] = useState<string | null>(TEMPLATES[0]?.id ?? null);
  const [canUndo, setCanUndo] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const restoreTried = useRef(false);
  const loaded = useRef(false);
  const params = Taro.getCurrentInstance().router?.params ?? {};
  const today = todayStr();

  const setTab = (v: Tab) => {
    setTabState(v);
    try { Taro.setStorageSync(TAB_KEY, v); } catch { /* ignore */ }
  };

  const markOff = async (base: DayNotes = dayNotes) => {
    if (isExcused(base, today)) {
      toast('今天已经记过请假了', 'none');
      return;
    }
    const next = await recordDayOff(base, today, today);
    if (next === base) return;
    setDayNotes(next);
    void autoSync().catch(() => undefined);
    track('training_day_off', 'other');
    toast('记下了，这几天不催你', 'none');
  };

  const undoSwap = () => {
    const prev = takePrev();
    if (!prev) { setCanUndo(false); return; }
    savePlan(prev);
    setPlan(prev);
    setCanUndo(false);
    track('training_plan_undo', 'other');
    toast('已换回上一套', 'none');
  };

  const applyLocal = () => {
    const nextPlan = loadPlan();
    const nextLogs = loadLogs();
    const nextNotes = loadNotes();
    const nextDayNotes = loadDayNotes();
    const nextAssigns = loadDayAssigns();
    setPlan(nextPlan);
    setProg(loadProgress());
    setLogs(nextLogs);
    setNotes(nextNotes);
    setMaxes(loadMaxes());
    setKit(loadKit());
    setDayNotes(nextDayNotes);
    setAssigns(nextAssigns);
    setCanUndo(!!peekPrev());
    return { nextPlan, nextLogs, nextDayNotes, nextAssigns };
  };

  useDidShow(() => {
    const state = applyLocal();
    loaded.current = true;
    void backfillWorkoutEnergy(state.nextLogs);
    if (params.off === '1' && !offAsked.current) {
      offAsked.current = true;
      void markOff(state.nextDayNotes);
    }
    saveTrainingDigest(todayDigest(state.nextPlan, state.nextLogs, state.nextDayNotes, state.nextAssigns, today));
    saveTrainingProgress(progressOf(state.nextLogs));
    track('training_plan_view', 'other');
    if (!state.nextPlan && !restoreTried.current) {
      restoreTried.current = true;
      setRestoring(true);
      void autoSync().then(() => {
        const pulled = applyLocal();
        void backfillWorkoutEnergy(pulled.nextLogs);
        if (!pulled.nextPlan) return;
        saveTrainingDigest(todayDigest(pulled.nextPlan, pulled.nextLogs, pulled.nextDayNotes, pulled.nextAssigns, today));
        saveTrainingProgress(progressOf(pulled.nextLogs));
      }).catch(() => undefined).finally(() => setRestoring(false));
    }
  });

  useEffect(() => {
    if (!loaded.current) return;
    saveTrainingDigest(todayDigest(plan, logs, dayNotes, assigns, todayStr()));
  }, [plan, logs, dayNotes, assigns]);

  if (!plan) {
    if (restoring) {
      return (
        <Screen className="pview-page">
          <View className="card pv-empty">
            <Text className="fs-h1">正在找回训练计划…</Text>
            <Text className="fs-mini text-secondary">换过手机或清过缓存的话，计划与日志会从云端同步回来。</Text>
          </View>
        </Screen>
      );
    }
    return (
      <Screen className="pview-page">
        <View className="card pv-empty">
          <Image className="pv-empty-icon" src={planIcon} mode="aspectFit" />
          <Text className="fs-h1">还没有训练计划</Text>
          <Text className="fs-mini text-secondary">选一套官方模板，或按自己的器械与频率生成。</Text>
          <View className="pv-empty-btns">
            <Button
              className="btn btn--primary pv-empty-cta"
              onClick={() => navigate('/pkg-exercise/plan-build/index?mode=tpl')}
            >
              挑套模板
            </Button>
            <Button
              className="btn btn--secondary pv-empty-cta"
              onClick={() => navigate('/pkg-exercise/plan-build/index?mode=tune')}
            >
              按条件定制
            </Button>
          </View>
        </View>
      </Screen>
    );
  }

  const sched = scheduleOf(plan);
  const rot = rotationState(plan, logs, today);
  const missingKit = missingKitOf(
    kit,
    plan.days.flatMap((d) => d.items.map((it) => findExercise(it.exerciseId)))
  );
  const resolved = resolveDayKey(plan, logs, assigns, today);
  const todayKeys = splitDayKey(resolved);
  const todayDay = dayOfKey(plan, resolved);
  const assignedToday = assignOf(plan, assigns, today);
  const todayLog = logs.find((l) => l.date === today) ?? null;
  const todayDow = weekdayOf(today);

  const mutate = (fn: (p: TrainingPlan) => TrainingPlan): TrainingPlan => {
    const next = fn(plan);
    if (next === plan) return plan;
    setPlan(next);
    savePlan(next);
    return next;
  };

  const start = (keys: string[]) => {
    const clean = keys.filter(Boolean);
    if (!clean.length) return;
    if (sched.mode === 'rotation' && clean.length === 1 && clean[0] !== rot.nextKey) {
      const next = setDayAssign(assigns, today, clean[0], plan, today);
      if (next !== assigns) setAssigns(next);
    }
    navigate(`/pkg-exercise/workout/index?keys=${clean.map(encodeURIComponent).join(',')}`);
  };

  const backToRotation = () => {
    const next = clearDayAssign(assigns, today);
    if (next === assigns) return;
    setAssigns(next);
    toast('已改回日程建议的训练日', 'none');
  };

  const todayNote = noteOf(dayNotes, today);
  const offDays = todayNote ? excusedRunLen(dayNotes, today) : 0;

  const cancelOff = async () => {
    const { confirm } = await Taro.showModal({
      title: '销假?',
      content: '销假后将照常提醒你今日训练。',
      confirmText: '销假'
    });
    if (!confirm) return;
    setDayNotes(clearDayNote(dayNotes, today));
    void autoSync().catch(() => undefined);
  };

  const view = applyCycle(plan, maxes);
  const weeks = view.cycle ? cycleWeeks(view.cycle.style) : [];
  const weekTip = view.cycle ? weeks[view.cycle.week - 1]?.tip : '';

  const nextWeek = async () => {
    if (!view.cycle) return;
    const { confirm } = await Taro.showModal({
      title: '进入下一周?',
      content: view.cycle.week >= weeks.length
        ? '这一轮走完后，主项力量基准将上调一档，下周从第 1 周重新开始。'
        : `下周：${weeks[view.cycle.week]?.label ?? ''}。`,
      confirmText: '进入'
    });
    if (!confirm) return;
    const next = advanceCycle(plan, maxes);
    savePlan(next);
    setPlan(next);
    setMaxes(loadMaxes());
    Taro.showToast({
      title: next.cycle?.week === 1 ? '一轮走完，基准已上调' : `进入${cycleSummary(next) ?? ''}`,
      icon: 'none'
    });
  };

  const openAssign = (dow: number) => setAssignSheet({ dow, keys: sched.week[dow].slice() });
  const toggleAssignKey = (key: string) => setAssignSheet((s) => {
    if (!s) return s;
    return {
      ...s,
      keys: s.keys.includes(key) ? s.keys.filter((k) => k !== key) : [...s.keys, key]
    };
  });
  const saveAssign = (keys: string[]) => {
    const sheet = assignSheet;
    if (!sheet) return;
    mutate((p) => setWeekday(p, sheet.dow, keys));
    setAssignSheet(null);
    toast(keys.length ? `周${WEEKDAY_ONE[sheet.dow]}已排好` : `周${WEEKDAY_ONE[sheet.dow]}已设为休息日`, 'none');
  };

  const addToLoop = (key: string) => {
    if (rot.seq.includes(key)) return;
    mutate((p) => setRotation(p, [...rot.seq, key]));
    setAddLoop(false);
    const d = plan.days.find((x) => x.key === key);
    toast(`「${d?.title ?? '训练日'}」已加入轮转`, 'none');
  };

  const addDayToSchedule = () => {
    navigate('/pkg-exercise/plan-build/index?mode=routine');
  };

  const duplicateDayAt = (di: number) => {
    const before = new Set(plan.days.map((d) => d.key));
    const next = mutate((p) => E.duplicateDay(p, di));
    const created = next.days.find((d) => !before.has(d.key));
    if (created) toast(`已复制「${created.title}」`, 'none');
  };

  const deleteDayAt = async (di: number) => {
    const d = plan.days[di];
    if (!d || plan.days.length <= 1) {
      toast('至少保留一个训练日', 'none');
      return;
    }
    const { confirm } = await Taro.showModal({
      title: `删除「${d.title}」?`,
      content: '这一天的动作和组次会一起删掉；历史训练记录仍会保留。',
      confirmText: '删除',
      confirmColor: THEME.danger
    });
    if (!confirm) return;
    mutate((p) => {
      const removed = E.removeDay(p, di);
      const clean = scheduleOf(removed).rotation;
      return setRotation(removed, clean);
    });
    toast(`「${d.title}」已删除`, 'none');
  };

  const loopDays = rot.seq
    .map((k) => plan.days.find((d) => d.key === k))
    .filter((d): d is PlanDay => !!d);
  const notInLoop = plan.days.filter((d) => !rot.seq.includes(d.key));
  const extras = weekPlan(plan)
    .map((w) => ({ ...w, keys: w.keys.filter((k) => !rot.seq.includes(k)) }))
    .filter((w) => w.keys.length > 0);

  const nextMon = addDays(mondayOf(today), 7);
  const filteredTemplates = tplFilter === 'all'
    ? TEMPLATES
    : TEMPLATES.filter((t) => t.access === tplFilter);

  const runBatchFill = () => {
    void Taro.showActionSheet({
      itemList: ['练 1 休 1 铺满本周', '周一 / 三 / 五 隔天练', '清空本周排期']
    }).then((res) => {
      const keys = plan.days.map((d) => d.key);
      mutate((p) => {
        let next = p;
        if (res.tapIndex === 0) {
          [0, 2, 4, 6].forEach((dow, idx) => {
            next = setWeekday(next, dow, [keys[idx % keys.length]]);
          });
          [1, 3, 5].forEach((dow) => { next = setWeekday(next, dow, []); });
        } else if (res.tapIndex === 1) {
          [0, 2, 4].forEach((dow, idx) => {
            next = setWeekday(next, dow, [keys[idx % keys.length]]);
          });
          [1, 3, 5, 6].forEach((dow) => { next = setWeekday(next, dow, []); });
        } else {
          [0, 1, 2, 3, 4, 5, 6].forEach((dow) => { next = setWeekday(next, dow, []); });
        }
        return next;
      });
      track('plan_batch_fill', 'other', { mode: res.tapIndex });
      toast('本周排期已更新', 'none');
    }).catch(() => undefined);
  };

  return (
    <Screen className="pview-page">
      {/* 1. 极简页头：计划摘要 + 轻量胶囊操作 */}
      <View className="pv-hdr">
        <View className="pv-hdr-copy">
          <Text className="pv-hdr-title">
            {`${ACCESS_ZH[plan.access]} · ${GOAL_SHORT[plan.goal]}计划`}
          </Text>
          <Text className="pv-hdr-sub">
            {`${GOAL_SHORT[plan.goal]} · ${ACCESS_ZH[plan.access]} · ${
              sched.mode === 'rotation'
                ? (rot.seq.length ? `轮转 ${rot.seq.length} 套` : '未排日程')
                : `每周 ${plan.daysPerWeek} 练`
            }`}
          </Text>
        </View>
        <View className="pv-hdr-ops">
          {tab === 'templates' ? (
            <Text
              className="pv-pill is-primary"
              onClick={() => navigate('/pkg-exercise/plan-build/index?mode=tune')}
            >
              按条件定制
            </Text>
          ) : (
            <>
              <Text
                className="pv-pill"
                onClick={() => navigate('/pkg-exercise/plan-share/index')}
              >
                分享
              </Text>
              <Text
                className="pv-pill is-primary"
                onClick={() => navigate('/pkg-exercise/plan-build/index?mode=swap')}
              >
                换计划
              </Text>
            </>
          )}
        </View>
      </View>

      {/* 2. 胶囊 3 段 Tab（当前排期 | 训练日 | 官方模板） */}
      <View className="pv-seg-tabs">
        <Text
          className={`pv-seg-tab${tab === 'schedule' ? ' is-on' : ''}`}
          onClick={() => setTab('schedule')}
        >
          当前排期
        </Text>
        <Text
          className={`pv-seg-tab${tab === 'routines' ? ' is-on' : ''}`}
          onClick={() => setTab('routines')}
        >
          训练日 ({plan.days.length})
        </Text>
        <Text
          className={`pv-seg-tab${tab === 'templates' ? ' is-on' : ''}`}
          onClick={() => setTab('templates')}
        >
          官方模板
        </Text>
      </View>

      {/* 缺器材提示（有才展示） */}
      {missingKit.length > 0 && tab !== 'templates' && (
        <View className="card pv-notice" onClick={() => navigate('/pkg-exercise/kit/index')}>
          <View className="pv-notice-copy">
            <Text className="pv-notice-title">缺少器材：{missingKit.join('、')}</Text>
            <Text className="pv-notice-sub">计划里有部分动作需要以上器材</Text>
          </View>
          <Text className="pv-notice-go">更新清单 ›</Text>
        </View>
      )}

      {tab === 'schedule' ? (
        <>
          {/* 今日请假条（仅请假当天显示） */}
          {todayNote && (
            <View className="card pv-off">
              <View className="pv-off-top">
                <View className="pv-off-copy">
                  <Text className="pv-off-title">
                    今天{noteText(todayNote)}{offDays > 1 ? ` · 连续 ${offDays} 天` : ''}
                  </Text>
                  <Text className="pv-off-sub">今日不计欠账，也不发提醒</Text>
                </View>
                <View className="pv-off-ops">
                  <Text
                    className="pv-off-op"
                    onClick={() => void editDayNoteText(dayNotes, today, todayNote, today).then(setDayNotes)}
                  >
                    {todayNote.text ? '改说明' : '补一句'}
                  </Text>
                  <Text className="pv-off-op is-danger" onClick={cancelOff}>销假</Text>
                </View>
              </View>
            </View>
          )}

          {/* 改练提示条（仅临时改练时显示） */}
          {!todayNote && assignedToday && !todayLog && todayDay && (
            <View className="card pv-notice">
              <View className="pv-notice-copy">
                <Text className="pv-notice-title">今天临时改练：{todayDay.title}</Text>
                <Text className="pv-notice-sub">不影响后续排期节奏</Text>
              </View>
              <Text className="pv-notice-go" onClick={backToRotation}>改回原排期</Text>
            </View>
          )}

          {/* 本周排期头栏 */}
          <View className="pv-sec-row">
            <Text className="pv-sec-t">{sched.mode === 'week' ? '本周排期' : '轮转顺序'}</Text>
            <View className="pv-sec-ops">
              {sched.mode === 'week' && plan.days.length > 0 && (
                <Text className="pv-text-act" onClick={runBatchFill}>一键排期</Text>
              )}
              <View className="pv-mini-seg">
                <Text
                  className={`pv-mini-seg__i${sched.mode === 'week' ? ' is-on' : ''}`}
                  onClick={() => mutate((p) => setScheduleMode(p, 'week'))}
                >
                  固定周
                </Text>
                <Text
                  className={`pv-mini-seg__i${sched.mode === 'rotation' ? ' is-on' : ''}`}
                  onClick={() => mutate((p) => setScheduleMode(p, 'rotation'))}
                >
                  轮转
                </Text>
              </View>
            </View>
          </View>

          {sched.mode === 'week' ? (
            <View className="card pv-week-list">
              {weekPlan(plan).map((w) => {
                const isToday = w.dow === todayDow;
                const isCardio = w.day?.kind === 'cardio';
                const isRest = !w.day;
                const showTodayStart = isToday && !!w.day && !todayLog && !todayNote;
                return (
                  <View
                    key={w.dow}
                    className={`pv-w-row${isToday ? ' is-today' : ''}${isCardio ? ' is-cardio' : ''}${isRest ? ' is-rest' : ''}`}
                    onClick={() => openAssign(w.dow)}
                  >
                    <View className="pv-w-badge">
                      <Text className="pv-w-badge__d">{WEEKDAY_ONE[w.dow]}</Text>
                      {isToday && <Text className="pv-w-badge__tag">今天</Text>}
                    </View>
                    <View className="pv-w-main">
                      <Text className="pv-w-title">{w.day ? w.day.title : '休息日'}</Text>
                      {w.day && (
                        <Text className="pv-w-sub">
                          {isCardio
                            ? `有氧 · 目标 ${w.day.cardio?.targetMin ?? w.day.estMin} 分钟`
                            : `${w.day.items.length} 动作 · 约 ${w.day.estMin} 分钟${w.keys.length > 1 ? ` · ${w.keys.length} 套` : ''}`}
                        </Text>
                      )}
                    </View>
                    {showTodayStart ? (
                      <Text
                        className="pv-w-go"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          start(w.keys);
                        }}
                      >
                        开练 ›
                      </Text>
                    ) : isToday && todayLog ? (
                      <Text className="pv-w-done">已练 ✓</Text>
                    ) : (
                      <Text className="pv-w-chev">{w.day ? '›' : '＋'}</Text>
                    )}
                  </View>
                );
              })}
            </View>
          ) : (
            <>
              <View className="card pv-loop">
                {loopDays.length ? loopDays.map((d, i) => {
                  const key = d.key;
                  const done = rot.done.has(key);
                  const isNext = key === rot.nextKey && !rot.complete;
                  const at = rot.seq.indexOf(key);
                  return (
                    <View className={`pv-loop-row${done ? ' is-done' : ''}${isNext ? ' is-next' : ''}`} key={key}>
                      {editLoop && (
                        <Text className="pv-loop-minus" onClick={() => mutate((p) => removeFromRotation(p, key))}>
                          −
                        </Text>
                      )}
                      <View className={`pv-loop-n${isNext ? ' is-next' : ''}${done ? ' is-done' : ''}`}>
                        <Text className="pv-loop-n__t">{done ? '✓' : i + 1}</Text>
                      </View>
                      <View className="pv-w-main">
                        <Text className="pv-w-title">{d.title}</Text>
                        <Text className="pv-w-sub">
                          {done ? '本轮已练 · ' : isNext ? '下一套 · ' : ''}
                          {d.items.length ? `${d.items.length} 动作 · 约 ${d.estMin} 分钟` : '还没有动作'}
                        </Text>
                      </View>
                      {editLoop ? (
                        <View className="pv-loop-move">
                          <Text
                            className={`pv-iconbtn${at <= 0 ? ' is-off' : ''}`}
                            onClick={() => { if (at > 0) mutate((p) => moveInRotation(p, key, -1)); }}
                          >
                            ↑
                          </Text>
                          <Text
                            className={`pv-iconbtn${at < 0 || at >= rot.seq.length - 1 ? ' is-off' : ''}`}
                            onClick={() => { if (at < rot.seq.length - 1) mutate((p) => moveInRotation(p, key, 1)); }}
                          >
                            ↓
                          </Text>
                        </View>
                      ) : (
                        <Text className="pv-w-go" onClick={() => start([key])}>开练 ›</Text>
                      )}
                    </View>
                  );
                }) : (
                  <View className="pv-loop-empty">
                    <Text className="pv-w-sub">还没有轮转顺序</Text>
                    <Text className="pv-text-act" onClick={() => setAddLoop(true)}>添加训练日 ›</Text>
                  </View>
                )}

                {rot.seq.length > 0 && (
                  <View className="pv-loop-foot">
                    <Text className="pv-w-sub">
                      {rot.complete
                        ? `本轮已完成 · 下一轮从「${loopDays.find((d) => d.key === rot.nextKey)?.title ?? ''}」开始`
                        : `本轮进度 ${rot.doneCount}/${rot.seq.length}`}
                    </Text>
                    <View className="pv-loop-acts">
                      <Text className="pv-text-act" onClick={() => setEditLoop((v) => !v)}>
                        {editLoop ? '完成' : '调顺序'}
                      </Text>
                      {notInLoop.length > 0 && (
                        <Text className="pv-text-act" onClick={() => setAddLoop(true)}>＋ 添加</Text>
                      )}
                      {rot.doneCount > 0 && !editLoop && (
                        <Text
                          className="pv-text-act is-muted"
                          onClick={() => {
                            mutate((p) => restartRotation(p, today));
                            toast('本轮已重开', 'none');
                          }}
                        >
                          重开
                        </Text>
                      )}
                    </View>
                  </View>
                )}
              </View>

              {extras.length > 0 && (
                <View className="card pv-week-list">
                  <View className="pv-extra-head">
                    <Text className="pv-sec-t">固定加练</Text>
                    <Text className="pv-w-sub">叠加在轮转之后</Text>
                  </View>
                  {extras.map((w) => (
                    <View className="pv-w-row" key={w.dow} onClick={() => openAssign(w.dow)}>
                      <View className="pv-w-badge"><Text className="pv-w-badge__d">{WEEKDAY_ONE[w.dow]}</Text></View>
                      <View className="pv-w-main">
                        <Text className="pv-w-title">{w.day?.title ?? ''}</Text>
                      </View>
                      <Text className="pv-w-chev">›</Text>
                    </View>
                  ))}
                </View>
              )}
            </>
          )}

          {/* 下周 7 天紧凑色块预览 */}
          <View className="card pv-next-card">
            <View className="pv-next-head">
              <Text className="pv-sec-t">下周预览</Text>
              <Text className="pv-w-sub">
                {sched.mode === 'week' ? '按当前固定周循环' : '按轮转顺序推演'}
              </Text>
            </View>
            <View className="pv-next-strip">
              {Array.from({ length: 7 }, (_, i) => {
                const d = addDays(nextMon, i);
                const keys = scheduleDayKeys(plan, logs, d);
                const dObj = dayForKeys(plan, keys);
                const isCardio = dObj?.kind === 'cardio';
                return (
                  <View
                    key={d}
                    className={`pv-n-cell${isCardio ? ' is-car' : dObj ? ' is-str' : ''}`}
                  >
                    <Text className="pv-n-d">{WEEKDAY_ONE[i]}</Text>
                    <Text className="pv-n-t">{dObj ? shortDayLabel(dObj.title) : '休'}</Text>
                  </View>
                );
              })}
            </View>
          </View>

          {/* 周期卡（仅开启周期时展示） */}
          {view.cycle && (
            <View className="card pv-cycle">
              <View className="pv-cycle-head">
                <Text className="pv-sec-t">{CYCLE_ZH[view.cycle.style]}</Text>
                <Text className="pv-cycle-week">{cycleSummary(view)}</Text>
              </View>
              <Text className="pv-w-sub">{weekTip}</Text>
              <Button className="btn btn--secondary btn--block pv-cycle-next" onClick={nextWeek}>
                {view.cycle.week >= weeks.length ? '开始下一轮' : '进入下一周'}
              </Button>
            </View>
          )}

          {canUndo && (
            <Text className="pv-undo-swap" onClick={undoSwap}>换错了？换回上一套计划 ›</Text>
          )}

          {/* 底部轻量 4 项工具条（稳定 4 项管理入口，请假归回顶部操作，不再跳变） */}
          <View className="card pv-foot-bar">
            <Text className="pv-foot-item" onClick={() => navigate('/pkg-exercise/kit/index')}>器材配片</Text>
            <View className="pv-foot-sep" />
            <Text className="pv-foot-item" onClick={() => navigate('/pkg-exercise/reminder/index')}>训练提醒</Text>
            <View className="pv-foot-sep" />
            <Text className="pv-foot-item" onClick={() => navigate('/pkg-exercise/log-edit/index')}>补录训练</Text>
            <View className="pv-foot-sep" />
            <Text className="pv-foot-item" onClick={() => navigate('/pkg-exercise/plan-edit/index')}>编辑组次</Text>
          </View>
        </>
      ) : tab === 'templates' ? (
        <>
          {/* 官方模板：场景筛选胶囊 */}
          <ScrollView className="pv-filter-scroll" scrollX enhanced showScrollbar={false}>
            <View className="pv-filter-row">
              {TPL_FILTERS.map((f) => (
                <Text
                  key={f.v}
                  className={`pv-f-pill${tplFilter === f.v ? ' is-on' : ''}`}
                  onClick={() => setTplFilter(f.v)}
                >
                  {f.label}
                </Text>
              ))}
            </View>
          </ScrollView>

          <View className="pv-tpl-list">
            {filteredTemplates.map((t: PlanTemplate) => {
              const open = tplPreviewId === t.id;
              const previewPlan = open ? templateToPlan(t) : null;
              const exCount = t.days.reduce((a, d) => a + d.slots.length, 0);
              const applyOfficial = (goStart: boolean) => {
                const next = templateToPlan(t);
                if (!next.days.length) { toast('这套模板暂无可用动作', 'none'); return; }
                savePrev(plan);
                savePlan(next);
                setPlan(next);
                setCanUndo(true);
                void autoSync().catch(() => undefined);
                track(goStart ? 'tpl_direct_start' : 'training_tpl_apply', 'other', { id: t.id, from: 'plan-view' });
                if (goStart) {
                  start([next.days[0].key]);
                } else {
                  setTab('schedule');
                  toast(`已套用「${t.name}」`);
                }
              };
              return (
                <View key={t.id} className={`card pv-tpl-card${t.type === 'mix' || t.type === 'cardio' ? ' is-mix' : ''}`}>
                  <View
                    className="pv-tpl-top"
                    onClick={() => {
                      const nextId = open ? null : t.id;
                      setTplPreviewId(nextId);
                      if (nextId) track('tpl_preview_expand', 'other', { id: t.id, from: 'plan-view' });
                    }}
                  >
                    <View className="pv-tpl-copy">
                      <Text className="pv-tpl-name">{t.name}</Text>
                      <Text className="pv-tpl-line">{t.oneLine}</Text>
                    </View>
                    <Text className="pv-tpl-badge">{`${ACCESS_ZH[t.access]} · ${TPL_TYPE_ZH[t.type]}`}</Text>
                  </View>

                  <View
                    className="pv-tpl-meta"
                    onClick={() => setTplPreviewId(open ? null : t.id)}
                  >
                    <Text className="pv-tpl-m">每周 {t.days.length} 练</Text>
                    <Text className="pv-tpl-m">{exCount} 个动作</Text>
                    <Text className="pv-tpl-m">约 {t.sessionMin} 分钟/次</Text>
                    <Text className="pv-tpl-tog">{open ? '收起 ▴' : '看课表 ▾'}</Text>
                  </View>

                  {open && previewPlan && (
                    <View className="pv-tpl-body">
                      <View className="pv-tpl-days">
                        {previewPlan.days.map((pd) => (
                          <View key={pd.key} className="pv-td-row">
                            <Text className="pv-td-tag">{pd.title}</Text>
                            <Text className="pv-td-ex">
                              {pd.items.map((it) => it.nameZh).join(' · ') || '空'}
                            </Text>
                          </View>
                        ))}
                      </View>
                      <View className="pv-tpl-ops">
                        <View className="pv-tpl-btn is-outline" onClick={() => applyOfficial(false)}>
                          <Text className="pv-tpl-btn__t">套用并调整</Text>
                        </View>
                        <View className="pv-tpl-btn is-primary" onClick={() => applyOfficial(true)}>
                          <Text className="pv-tpl-btn__t">直接开练 ›</Text>
                        </View>
                      </View>
                    </View>
                  )}
                </View>
              );
            })}
          </View>
        </>
      ) : (
        <>
          {/* 训练日列表 */}
          <View className="pv-sec-row">
            <Text className="pv-sec-t">全部训练日（{plan.days.length} 套）</Text>
            <View className="pv-sec-ops">
              <Text className="pv-text-act is-muted" onClick={() => setEditDays((v) => !v)}>
                {editDays ? '完成' : '管理'}
              </Text>
              <Text className="pv-text-act" onClick={addDayToSchedule}>＋ 新建</Text>
            </View>
          </View>

          <View className="card pv-routine-list">
            {plan.days.map((d, di) => {
              const open = !!dayOpen[d.key];
              const days = weekdaysOf(plan, d.key);
              const loopAt = rot.seq.indexOf(d.key);
              const when = [
                days.length ? days.map((w) => WEEKDAY_ZH[w]).join('、') : '',
                loopAt >= 0 ? `轮转第 ${loopAt + 1} 套` : ''
              ].filter(Boolean).join(' · ') || '未排进日程';
              return (
                <View className={`pv-routine${open ? ' is-open' : ''}`} key={d.key}>
                  <View
                    className="pv-routine-head"
                    onClick={() => setDayOpen((m) => ({ ...m, [d.key]: !open }))}
                  >
                    <View className={`pv-day-mark${d.kind === 'cardio' ? ' is-cardio' : ''}`}>
                      <Text className="pv-day-mark__t">{d.title.slice(0, 1)}</Text>
                    </View>
                    <View className="pv-w-main">
                      <Text className="pv-w-title">{d.title}</Text>
                      <Text className="pv-w-sub">
                        {d.kind === 'cardio'
                          ? `有氧 · 目标 ${d.cardio?.targetMin ?? d.estMin} 分钟`
                          : `${d.items.length} 个动作 · 约 ${d.estMin} 分钟`}
                      </Text>
                      <Text className="pv-routine-when">{when}</Text>
                    </View>
                    <Text className="pv-w-chev">{open ? '▴' : '▾'}</Text>
                  </View>

                  {editDays ? (
                    <View className="pv-routine-ops">
                      <Text
                        className={`pv-routine-op${di <= 0 ? ' is-off' : ''}`}
                        onClick={() => { if (di > 0) mutate((p) => E.moveDay(p, di, -1)); }}
                      >
                        上移
                      </Text>
                      <Text
                        className={`pv-routine-op${di >= plan.days.length - 1 ? ' is-off' : ''}`}
                        onClick={() => { if (di < plan.days.length - 1) mutate((p) => E.moveDay(p, di, 1)); }}
                      >
                        下移
                      </Text>
                      <Text className="pv-routine-op" onClick={() => duplicateDayAt(di)}>复制</Text>
                      <Text
                        className="pv-routine-op"
                        onClick={() => navigate(`/pkg-exercise/plan-build/index?mode=routine&day=${encodeURIComponent(d.key)}`)}
                      >
                        编排
                      </Text>
                      <Text className="pv-routine-op is-danger" onClick={() => void deleteDayAt(di)}>删除</Text>
                    </View>
                  ) : open && (
                    <View className="pv-routine-detail">
                      <View className="pv-routine-actions">
                        <View className="pv-tpl-btn is-primary pv-r-btn" onClick={() => start([d.key])}>
                          <Text className="pv-tpl-btn__t">开始训练 ›</Text>
                        </View>
                        <View
                          className="pv-tpl-btn is-outline pv-r-btn"
                          onClick={() => navigate(`/pkg-exercise/plan-build/index?mode=routine&day=${encodeURIComponent(d.key)}`)}
                        >
                          <Text className="pv-tpl-btn__t">编排动作</Text>
                        </View>
                      </View>
                      {d.items.map((it, ii) => {
                        const t = it.cycleLocked
                          ? { weightKg: it.weightKg, repsMin: it.repsMin, repsMax: it.repsMax, holdSec: it.holdSec, streak: 0, suggestion: null }
                          : liveTarget(it, prog);
                        const pct = pctOfWeight(t.weightKg, tmOf(maxes, it.exerciseId));
                        return (
                          <View className="pv-item" key={`${it.exerciseId}-${ii}`}>
                            <View className="pv-item-main">
                              <Text className="pv-item-name">{it.nameZh}</Text>
                              {it.setType && it.setType !== 'normal' && <Text className="pv-type">{SETTYPE_ZH[it.setType]}</Text>}
                              {it.amrapLast && <Text className="pv-amrap">末组尽力</Text>}
                              {t.streak >= 2 && <Text className="pv-streak">连达标 ×{t.streak}</Text>}
                            </View>
                            <Text className="pv-w-sub">
                              {schemeText({ sets: it.sets, repsMin: t.repsMin, repsMax: t.repsMax, holdSec: t.holdSec, sided: it.sided })}
                              {t.weightKg != null ? ` · ${loadText(it.exerciseId, t.weightKg)}` : ' · 自重'}
                              {pct != null ? ` (≈${pct}% 基准)` : ''}
                            </Text>
                            {loadHint(kit, t.weightKg, findExercise(it.exerciseId)) && (
                              <Text className="pv-plate">{loadHint(kit, t.weightKg, findExercise(it.exerciseId))}</Text>
                            )}
                            {t.suggestion && <Text className="pv-suggest">建议进阶：{t.suggestion}</Text>}
                            {it.note && <Text className="pv-note-line">今日备注：{it.note}</Text>}
                            {notes[it.exerciseId] && <Text className="pv-note-line">动作备注：{notes[it.exerciseId]}</Text>}
                          </View>
                        );
                      })}
                    </View>
                  )}
                </View>
              );
            })}
          </View>
        </>
      )}

      {/* 固定周：选择这一天练什么 */}
      {assignSheet && (
        <>
          <View className="pv-sheet-mask" onClick={() => setAssignSheet(null)} catchMove />
          <ScrollView scrollY className="pv-sheet">
            <View className="pv-sheet__inner">
              <View className="pv-sheet-head">
                <View>
                  <Text className="pv-sheet-title">{WEEKDAY_ZH[assignSheet.dow]}练什么？</Text>
                  <Text className="pv-w-sub">可多选，同一天会合并为一次训练</Text>
                </View>
                <Text className="pv-sheet-close" onClick={() => setAssignSheet(null)}>✕</Text>
              </View>

              {plan.days.map((d) => {
                const on = assignSheet.keys.includes(d.key);
                return (
                  <View
                    className={`pv-pick-row${on ? ' is-on' : ''}`}
                    key={d.key}
                    onClick={() => toggleAssignKey(d.key)}
                  >
                    <View className={`pv-pick-check${on ? ' is-on' : ''}`}>
                      {on && <Text className="pv-pick-tick">✓</Text>}
                    </View>
                    <View className="pv-w-main">
                      <Text className="pv-w-title">{d.title}</Text>
                      <Text className="pv-w-sub">
                        {d.kind === 'cardio'
                          ? `有氧 · 目标 ${d.cardio?.targetMin ?? d.estMin} 分钟`
                          : `${d.items.length} 个动作 · ${d.focus || '自由编排'}`}
                      </Text>
                    </View>
                  </View>
                );
              })}

              <View className="pv-sheet-ops">
                <Text className="pv-sheet-btn" onClick={() => saveAssign([])}>设为休息日</Text>
                <Text className="pv-sheet-btn" onClick={() => setAssignSheet(null)}>取消</Text>
                <Text className="pv-sheet-btn is-ok" onClick={() => saveAssign(assignSheet.keys)}>
                  保存{assignSheet.keys.length ? ` (${assignSheet.keys.length})` : ''}
                </Text>
              </View>
            </View>
          </ScrollView>
        </>
      )}

      {/* 加到轮转 */}
      {addLoop && (
        <>
          <View className="pv-sheet-mask" onClick={() => setAddLoop(false)} catchMove />
          <ScrollView scrollY className="pv-sheet">
            <View className="pv-sheet__inner">
              <View className="pv-sheet-head">
                <View>
                  <Text className="pv-sheet-title">加入轮转</Text>
                  <Text className="pv-w-sub">按顺序加入末尾，后续可随时调整</Text>
                </View>
                <Text className="pv-sheet-close" onClick={() => setAddLoop(false)}>✕</Text>
              </View>
              {notInLoop.length ? notInLoop.map((d) => (
                <View className="pv-pick-row" key={d.key} onClick={() => addToLoop(d.key)}>
                  <View className="pv-w-main">
                    <Text className="pv-w-title">{d.title}</Text>
                    <Text className="pv-w-sub">{d.items.length} 个动作 · 约 {d.estMin} 分钟</Text>
                  </View>
                  <Text className="pv-text-act">＋ 加入</Text>
                </View>
              )) : (
                <Text className="pv-w-sub">所有训练日都已在轮转中。</Text>
              )}
            </View>
          </ScrollView>
        </>
      )}
    </Screen>
  );
}
