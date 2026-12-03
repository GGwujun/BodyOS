import { useEffect, useState } from 'react';
import { Image, Picker, ScrollView, Text, View } from '@tarojs/components';
import Taro, { useDidShow, usePullDownRefresh, useShareAppMessage, useShareTimeline } from '@tarojs/taro';
import { CalendarOutlined, Close } from '@taroify/icons';
import { useAsync } from '@/hooks/useAsync';
import { RoutePath, TAB_PAGES } from '@/constants/routes';
import { summaryApi, trendsApi, userApi } from '@/services';
import { track } from '@/services/analytics';
import { addDays, parseDay, todayStr } from '@/utils/date';
import { currentTheme, onThemeSwitch } from '@/utils/theme';
import WeightSheet from '@/components/WeightSheet';
import WaterQuickAdd from '@/components/WaterQuickAdd';
import CardioQuickAdd from '@/components/CardioQuickAdd';
import Spark from '@/components/Spark';
import Ring5 from '@/components/Ring5';
import { HOME_ICONS, HOME_WAVES } from '@/assets/home';
import {
  TRAINING_LOGS_URL, TRAINING_PLAN_URL, digestView, loadTrainingDigest, weekDotMap,
  type TrainingDigest, type WeekState
} from '@/utils/training-digest';
import { clearDraft, draftAlreadyDone, draftBrief, loadDraft, type WorkoutDraft } from '@/utils/workout-draft';
import { toast } from '@/utils/ui';
import type { DailyAnalysis } from '@/services/types';
import { openBodyEditor } from '@/utils/profile-edit';
import { statusBarHeight } from '@/utils/status-bar';
import { navigate, switchTab } from '@/utils/nav';
import './index.scss';

const STATUS_BAR = statusBarHeight();
const WATER_GOAL = 2000;
const STEP_GOAL_OPTIONS = [2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000, 12000, 15000, 20000];
const PLAN_BUILD_URL = '/pkg-exercise/plan-build/index?mode=tpl';
const LIBRARY_URL = '/pkg-exercise/library/index';
const DAILY_SHARE_URL = '/pkg-exercise/daily-share/index';

type PastTrain = { icon: 'done' | 'off' | 'moved'; title: string; sub: string };
type StoredLog = { date?: string };

/**
 * 切到过去某一天时那张训练卡。
 *
 * 只认本地训练日志（那天真练过）或本周小抄上真有记号的那几天；
 * 两样都没有就不摆卡 —— 不拿今天的状态顶上去，也不编一句「这天没练」。
 */
function pastTrainView(dot: WeekState | undefined): PastTrain | null {
  if (dot === 'done') return { icon: 'done', title: '这天练过了', sub: '看这次练了什么' };
  if (dot === 'off') return { icon: 'off', title: '这天请假了', sub: '' };
  if (dot === 'moved') return { icon: 'moved', title: '这天改过安排', sub: '当天没有留下训练记录' };
  return null;
}

