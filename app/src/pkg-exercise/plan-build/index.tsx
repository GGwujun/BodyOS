import { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Input, Button, ScrollView, Image } from '@tarojs/components';
import Taro, { useDidShow } from '@tarojs/taro';
import Screen from '@/components/Screen';
import { navigate } from '@/utils/nav';
import { mediaUrl } from '@/services/training';
import { demoUrl } from '../engine/ex-media';
import { track } from '@/services/analytics';
import { toast } from '@/utils/ui';
import { getDraft, setDraft, clearDraft } from '../engine/draft';
import * as E from '../engine/editor';
import { buildWeek, loadTune, saveTune, makeDraft, type TuneProfile } from '../engine/propose';
import { START_NOTE, buildItem, estMinutes, findExercise } from '../engine/generator';
import { ACCESS_EQUIP } from '../engine/patterns';
import { EXERCISES, BODYPART_ZH, EQUIPMENT_ZH, type ExerciseEntry } from '../data/exercises';
import { customEntries } from '../engine/custom';
import { matchesQuery } from '../engine/search';
import { loadPlan, savePlan } from '../engine/store';
import { savePrev } from '../engine/planprev';
import { TEMPLATES, templateToPlan, type PlanTemplate } from '../engine/templates';
import { scheduleOf } from '../engine/schedule';
import { accessFor, kitEmpty, loadKit, type Kit } from '../engine/kit';
import { setLeaveGuard, syncNativeGuard } from '@/utils/leave-guard';
import { autoSync } from '../engine/sync';
import { LEVEL_ZH, type CardioLiveKind, type EquipAccess, type Goal, type TrainingPlan } from '../engine/types';
import { GROUP_ORDER, GROUP_ZH, groupsOf, type MuscleGroup } from '../engine/muscles';
import ExercisePickerSheet from '../components/ExercisePickerSheet';
import './index.scss';

const CARDIO_TYPES: { type: string; kind: CardioLiveKind; desc: string }[] = [
  { type: '户外跑步', kind: 'run', desc: 'GPS 计距配速' },
  { type: '户外快走', kind: 'walk', desc: 'GPS 计距配速' },
  { type: '户外骑行', kind: 'ride', desc: 'GPS 计距配速' },
  { type: '跑步机', kind: 'tm', desc: '室内计时计耗' },
  { type: '跳绳', kind: 'manual', desc: '完成后手动记时长' },
  { type: '游泳', kind: 'manual', desc: '完成后手动记时长' }
];
const CARDIO_MINS = [20, 30, 45, 60];

/* ---------- 挑选器的两排筛子(键是动作库的原值,见 data/exercises) ---------- */
const BP_CHIPS: { v: string; label: string }[] = [
  { v: 'all', label: '全部部位' },
  ...Object.entries(BODYPART_ZH).filter(([k]) => k !== 'neck').map(([v, label]) => ({ v, label }))
];
const EQ_CHIPS: { v: string; label: string }[] = [
  { v: 'all', label: '全部器械' },
  { v: 'body weight', label: EQUIPMENT_ZH['body weight'] },
  { v: 'dumbbell', label: EQUIPMENT_ZH.dumbbell },
  { v: 'barbell', label: EQUIPMENT_ZH.barbell },
  { v: 'kettlebell', label: EQUIPMENT_ZH.kettlebell },
  { v: 'cable', label: EQUIPMENT_ZH.cable },
  { v: 'leverage machine', label: EQUIPMENT_ZH['leverage machine'] },
  { v: 'band', label: EQUIPMENT_ZH.band }
];

const GOALS: Goal[] = ['muscle', 'fatloss', 'endurance'];
const LEVELS = ['beginner', 'intermediate'] as const;
const ACCESSES: EquipAccess[] = ['body', 'dumbbell', 'home', 'gym'];
/** 选项条上的短标签:同一行要摆三四个,不带「塑形 / 全套」这类尾巴 */
const GOAL_CHIP: Record<Goal, string> = { fatloss: '减脂', muscle: '增肌', endurance: '耐力' };
const ACCESS_CHIP: Record<EquipAccess, string> = { body: '徒手', dumbbell: '有哑铃', home: '居家', gym: '健身房' };
const TUNE_DAYS = [2, 3, 4, 5, 6];
const TUNE_TIMES = [30, 45, 60];
const DOW_CHIPS = ['一', '二', '三', '四', '五', '六', '日'];
const AVOID_PRESETS: { label: string; words: string }[] = [
  { label: '静音不跑跳', words: '跳,波比,开合跳' },
  { label: '护膝', words: '深蹲,弓步,跳跃' },
  { label: '护腰免硬拉', words: '硬拉,早安' },
  { label: '不做引体', words: '引体向上' }
];

/** 模版按「在哪练」分组 —— 比三排筛选更接近用户找课时的想法 */
const TPL_GROUPS: { access: EquipAccess; label: string }[] = [
  { access: 'body', label: '徒手 / 在家就能练' },
  { access: 'dumbbell', label: '一对哑铃' },
  { access: 'home', label: '居家小器械' },
  { access: 'gym', label: '健身房' }
];
const TPL_TYPE_ZH: Record<PlanTemplate['type'], string> = { strength: '力量', cardio: '有氧', mix: '混合' };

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

