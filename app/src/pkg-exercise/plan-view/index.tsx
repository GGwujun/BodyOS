import { useEffect, useRef, useState } from 'react';
import { View, Text, Button, Image, ScrollView } from '@tarojs/components';
import Taro, { useDidShow } from '@tarojs/taro';
import Screen from '@/components/Screen';
import { THEME } from '@/constants/theme';
import planIcon from '@/assets/icons/plan.png';
import { track } from '@/services/analytics';
import { loadPlan, loadProgress, loadLogs, loadNotes, savePlan, type ExerciseNotes } from '../engine/store';
import { peekPrev, takePrev } from '../engine/planprev';
import { backfillWorkoutEnergy } from '../engine/workout-energy';
import { ACCESS_ZH, type Goal, type PlanDay, type PlannedExercise, type ProgressState, type TrainingPlan, type WorkoutLog } from '../engine/types';
import { SETTYPE_ZH } from '../engine/settype';
import { schemeText } from '../engine/timed';
import { applyCycle, advanceCycle, cycleSummary, cycleWeeks, CYCLE_ZH } from '../engine/cycle';
import { loadText } from '../engine/load';
import LogCard from '../log-card';
import { loadMaxes, pctOfWeight, tmOf, type MaxMap } from '../engine/max';
import { loadKit, loadHint, missingKitOf, type Kit } from '../engine/kit';
import { findExercise } from '../engine/generator';
import { TEMPLATES, templateToPlan, type PlanTemplate } from '../engine/templates';
import { savePrev } from '../engine/planprev';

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
import './index.scss';
import { navigate } from '@/utils/nav';

/**
 * 训练这摊事一共十几个页面,以前它们**只在「我的 → 健康工具箱」里有一格**,
 * 和「每日一答」平级摆着。练完想看结果的人不会想到去杂物间找 —— 那是入口深,
 * 但更要紧的是**归属错了**:这些页是训练自己的子页,该从训练的地盘进。
 *
 * 分三组写清「它是干嘛的」,而不是摊成一排等用户猜:看结果 / 配好它 / 数据。
 */
const TRAINING_TOOLS: { title: string; items: { name: string; desc: string; url: string }[] }[] = [
  {
    title: '看结果',
    items: [
      { name: '训练统计', desc: '打卡热力 · 纪录 · 力量曲线', url: '/pkg-exercise/stats/index' },
      { name: '训练记录', desc: '练过的每一次 · 请假的日子', url: '/pkg-exercise/log-history/index' },
      { name: '肌群与恢复', desc: '各部位练了多少 · 缓过来没', url: '/pkg-exercise/muscles/index' }
    ]
  },
  {
    title: '配好它',
    items: [
      { name: '我的器材', desc: '配片计算 · 哑铃档位', url: '/pkg-exercise/kit/index' },
      { name: '动作库', desc: '按部位 / 器械挑动作', url: '/pkg-exercise/library/index' },
      { name: '训练提醒', desc: '该练了叫你一声', url: '/pkg-exercise/reminder/index' }
    ]
  },
  {
    title: '数据',
    items: [
      { name: '训练数据同步', desc: '换手机不丢 · 计划与日志', url: '/pkg-exercise/sync/index' },
      { name: '导出与备份', desc: '复制一段文本带走', url: '/pkg-exercise/backup/index' },
      { name: '训练分享卡', desc: '把一次训练发出去', url: '/pkg-exercise/share/index' }
    ]
  }
];

/** 头部配置行用短标签:计划页是天天看的地方,不摆满「塑形/强壮」这类形容词 */
const GOAL_SHORT: Record<Goal, string> = { fatloss: '减脂', muscle: '增肌', endurance: '耐力' };

/** 计划页上次看的是日程还是日常 —— 只记在这台设备上,不参与同步 */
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

/** 某动作的实时目标(渐进状态优先,无记录时用初始值) */
function liveTarget(item: PlannedExercise, prog: ProgressState) {
  const p = prog[item.exerciseId];
  return {
    weightKg: p ? p.weightKg : item.weightKg,
    repsMin: p ? p.repsMin : item.repsMin,
    repsMax: p ? p.repsMax : item.repsMax,
    // 计时项的当前目标在秒上,而且它会随渐进变(撑满上限 +5 秒)—— 计划页显示的就是
    // 用户下一次要撑多久,不带上它的话这里永远停在计划刚生成时的那个数
    holdSec: p?.holdSec ?? item.holdSec,
    streak: p ? p.successStreak : 0,
    suggestion: p?.suggestion ?? null
  };
}