export default function Home() {
  const today = todayStr();
  const [viewDate, setViewDate] = useState(today);
  const isToday = viewDate === today;
  const { data, loading, error, refresh } = useAsync(() => summaryApi.getDailySummary(viewDate), [viewDate]);

  useShareAppMessage(() => ({ title: '轻身记 · 记录饮食、运动和体重', path: '/pages/home/index' }));
  useShareTimeline(() => ({ title: '轻身记 · 记录饮食、运动和体重' }));

  /* ---------- 主题:位图和 canvas 读不到 CSS 变量,只能按系统模式各取一份 ---------- */
  const [dark, setDark] = useState(() => currentTheme() === 'dark');
  useEffect(() => onThemeSwitch((m) => setDark(m === 'dark')), []);
  const pic = <T,>(day: T, night: T) => (dark ? night : day);
  const icons = dark ? HOME_ICONS.night : HOME_ICONS.day;

  /* ---------- 步数目标 ---------- */
  const [stepGoalOverride, setStepGoalOverride] = useState<number | null>(null);
  /* 刚改完目标时 summary 还是旧的,override 必须排在前面,否则界面不动 */
  const stepGoal = stepGoalOverride ?? data?.stepGoal ?? 8000;

  /* ---------- 近 7 天数据 ---------- */
  const trend = useAsync(() => trendsApi.getTrends(7).catch(() => null), []);
  const summaries = trend.data?.summaries ?? [];
  const weights = trend.data?.weights ?? [];
  const sortedWeights = [...weights].sort((a, b) => a.date.localeCompare(b.date));
  const weekDates = Array.from({ length: 7 }, (_, i) => addDays(today, -6 + i));
  const weekStart = weekDates[0];
  const summaryByDate = (d: string) => summaries.find((s) => s.date === d);
  const weightForDate = (d: string) => {
    const hit = sortedWeights.filter((w) => w.date === d);
    return hit.length ? hit[hit.length - 1].weightKg : null;
  };
  const weekWeights = sortedWeights.filter((w) => w.date >= weekStart && w.date <= today);
  const latestWeight = trend.data?.stats.currentWeight ?? null;
  const weightChange7 = trend.data?.stats.weightChange ?? null;
  const dayWeight = weightForDate(viewDate);
  const prevWeightPoint = sortedWeights.filter((w) => w.date < viewDate).pop() ?? null;
  const dayWeightDelta = dayWeight != null && prevWeightPoint ? dayWeight - prevWeightPoint.weightKg : null;

  /* ---------- 今天/这一天练什么 ---------- */
  const [digest, setDigest] = useState<TrainingDigest | null>(null);
  const [draft, setDraft] = useState<WorkoutDraft | null>(null);
  const [logs, setLogs] = useState<StoredLog[]>([]);
  const train = digestView(digest);
  const brief = draftBrief(draft);
  const dots = weekDotMap(digest);
  const weekLogs = logs.filter((l) => l.date && weekDates.includes(l.date));
  const trainDates = new Set(weekLogs.map((l) => l.date as string));
  const trainCount = weekLogs.length;
  const todayTrains = logs.filter((l) => l.date === today);
  const pastTrains = logs.filter((l) => l.date === viewDate);
  const lastPastDate = logs.map((l) => l.date).filter((d): d is string => !!d && d < today).sort().pop();
  const lastTrainText = lastPastDate ? `上次 ${monthDay(lastPastDate)}` : '';

  const loadLocal = () => {
    const raw = Taro.getStorageSync('bodyos.training.logs');
    setLogs(Array.isArray(raw) ? (raw as StoredLog[]) : []);
    const dg = loadTrainingDigest();
    setDigest(dg);
    const d = loadDraft();
    if (d && draftAlreadyDone(d, dg)) {
      clearDraft();
      setDraft(null);
    } else {
      setDraft(d);
    }
  };

  useDidShow(() => {
    track('home_view', 'home');
    loadLocal();
    void refresh();
    void trend.refresh();
  });
  usePullDownRefresh(async () => {
    loadLocal();
    await Promise.all([refresh(), trend.refresh()]);
    Taro.stopPullDownRefresh();
  });

  /* ---------- 快捷弹层 ---------- */
  const [weightOpen, setWeightOpen] = useState(false);
  const [waterOpen, setWaterOpen] = useState(false);
  const [waterBusy, setWaterBusy] = useState(false);
  const [waterSaved, setWaterSaved] = useState(false);
  const [cardioOpen, setCardioOpen] = useState(false);

  const openWeight = () => {
    track('quick_open', 'home', { kind: 'weight' });
    setWeightOpen(true);
  };
  const openWater = () => {
    track('quick_open', 'home', { kind: 'water' });
    setWaterSaved(false);
    setWaterOpen(true);
  };
  const closeWater = () => {
    if (waterBusy) return;
    if (!waterSaved) track('quick_cancel', 'home', { kind: 'water' });
    setWaterOpen(false);
  };
  const openCardio = () => {
    track('quick_open', 'home', { kind: 'cardio' });
    setCardioOpen(true);
  };

  /* ---------- 今日解读(按需调用) ---------- */
  const [insightOpen, setInsightOpen] = useState(false);
  const [insight, setInsight] = useState<DailyAnalysis | null>(null);
  const [insightLoading, setInsightLoading] = useState(false);
  const [insightError, setInsightError] = useState('');
  const loadInsight = async (regen = false) => {
    setInsightLoading(true);
    setInsightError('');
    track(regen ? 'daily_ai_regen' : 'daily_ai_click', 'home');
    try {
      setInsight(await summaryApi.dailyAnalysis(today));
    } catch (e) {
      setInsightError(e instanceof Error ? e.message : '解读生成失败，请稍后重试');
    } finally {
      setInsightLoading(false);
    }
  };
  const toggleInsight = () => {
    if (insightOpen) { setInsightOpen(false); return; }
    setInsightOpen(true);
    if (!insight && !insightLoading) void loadInsight();
  };

  /* ---------- 导航与动作 ---------- */
  const go = (path: RoutePath) => TAB_PAGES.includes(path)
    ? switchTab(`/${path}`) : navigate(`/${path}`);
  const failed = Boolean(error) && !loading;
  const profileIncomplete = !failed && data?.profileReady === false;

  const openFood = () => {
    track('quick_open', 'home', { kind: 'food' });
    go(isToday ? RoutePath.Food : RoutePath.Record);
  };
  const openSteps = () => {
    track('quick_open', 'home', { kind: 'steps' });
    go(RoutePath.DataSources);
  };
  const shareDaily = () => {
    track('home_share_card', 'home');
    navigate(DAILY_SHARE_URL);
  };
  const switchDate = (d: string) => {
    if (d === viewDate) return;
    track('home_date_switch', 'home', { to: d });
    setViewDate(d);
    setInsightOpen(false);
    setInsight(null);
    setInsightError('');
    void Taro.pageScrollTo({ scrollTop: 0, duration: 180 });
  };
  const switchToday = () => {
    track('home_training_switch', 'home', { state: digest?.state ?? 'unknown' });
    navigate(`${TRAINING_PLAN_URL}?switch=1`);
  };
  const openTraining = (href: string) => {
    track('home_training_click', 'home', { state: digest?.state ?? 'unknown' });
    navigate(href);
  };
  const resumeTraining = () => {
    track('home_training_resume', 'home', { sets: brief?.sets ?? 0 });
    navigate('/pkg-exercise/workout/index?resume=1');
  };
  const dropDraft = async () => {
    const { confirm } = await Taro.showModal({
      title: '放弃那一场?',
      content: '已经勾过的组会被清掉，不能再恢复。',
      confirmText: '放弃',
      cancelText: '留着'
    });
    if (!confirm) return;
    track('home_training_resume_drop', 'home', { sets: brief?.sets ?? 0 });
    clearDraft();
    setDraft(null);
  };
  const refreshAfterQuick = () => {
    void refresh();
    void trend.refresh();
    loadLocal();
  };

  /* ---------- 首屏口径 ---------- */
  const intake = data?.intakeCalories ?? 0;
  const steps = data?.steps ?? 0;
  const waterMl = data?.waterMl ?? 0;
  const foodDone = intake > 0;
  const stepsDone = steps > 0;
  const weightDone = dayWeight != null;
  /* 饮水这格跟另外三格不一样:记录页的「饮水打卡」要喝到目标才算完成,
     记了 550 ml 仍然是「去记」—— 设计稿的清单和五段环都是这个口径。 */
  const waterDone = waterMl >= WATER_GOAL;
  const loggingDoneCount = [foodDone, stepsDone, weightDone, waterDone].filter(Boolean).length;
  const hasAnyLogging = loggingDoneCount > 0 || !!brief;
  const trainDone = isToday ? (todayTrains.length > 0 || digest?.state === 'done') : pastTrains.length > 0;
  const trainingDue = isToday ? (!!brief || digest?.state === 'todo') : !trainDone;
  const trainingCounts = trainDone || (isToday && !trainingDue);
  /* 新用户空态只给「真的什么都没留下」的人:今天没记、近 7 天没有记录、没有训练日志、
     也没有计划。只按「今天没记」判断的话,老用户忘了记一天就会被当成新用户。 */
  const isNewUser = isToday && !loading && !failed && !!data && !hasAnyLogging
    && !logs.length && (!digest || digest.state === 'none')
    && !!trend.data && trend.data.stats.recordDays === 0 && !weekWeights.length;
  const ringDone = isNewUser ? 0 : Math.min(5, loggingDoneCount + (trainingCounts ? 1 : 0));

  const leftLabels = [
    ...(foodDone ? [] : ['饮食']),
    ...(stepsDone ? [] : ['步数']),
    ...(weightDone ? [] : ['体重']),
    ...(waterDone ? [] : ['饮水']),
    ...(trainingCounts ? [] : ['力量训练'])
  ];

  const heroWeight = dayWeight ?? (isToday ? latestWeight : null);
  const heroWeightDelta = dayWeight != null
    ? dayWeightDelta
    : (isToday ? weightChange7 : null);
  const macroTarget = data?.macroTarget ?? trend.data?.macroTarget ?? null;
  const showMacros = !isNewUser && !!data
    && (!!macroTarget || !!(data.nutrition && (data.nutrition.proteinG || data.nutrition.carbG || data.nutrition.fatG)));
  const intakeTarget = macroTarget?.calories ?? null;
  const burnTarget = data?.tdee ?? null;
  const net = data?.netCalories ?? null;
  const intakePct = intakeTarget && intakeTarget > 0 ? clampPct((intake / intakeTarget) * 100) : 0;
  const burnPct = data?.burnCalories != null && burnTarget && burnTarget > 0
    ? clampPct(((data.burnCalories ?? 0) / burnTarget) * 100)
    : 0;

  const heroStatus = loading
    ? '正在读取…'
    : failed
      ? '数据暂未更新 · 下拉刷新'
      : isNewUser
        ? '0 件已记 · 从饮食开始'
        : leftLabels.length
          ? `还差 ${leftLabels.length} 件 · ${leftLabels.join('、')}`
          : (isToday ? '今天都记好了' : '这天都记好了');

  const footAction = () => {
    if (net != null) return;
    if (profileIncomplete) { openBodyEditor(); return; }
    if (isToday) openFood();
  };

  /* ---------- 今日清单 ---------- */
  const checkRows = [
    {
      key: 'food', tone: 'green', icon: icons.food, label: '饮食记录', done: foodDone,
      sub: failed ? '没读到' : foodDone ? `${format(intake)} kcal` : '还没有记录',
      action: '去记', primary: isNewUser, run: openFood
    },
    {
      key: 'steps', tone: 'sky', icon: icons.steps, label: '步数记录', done: stepsDone,
      sub: failed ? '没读到' : stepsDone ? `${format(steps)} / ${format(stepGoal)} 步` : '同步微信运动后自动有数',
      action: '去记', primary: false, run: openSteps
    },
    {
      key: 'weight', tone: 'green', icon: icons.scale, label: '体重记录', done: weightDone,
      sub: failed ? '没读到' : weightDone && dayWeight != null
        ? `${dayWeight.toFixed(1)} kg${dayWeightDelta != null ? ` · ${weightDeltaLabel(dayWeightDelta, prevWeightPoint?.date ?? null, viewDate)}` : ''}`
        : '还没有记录',
      action: '去记', primary: false, run: openWeight
    },
    {
      key: 'water', tone: 'sky', icon: icons.drop, label: '饮水打卡', done: waterDone,
      sub: failed ? '没读到' : `${format(waterMl)} / ${format(WATER_GOAL)} ml`,
      action: '去记', primary: false, run: openWater
    }
  ];

  /* ---------- 下滑区口径 ---------- */
  const weekSteps = weekDates.map((d) => summaryByDate(d)?.steps ?? 0);
  const stepsTotal = weekSteps.reduce((a, b) => a + b, 0);
  const stepsAvg = Math.round(stepsTotal / 7);
  const stepGoalDays = weekDates.filter((d) => (summaryByDate(d)?.steps ?? 0) >= stepGoal).length;
  const stepMax = Math.max(1, ...weekSteps);
  const todaySteps = summaryByDate(today)?.steps ?? (isToday ? steps : 0);
  const recordFlags = weekDates.map((d) => {
    const s = summaryByDate(d);
    return !!((s && ((s.intakeCalories ?? 0) > 0 || (s.steps ?? 0) > 0)) || weightForDate(d) != null);
  });
  const waterFlags = weekDates.map((d) => (summaryByDate(d)?.waterMl ?? 0) > 0);
  const recordDays = recordFlags.filter(Boolean).length;
  const waterDays = waterFlags.filter(Boolean).length;

  const avgWeight = weekWeights.length
    ? weekWeights.reduce((a, w) => a + w.weightKg, 0) / weekWeights.length
    : null;
  const lowWeight = weekWeights.length ? Math.min(...weekWeights.map((w) => w.weightKg)) : null;
  const highWeight = weekWeights.length ? Math.max(...weekWeights.map((w) => w.weightKg)) : null;
  const weightValues = weekWeights.map((w) => w.weightKg);

  const goal = data?.goal;
  const isWeightGoal = !!goal && goal.unit === 'kg' && (goal.type === 'fat_loss' || goal.type === 'muscle_gain');
  const goalPct = isWeightGoal ? clampPct(goal?.progress ?? 0) : 0;
  const goalClick = () => {
    if (!goal) navigate('/pages/onboarding/index?from=nav');
    else navigate('/pages/weight/index');
  };

  const reportScore = trend.data?.stats.avgScore;
  const reportSub = trend.loading
    ? '读取中…'
    : recordDays > 0
      ? `${recordDays} 天有记录 · ${trainCount} 次训练`
      : '记录后生成周报';

  /* ---------- 训练卡 ---------- */
  const pastTrain: PastTrain | null = (() => {
    if (isToday) return null;
    if (pastTrains.length) return { icon: 'done', title: '这天练过了', sub: '看这次练了什么' };
    return pastTrainView(dots[viewDate]);
  })();

  const trainNode = (() => {
    if (!isToday) {
      if (!pastTrain) return null;
      return (
        <View className="hm-train is-light" onClick={() => openTraining(TRAINING_LOGS_URL)}>
          <View className="hm-train-top">
            <View className="hm-train-copy">
              <Text className="hm-train-eyebrow">力量训练</Text>
              <Text className="hm-train-title">{pastTrain.title}</Text>
              {!!pastTrain.sub && <Text className="hm-train-meta">{pastTrain.sub}</Text>}
            </View>
            <View className="hm-train-ico">
              <Image className="hm-train-img" src={pastTrain.icon === 'done' ? icons.train : icons.moon} mode="aspectFit" />
            </View>
          </View>
          <View className="hm-train-actions">
            <Text className="hm-train-link" onClick={(e) => { e.stopPropagation(); openTraining(TRAINING_LOGS_URL); }}>看这次记录 ›</Text>
          </View>
        </View>
      );
    }

    if (digest == null && !isNewUser) {
      return (
        <View className="hm-train">
          <View className="hm-train-top">
            <View className="hm-train-copy">
              <Text className="hm-train-eyebrow">力量训练</Text>
              <Text className="hm-train-title">力量训练</Text>
              <Text className="hm-train-meta">按计划练</Text>
            </View>
            <View className="hm-train-ico"><Image className="hm-train-img" src={icons.train} mode="aspectFit" /></View>
          </View>
          <View className="hm-train-actions">
            <View className="hm-btn is-light" onClick={() => openTraining(TRAINING_PLAN_URL)}>看今天的计划</View>
          </View>
        </View>
      );
    }

    /* 新用户没有小抄(state 也是 none):直接按「还没有计划」给两条活路,
       不要拿一句「看今天的计划」把他送去一个空计划页。 */
    if (digest == null || digest.state === 'none') {
      return (
        <View className="hm-train is-none">
          <View className="hm-train-top">
            <View className="hm-train-copy">
              <Text className="hm-train-eyebrow">力量训练</Text>
              <Text className="hm-train-title">还没有训练计划</Text>
              <Text className="hm-train-meta">建一个计划，或随便练一个</Text>
            </View>
            <View className="hm-train-ico"><Image className="hm-train-img" src={icons.train} mode="aspectFit" /></View>
          </View>
          <View className="hm-train-actions">
            <View className="hm-btn is-outline" onClick={() => openTraining(PLAN_BUILD_URL)}>建计划</View>
            <Text className="hm-train-link" onClick={() => openTraining(LIBRARY_URL)}>随便练一个 ›</Text>
          </View>
        </View>
      );
    }

    if (digest.state === 'rest' || digest.state === 'off') {
      return (
        <View className="hm-train is-light">
          <View className="hm-train-top">
            <View className="hm-train-copy">
              <Text className="hm-train-eyebrow">力量训练</Text>
              <Text className="hm-train-title">{digest.state === 'rest' ? '今天休息' : '今天请假'}</Text>
              <Text className="hm-train-meta">
                {digest.state === 'rest'
                  ? digest.title ? `下次练「${digest.title}」` : '计划里今天是休息日'
                  : digest.title ? `下次练「${digest.title}」` : '计划里今天请假'}
              </Text>
            </View>
            <View className="hm-train-ico"><Image className="hm-train-img" src={icons.moon} mode="aspectFit" /></View>
          </View>
          <View className="hm-train-actions">
            <Text className="hm-train-link" onClick={switchToday}>改练 ›</Text>
            <Text className="hm-train-link" onClick={openCardio}>记录一次有氧 ›</Text>
          </View>
        </View>
      );
    }

    if (digest.state === 'done') {
      return (
        <View className="hm-train is-light">
          <View className="hm-train-top">
            <View className="hm-train-copy">
              <Text className="hm-train-eyebrow">力量训练</Text>
              <Text className="hm-train-title">{digest.title ? `今天练完了 · ${digest.title}` : '今天练完了'}</Text>
              <Text className="hm-train-meta">
                消耗已计入当天{todayTrains.length ? ` · ${todayTrains.length} 条记录` : ''}
              </Text>
            </View>
            <View className="hm-train-ico"><Image className="hm-train-img" src={icons.train} mode="aspectFit" /></View>
          </View>
          <View className="hm-train-actions">
            <View className="hm-btn is-light" onClick={() => openTraining(TRAINING_LOGS_URL)}>看这次记录</View>
            <Text className="hm-train-link" onClick={() => openTraining(TRAINING_PLAN_URL)}>看计划 ›</Text>
          </View>
        </View>
      );
    }

    /* todo:有草稿 / 无草稿共用一张深绿卡,只换进度行与主键 */
    const title = digest.title ? `今天练${digest.title}` : '今天该练了';
    const meta = [
      digest.reassigned ? '今天改练这套' : '',
      digest.items.length ? `${digest.items.length} 个动作` : '',
      digest.estMin > 0 ? `约 ${digest.estMin} 分钟` : '',
      lastTrainText
    ].filter(Boolean).join(' · ');
    return (
      <View className="hm-train">
        <View className="hm-train-top">
          <View className="hm-train-copy">
            <Text className="hm-train-eyebrow">力量训练</Text>
            <Text className="hm-train-title">{title}</Text>
            <Text className="hm-train-meta">{meta || '按计划练'}</Text>
          </View>
          <View className="hm-train-ico"><Image className="hm-train-img" src={icons.train} mode="aspectFit" /></View>
        </View>
        {brief && (
          <View className="hm-train-progress">
            <Text>已练 {brief.sets}/{brief.total} 组</Text>
            <View className="hm-train-bar">
              <View className="hm-train-bar__fill" style={{ width: `${clampPct((brief.sets / Math.max(brief.total, 1)) * 100)}%` }} />
            </View>
            <Text className="hm-train-drop" onClick={dropDraft}>放弃</Text>
          </View>
        )}
        <View className="hm-train-actions">
          <View
            className="hm-btn is-light"
            onClick={() => (brief ? resumeTraining() : openTraining(digest.dayKey ? train.href : TRAINING_PLAN_URL))}
          >
            {brief ? '接着练' : digest.dayKey ? '开始训练' : '看今天的计划'}
          </View>
          <Text className="hm-train-link" onClick={() => openTraining(TRAINING_PLAN_URL)}>看计划 ›</Text>
        </View>
      </View>
    );
  })();

  /* ---------- 解读事实 ---------- */
  const insightFacts = insight
    ? [
      ...insight.highlights.slice(0, 2).map((t) => ({ text: t, warn: false })),
      ...insight.issues.slice(0, 2).map((t) => ({ text: t, warn: true }))
    ].slice(0, 3)
    : [];
  const insightAct = insight?.actions[0]?.title ?? '';

  const updateStepGoal = (next: number) => {
    if (next === stepGoal) return;
    userApi.updateProfile({ stepGoal: next })
      .then(() => {
        setStepGoalOverride(next);
        track('home_step_goal_change', 'home', { goal: next });
      })
      .catch(() => toast('没能保存，请重试', 'error'));
  };

  return (
    <View className="home-page">
      {/* ---------- 深绿头图 ---------- */}
      <View className="hm-hero" style={{ paddingTop: STATUS_BAR + 8 }}>
        <View className="hm-hero-top">
          <Text className="hm-brand">轻身记</Text>
          <Picker mode="date" end={today} value={viewDate} onChange={(e) => switchDate(String(e.detail.value))}>
            <View className="hm-hero-cal">
              <CalendarOutlined size={17} color={pic('#f7fbf6', '#35e0a1')} />
            </View>
          </Picker>
        </View>
        <Text className="hm-hero-meta">{formatDate(viewDate)} · {weekday(viewDate)}</Text>
        <View className="hm-title-row">
          <Text className="hm-hero-title">{isToday ? '今天' : '回看'}</Text>
          {!isToday && (
            <Text className="hm-hero-back" onClick={() => switchDate(today)}>回今天 ›</Text>
          )}
        </View>
        <Text className="hm-hero-status">
          {!loading && !failed && !isNewUser && leftLabels.length
            ? <>还差 <Text className="hm-status-b">{leftLabels.length}</Text> 件 · {leftLabels.join('、')}</>
            : heroStatus}
        </Text>
        <Image className="hm-hero-wave" src={pic(HOME_WAVES.day, HOME_WAVES.night)} mode="scaleToFill" />
      </View>

      {/* ---------- 概览卡:五段环 + 宏量 + 三数 ---------- */}
      <View className="hm-card hm-overview">
        <View className="hm-side">
          <View className="hm-ring">
            <Ring5 canvasId="home-ring" done={isNewUser ? 0 : ringDone} empty={isNewUser} />
            <View className="hm-ring-center">
              <Text className="hm-ring-num">{isNewUser ? '0/5' : loading || failed ? '—/5' : `${ringDone}/5`}</Text>
              <Text className="hm-ring-cap">今日完成</Text>
            </View>
          </View>
          {showMacros && (
            <View className="hm-macros">
              <View className="hm-macro is-protein">
                <View className="hm-macro-dot" />
                <Text className="hm-macro-name">蛋白</Text>
                <Text className="hm-macro-val">{Math.round(data?.nutrition.proteinG ?? 0)}</Text>
                <Text className="hm-macro-goal">{macroTarget ? `/${macroTarget.proteinG} g` : '/— g'}</Text>
              </View>
              <View className="hm-macro is-carb">
                <View className="hm-macro-dot" />
                <Text className="hm-macro-name">碳水</Text>
                <Text className="hm-macro-val">{Math.round(data?.nutrition.carbG ?? 0)}</Text>
                <Text className="hm-macro-goal">{macroTarget ? `/${macroTarget.carbG} g` : '/— g'}</Text>
              </View>
              <View className="hm-macro is-fat">
                <View className="hm-macro-dot" />
                <Text className="hm-macro-name">脂肪</Text>
                <Text className="hm-macro-val">{Math.round(data?.nutrition.fatG ?? 0)}</Text>
                <Text className="hm-macro-goal">{macroTarget ? `/${macroTarget.fatG} g` : '/— g'}</Text>
              </View>
            </View>
          )}
        </View>

        <View className="hm-stats">
          <View className="hm-stat" onClick={openFood}>
            <View className="hm-stat-top">
              <Text className="hm-stat-label">摄入</Text>
              <Text className={`hm-stat-val${data && !failed && !isNewUser ? '' : ' is-empty'}`}>
                {data && !failed && !isNewUser ? format(intake) : '—'}
              </Text>
              <Text className="hm-stat-unit">
                {intakeTarget ? `/ ${format(intakeTarget)} kcal` : isNewUser ? '待计算' : 'kcal'}
              </Text>
            </View>
            <View className="hm-stat-bar"><View className="hm-stat-bar__fill" style={{ width: `${intakePct}%` }} /></View>
          </View>

          <View className="hm-stat" onClick={() => (profileIncomplete ? openBodyEditor() : go(RoutePath.Exercise))}>
            <View className="hm-stat-top">
              <Text className="hm-stat-label">消耗</Text>
              <Text className={`hm-stat-val${data?.burnCalories != null ? '' : ' is-empty'}`}>
                {data?.burnCalories != null ? format(data.burnCalories) : '—'}
              </Text>
              <Text className="hm-stat-unit">
                {burnTarget ? `/ ${format(burnTarget)} kcal` : '待同步'}
              </Text>
            </View>
            <View className="hm-stat-bar"><View className="hm-stat-bar__fill" style={{ width: `${burnPct}%` }} /></View>
          </View>

          <View className="hm-stat" onClick={() => navigate('/pages/weight/index')}>
            <View className="hm-stat-top">
              <Text className="hm-stat-label">体重</Text>
              <Text className={`hm-stat-val${heroWeight != null ? '' : ' is-empty'}`}>
                {heroWeight != null ? heroWeight.toFixed(1) : '—'}
              </Text>
              <Text className="hm-stat-unit">kg</Text>
              {heroWeightDelta != null && Math.abs(heroWeightDelta) >= 0.05 && (
                <Text className={`hm-stat-delta${heroWeightDelta > 0 ? ' is-up' : ''}`}>
                  {heroWeightDelta > 0 ? '+' : ''}{heroWeightDelta.toFixed(1)}
                </Text>
              )}
            </View>
          </View>

          <View className="hm-foot">
            <Text className="hm-foot-main" onClick={footAction}>
              {net != null
                ? <>热量净值 <Text className="hm-foot-net">{(net > 0 ? '+' : '') + format(net)}</Text> kcal</>
                : profileIncomplete
                  ? `目标要补资料才算得出 · 去补`
                  : isToday ? '今天还没有能量记录 · 记一笔' : '这一天还没有能量记录'}
            </Text>
            <Text className={`hm-foot-link${isToday && !isNewUser ? '' : ' is-hidden'}`} onClick={shareDaily}>分享卡 ›</Text>
          </View>
        </View>
      </View>

      {/* ---------- 四快捷 ---------- */}
      <View className="hm-dock">
        <View className="hm-dock-btn" onClick={openFood}>
          <View className="hm-dock-ico"><Image className="hm-dock-img" src={icons.food} mode="aspectFit" /></View>
          <Text className="hm-dock-label">饮食</Text>
        </View>
        <View className="hm-dock-btn" onClick={openWeight}>
          <View className="hm-dock-ico"><Image className="hm-dock-img" src={icons.scale} mode="aspectFit" /></View>
          <Text className="hm-dock-label">体重</Text>
        </View>
        <View className="hm-dock-btn" onClick={openWater}>
          <View className="hm-dock-ico is-sky"><Image className="hm-dock-img" src={icons.drop} mode="aspectFit" /></View>
          <Text className="hm-dock-label">饮水</Text>
        </View>
        <View className="hm-dock-btn" onClick={() => (isToday ? openCardio() : go(RoutePath.Record))}>
          <View className="hm-dock-ico is-sky"><Image className="hm-dock-img" src={icons.cardio} mode="aspectFit" /></View>
          <Text className="hm-dock-label">有氧</Text>
        </View>
      </View>

      {error && !loading && (
        <View className="hm-notice" onClick={() => void refresh()}>
          <View className="hm-notice-dot" />
          <Text>数据暂未更新，点击重试</Text>
        </View>
      )}

      {/* ---------- 今日清单 ---------- */}
      <View className="hm-card hm-check">
        <View className="hm-card-head">
          <Text className="hm-card-title">{isToday ? '今天' : formatDate(viewDate)}</Text>
          <Text className="hm-card-link" onClick={() => go(RoutePath.Record)}>记录页 ›</Text>
        </View>
        <View className="hm-check-list">
          {checkRows.map((row) => (
            <View key={row.key} className={`hm-check-row${row.done ? '' : ' is-miss'}`} onClick={row.run}>
              <View className={`hm-check-ico${row.tone === 'sky' ? ' is-sky' : ''}`}>
                <Image className="hm-check-img" src={row.icon} mode="aspectFit" />
              </View>
              <View className="hm-check-copy">
                <Text className="hm-check-title">{row.label}</Text>
                <Text className="hm-check-sub">{row.sub}</Text>
              </View>
              {row.done ? (
                <View className="hm-check-check"><Text className="hm-check-mark">✓</Text></View>
              ) : (
                <Text
                  className={`hm-check-go${row.primary ? ' is-primary' : ''}`}
                  onClick={(e) => { e.stopPropagation(); row.run(); }}
                >
                  {row.primary ? '记一笔' : row.action} ›
                </Text>
              )}
            </View>
          ))}
        </View>
      </View>

      {trainNode}

      {/* 新用户还没有「这周」:空卡会把首屏变成一排 0,等第一笔记录后再出现 */}
      {!isNewUser && (
        <View className="hm-week-zone">
        {/* ---------- 下滑:这周 ---------- */}
        <View className="hm-below-head">
          <View>
            <Text className="hm-below-title">这周</Text>
            <Text className="hm-below-sub">{monthDay(weekStart)}–{monthDay(today)} · 近 7 天</Text>
          </View>
        </View>

        {/* 体重趋势 */}
        <View className="hm-card hm-weight-card">
          <View className="hm-card-head">
            <Text className="hm-card-title">体重趋势</Text>
            <Text className="hm-card-link" onClick={() => go(RoutePath.Trends)}>趋势页 ›</Text>
          </View>
          {weekWeights.length ? (
            <>
              <View className="hm-weight-main">
                <View className="hm-weight-now">
                  <Text className="hm-weight-num">{(latestWeight ?? weekWeights[weekWeights.length - 1].weightKg).toFixed(1)}</Text>
                  <Text className="hm-weight-unit">kg</Text>
                  {weightChange7 != null && Math.abs(weightChange7) >= 0.05 && (
                    <Text className="hm-weight-delta">
                      {weightChange7 < 0 ? '↓' : '↑'}{Math.abs(weightChange7).toFixed(1)}
                    </Text>
                  )}
                </View>
                <View className="hm-spark">
                  <Spark values={weightValues} canvasId="home-weight-spark" height={50} />
                </View>
              </View>
              <View className={`hm-goal-row${goal && !isWeightGoal ? ' is-text' : ''}`} onClick={goalClick}>
                <Text className="hm-goal-text">
                  {goal
                    ? isWeightGoal
                      ? `目标${goal.type === 'fat_loss' ? '减' : '增'} ${goal.targetValue} kg`
                      : `目标 ${goalLabel(goal.type)}`
                    : '还没有目标'}
                </Text>
                {isWeightGoal && (
                  <View className="hm-goal-bar"><View className="hm-goal-bar__fill" style={{ width: `${goalPct}%` }} /></View>
                )}
                <Text className="hm-goal-pct">
                  {isWeightGoal ? `已完成 ${Math.round(goal?.progress ?? 0)}%` : goal ? '看趋势 ›' : '去设置 ›'}
                </Text>
              </View>
              <View className="hm-weight-stats">
                <Text>7 天均值 <Text className="hm-weight-strong">{(avgWeight ?? 0).toFixed(1)} kg</Text></Text>
                <Text>最低 {(lowWeight ?? 0).toFixed(1)}</Text>
                <Text>最高 {(highWeight ?? 0).toFixed(1)}</Text>
              </View>
            </>
          ) : (
            <View className="hm-empty-row" onClick={openWeight}>
              <Text>还没有体重记录</Text>
              <Text className="hm-empty-go">去记一笔 ›</Text>
            </View>
          )}
        </View>

        {/* 本周活动 */}
        <View className="hm-card hm-activity-card">
          <View className="hm-card-head">
            <Text className="hm-card-title">本周活动</Text>
            <Text className="hm-card-link" onClick={() => go(RoutePath.DataSources)}>数据源 ›</Text>
          </View>
          <View className="hm-activity-row">
            <View className="hm-activity-main">
              <Text className="hm-activity-total">{stepsTotal ? format(stepsTotal) : trend.loading ? '…' : '0'}</Text>
              <Text className="hm-activity-sub">步 · 日均 {format(stepsAvg)}</Text>
            </View>
            <View className="hm-activity-bars">
              {weekSteps.map((v, i) => (
                <View
                  key={weekDates[i]}
                  className={`hm-activity-bar${weekDates[i] === today ? ' is-today' : ''}`}
                  style={{ height: `${v > 0 ? Math.max(8, Math.round((v / stepMax) * 100)) : 6}%` }}
                />
              ))}
            </View>
          </View>
          <View className="hm-activity-foot">
            <Text>达标 {stepGoalDays}/7 天</Text>
            {stepsTotal > 0 || stepsDone ? (
              <Picker
                mode="selector"
                range={STEP_GOAL_OPTIONS.map((v) => `${format(v)} 步`)}
                value={STEP_GOAL_OPTIONS.indexOf(stepGoal) >= 0 ? STEP_GOAL_OPTIONS.indexOf(stepGoal) : 6}
                onChange={(e) => updateStepGoal(STEP_GOAL_OPTIONS[Number(e.detail.value)] ?? stepGoal)}
              >
                <Text className="hm-activity-today">
                  今天 {format(todaySteps)} / {format(stepGoal)} 步
                  <Text className="hm-goal-edit"> 改</Text>
                </Text>
              </Picker>
            ) : (
              <Text className="hm-activity-today is-hint">同步微信运动后自动有数</Text>
            )}
          </View>
        </View>

        {/* 本周记录 + 周报入口 */}
        <View className="hm-card hm-week-card">
          <View className="hm-card-head">
            <Text className="hm-card-title">本周记录</Text>
            <Text className="hm-card-link" onClick={() => go(RoutePath.Record)}>记录页 ›</Text>
          </View>
          <View className="hm-week-grid">
            <View className="hm-week-days">
              <Text className="hm-week-gutter" />
              {weekDates.map((d) => (
                <Text key={d} className={`hm-week-day${d === today ? ' is-today' : ''}`}>
                  {weekdayChar(d)}
                </Text>
              ))}
              <Text className="hm-week-gutter" />
            </View>
            <View className="hm-week-line">
              <Text className="hm-week-name">记录</Text>
              {recordFlags.map((on, i) => <View key={weekDates[i]} className={`hm-week-dot${on ? ' is-on' : ''}`} />)}
              <Text className="hm-week-val">{recordDays}/7 天</Text>
            </View>
            <View className="hm-week-line">
              <Text className="hm-week-name">训练</Text>
              {weekDates.map((d) => <View key={d} className={`hm-week-dot${trainDates.has(d) ? ' is-train' : ''}`} />)}
              <Text className="hm-week-val">{trainCount} 次</Text>
            </View>
            <View className="hm-week-line">
              <Text className="hm-week-name">饮水</Text>
              {waterFlags.map((on, i) => <View key={weekDates[i]} className={`hm-week-dot${on ? ' is-water' : ''}`} />)}
              <Text className="hm-week-val">{waterDays}/7 天</Text>
            </View>
          </View>
          <View className="hm-week-report" onClick={() => go(RoutePath.WeeklyReport)}>
            <View className="hm-report-score">{reportScore == null ? '—' : reportScore}</View>
            <View className="hm-report-copy">
              <Text className="hm-report-title">本周周报</Text>
              <Text className="hm-report-sub">{reportSub}</Text>
            </View>
            <Text className="hm-report-link">看整份 ›</Text>
          </View>
        </View>

        {/* 今日解读 —— 按需生成,默认收起 */}
        {isToday && (
          <View className="hm-card hm-insight-card">
            <View className="hm-insight-head" onClick={toggleInsight}>
              <View className="hm-insight-copy">
                <Text className="hm-card-title">今日解读</Text>
                <Text className="hm-insight-sub">
                  {insightLoading ? '正在生成…' : insight ? '已生成 · 记录更新后可重新算' : '按需生成'}
                </Text>
              </View>
              <Text
                className={`hm-insight-link${insightOpen ? ' is-open' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  if (insight || insightError) void loadInsight(true);
                  else toggleInsight();
                }}
              >
                {insight ? '重新生成' : insightLoading ? '生成中…' : '生成 ›'}
              </Text>
            </View>
            {insightOpen && insightLoading && <Text className="hm-insight-note">正在生成解读…</Text>}
            {insightOpen && !insightLoading && !!insightError && (
              <Text className="hm-insight-error" onClick={() => void loadInsight(true)}>{insightError}，点击重试</Text>
            )}
            {insightOpen && !insightLoading && insight && (
              <>
                {insight.summary && <Text className="hm-insight-summary">{insight.summary}</Text>}
                {!!insightFacts.length && (
                  <View className="hm-insight-facts">
                    {insightFacts.map((f, i) => (
                      <View key={i} className="hm-fact">
                        <View className={`hm-fact-ico${f.warn ? ' is-warn' : ''}`}>
                          <Text>{f.warn ? '!' : '↑'}</Text>
                        </View>
                        <Text className="hm-fact-text">{f.text}</Text>
                      </View>
                    ))}
                  </View>
                )}
                {!!insightAct && (
                  <View className="hm-insight-act" onClick={() => go(RoutePath.Record)}>
                    <Text>{insightAct}</Text>
                    <Text className="hm-chev">›</Text>
                  </View>
                )}
              </>
            )}
          </View>
        )}

        </View>
      )}

      {/* ---------- 弹层 ---------- */}
      <WeightSheet
        open={weightOpen}
        history={false}
        date={viewDate}
        onClose={() => setWeightOpen(false)}
        onSaved={() => {
          track('quick_done', 'home', { kind: 'weight' });
          refreshAfterQuick();
        }}
      />

      {waterOpen && (
        <View className="hm-mask" onClick={closeWater}>
          <View className="hm-sheet" onClick={(e) => e.stopPropagation()}>
            <View className="hm-sheet-handle" />
            <View className="hm-sheet-head">
              <Text className="hm-sheet-title">饮水</Text>
              <View className="hm-sheet-x" onClick={closeWater}>
                <Close size={13} />
              </View>
            </View>
            <ScrollView scrollY className="hm-sheet-scroll">
              <WaterQuickAdd
                date={viewDate}
                dayName={isToday ? '今天' : formatDate(viewDate)}
                onBusy={setWaterBusy}
                onSaved={() => {
                  setWaterSaved(true);
                  track('quick_done', 'home', { kind: 'water' });
                  refreshAfterQuick();
                }}
              />
            </ScrollView>
          </View>
        </View>
      )}

      <CardioQuickAdd
        open={cardioOpen}
        from="home"
        onClose={() => setCardioOpen(false)}
        onSaved={() => {
          track('quick_done', 'home', { kind: 'cardio' });
          refreshAfterQuick();
        }}
      />
    </View>
  );
}

/* ---------- 小工具 ---------- */

function clampPct(v: number): number {
  return Math.min(100, Math.max(0, Math.round(v)));
}

function format(value?: number | null): string {
  return value == null ? '—' : Math.round(value).toLocaleString();
}

function formatDate(date: string): string {
  const [, month, day] = date.split('-').map(Number);
  return `${month}月${day}日`;
}

function monthDay(date: string): string {
  const [, month, day] = date.split('-').map(Number);
  return `${month}/${day}`;
}

function weekday(date: string): string {
  return `周${'日一二三四五六'[parseDay(date).getDay()]}`;
}

function weekdayChar(date: string): string {
  return '日一二三四五六'[parseDay(date).getDay()];
}

function weightDeltaLabel(delta: number, prevDate: string | null, date: string): string {
  const prefix = prevDate === addDays(date, -1) ? '比昨天' : '比上次';
  return `${prefix} ${delta > 0 ? '+' : ''}${delta.toFixed(1)}`;
}

function goalLabel(type?: string): string {
  return ({ fat_loss: '减脂', muscle_gain: '增肌', maintain: '维持', endurance: '提升体能' } as Record<string, string>)[type ?? ''] ?? '尚未设置目标';
}