/** 从一份计划的固定周里取「练哪几天」,之后改动作/加天时沿用这个节奏 */
function weekdaysOfPlan(plan: TrainingPlan): number[] {
  const week = plan.schedule?.mode === 'week' ? plan.schedule.week : [];
  return week.map((keys, dow) => (keys.length ? dow : -1)).filter((dow) => dow >= 0);
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** 动作缩略图 —— 挑动作是「看」的动作,一列纯名字认不出谁是谁 */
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
 * 新建 / 更换训练计划 —— 一个页面把所有事做完。
 *
 * 上一版最糟的不是样式,是**把一件事拆成了四页**:挑模版一页、答问题一页、
 * 自己搭一页、拍板一页。用户在页面之间来回跳,每跳一次都要重新找「我刚才改到哪了」。
 * 这里收回来:模版和问答只是这一页上的两个弹层,选完直接落进下面的编辑器;
 * 动作、组次、训练日全在同一处改,按底下的「保存计划」才算数。
 *
 * 空态不逼人做选择:模版、问答、自己挑动作三条路都摆在眼前,但**默认已经在编辑器里**,
 * 直接挑动作也能成立。
 */
export default function PlanBuild() {
  const params = Taro.getCurrentInstance().router?.params;
  const isSwap = params?.mode === 'swap';
  /** 日常运动模式:只编一套(一个训练日),保存后并回现有计划的日常列表 */
  const isRoutine = params?.mode === 'routine';
  /** 运动 tab「无计划三活路」的直达:tpl=进来先开模版弹层,tune=先开问答弹层 ——
   *  用户在那一页点的是「挑一个模版/帮我排一套」那一句,落到编辑器中央他就不知道点哪了 */
  const isTpl = params?.mode === 'tpl';
  const isTune = params?.mode === 'tune';
  const routineKey = (() => {
    const raw = params?.day ?? '';
    if (!raw) return '';
    try { return decodeURIComponent(raw); } catch { return raw; }
  })();
  /** 日常模式要并回的那份计划 —— 页面被自建动作顶掉再回来时,靠 loadPlan 重新拿 */
  const baseRef = useRef<TrainingPlan | null | undefined>(undefined);
  if (isRoutine && baseRef.current === undefined) baseRef.current = loadPlan();

  const [plan, setPlan] = useState<TrainingPlan>(() => {
    // 去自建动作前存的本页快照:页面被回收时靠它接上(只认 build 这一种)
    const d = getDraft();
    if (d?.source === 'build' && (!isRoutine || d.plan.days.length <= 1)) {
      clearDraft();
      return d.plan;
    }
    if (isRoutine) {
      const base = baseRef.current ?? loadPlan();
      if (base) {
        const found = routineKey ? base.days.find((x) => x.key === routineKey) : null;
        if (found) return { ...base, days: [found] };
        const grown = E.addDay(base);
        const added = grown.days[grown.days.length - 1];
        // 「自主训练 N」是全天计划里训练日的默认名;日常运动是另一件事,
        // 默认名得说清楚它是什么,列表里才不会出现一排「自主训练」。
        const n = added.key.replace(/^custom-/, '');
        return { ...base, days: [{ ...added, title: `日常运动 ${n}` }] };
      }
    }
    return blankPlan();
  });
  const [cur, setCur] = useState(0);
  const [balOpen, setBalOpen] = useState(false);
  /** 自建动作也在这个池子里 —— 用户自己建的动作,加计划时找不到才是怪事 */
  const [mine, setMine] = useState(() => customEntries());
  const pool = useMemo(() => [...mine, ...EXERCISES], [mine]);

  /** 起点:空态先露两条起步路,有动作后收成一行「从哪来」 */
  const [startLabel, setStartLabel] = useState('');
  const [preferredDays, setPreferredDays] = useState<number[]>([]);
  const [schedMode, setSchedMode] = useState<'week' | 'rotation'>(() => {
    const old = loadPlan();
    return old && scheduleOf(old).mode === 'rotation' ? 'rotation' : 'week';
  });
  const [previewTplId, setPreviewTplId] = useState<string | null>(null);

  /** swap / tpl 模式进来先开模版弹层 —— 用户点的是「换一套」或「挑一个模版」,不是「从空白搭」 */
  const [tplOpen, setTplOpen] = useState(isSwap || isTpl);
  const [tuneOpen, setTuneOpen] = useState(isTune);
  const [tune, setTune] = useState<TuneProfile>(() => loadTune());
  const [variant, setVariant] = useState(0);
  const [kit] = useState<Kit>(() => loadKit());

  const [pickerOpen, setPickerOpen] = useState(false);
  /** null = 加动作;数字 = 换掉这一天第几个动作 */
  const [pickFor, setPickFor] = useState<number | null>(null);
  const [pickedIds, setPickedIds] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const [bp, setBp] = useState('all');
  const [eq, setEq] = useState('all');

  const [renameOpen, setRenameOpen] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');

  /** 三秒撤销条 —— 删动作/删日都走它,不弹确认框 */
  const [undoState, setUndoState] = useState<{ label: string; plan: TrainingPlan } | null>(null);
  const undoTimer = useRef<number>(0);
  const saved = useRef(false);

  const day = plan.days[Math.min(cur, plan.days.length - 1)];
  const pickItem = pickFor == null ? null : day.items[pickFor];

  // 从「自建动作」回来:刷新动作池(页面还活着时 state 不会自己变),顺手清掉快照
  useDidShow(() => {
    setMine(customEntries());
    if (getDraft()?.source === 'build') clearDraft();
    track('training_plan_compose_view', 'other', {
      mode: isRoutine ? 'routine' : (isSwap ? 'swap' : 'new')
    });
  });

  useEffect(() => {
    const dirtyNow = () => !saved.current && plan.days.some((d) => d.kind === 'cardio' || d.items.length > 0);
    setLeaveGuard({
      dirty: dirtyNow,
      title: '还没保存',
      content: '这套计划还没保存,离开就白搭了。',
      confirmText: '离开'
    });
    syncNativeGuard(dirtyNow());
    return () => {
      setLeaveGuard(null);
      syncNativeGuard(false);
    };
  }, [plan]);

  useEffect(() => () => {
    if (undoTimer.current) clearTimeout(undoTimer.current);
  }, []);

  const totalItems = plan.days.reduce((a, d) => a + d.items.length, 0);
  const cardioCount = plan.days.filter((d) => d.kind === 'cardio').length;
  const activeDays = plan.days.filter((d) => d.kind === 'cardio' || d.items.length > 0);
  const hasContent = activeDays.length > 0;
  const dayCount = activeDays.length;
  const maxEst = activeDays.reduce((a, d) => Math.max(a, d.estMin), 0);
  const isCardioDay = day.kind === 'cardio';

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
    toast(`已按「${GOAL_CHIP[g]}」重算组次`);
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
  const stepWeight = (ii: number, d: number) => {
    const it = day.items[ii];
    const step = it.weightStepKg || 2.5;
    const base = it.weightKg ?? 0;
    const next = Math.round((base + d * step) * 2) / 2;
    setPlan(E.patchItem(plan, cur, ii, { weightKg: next <= 0 ? null : clamp(next, 0.5, 400) }));
  };

  const removeItem = (ii: number) => {
    const it = day.items[ii];
    if (!it) return;
    undoable(`已删「${it.nameZh}」`, plan, E.removeItem(plan, cur, ii));
  };
  const moveItem = (ii: number, delta: number) => {
    const next = E.moveItem(plan, cur, ii, delta);
    if (next !== plan) setPlan(next);
  };
  const removeDay = () => {
    if (plan.days.length <= 1) return;
    const next = E.removeDay(plan, cur);
    undoable(`已删「${day.title}」`, plan, next);
    setCur((c) => Math.max(0, Math.min(c, next.days.length - 1)));
  };
  const copyDay = () => {
    const next = E.duplicateDay(plan, cur);
    if (next === plan) return;
    undoable(`已复制「${day.title}」`, plan, next);
    setCur(cur + 1);
    toast('已复制', 'none');
  };
  const addDay = () => {
    const next = E.addDay(plan);
    setPlan(next);
    setCur(next.days.length - 1);
    toast('已添加力量训练日', 'none');
  };
  const addCardioDay = () => {
    const next = E.addCardioDay(plan);
    setPlan(next);
    setCur(next.days.length - 1);
    track('plan_add_cardio_day', 'other', { days: next.days.length });
    toast('已添加有氧日', 'none');
  };
  const setCardioType = (type: string, kind: CardioLiveKind) => {
    setPlan(E.patchCardioDay(plan, cur, { type, kind }));
  };
  const setCardioMin = (targetMin: number) => {
    setPlan(E.patchCardioDay(plan, cur, { targetMin }));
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

  /* ---------- 动作挑选器 ---------- */
  const results = useMemo(() => pool
    .filter((e) => bp === 'all' || e.bodyPart === bp)
    .filter((e) => eq === 'all' || e.equipment === eq)
    .filter((e) => matchesQuery(e, q))
    .slice(0, 80), [pool, bp, eq, q]);
  const more = useMemo(() => {
    // 80 条往后就不铺了 —— 挑选器要的是「找到想要的」,不是「翻完整个库」
    let n = 0;
    for (const e of pool) {
      if ((bp === 'all' || e.bodyPart === bp) && (eq === 'all' || e.equipment === eq) && matchesQuery(e, q)) n++;
    }
    return n - results.length;
  }, [pool, bp, eq, q, results.length]);

  const openPicker = (ii: number | null) => {
    setPickFor(ii);
    setPickedIds([]);
    setQ('');
    setBp('all');
    setEq('all');
    setPickerOpen(true);
  };

  const togglePickCard = (ex: ExerciseEntry) => {
    if (pickFor != null) {
      addExercise(ex);
      return;
    }
    if (E.dayHasExercise(plan, cur, ex.id)) {
      toast('这天已经有这个动作了', 'none');
      return;
    }
    setPickedIds((prev) => (prev.includes(ex.id) ? prev.filter((x) => x !== ex.id) : [...prev, ex.id]));
  };

  const commitBatchAdd = () => {
    if (!pickedIds.length) {
      setPickerOpen(false);
      return;
    }
    const byId = new Map(pool.map((e) => [e.id, e]));
    let next = plan;
    let addedN = 0;
    for (const id of pickedIds) {
      const ex = byId.get(id) ?? findExercise(id);
      if (!ex) continue;
      if (E.dayHasExercise(next, cur, ex.id)) continue;
      next = E.addExerciseToDay(next, day.key, ex);
      addedN++;
    }
    if (addedN > 0) {
      setPlan(next);
      track('plan_build_batch_add', 'other', { count: addedN });
      toast(`已加入 ${addedN} 个动作`, 'none');
    }
    setPickedIds([]);
    setPickerOpen(false);
  };

  const addExercise = (ex: ExerciseEntry) => {
    if (pickFor == null) {
      if (E.dayHasExercise(plan, cur, ex.id)) {
        toast('这天已经有这个动作了', 'none');
        return;
      }
      setPlan(E.addExerciseToDay(plan, day.key, ex));
      track('training_compose_add', 'other', { id: ex.id });
      return;
    }
    if (!pickItem || pickItem.exerciseId === ex.id) return;
    // 换动作保留已经调过的组次/休息(见 editor.replaceItem)
    setPlan(E.replaceItem(plan, cur, pickFor, pickItem.patternId, ex));
    setPickerOpen(false);
    track('training_compose_replace', 'other', { id: ex.id });
    toast('已换动作', 'none');
  };

  /** 库里没有的动作:存一份本页快照再去自建,回来接着加(页面被回收也能接上) */
  const goNewExercise = () => {
    setDraft({ plan, source: 'build' });
    navigate('/pkg-exercise/ex-new/index');
  };

  /* ---------- 起点:模版 / 问答 ---------- */
  const confirmReplace = async (name: string): Promise<boolean> => {
    if (totalItems === 0) return true;
    const { confirm } = await Taro.showModal({
      title: `换成「${name}」?`,
      content: '会替换下面已经挑好的动作。',
      confirmText: '换掉'
    });
    return confirm === true;
  };

  const applyTemplate = async (t: PlanTemplate) => {
    if (!(await confirmReplace(t.name))) return;
    const next = templateToPlan(t);
    if (!next.days.length) {
      toast('这套模版暂时没有可用动作', 'none');
      return;
    }
    setPlan(next);
    setCur(0);
    setPreferredDays(weekdaysOfPlan(next));
    setStartLabel(t.name);
    setPickFor(null);
    setPickerOpen(false);
    setTplOpen(false);
    track('training_tpl_apply', 'other', { id: t.id });
    toast(`已套用「${t.name}」`, 'none');
  };

  const directStartTemplate = async (t: PlanTemplate) => {
    if (!(await confirmReplace(t.name))) return;
    const next = templateToPlan(t);
    if (!next.days.length) {
      toast('这套模版暂时没有可用动作', 'none');
      return;
    }
    const old = loadPlan();
    if (old) savePrev(old);
    savePlan(next);
    void autoSync().catch(() => undefined);
    clearDraft();
    saved.current = true;
    setLeaveGuard(null);
    syncNativeGuard(false);
    track('tpl_direct_start', 'other', { id: t.id });
    setTplOpen(false);
    const firstDay = next.days[0];
    navigate(`/pkg-exercise/workout/index?key=${encodeURIComponent(firstDay.key)}`, { replace: true });
  };

  const applyTune = async () => {
    if (!(await confirmReplace('按你的情况排的'))) return;
    saveTune(tune);
    const next = makeDraft(tune, variant);
    if (!next.days.length) {
      toast('这组条件排不出动作,换个器械或减少限制', 'none');
      return;
    }
    setPlan(next);
    setCur(0);
    setPreferredDays(weekdaysOfPlan(next));
    setStartLabel('按你的情况排的');
    setVariant((v) => v + 1);
    setPickFor(null);
    setPickerOpen(false);
    setTuneOpen(false);
    track('training_tune_apply', 'other', {
      goal: tune.goal, level: tune.level, access: tune.access, days: tune.daysPerWeek
    });
    toast('已生成', 'none');
  };

  const rerollTune = () => {
    const next = makeDraft(tune, variant);
    if (!next.days.length) {
      toast('没有更多备选动作', 'none');
      return;
    }
    setPlan(next);
    setCur(0);
    setPreferredDays(weekdaysOfPlan(next));
    setVariant((v) => v + 1);
    toast('已换一批同部位动作', 'none');
  };

  const toggleTuneDow = (dow: number) => {
    setTune((x) => {
      const has = x.preferredDays.includes(dow);
      const nextDays = has
        ? x.preferredDays.filter((d) => d !== dow)
        : [...x.preferredDays, dow].sort((a, b) => a - b);
      return {
        ...x,
        preferredDays: nextDays,
        daysPerWeek: nextDays.length >= 2 && nextDays.length <= 6 ? nextDays.length : x.daysPerWeek
      };
    });
  };

  const toggleAvoidPreset = (words: string) => {
    setTune((x) => {
      const curList = x.limitations.split(/[，,、\s]+/).map((s) => s.trim()).filter(Boolean);
      const targets = words.split(',');
      const allOn = targets.every((w) => curList.includes(w));
      const nextList = allOn
        ? curList.filter((w) => !targets.includes(w))
        : [...new Set([...curList, ...targets])];
      return { ...x, limitations: nextList.join('、') };
    });
  };

  const openTpl = () => {
    setTuneOpen(false);
    setTplOpen(true);
  };
  const openTune = () => {
    setTune(loadTune());
    setTplOpen(false);
    setTuneOpen(true);
  };

  const openAddDayMenu = () => {
    void Taro.showActionSheet({
      itemList: ['添加力量训练日', '添加有氧运动日']
    }).then((res) => {
      if (res.tapIndex === 0) addDay();
      else addCardioDay();
    }).catch(() => undefined);
  };

  const openManageMenu = () => {
    const acts: { label: string; fn: () => void }[] = [
      { label: '重命名这一天', fn: openRename }
    ];
    if (isCardioDay || day.items.length > 0) {
      acts.push({ label: '复制这一天', fn: copyDay });
    }
    if (plan.days.length > 1) {
      acts.push({ label: '删除这一天', fn: removeDay });
    }
    if (!isRoutine && totalItems > 0) {
      const nextGoal: Goal = plan.goal === 'fatloss' ? 'muscle' : plan.goal === 'muscle' ? 'endurance' : 'fatloss';
      acts.push({
        label: `切换目标（当前${GOAL_CHIP[plan.goal]} → ${GOAL_CHIP[nextGoal]}）`,
        fn: () => setGoal(nextGoal)
      });
    }
    if (!isRoutine) {
      acts.push({
        label: `排程模式：${schedMode === 'week' ? '固定星期 → 切轮转' : '顺序轮转 → 切固定周'}`,
        fn: () => {
          setSchedMode((m) => (m === 'week' ? 'rotation' : 'week'));
          toast(schedMode === 'week' ? '已切为顺序轮转' : '已切为固定星期', 'none');
        }
      });
      acts.push({ label: '套用其他模板', fn: openTpl });
      acts.push({ label: '按条件重新生成', fn: openTune });
      if (startLabel === '按你的情况排的') {
        acts.push({ label: '换一批同部位动作', fn: rerollTune });
      }
    }
    void Taro.showActionSheet({
      itemList: acts.map((a) => a.label)
    }).then((res) => {
      acts[res.tapIndex]?.fn();
    }).catch(() => undefined);
  };

  const openItemMenu = (ii: number) => {
    const acts: { label: string; fn: () => void }[] = [];
    if (ii > 0) acts.push({ label: '上移一位', fn: () => moveItem(ii, -1) });
    if (ii < day.items.length - 1) acts.push({ label: '下移一位', fn: () => moveItem(ii, 1) });
    acts.push({ label: '替换成其他动作', fn: () => openPicker(ii) });
    acts.push({ label: '删除这个动作', fn: () => removeItem(ii) });
    void Taro.showActionSheet({
      itemList: acts.map((a) => a.label)
    }).then((res) => {
      acts[res.tapIndex]?.fn();
    }).catch(() => undefined);
  };

  /* ---------- 保存 ---------- */
  const save = () => {
    const days = plan.days.filter((d) => d.kind === 'cardio' || d.items.length > 0);
    if (!days.length) {
      toast('先加一个动作或有氧日', 'none');
      return;
    }

    /* 日常运动:只把这一套并回原计划,日程(固定周/轮转)原样不动。
       新的日常默认不进日程 —— 用户回「日常」列表后自己决定排哪几天,
       比在这页偷偷替他排一天更可控。 */
    if (isRoutine) {
      const base = baseRef.current ?? loadPlan();
      if (!base) {
        toast('计划已经不在了,先回计划页', 'none');
        return;
      }
      const finished = { ...days[0], estMin: Math.max(5, days[0].estMin) };
      const at = base.days.findIndex((d) => d.key === finished.key);
      const nextDays = at >= 0
        ? base.days.map((d, i) => (i === at ? finished : d))
        : [...base.days, finished];
      /*
        **只改这一套**,不借机重写整份计划的参数。
        daysPerWeek / sessionMin / access 是「这份计划整体」的口径,不是某一套的:
        加一套动作多的日常,不该把「每周 2 练」悄悄改成「每周 3 练」,
        也不该因为这套用了一次健身房器械,就把整份计划的器材条件换掉 ——
        那些都会反过来改变其它训练日的备选动作和生成结果。
        单次时长只在**变长**时更新:用户看到的是几套里的上限,至少不骗人。
      */
      const final: TrainingPlan = {
        ...base,
        days: nextDays,
        sessionMin: Math.max(base.sessionMin, maxEst)
      };
      savePlan(final);
      clearDraft();
      saved.current = true;
      setLeaveGuard(null);
      syncNativeGuard(false);
      track('training_routine_save', 'other', {
        items: finished.items.length,
        mode: routineKey ? 'edit' : 'new'
      });
      toast(routineKey ? '已保存' : '已加入日常运动', 'none');
      // 从计划页进来的:退回去比再压一个计划页干净
      if (Taro.getCurrentPages().length > 1) {
        void Taro.navigateBack({ delta: 1 });
      } else {
        navigate('/pkg-exercise/plan-view/index', { replace: true });
      }
      return;
    }

    const keys = days.map((d) => d.key);
    const old = loadPlan();
    /**
     * 换计划时保留原来的日程口径:轮转用户换一套,不该悄悄变成固定周。
     * 旧日子指向的训练日已经换掉了,所以只沿用「模式」和固定周偏好,
     * 具体哪几天在新计划里重新铺一遍。
     */
    const oldPref = old ? weekdaysOfPlan(old) : [];
    const schedule = schedMode === 'rotation'
      ? { mode: 'rotation' as const, week: Array.from({ length: 7 }, () => [] as string[]), rotation: keys }
      : { mode: 'week' as const, week: buildWeek(keys, preferredDays.length ? preferredDays : oldPref), rotation: keys };
    const final: TrainingPlan = {
      ...plan,
      days,
      daysPerWeek: days.length,
      sessionMin: Math.max(20, maxEst),
      access: accessOfItems(plan),
      schedule
    };
    if (old) savePrev(old); // 换错了还能从计划页撤回
    savePlan(final);
    // 计划刚建好就上云一次:默认开自动同步后,换手机打开计划页能直接拉回来
    void autoSync().catch(() => undefined);
    clearDraft();
    saved.current = true;
    setLeaveGuard(null);
    syncNativeGuard(false);
    track('training_plan_save', 'other', {
      days: final.days.length,
      items: totalItems,
      mode: isSwap ? 'swap' : 'new',
      start: startLabel
    });
    toast('已保存', 'none');
    navigate('/pkg-exercise/plan-view/index', { replace: true });
  };

  return (
    <Screen className="pbuild-page with-savebar">
      <View className="pb-head">
        <View className="pb-head-line">
          <Text className="pb-title">
            {isRoutine
              ? day.title
              : (isSwap ? '更换训练计划' : '新建训练计划')}
          </Text>
          {isRoutine && <Text className="pb-title-edit" onClick={openRename}>改名</Text>}
        </View>
        <Text className="pb-sub">
          {isRoutine
            ? (day.items.length ? `${day.items.length} 个动作 · 约 ${day.estMin} 分钟` : '挑几个动作')
            : (isSwap ? '挑一套,保存后替换当前计划' : '选模版,或直接挑动作')}
        </Text>
      </View>

      {/* 空态：两条起步路；有内容后彻底收进「管理 ⋯」，避免顶部堆 5 排工具栏 */}
      {!isRoutine && !hasContent && (
        <View className="card pb-start">
          <View className="pb-start-act" onClick={openTpl}>
            <View className="pb-start-copy">
              <Text className="pb-start-act-t">选官方模板</Text>
              <Text className="pb-start-act-s">徒手 / 哑铃 / 居家 / 健身房 · {TEMPLATES.length} 套</Text>
            </View>
            <Text className="pb-start-arrow">›</Text>
          </View>
          <View className="pb-start-line" />
          <View className="pb-start-act" onClick={openTune}>
            <View className="pb-start-copy">
              <Text className="pb-start-act-t">按条件生成</Text>
              <Text className="pb-start-act-s">目标 / 经验 / 器械 / 每周几天</Text>
            </View>
            <Text className="pb-start-arrow">›</Text>
          </View>
        </View>
      )}

      {/* 排 1：清爽横滑训练日标签 + 「＋ 加一天」 */}
      {!isRoutine && (
        <>
          <ScrollView className="pb-tabs" scrollX enhanced showScrollbar={false}>
            <View className="pb-tabs-inner">
              {plan.days.map((d, i) => (
                <Text
                  key={d.key}
                  className={`pb-tab${d.kind === 'cardio' ? ' is-cardio' : ''}${i === cur ? ' active' : ''}`}
                  onClick={() => setCur(i)}
                >{d.title}</Text>
              ))}
              <Text className="pb-tab add" onClick={openAddDayMenu}>＋ 加一天</Text>
            </View>
          </ScrollView>

          {/* 排 2：1 行汇总统计 + 管理菜单 */}
          {(() => {
            const dSets = day.items.reduce((s, it) => s + it.sets, 0);
            const dVol = Math.round(day.items.reduce((s, it) => {
              const avgR = (it.repsMin + it.repsMax) / 2;
              return s + (it.weightKg ? it.sets * avgR * it.weightKg : 0);
            }, 0));
            return (
              <View className="pb-summary-bar">
                <View className="pb-sum-stats">
                  {isCardioDay ? (
                    <Text className="pb-sum-t">有氧日 · 目标 {day.cardio?.targetMin ?? day.estMin} 分钟</Text>
                  ) : day.items.length > 0 ? (
                    <Text className="pb-sum-t">
                      {day.items.length} 动作 · {dSets} 组 · 约 {day.estMin} 分
                      {dVol > 0 ? ` · ${dVol >= 1000 ? `${(dVol / 1000).toFixed(1)}t` : `${dVol}kg`}` : ''}
                    </Text>
                  ) : (
                    <Text className="pb-sum-t">还没加动作 · 目标 {GOAL_CHIP[plan.goal]}</Text>
                  )}
                </View>
                <Text className="pb-sum-more" onClick={openManageMenu}>管理 ⋯</Text>
              </View>
            );
          })()}

          {/* 实时本周肌群负荷平衡条（折叠态 1 行，展开看各肌群周有效组数） */}
          {hasContent && (() => {
            const totals: Partial<Record<MuscleGroup, number>> = {};
            let totalSets = 0;
            for (const d of plan.days) {
              if (d.kind === 'cardio') continue;
              for (const it of d.items) {
                totalSets += it.sets;
                for (const hit of groupsOf(it.exerciseId)) {
                  totals[hit.group] = Math.round(((totals[hit.group] ?? 0) + it.sets * hit.w) * 10) / 10;
                }
              }
            }
            if (totalSets <= 0) return null;
            const list = GROUP_ORDER.map((g) => ({ g, sets: Math.round(totals[g] ?? 0) }));
            const maxS = Math.max(16, ...list.map((x) => x.sets));
            const lowGroups = list.filter((x) => x.sets > 0 && x.sets < 6).map((x) => GROUP_ZH[x.g]);
            return (
              <View className="card pb-balance">
                <View className="pb-bal-head" onClick={() => setBalOpen((v) => !v)}>
                  <Text className="pb-bal-title">本周肌群负荷 · 共 {totalSets} 组</Text>
                  <Text className="pb-bal-meta">
                    {lowGroups.length > 0 ? `${lowGroups.slice(0, 2).join('/')}偏少` : '分配均衡'} {balOpen ? '▴' : '▾'}
                  </Text>
                </View>
                {balOpen && (
                  <View className="pb-bal-list">
                    {list.map((item) => {
                      const tone = item.sets === 0 ? 'zero' : item.sets < 6 ? 'low' : item.sets > 18 ? 'high' : 'ok';
                      const pct = item.sets > 0 ? Math.max(10, Math.min(100, Math.round((item.sets / maxS) * 100))) : 0;
                      return (
                        <View className="pb-bal-row" key={item.g}>
                          <Text className="pb-bal-name">{GROUP_ZH[item.g]}</Text>
                          <View className="pb-bal-track">
                            <View className={`pb-bal-fill is-${tone}`} style={{ width: `${pct}%` }} />
                          </View>
                          <Text className={`pb-bal-val is-${tone}`}>{item.sets} 组</Text>
                        </View>
                      );
                    })}
                  </View>
                )}
              </View>
            );
          })()}
        </>
      )}

      {isCardioDay ? (
        <View className="card pb-cardio-card">
          <View className="pb-cc-head">
            <Text className="pb-cc-title">有氧项目</Text>
            <Text className="pb-cc-sub">
              {CARDIO_TYPES.find((c) => c.type === (day.cardio?.type ?? day.title))?.desc ?? 'GPS 计距配速'}
            </Text>
          </View>
          <View className="pb-cc-chips">
            {CARDIO_TYPES.map((c) => {
              const on = (day.cardio?.type ?? day.title) === c.type;
              return (
                <Text
                  key={c.type}
                  className={`pb-cc-chip${on ? ' is-on' : ''}`}
                  onClick={() => setCardioType(c.type, c.kind)}
                >
                  {c.type}
                </Text>
              );
            })}
          </View>
          <View className="pb-cc-head">
            <Text className="pb-cc-title">目标时长</Text>
            <Text className="pb-cc-sub">{day.cardio?.targetMin ?? day.estMin} 分钟</Text>
          </View>
          <View className="pb-cc-mins">
            {CARDIO_MINS.map((m) => {
              const on = (day.cardio?.targetMin ?? day.estMin) === m;
              return (
                <Text
                  key={m}
                  className={`pb-cc-min${on ? ' is-on' : ''}`}
                  onClick={() => setCardioMin(m)}
                >
                  {m} 分钟
                </Text>
              );
            })}
          </View>
          <Text className="pb-cc-tip">
            保存后，当天运动页可直接开启记录
          </Text>
        </View>
      ) : (
        <>
          {day.items.length > 0 && (
            <View className="pb-items-cards">
              {day.items.map((it, ii) => {
                const exInfo = findExercise(it.exerciseId);
                const bpLabel = exInfo?.bodyPart ? (BODYPART_ZH as Record<string, string>)[exInfo.bodyPart] ?? '' : '';
                const eqLabel = exInfo?.equipment ? (EQUIPMENT_ZH as Record<string, string>)[exInfo.equipment] ?? '' : '';
                const metaLine = [
                  bpLabel,
                  eqLabel,
                  it.sided ? (it.holdSec ? `每侧 ${it.holdSec.min}-${it.holdSec.max}秒` : `每侧 ${it.repsMin}-${it.repsMax}次`) : ''
                ].filter(Boolean).join(' · ');
                return (
                  <View key={it.exerciseId + ii} className="card pb-ex-card">
                    <View className="pb-item-top">
                      <Thumb id={it.exerciseId} />
                      <View className="pb-item-copy">
                        <Text className="pb-item-name">{it.nameZh}</Text>
                        {metaLine && <Text className="pb-item-scheme">{metaLine}</Text>}
                      </View>
                      <Text className="pb-item-more" onClick={() => openItemMenu(ii)}>⋯</Text>
                    </View>
                    <View className="pb-item-steps">
                      <Step text={`${it.sets} 组`} onStep={(d) => stepSets(ii, d)} />
                      <Step
                        text={it.holdSec ? `${it.holdSec.min}-${it.holdSec.max} 秒` : `${it.repsMin}-${it.repsMax} 次`}
                        onStep={(d) => stepReps(ii, d)}
                      />
                      <Step
                        text={it.weightKg != null ? `${it.weightKg} kg` : '自重'}
                        onStep={(d) => stepWeight(ii, d)}
                      />
                      <Step text={`${it.restSec} 秒休`} onStep={(d) => stepRest(ii, d)} />
                    </View>
                  </View>
                );
              })}
            </View>
          )}

          <View className="pb-add" onClick={() => openPicker(null)}>
            <Text className="pb-add-t">＋ 添加动作（支持多选）</Text>
          </View>
        </>
      )}

      {/* 三秒撤销条:删除不弹确认,给反悔的窗口(浮在固定保存栏之上) */}
      {undoState && (
        <View className="pb-undo">
          <Text className="pb-undo-label">{undoState.label}</Text>
          <Text className="pb-undo-btn" onClick={undo}>撤销</Text>
        </View>
      )}

      {/* 固定保存栏:压在浮底导航上方,页面底部留出等高的空 */}
      <View className="pb-savebar">
        <View className="pb-savebar-copy">
          <Text className="pb-savebar-t">
            {isRoutine
              ? (day.items.length ? `${day.items.length} 个动作 · 约 ${day.estMin} 分钟` : '还没加动作')
              : (hasContent
                ? `${dayCount} 天课表${cardioCount ? `（含 ${cardioCount} 天有氧）` : ` · ${totalItems} 个动作`}`
                : '还没加动作')}
          </Text>
          {(isRoutine ? day.items.length > 0 : hasContent) && (
            <Text className="pb-savebar-s">
              {isRoutine
                ? (routineKey ? '更新这一套' : '加入日常运动')
                : `单次约 ${maxEst} 分钟`}
            </Text>
          )}
        </View>
        <Text className={`pb-savebar-btn${hasContent ? '' : ' off'}`} onClick={save}>
          保存
        </Text>
      </View>

      {/* ============ 模版弹层 ============ */}
      {tplOpen && (
        <>
          <View className="pb-sheet-mask" onClick={() => setTplOpen(false)} catchMove />
          <ScrollView
            scrollY
            className="pb-sheet pb-sheet--tpl"
            enhanced
            showScrollbar={false}
            onClick={(e) => e.stopPropagation()}
          >
            <View className="pb-sheet__inner">
              <View className="pb-grab" />
              <View className="pb-sheet-head">
                <View className="pb-sheet-titlewrap">
                  <Text className="pb-sheet-title">选模版</Text>
                </View>
                <Text className="pb-sheet-close" onClick={() => setTplOpen(false)}>✕</Text>
              </View>

              {TPL_GROUPS.map((g) => {
                const list = TEMPLATES.filter((t) => t.access === g.access);
                if (!list.length) return null;
                return (
                  <View className="pb-tpl-group" key={g.access}>
                    <Text className="pb-tpl-group-t">{g.label}</Text>
                    {list.map((t) => {
                      const exCount = t.days.reduce((a, d) => a + d.slots.length, 0);
                      const isOpen = previewTplId === t.id;
                      const previewPlan = isOpen ? templateToPlan(t) : null;
                      return (
                        <View className={`pb-tpl-wrap${isOpen ? ' is-open' : ''}`} key={t.id}>
                          <View
                            className="pb-tpl"
                            onClick={() => {
                              const openNext = !isOpen;
                              setPreviewTplId(openNext ? t.id : null);
                              if (openNext) track('tpl_preview_expand', 'other', { id: t.id });
                            }}
                          >
                            <View className={`pb-tpl-tile t-${t.type}`}>
                              <Text className="pb-tpl-tile-t">{TPL_TYPE_ZH[t.type]}</Text>
                            </View>
                            <View className="pb-tpl-copy">
                              <Text className="pb-tpl-name">{t.name}</Text>
                              <Text className="pb-tpl-line">{t.oneLine}</Text>
                              <View className="pb-tpl-badges">
                                <Text className="pb-tpl-badge">每周 {t.days.length} 练</Text>
                                <Text className="pb-tpl-badge">{exCount} 个动作</Text>
                                <Text className="pb-tpl-badge">约 {t.sessionMin} 分</Text>
                              </View>
                            </View>
                            <Text className="pb-tpl-arrow">{isOpen ? '▴' : '▾'}</Text>
                          </View>
                          {isOpen && previewPlan && (
                            <View className="pb-tpl-preview">
                              {previewPlan.days.map((pd) => (
                                <View key={pd.key} className="pb-tpl-pday">
                                  <Text className="pb-tpl-pday-t">{pd.title}（{pd.items.length} 个动作 · 约 {pd.estMin} 分）</Text>
                                  <Text className="pb-tpl-pday-ex">
                                    {pd.items.map((it) => `${it.nameZh} ${it.sets}×${it.holdSec ? `${it.holdSec.min}s` : `${it.repsMin}-${it.repsMax}`}`).join(' · ') || '空'}
                                  </Text>
                                </View>
                              ))}
                              <View className="pb-tpl-btns">
                                <Button
                                  className="btn btn--secondary pb-tpl-btn"
                                  onClick={() => { void applyTemplate(t); }}
                                >
                                  套用并编辑
                                </Button>
                                <Button
                                  className="btn btn--primary pb-tpl-btn"
                                  onClick={() => { void directStartTemplate(t); }}
                                >
                                  直接开练 ›
                                </Button>
                              </View>
                            </View>
                          )}
                        </View>
                      );
                    })}
                  </View>
                );
              })}
            </View>
          </ScrollView>
        </>
      )}

      {/* ============ 问答弹层 ============ */}
      {tuneOpen && (
        <>
          <View className="pb-sheet-mask" onClick={() => setTuneOpen(false)} catchMove />
          <ScrollView
            scrollY
            className="pb-sheet pb-sheet--tune"
            enhanced
            showScrollbar={false}
            onClick={(e) => e.stopPropagation()}
          >
            <View className="pb-sheet__inner">
              <View className="pb-grab" />
              <View className="pb-sheet-head">
                <View className="pb-sheet-titlewrap">
                  <Text className="pb-sheet-title">按条件生成</Text>
                </View>
                <Text className="pb-sheet-close" onClick={() => setTuneOpen(false)}>✕</Text>
              </View>

              <View className="pb-tune-row">
                <Text className="pb-tune-label">目标</Text>
                <View className="pb-tune-chips">
                  {GOALS.map((g) => (
                    <Text key={g} className={`pb-tune-chip${tune.goal === g ? ' active' : ''}`} onClick={() => setTune((x) => ({ ...x, goal: g }))}>{GOAL_CHIP[g]}</Text>
                  ))}
                </View>
              </View>
              <View className="pb-tune-row">
                <Text className="pb-tune-label">经验</Text>
                <View className="pb-tune-chips">
                  {LEVELS.map((l) => (
                    <Text key={l} className={`pb-tune-chip${tune.level === l ? ' active' : ''}`} onClick={() => setTune((x) => ({ ...x, level: l }))}>{LEVEL_ZH[l]}</Text>
                  ))}
                </View>
              </View>
              <View className="pb-tune-row">
                <Text className="pb-tune-label">器械</Text>
                <View className="pb-tune-chips">
                  {!kitEmpty(kit) && (
                    <Text
                      className={`pb-tune-chip kit${tune.access === accessFor(kit) ? ' active' : ''}`}
                      onClick={() => setTune((x) => ({ ...x, access: accessFor(kit) }))}
                    >按我的清单</Text>
                  )}
                  {ACCESSES.map((a) => (
                    <Text key={a} className={`pb-tune-chip${tune.access === a ? ' active' : ''}`} onClick={() => setTune((x) => ({ ...x, access: a }))}>{ACCESS_CHIP[a]}</Text>
                  ))}
                </View>
              </View>
              <View className="pb-tune-row">
                <Text className="pb-tune-label">每周</Text>
                <View className="pb-tune-chips">
                  {TUNE_DAYS.map((d) => (
                    <Text key={d} className={`pb-tune-chip${tune.daysPerWeek === d ? ' active' : ''}`} onClick={() => setTune((x) => ({ ...x, daysPerWeek: d }))}>{d} 天</Text>
                  ))}
                </View>
              </View>
              <View className="pb-tune-row">
                <Text className="pb-tune-label">单次</Text>
                <View className="pb-tune-chips">
                  {TUNE_TIMES.map((t) => (
                    <Text key={t} className={`pb-tune-chip${tune.sessionMin === t ? ' active' : ''}`} onClick={() => setTune((x) => ({ ...x, sessionMin: t }))}>{t} 分</Text>
                  ))}
                </View>
              </View>
              <View className="pb-tune-row">
                <Text className="pb-tune-label">排程</Text>
                <View className="pb-tune-chips">
                  <Text
                    className={`pb-tune-chip${schedMode === 'week' ? ' active' : ''}`}
                    onClick={() => setSchedMode('week')}
                  >
                    固定星期
                  </Text>
                  <Text
                    className={`pb-tune-chip${schedMode === 'rotation' ? ' active' : ''}`}
                    onClick={() => setSchedMode('rotation')}
                  >
                    按顺序轮转
                  </Text>
                </View>
              </View>
              {schedMode === 'week' && (
                <View className="pb-tune-row">
                  <Text className="pb-tune-label">练哪天</Text>
                  <View className="pb-tune-chips">
                    {DOW_CHIPS.map((lbl, idx) => (
                      <Text
                        key={lbl}
                        className={`pb-tune-chip pb-tune-dow${tune.preferredDays.includes(idx) ? ' active' : ''}`}
                        onClick={() => toggleTuneDow(idx)}
                      >
                        周{lbl}
                      </Text>
                    ))}
                  </View>
                </View>
              )}
              <View className="pb-tune-row">
                <Text className="pb-tune-label">避开动作</Text>
                <View className="pb-tune-chips pb-avoid-chips">
                  {AVOID_PRESETS.map((p) => {
                    const curList = tune.limitations.split(/[，,、\s]+/).map((s) => s.trim()).filter(Boolean);
                    const on = p.words.split(',').every((w) => curList.includes(w));
                    return (
                      <Text
                        key={p.label}
                        className={`pb-tune-chip${on ? ' active' : ''}`}
                        onClick={() => toggleAvoidPreset(p.words)}
                      >
                        {p.label}
                      </Text>
                    );
                  })}
                </View>
                <View className="pb-tune-inputwrap">
                  <Input
                    className="pb-tune-input"
                    value={tune.limitations}
                    placeholder="还可手动补充，如：引体向上、硬拉"
                    maxlength={120}
                    onInput={(e) => setTune((x) => ({ ...x, limitations: e.detail.value }))}
                  />
                </View>
              </View>

              <Button className="btn btn--primary btn--block pb-tune-cta" onClick={() => { void applyTune(); }}>
                生成并放入
              </Button>
            </View>
          </ScrollView>
        </>
      )}

      {/* ============ 统一动作挑选器（左部位纵栏 + 右 2 列 GIF 动图网格） ============ */}
      <ExercisePickerSheet
        open={pickerOpen}
        title={pickItem ? `替换「${pickItem.nameZh}」` : `添加到「${day.title}」`}
        multi={!pickItem}
        activeIds={pickItem ? [pickItem.exerciseId] : day.items.map((it) => it.exerciseId)}
        onClose={() => setPickerOpen(false)}
        showNewCustom={!pickItem}
        onNewCustom={goNewExercise}
        onPick={(ex) => addExercise(ex)}
        onConfirmMulti={(selectedList) => {
          let next = plan;
          let addedN = 0;
          for (const ex of selectedList) {
            if (E.dayHasExercise(next, cur, ex.id)) continue;
            next = E.addExerciseToDay(next, day.key, ex);
            addedN++;
          }
          if (addedN > 0) {
            setPlan(next);
            track('plan_build_batch_add', 'other', { count: addedN });
            toast(`已加入 ${addedN} 个动作`, 'none');
          }
          setPickerOpen(false);
        }}
      />

      {/* ============ 改名 ============ */}
      {renameOpen && (
        <View className="pb-rename-mask" onClick={() => setRenameOpen(false)}>
          <View className="pb-rename" onClick={(e) => e.stopPropagation()}>
            <Text className="pb-rename-title">重命名</Text>
            <View className="pb-rename-inputwrap">
              <Input
                className="pb-rename-input"
                value={renameDraft}
                maxlength={8}
                focus
                placeholder="训练日名称"
                onInput={(e) => setRenameDraft(e.detail.value)}
                onConfirm={confirmRename}
              />
            </View>
            <View className="pb-rename-actions">
              <Text className="pb-rename-cancel" onClick={() => setRenameOpen(false)}>取消</Text>
              <Text className="pb-rename-ok" onClick={confirmRename}>确定</Text>
            </View>
          </View>
        </View>
      )}
    </Screen>
  );
}