/** 我的训练计划 —— 日程(怎么练/何时练)+ 日常(练什么) */
export default function PlanView() {
  const [plan, setPlan] = useState<TrainingPlan | null>(null);
  const [prog, setProg] = useState<ProgressState>({});
  const [logs, setLogs] = useState<WorkoutLog[]>([]);
  const [notes, setNotes] = useState<ExerciseNotes>({});
  const [maxes, setMaxes] = useState<MaxMap>({});
  /** 我的器材 — 计划里显示「每边挂什么」,让用户站到杠铃前不用再心算 */
  const [kit, setKit] = useState<Kit>({});
  /** 请假条(哪天不练) — 注意别和上面那个 notes(每个动作的备注)搞混 */
  const [dayNotes, setDayNotes] = useState<DayNotes>({});
  /** 按天改练(今天练哪一套) — 和请假条是两份,一个管「练不练」一个管「练哪天」 */
  const [assigns, setAssigns] = useState<DayAssigns>({});
  /** 首页的「今天不练」带过来的那个参数,只认一次 */
  const offAsked = useRef(false);
  /** 训练日那一摞哪个摊开着 —— 点过才有值(用 `?? false` 取默认) */
  const [dayOpen, setDayOpen] = useState<Record<string, boolean>>({});
  /** 页尾「训练工具」那三组 —— 默认折着,点开才摊 */
  const [toolsOpen, setToolsOpen] = useState(false);
  /** 日程 / 日常 —— 和 openGym 的两个视图同一件事 */
  const [tab, setTabState] = useState<Tab>(readTab);
  /** 轮转的调整模式(出现上移/下移/移除) */
  const [editLoop, setEditLoop] = useState(false);
  /** 固定周某一天的选择器:开着时保存用户点的星期几和勾选草稿 */
  const [assignSheet, setAssignSheet] = useState<{ dow: number; keys: string[] } | null>(null);
  /** 「加到轮转」的选择器(只列还没进轮转的) */
  const [addLoop, setAddLoop] = useState(false);
  /** 日常列表的编辑模式(上移/下移/复制/删除) */
  const [editDays, setEditDays] = useState(false);
  const [tplPreviewId, setTplPreviewId] = useState<string | null>(null);
  /** 换计划前留的底还在不在 —— 在,就给一条「撤回上一次换计划」 */
  const [canUndo, setCanUndo] = useState(false);
  /** 本机没计划时先别把「还没有计划」摆出来:云端可能有一份正在拉回来 */
  const [restoring, setRestoring] = useState(false);
  /** 一次进页只试着找回一次 —— 确实没有计划的人不该每次返回都闪一下加载 */
  const restoreTried = useRef(false);
  /** storage 读进来没有:下面那个 effect 的第一写要等它,不然会先把一张空小抄写下去 */
  const loaded = useRef(false);
  const params = Taro.getCurrentInstance().router?.params ?? {};
  const today = todayStr();

  const setTab = (v: Tab) => {
    setTabState(v);
    try { Taro.setStorageSync(TAB_KEY, v); } catch { /* 存不下只是下次回到日程,不影响功能 */ }
  };

  /**
   * 记一天请假。`base` 默认用页面手上这份,但**从 useDidShow 里调时必须把刚读出来的那份传进来** ——
   * 那一刻 state 还没落地,读 `dayNotes` 拿到的是上一轮的值,新记的假条会被旧值覆盖。
   */
  const markOff = async (base: DayNotes = dayNotes) => {
    if (isExcused(base, today)) {
      toast('今天已经记过请假了', 'none');
      return;
    }
    const next = await recordDayOff(base, today, today);
    if (next === base) return; // 用户中途取消
    setDayNotes(next);
    // 请假条要立刻上云:服务端的提醒任务只认云端那份(见 reminderRunner.isExcusedToday),
    // 等下次练完才同步的话,请假当天恰好不练 —— 晚上照样会收到「今天该练了」。
    void autoSync().catch(() => undefined);
    track('training_day_off', 'other');
    toast('记下了,这几天不催你', 'none');
  };

  /** 换计划前留的底还在 —— 「换错了」点这里换回去。一次性:点了就清底(见 engine/planprev) */
  const undoSwap = () => {
    const prev = takePrev();
    if (!prev) { setCanUndo(false); return; }
    savePlan(prev);
    setPlan(prev);
    setCanUndo(false);
    track('training_plan_undo', 'other');
    toast('已换回上一套', 'none');
  };

  /** 把本机几份小抄读进页面;返回刚读到的内容,调用方接着用 */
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
    /* 换手机/清过缓存后本机是空的。自动同步默认开着,这里把云端计划拉回来再读一遍 ——
       只在本机确实没有计划时触发,平时不多发请求。 */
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
    /* 拉云端那一小会儿别显示「还没有计划」:用户手一快就点进新建,把云端那份盖掉 */
    if (restoring) {
      return (
        <Screen className="pview-page">
          <View className="card pv-empty">
            <Text className="fs-h1">正在找回训练计划…</Text>
            <Text className="fs-mini text-secondary">换过手机或清过缓存的话，计划、日志会从云端补回来。</Text>
          </View>
        </Screen>
      );
    }
    return (
      <Screen className="pview-page">
        <View className="card pv-empty">
          <Image className="pv-empty-icon" src={planIcon} mode="aspectFit" />
          <Text className="fs-h1">还没有训练计划</Text>
          <Text className="fs-mini text-secondary">选模版,或按条件生成。</Text>
          <Button
            className="btn btn--primary pv-empty-cta"
            onClick={() => navigate('/pkg-exercise/plan-build/index')}
          >
            新建训练计划
          </Button>
        </View>
      </Screen>
    );
  }

  const sched = scheduleOf(plan);
  const rot = rotationState(plan, logs, today);
  /**
   * 计划里有动作按「我的器材」做不了 —— 列缺哪些器械,给一条去补登记的路。
   * 只在登记过清单时说(没登记 = 不筛,不是「家里什么都没有」);自建动作不拦。
   * 放在两个 tab 都看得见的位置:这是「照计划练」的前提,不是日程那一栏的私事。
   */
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

  /**
   * 所有日程/日常改动:改内存 + 立即落库(和计划编辑器同一个语义,所见即所得)。
   * **返回改完的那份** —— 调用方要接着从它里面取新建/删掉之后的结果,
   * 不能靠回调里往外赋值:TypeScript 看不见闭包里的赋值,而且拿渲染时那份旧 plan 也对不上。
   */
  const mutate = (fn: (p: TrainingPlan) => TrainingPlan): TrainingPlan => {
    const next = fn(plan);
    if (next === plan) return plan;
    setPlan(next);
    savePlan(next);
    return next;
  };

  /**
   * 开练。点的**不是**日程建议的那一套时,顺手把「今天改练这个」记下来 ——
   * 这个动作本身就是那个意思,不必再让用户去别处声明一次。
   * 合并训练(两套一起练)不判断「改练」:它本来就包含日程给的下一套。
   */
  const start = (keys: string[]) => {
    const clean = keys.filter(Boolean);
    if (!clean.length) return;
    if (sched.mode === 'rotation' && clean.length === 1 && clean[0] !== rot.nextKey) {
      const next = setDayAssign(assigns, today, clean[0], plan, today);
      if (next !== assigns) setAssigns(next);
    }
    navigate(`/pkg-exercise/workout/index?keys=${clean.map(encodeURIComponent).join(',')}`);
  };

  /** 改回日程建议的那一套 */
  const backToRotation = () => {
    const next = clearDayAssign(assigns, today);
    if (next === assigns) return;
    setAssigns(next);
    toast('改回日程建议的训练日了', 'none');
  };

  const todayNote = noteOf(dayNotes, today);
  const offDays = todayNote ? excusedRunLen(dayNotes, today) : 0;

  const cancelOff = async () => {
    const { confirm } = await Taro.showModal({
      title: '销假?',
      content: '销了假就照常提醒你今天该练了。',
      confirmText: '销假'
    });
    if (!confirm) return;
    setDayNotes(clearDayNote(dayNotes, today));
    // 销假同样要立刻上云:云端还留着「今天请假」的话,今晚的提醒仍然不会发
    void autoSync().catch(() => undefined);
  };

  // 本周实际要练的样子:开了周期就按波次/减载套一层(存下来的计划不变)
  const view = applyCycle(plan, maxes);
  const weeks = view.cycle ? cycleWeeks(view.cycle.style) : [];
  const weekTip = view.cycle ? weeks[view.cycle.week - 1]?.tip : '';

  const nextWeek = async () => {
    if (!view.cycle) return;
    const { confirm } = await Taro.showModal({
      title: '进入下一周?',
      content: view.cycle.week >= weeks.length
        ? '这一轮就走完了。主项的力量基准会上调一档,下周从第 1 周重新开始。'
        : `下周:${weeks[view.cycle.week]?.label ?? ''}。`,
      confirmText: '进入'
    });
    if (!confirm) return;
    const next = advanceCycle(plan, maxes);
    savePlan(next);
    setPlan(next);
    setMaxes(loadMaxes());
    Taro.showToast({
      title: next.cycle?.week === 1 ? '一轮走完,基准已上调' : `进入${cycleSummary(next) ?? ''}`,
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
    toast(keys.length ? `周${WEEKDAY_ONE[sheet.dow]}已排好` : `已把周${WEEKDAY_ONE[sheet.dow]}留作休息`, 'none');
  };

  /** 加到轮转末尾;已经在里面的不重复加 */
  const addToLoop = (key: string) => {
    if (rot.seq.includes(key)) return;
    mutate((p) => setRotation(p, [...rot.seq, key]));
    setAddLoop(false);
    const d = plan.days.find((x) => x.key === key);
    toast(`「${d?.title ?? '训练日'}」已加到轮转`, 'none');
  };

  /**
   * 新建日常运动 —— 去单套编辑器,不在这里先塞一个空壳:
   * 用户在那边取消/返回时,日常列表不会多出一行没内容的「自主训练 1」。
   * 保存时才并回计划;日程不动,新的一套默认「未排进固定周」。
   */
  const addDayToSchedule = () => {
    navigate('/pkg-exercise/plan-build/index?mode=routine');
  };

  const duplicateDayAt = (di: number) => {
    const before = new Set(plan.days.map((d) => d.key));
    const next = mutate((p) => E.duplicateDay(p, di));
    const created = next.days.find((d) => !before.has(d.key));
    // 复制品不进轮转/固定周:它是一份待编排的副本,用户自己决定排到哪天
    if (created) toast(`已复制「${created.title}」,排进日程由你决定`, 'none');
  };

  const deleteDayAt = async (di: number) => {
    const d = plan.days[di];
    if (!d || plan.days.length <= 1) {
      toast('至少留一个训练日', 'none');
      return;
    }
    const { confirm } = await Taro.showModal({
      title: `删除「${d.title}」?`,
      content: '这一天的动作和组次会一起删掉;练过的记录仍然留在历史里。',
      confirmText: '删除',
      confirmColor: THEME.danger
    });
    if (!confirm) return;
    // 删人和清日程引用必须**在同一次变换里**做完:分两次 mutate 的话,
    // 第二次还会拿渲染时那份旧 plan(里面的人还在),等于把刚删的又写回去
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

  return (
    <Screen className="pview-page">
      <View className="pv-hdr">
        <View className="pv-hdr-copy">
          <Text className="pv-hdr-title">训练计划</Text>
          <Text className="pv-hdr-sub">
            {GOAL_SHORT[plan.goal]} · {ACCESS_ZH[plan.access]} · {sched.mode === 'rotation'
              ? (rot.seq.length ? `轮转 ${rot.seq.length} 套` : '未排日程')
              : `每周 ${plan.daysPerWeek} 练`}
          </Text>
        </View>
        {/* 分享从页脚提上来(docs/13 A1):计划⇄文字是熟人裂变最顺手的钩子,
            埋在五条日志下面的页脚链接里等于没有。门是挪不是加 —— 页脚那条已删 */}
        <Text
          className="pv-hdr-action"
          onClick={() => navigate('/pkg-exercise/plan-share/index')}
        >
          分享
        </Text>
        <Text
          className="pv-hdr-action"
          onClick={() => navigate('/pkg-exercise/plan-build/index?mode=swap')}
        >
          换计划
        </Text>
      </View>

      {/* 缺器材 —— 开练前提一句,不让用户站到器械前才发现 */}
      {missingKit.length > 0 && (
        <View className="card pv-misskit">
          <View className="pv-misskit-head">
            <Text className="pv-misskit-title">缺器材</Text>
            <Text className="fs-mini text-secondary">{missingKit.join('、')}</Text>
          </View>
          <Text className="fs-mini text-secondary">计划里这几个动作现在做不了。</Text>
          <Text
            className="pv-misskit-link"
            onClick={() => navigate('/pkg-exercise/kit/index')}
          >
            更新器材清单 ›
          </Text>
        </View>
      )}

      {/* 日程 / 日常 / 官方模板 —— 三段式清晰分流 */}
      <View className="pv-tabs">
        <Text
          className={`pv-tab${tab === 'schedule' ? ' on' : ''}`}
          onClick={() => setTab('schedule')}
        >
          当前排期
        </Text>
        <Text
          className={`pv-tab${tab === 'routines' ? ' on' : ''}`}
          onClick={() => setTab('routines')}
        >
          日常模板
        </Text>
        <Text
          className={`pv-tab${tab === 'templates' ? ' on' : ''}`}
          onClick={() => setTab('templates')}
        >
          官方模板
        </Text>
      </View>

      {tab === 'schedule' ? <>
        {/* 今天请了假 —— 提醒卡片让它让位 */}
        {todayNote && (
          <View className="card pv-off">
            <View className="pv-off-head">
              <Text className="pv-off-title">今天{noteText(todayNote)}</Text>
              {offDays > 1 && <Text className="fs-mini pv-off-run">连续 {offDays} 天</Text>}
            </View>
            <Text className="fs-mini text-secondary">不计欠账,也不提醒。</Text>
            <View className="pv-off-ops">
              <Text
                className="pv-off-op"
                onClick={() => void editDayNoteText(dayNotes, today, todayNote, today).then(setDayNotes)}
              >
                {todayNote.text ? '改说明' : '补一句'}
              </Text>
              <Text className="pv-off-op pv-off-op--danger" onClick={cancelOff}>销假</Text>
            </View>
          </View>
        )}

        {/* 今天 —— 这一页的主行动 */}
        {!todayNote && (todayLog ? (
          <View className="card pv-today is-done">
            <Text className="pv-today-eyebrow">今天 · {WEEKDAY_ZH[todayDow]}</Text>
            <Text className="pv-today-title">今天练完了</Text>
            <Text className="pv-today-meta">
              {todayLog.dayTitle} · {todayLog.totalSets} 组
            </Text>
            <Button
              className="btn pv-today-go"
              onClick={() => navigate('/pkg-exercise/log-history/index')}
            >
              看这次记录
            </Button>
            <Text className="pv-today-check">✓</Text>
          </View>
        ) : todayDay ? (
          <View className="card pv-today">
            <View className="pv-today-eyebrow-row">
              <Text className="pv-today-eyebrow">今天 · {WEEKDAY_ZH[todayDow]}</Text>
              {assignedToday && <Text className="pv-today-mark">改练</Text>}
            </View>
            <Text className="pv-today-title">{todayDay.title}</Text>
            <Text className="pv-today-meta">
              {todayDay.items.length ? `${todayDay.items.length} 个动作 · ` : ''}约 {todayDay.estMin} 分钟
              {todayKeys.length > 1 ? ` · ${todayKeys.length} 套合并` : ''}
            </Text>
            <Button className="btn pv-today-go" onClick={() => start(todayKeys)}>
              开始训练
            </Button>
            {assignedToday && (
              <Text className="pv-today-link pv-today-undo" onClick={backToRotation}>改回日程</Text>
            )}
          </View>
        ) : (
          <View className="card pv-rest">
            <Text className="pv-today-eyebrow">今天 · {WEEKDAY_ZH[todayDow]}</Text>
            <Text className="pv-rest-title">休息</Text>
            <Text className="pv-rest-meta">
              {sched.mode === 'week' ? '固定周的休息日' : '轮转里还没有训练日'}
            </Text>
            <Text
              className="pv-rest-link"
              onClick={() => (sched.mode === 'week' ? openAssign(todayDow) : setAddLoop(true))}
            >
              {sched.mode === 'week' ? '安排今天 ›' : '添加训练日 ›'}
            </Text>
          </View>
        ))}

        {/* V1.0 提亮两大高频辅助入口：肌群恢复 + 我的器材配片（不再埋在页尾折叠区） */}
        <View className="pv-quick-tools">
          <View className="pv-qtool" onClick={() => navigate('/pkg-exercise/muscles/index')}>
            <Text className="pv-qtool-t">肌群与恢复 ›</Text>
            <Text className="pv-qtool-s">看各部位恢复状态与推拉比</Text>
          </View>
          <View className="pv-qtool" onClick={() => navigate('/pkg-exercise/kit/index')}>
            <Text className="pv-qtool-t">器材与配片 ›</Text>
            <Text className="pv-qtool-s">杠铃片计算 · 哑铃档位</Text>
          </View>
        </View>

        <View className="pv-sched-head">
          <Text className="pv-sec-title">安排</Text>
          <View className="pv-sched-ops">
            {sched.mode === 'week' && plan.days.length > 0 && (
              <Text
                className="pv-batch-btn"
                onClick={() => {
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
                }}
              >
                批量填入
              </Text>
            )}
            <View className="pv-seg">
              <Text
                className={`pv-seg-item${sched.mode === 'week' ? ' on' : ''}`}
                onClick={() => mutate((p) => setScheduleMode(p, 'week'))}
              >
                固定周
              </Text>
              <Text
                className={`pv-seg-item${sched.mode === 'rotation' ? ' on' : ''}`}
                onClick={() => mutate((p) => setScheduleMode(p, 'rotation'))}
              >
                轮转
              </Text>
            </View>
          </View>
        </View>

        {sched.mode === 'week' ? (
          <View className="card pv-week">
            {weekPlan(plan).map((w) => {
              const isToday = w.dow === todayDow;
              return (
                <View
                  key={w.dow}
                  className={`pv-week-row${isToday ? ' is-today' : ''}`}
                  onClick={() => openAssign(w.dow)}
                >
                  <Text className="pv-week-day">{WEEKDAY_ONE[w.dow]}</Text>
                  <View className="pv-week-main">
                    <Text className="pv-week-title">{w.day ? w.day.title : '休息'}</Text>
                    {w.day && (
                      <Text className="fs-mini text-secondary">
                        {`${w.day.items.length} 个动作 · 约 ${w.day.estMin} 分钟${w.keys.length > 1 ? ` · ${w.keys.length} 套` : ''}`}
                      </Text>
                    )}
                  </View>
                  {isToday && w.day && (
                    <Text
                      className="pv-week-go"
                      onClick={(ev) => {
                        // 整行是「安排这一天」;「开始练」只吃自己那一下,别顺手把选择器也打开
                        ev.stopPropagation();
                        start(w.keys);
                      }}
                    >
                      开始
                    </Text>
                  )}
                  <Text className="pv-week-tail">{w.day ? '›' : '＋'}</Text>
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
                    <Text className={`pv-loop-n${isNext ? ' next' : ''}`}>{done ? '✓' : i + 1}</Text>
                    <View className="pv-loop-main">
                      <Text className="pv-loop-title">{d.title}</Text>
                      <Text className="fs-mini text-secondary">
                        {done ? '已完成 · ' : isNext ? '下一套 · ' : ''}
                        {d.items.length ? `${d.items.length} 个动作 · 约 ${d.estMin} 分钟` : '还没有动作'}
                      </Text>
                    </View>
                    {editLoop ? (
                      <View className="pv-loop-move">
                        <Text
                          className={`pv-iconbtn${at <= 0 ? ' off' : ''}`}
                          onClick={() => { if (at > 0) mutate((p) => moveInRotation(p, key, -1)); }}
                        >
                          ↑
                        </Text>
                        <Text
                          className={`pv-iconbtn${at < 0 || at >= rot.seq.length - 1 ? ' off' : ''}`}
                          onClick={() => { if (at < rot.seq.length - 1) mutate((p) => moveInRotation(p, key, 1)); }}
                        >
                          ↓
                        </Text>
                      </View>
                    ) : (
                      <Text
                        className="pv-loop-go"
                        onClick={() => start([key])}
                      >
                        开练
                      </Text>
                    )}
                  </View>
                );
              }) : (
                <View className="pv-loop-empty">
                  <Text className="fs-mini text-secondary">还没有轮转顺序</Text>
                  <Text className="pv-loop-add" onClick={() => setAddLoop(true)}>添加训练日 ›</Text>
                </View>
              )}

              {rot.seq.length > 0 && (
                <View className="pv-loop-foot">
                  <Text className="fs-mini text-secondary">
                    {rot.complete
                      ? `本轮完成 · 下一轮从「${loopDays.find((d) => d.key === rot.nextKey)?.title ?? ''}」开始`
                      : `本轮 ${rot.doneCount}/${rot.seq.length}${loopDays.find((d) => d.key === rot.nextKey)?.title ? ` · 下一套「${loopDays.find((d) => d.key === rot.nextKey)!.title}」` : ''}`}
                  </Text>
                  <View className="pv-loop-acts">
                    <Text className="pv-textbtn" onClick={() => setEditLoop((v) => !v)}>
                      {editLoop ? '完成' : '调整顺序'}
                    </Text>
                    {notInLoop.length > 0 && (
                      <Text className="pv-textbtn pv-textbtn--add" onClick={() => setAddLoop(true)}>＋ 添加</Text>
                    )}
                    {rot.doneCount > 0 && !editLoop && (
                      <Text
                        className="pv-loop-restart"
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

            {/* 也固定练的日子 —— 轮转里没排到的固定日,当天会叠加在轮转下一套上 */}
            {extras.length > 0 && (
              <View className="card pv-week">
                <Text className="pv-sec-title pv-extras-title">固定加练</Text>
                {extras.map((w) => (
                  <View className="pv-week-row" key={w.dow} onClick={() => openAssign(w.dow)}>
                    <Text className="pv-week-day">{WEEKDAY_ONE[w.dow]}</Text>
                    <View className="pv-week-main">
                      <Text className="pv-week-title">{w.day?.title ?? ''}</Text>
                      <Text className="fs-mini text-secondary">叠加在轮转之后</Text>
                    </View>
                    <Text className="pv-week-tail">›</Text>
                  </View>
                ))}
              </View>
            )}
          </>
        )}

        {/* 未来 14 天排期预览条 */}
        <View className="card pv-p14">
          <View className="pv-p14-head">
            <Text className="pv-sec-title">未来 14 天预览</Text>
            <Text className="fs-mini text-secondary">左右滑动查看排期</Text>
          </View>
          <ScrollView className="pv-p14-scroll" scrollX enhanced showScrollbar={false}>
            <View className="pv-p14-track">
              {Array.from({ length: 14 }, (_, offset) => {
                const d = addDays(today, offset);
                const keys = scheduleDayKeys(plan, logs, d);
                const dObj = dayForKeys(plan, keys);
                const isCardio = dObj?.kind === 'cardio';
                return (
                  <View
                    key={d}
                    className={`pv-p14-cell${offset === 0 ? ' is-today' : ''}${isCardio ? ' is-cardio' : dObj ? ' is-str' : ''}`}
                    onClick={() => { if (offset === 0 && dObj) start(keys); }}
                  >
                    <Text className="pv-p14-d">{offset === 0 ? '今天' : d.slice(5)}</Text>
                    <Text className="pv-p14-t">{dObj ? dObj.title : '休息'}</Text>
                  </View>
                );
              })}
            </View>
          </ScrollView>
        </View>

        {/* 本周周期 */}
        {view.cycle && (
          <View className="card pv-cycle">
            <View className="pv-cycle-head">
              <Text className="fs-h1">{CYCLE_ZH[view.cycle.style]}</Text>
              <Text className="pv-cycle-week">{cycleSummary(view)}</Text>
            </View>
            <Text className="fs-mini text-secondary">{weekTip}</Text>
            <Button className="btn btn--secondary btn--block pv-cycle-next" onClick={nextWeek}>
              {view.cycle.week >= weeks.length ? '开始下一轮' : '进入下一周'}
            </Button>
          </View>
        )}
      </> : tab === 'templates' ? <>
        {/* ================= 官方模板库（就地展开预览 & 直开练） ================= */}
        <View className="pv-tpl-list">
          {TEMPLATES.map((t: PlanTemplate) => {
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
              <View key={t.id} className="card pv-tpl-card">
                <View
                  className="pv-tpl-head"
                  onClick={() => {
                    const nextId = open ? null : t.id;
                    setTplPreviewId(nextId);
                    if (nextId) track('tpl_preview_expand', 'other', { id: t.id, from: 'plan-view' });
                  }}
                >
                  <View className="pv-tpl-copy">
                    <Text className="pv-tpl-name">{t.name}</Text>
                    <Text className="fs-mini text-secondary">
                      {ACCESS_ZH[t.access]} · 每周 {t.days.length} 练 · {exCount} 个动作 · 约 {t.sessionMin} 分
                    </Text>
                  </View>
                  <Text className="pv-tpl-tog">{open ? '收起 ▴' : '查看动作 ▾'}</Text>
                </View>
                {open && previewPlan && (
                  <View className="pv-tpl-body">
                    {previewPlan.days.map((pd) => (
                      <View key={pd.key} className="pv-tpl-day">
                        <Text className="pv-tpl-day-t">{pd.title}</Text>
                        <Text className="fs-mini text-secondary">
                          {pd.items.map((it) => `${it.nameZh} ${it.sets}×${it.holdSec ? `${it.holdSec.min}s` : `${it.repsMin}-${it.repsMax}`}`).join(' · ')}
                        </Text>
                      </View>
                    ))}
                    <View className="pv-tpl-ops">
                      <Button className="btn btn--secondary pv-tpl-btn" onClick={() => applyOfficial(false)}>
                        套用这套
                      </Button>
                      <Button className="btn btn--primary pv-tpl-btn" onClick={() => applyOfficial(true)}>
                        直接开练 ›
                      </Button>
                    </View>
                  </View>
                )}
              </View>
            );
          })}
        </View>
      </> : <>
        {/* ================= 日常:练什么 ================= */}
        <View className="pv-routines-head">
          <View className="pv-routines-head-l">
            <Text className="pv-sec-title">训练日</Text>
            <Text className="pv-routines-count">{plan.days.length} 套</Text>
          </View>
          <View className="pv-routines-acts">
            <Text className="pv-textbtn" onClick={() => setEditDays((v) => !v)}>
              {editDays ? '完成' : '调整'}
            </Text>
            <Text className="pv-newbtn" onClick={addDayToSchedule}>＋ 新建</Text>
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
          ].filter(Boolean).join(' · ') || '未排日程';
          return (
            <View className={`pv-routine${open ? ' is-open' : ''}`} key={d.key}>
              <View
                className="pv-routine-head"
                onClick={() => setDayOpen((m) => ({ ...m, [d.key]: !open }))}
              >
                <View className="pv-day-mark"><Text>{d.title.slice(0, 1)}</Text></View>
                <View className="pv-day-copy">
                  <Text className="pv-routine-name">{d.title}</Text>
                  <Text className="fs-mini text-secondary">
                    {d.items.length} 个动作 · 约 {d.estMin} 分钟
                  </Text>
                  <Text className="pv-routine-when">{when}</Text>
                </View>
                <Text className="pv-day-chev">›</Text>
              </View>

              {editDays ? (
                <View className="pv-routine-ops">
                  <Text
                    className={`pv-routine-op${di <= 0 ? ' off' : ''}`}
                    onClick={() => { if (di > 0) mutate((p) => E.moveDay(p, di, -1)); }}
                  >
                    上移
                  </Text>
                  <Text
                    className={`pv-routine-op${di >= plan.days.length - 1 ? ' off' : ''}`}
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
                    <Button className="btn btn--primary btn--mini" onClick={() => start([d.key])}>
                      开始训练
                    </Button>
                    <Text
                      className="pv-routine-edit"
                      onClick={() => navigate(`/pkg-exercise/plan-build/index?mode=routine&day=${encodeURIComponent(d.key)}`)}
                    >
                      编排 ›
                    </Text>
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
                        <Text className="fs-mini text-secondary">
                          {schemeText({ sets: it.sets, repsMin: t.repsMin, repsMax: t.repsMax, holdSec: t.holdSec, sided: it.sided })}
                          {t.weightKg != null ? ` · ${loadText(it.exerciseId, t.weightKg)}` : ' · 自重'}
                          {pct != null ? `(≈${pct}% 基准)` : ''}
                        </Text>
                        {loadHint(kit, t.weightKg, findExercise(it.exerciseId)) && (
                          <Text className="fs-mini text-secondary pv-plate">
                            {loadHint(kit, t.weightKg, findExercise(it.exerciseId))}
                          </Text>
                        )}
                        {t.suggestion && <Text className="fs-mini pv-suggest">建议进阶:{t.suggestion}</Text>}
                        {it.note && <Text className="fs-mini pv-note-line">今天:{it.note}</Text>}
                        {notes[it.exerciseId] && <Text className="fs-mini pv-note-line">备注:{notes[it.exerciseId]}</Text>}
                      </View>
                    );
                  })}
                </View>
              )}
            </View>
          );
        })}
        </View>
      </>}

      {/* 最近记录 —— 只有 5 行,看全部去训练记录页 */}
      {tab === 'schedule' && logs.length > 0 && (
        <View className="card">
          <View className="pv-hist-head">
            <Text className="pv-sec-title">最近训练</Text>
            <Text
              className="pv-hist-all"
              onClick={() => navigate('/pkg-exercise/log-history/index')}
            >
              全部 {logs.length} 次 ›
            </Text>
          </View>
          {logs.slice(0, 5).map((l) => <LogCard log={l} key={l.id} />)}
        </View>
      )}

      {tab === 'schedule' && (
        <>
          <View className="pv-actions">
            {canUndo && (
              <Text className="pv-undo-swap" onClick={undoSwap}>换回上一套</Text>
            )}
            <View className="pv-footlinks">
              <Text
                className="pv-footlink"
                onClick={() => navigate('/pkg-exercise/plan-edit/index')}
              >
                编辑组次
              </Text>
              <Text
                className="pv-footlink"
                onClick={() => navigate('/pkg-exercise/log-edit/index')}
              >
                补录训练
              </Text>
              {!todayNote && !!todayDay && !todayLog && (
                <Text className="pv-footlink" onClick={() => void markOff()}>
                  今天不练
                </Text>
              )}
            </View>
          </View>

          {/* 训练工具 */}
          <View className={`card pv-tools${toolsOpen ? '' : ' pv-tools--row'}`}>
            <View className="pv-tool-head" onClick={() => setToolsOpen((v) => !v)}>
              <View className="pv-day-copy">
                <Text className="pv-sec-title">训练工具</Text>
                <Text className="fs-mini text-secondary">统计 · 记录 · 器材 · 设置</Text>
              </View>
              <Text className="pv-day-chev">{toolsOpen ? '▴' : '▾'}</Text>
            </View>
            {!toolsOpen ? null : TRAINING_TOOLS.map((group) => (
              <View className="pv-tool-group" key={group.title}>
                <Text className="pv-tool-group__title">{group.title}</Text>
                {group.items.map((it) => (
                  <View
                    className="pv-tool"
                    key={it.url}
                    onClick={() => navigate(it.url)}
                  >
                    <View className="pv-tool__copy">
                      <Text className="pv-tool__name">{it.name}</Text>
                      <Text className="pv-tool__desc">{it.desc}</Text>
                    </View>
                    <Text className="pv-tool__arrow">›</Text>
                  </View>
                ))}
              </View>
            ))}
          </View>
        </>
      )}

      {/* ============ 固定周:这一天练什么 ============ */}
      {assignSheet && <>
        <View className="pv-sheet-mask" onClick={() => setAssignSheet(null)} catchMove />
        {/* scroll-view:小程序里 CSS overflow-y 滚不动,弹层根必须是 ScrollView */}
        <ScrollView scrollY className="pv-sheet">
          <View className="pv-sheet__inner">
          <View className="pv-sheet-head">
            <View>
              <Text className="fs-h1">{WEEKDAY_ZH[assignSheet.dow]}练什么?</Text>
              <Text className="fs-mini text-secondary">可多选,同一天会合并成一次训练。</Text>
            </View>
            <Text className="pv-sheet-close" onClick={() => setAssignSheet(null)}>✕</Text>
          </View>

          {plan.days.map((d) => {
            const on = assignSheet.keys.includes(d.key);
            return (
              <View
                className={`pv-pick-row${on ? ' on' : ''}`}
                key={d.key}
                onClick={() => toggleAssignKey(d.key)}
              >
                <View className={`pv-pick-check${on ? ' on' : ''}`}>{on && <Text className="pv-pick-tick">✓</Text>}</View>
                <View className="pv-pick-main">
                  <Text className="pv-pick-title">{d.title}</Text>
                  <Text className="fs-mini text-secondary">
                    {d.items.length} 个动作 · {d.focus || '自由编排'}
                  </Text>
                </View>
              </View>
            );
          })}

          <View className="pv-sheet-ops">
            <Text className="pv-sheet-btn" onClick={() => saveAssign([])}>设为休息日</Text>
            <Text className="pv-sheet-btn" onClick={() => setAssignSheet(null)}>取消</Text>
            <Text className="pv-sheet-btn pv-sheet-btn--ok" onClick={() => saveAssign(assignSheet.keys)}>
              保存{assignSheet.keys.length ? `(${assignSheet.keys.length})` : ''}
            </Text>
          </View>
          </View>
        </ScrollView>
      </>}

      {/* ============ 加到轮转 ============ */}
      {addLoop && <>
        <View className="pv-sheet-mask" onClick={() => setAddLoop(false)} catchMove />
        {/* scroll-view:小程序里 CSS overflow-y 滚不动,弹层根必须是 ScrollView */}
        <ScrollView scrollY className="pv-sheet">
          <View className="pv-sheet__inner">
          <View className="pv-sheet-head">
            <View>
              <Text className="fs-h1">加到轮转</Text>
              <Text className="fs-mini text-secondary">按顺序加入,之后可调整。</Text>
            </View>
            <Text className="pv-sheet-close" onClick={() => setAddLoop(false)}>✕</Text>
          </View>
          {notInLoop.length ? notInLoop.map((d) => (
            <View className="pv-pick-row" key={d.key} onClick={() => addToLoop(d.key)}>
              <View className="pv-pick-main">
                <Text className="pv-pick-title">{d.title}</Text>
                <Text className="fs-mini text-secondary">{d.items.length} 个动作 · 约 {d.estMin} 分钟</Text>
              </View>
              <Text className="pv-pick-plus">＋</Text>
            </View>
          )) : (
            <Text className="fs-mini text-secondary">都在轮转里了。</Text>
          )}
          </View>
        </ScrollView>
      </>}
    </Screen>
  );
}
