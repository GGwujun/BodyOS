import { useEffect, useState } from 'react';
import { Image, Picker, ScrollView, Text, View } from '@tarojs/components';
import Taro, { useDidShow, usePullDownRefresh, useShareAppMessage, useShareTimeline } from '@tarojs/taro';
import { Close } from '@taroify/icons';
import { useAsync } from '@/hooks/useAsync';
import { useTabBarMask } from '@/hooks/useTabBarMask';
import { RoutePath, TAB_PAGES } from '@/constants/routes';
import { summaryApi, trendsApi, userApi, waterApi } from '@/services';
import { track } from '@/services/analytics';
import { addDays, parseDay, todayStr } from '@/utils/date';
import { currentTheme, onThemeSwitch } from '@/utils/theme';
import { getNavMetrics } from '@/utils/status-bar';
import { askWeekly, loadWeeklyStatus, type WeeklyPushState } from '@/utils/weekly-offer';
import { openBodyEditor } from '@/utils/profile-edit';
import { navigate, switchTab } from '@/utils/nav';
import { toast } from '@/utils/ui';
import WeightSheet from '@/components/WeightSheet';
import WaterQuickAdd from '@/components/WaterQuickAdd';
import CardioQuickAdd from '@/components/CardioQuickAdd';
import Spark from '@/components/Spark';
import BudgetRing from '@/components/BudgetRing';
import { HOME_ICONS, HOME_WAVES } from '@/assets/home';
import {
  TRAINING_LOGS_URL, TRAINING_PLAN_URL, digestView, loadTrainingDigest, type TrainingDigest
} from '@/utils/training-digest';
import { clearDraft, draftAlreadyDone, draftBrief, loadDraft, type WorkoutDraft } from '@/utils/workout-draft';
import './index.scss';

const NAV = getNavMetrics();
const STEP_GOAL_OPTIONS = [2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000, 12000, 15000, 20000];
const PLAN_BUILD_URL = '/pkg-exercise/plan-build/index?mode=tpl';
const DAILY_SHARE_URL = '/pkg-exercise/daily-share/index';

type StoredLog = { date?: string };

export default function Home() {
  const today = todayStr();
  const { data, loading, error, refresh } = useAsync(() => summaryApi.getDailySummary(today), [today]);

  useShareAppMessage(() => ({ title: '轻身记 · 记录饮食、运动和体重', path: '/pages/home/index' }));
  useShareTimeline(() => ({ title: '轻身记 · 记录饮食、运动和体重' }));

  /* ---------- 主题双轨（位图与 Canvas 按系统模式各取一份） ---------- */
  const [dark, setDark] = useState(() => currentTheme() === 'dark');
  useEffect(() => onThemeSwitch((m) => setDark(m === 'dark')), []);
  const pic = <T,>(day: T, night: T) => (dark ? night : day);
  const icons = dark ? HOME_ICONS.night : HOME_ICONS.day;

  /* ---------- 个人定额（步数 / 饮水） ---------- */
  const [stepGoalOverride, setStepGoalOverride] = useState<number | null>(null);
  const stepGoal = stepGoalOverride ?? data?.stepGoal ?? 8000;
  const waterGoal = data?.waterGoalMl ?? 2000;
  const [waterBonus, setWaterBonus] = useState(0);
  const [waterQuickBusy, setWaterQuickBusy] = useState(false);

  /* ---------- 近 7 天数据（支撑下滑半屏「这周」） ---------- */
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
  const todayWeight = weightForDate(today);
  const prevWeightPoint = sortedWeights.filter((w) => w.date < today).pop() ?? null;
  const todayWeightDelta = todayWeight != null && prevWeightPoint ? todayWeight - prevWeightPoint.weightKg : null;

  /* ---------- 今日训练状态 ---------- */
  const [digest, setDigest] = useState<TrainingDigest | null>(null);
  const [draft, setDraft] = useState<WorkoutDraft | null>(null);
  const [logs, setLogs] = useState<StoredLog[]>([]);
  const train = digestView(digest);
  const brief = draftBrief(draft);
  const weekLogs = logs.filter((l) => l.date && weekDates.includes(l.date));
  const todayTrains = logs.filter((l) => l.date === today);
  const lastPastDate = logs.map((l) => l.date).filter((d): d is string => !!d && d < today).sort().pop();
  const lastTrainText = lastPastDate ? `上次 ${monthDay(lastPastDate)}` : '';

  /* ---------- 周报微信订阅续航状态 ---------- */
  const [weeklyPush, setWeeklyPush] = useState<WeeklyPushState | null>(null);
  const [addFavTip, setAddFavTip] = useState<boolean>(() => {
    try { return !Taro.getStorageSync('bodyos.home.addfav_seen'); } catch { return false; }
  });

  /* ---------- 新手前 3 天 3 步轻清单（完成后永久隐藏） ---------- */
  const [starterDismissed, setStarterDismissed] = useState<boolean>(() => {
    try {
      return Boolean(Taro.getStorageSync('bodyos.starter.done'));
    } catch {
      return false;
    }
  });
  const firstSeenDate = (() => {
    try {
      const k = 'bodyos.first_seen_date';
      const v = String(Taro.getStorageSync(k) || '');
      if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
      Taro.setStorageSync(k, today);
      return today;
    } catch {
      return today;
    }
  })();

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

  const refreshAll = () => {
    setWaterBonus(0);
    loadLocal();
    void refresh();
    void trend.refresh();
    void loadWeeklyStatus().then(setWeeklyPush);
  };

  useDidShow(() => {
    track('home_view', 'home');
    refreshAll();
  });

  usePullDownRefresh(async () => {
    setWaterBonus(0);
    loadLocal();
    await Promise.all([refresh(), trend.refresh(), loadWeeklyStatus().then(setWeeklyPush)]);
    Taro.stopPullDownRefresh();
  });

  /* ---------- 底部弹层 ---------- */
  const [weightOpen, setWeightOpen] = useState(false);
  const [waterOpen, setWaterOpen] = useState(false);
  const [waterBusy, setWaterBusy] = useState(false);
  const [waterSaved, setWaterSaved] = useState(false);
  const [cardioOpen, setCardioOpen] = useState(false);
  useTabBarMask(weightOpen || waterOpen || cardioOpen);

  const go = (path: RoutePath) => (TAB_PAGES.includes(path) ? switchTab(`/${path}`) : navigate(`/${path}`));
  const failed = Boolean(error) && !loading;
  const profileIncomplete = !failed && data?.profileReady === false;

  const openFood = () => {
    track('quick_open', 'home', { kind: 'food' });
    go(RoutePath.Food);
  };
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
  const shareDaily = () => {
    track('home_share_card', 'home');
    navigate(DAILY_SHARE_URL);
  };

  /** 一键 +250ml 饮水（当场乐观累加，不弹窗打断） */
  const quickAddWater = () => {
    if (waterQuickBusy) return;
    setWaterQuickBusy(true);
    setWaterBonus((b) => b + 250);
    waterApi.addWater(250, today)
      .then(() => {
        track('quick_done', 'home', { kind: 'water', amountMl: 250 });
        toast('+250 ml');
        void refresh();
        void trend.refresh();
      })
      .catch(() => {
        setWaterBonus((b) => Math.max(0, b - 250));
        toast('打卡失败，请重试', 'error');
      })
      .finally(() => setWaterQuickBusy(false));
  };

  const openTraining = (href: string) => {
    track('home_training_click', 'home', { state: digest?.state ?? 'unknown' });
    navigate(href);
  };
  const switchToday = () => {
    track('home_training_switch', 'home', { state: digest?.state ?? 'unknown' });
    navigate(`${TRAINING_PLAN_URL}?switch=1`);
  };
  const resumeTraining = () => {
    track('home_training_resume', 'home', { sets: brief?.sets ?? 0 });
    navigate('/pkg-exercise/workout/index?resume=1');
  };
  const dropDraft = async () => {
    const { confirm } = await Taro.showModal({
      title: '放弃这场未完成训练？',
      content: '已勾选的组会被清掉，不能再恢复。',
      confirmText: '放弃',
      cancelText: '留着'
    });
    if (!confirm) return;
    track('home_training_resume_drop', 'home', { sets: brief?.sets ?? 0 });
    clearDraft();
    setDraft(null);
  };

  const updateStepGoal = (next: number) => {
    if (next === stepGoal) return;
    userApi.updateProfile({ stepGoal: next })
      .then(() => {
        setStepGoalOverride(next);
        track('home_step_goal_change', 'home', { goal: next });
        toast(`步数目标已设为 ${format(next)} 步`);
      })
      .catch(() => toast('没能保存，请重试', 'error'));
  };

  const handleRenewWeeklyPush = () => {
    if (!weeklyPush?.tmplId) return;
    askWeekly(
      { tmplId: weeklyPush.tmplId, isRenew: weeklyPush.enabled && weeklyPush.grants <= 0 },
      () => {
        toast('已开启下周一早报提醒');
        setWeeklyPush((prev) => (prev ? { ...prev, enabled: true, grants: prev.grants + 1 } : prev));
      }
    );
  };

  /* ---------- 首屏核心口径 ---------- */
  const intake = data?.intakeCalories ?? 0;
  const exerciseKcal = Math.round((data?.exerciseCalories ?? 0) + (data?.activeCalories ?? 0));
  const steps = data?.steps ?? 0;
  const waterMl = (data?.waterMl ?? 0) + waterBonus;
  const macroTarget = data?.macroTarget ?? trend.data?.macroTarget ?? null;
  const budgetKcal = macroTarget?.calories ?? null;

  const isNewUser = !loading && !failed && !!data
    && intake === 0 && steps === 0 && todayWeight == null && waterMl === 0 && !brief
    && !logs.length && (!digest || digest.state === 'none')
    && !!trend.data && trend.data.stats.recordDays === 0 && !weekWeights.length;

  const hasBudget = budgetKcal != null && budgetKcal > 0;
  const remainingKcal = hasBudget ? Math.round(budgetKcal - intake) : null;
  const overBudget = remainingKcal != null && remainingKcal < 0;
  const ringPct = hasBudget ? clampPct((intake / budgetKcal) * 100) : (intake > 0 ? 35 : 0);

  const proteinG = Math.round(data?.nutrition.proteinG ?? 0);
  const carbG = Math.round(data?.nutrition.carbG ?? 0);
  const fatG = Math.round(data?.nutrition.fatG ?? 0);
  const proteinPct = macroTarget?.proteinG ? clampPct((proteinG / macroTarget.proteinG) * 100) : 0;
  const carbPct = macroTarget?.carbG ? clampPct((carbG / macroTarget.carbG) * 100) : 0;
  const fatPct = macroTarget?.fatG ? clampPct((fatG / macroTarget.fatG) * 100) : 0;

  const mealCta = currentMealCta();
  const waterDone = waterMl >= waterGoal;
  const displayWeight = todayWeight ?? latestWeight;

  /* ---------- 下滑半屏「这周」口径 ---------- */
  const weekSteps = weekDates.map((d) => summaryByDate(d)?.steps ?? 0);
  const stepsAvg = Math.round(weekSteps.reduce((a, b) => a + b, 0) / 7);
  const recordDays = weekDates.filter((d) => {
    const s = summaryByDate(d);
    return !!((s && ((s.intakeCalories ?? 0) > 0 || (s.steps ?? 0) > 0 || (s.waterMl ?? 0) > 0)) || weightForDate(d) != null);
  }).length;

  // 合并力量训练 + 有氧活动总次数（不歧视纯有氧人群）
  const cardioCount = trend.data?.cardio?.count ?? 0;
  const weekMoveCount = weekLogs.length + cardioCount;

  // 7 日热量达标柱状条
  const weekCalBars = weekDates.map((d) => {
    const s = summaryByDate(d);
    const val = d === today ? Math.max(intake, s?.intakeCalories ?? 0) : (s?.intakeCalories ?? 0);
    const state: 'empty' | 'ok' | 'over' = val <= 0
      ? 'empty'
      : hasBudget && val > budgetKcal * 1.05
        ? 'over'
        : 'ok';
    return { date: d, val, state };
  });
  const maxWeekCal = Math.max(budgetKcal ?? 1800, ...weekCalBars.map((b) => b.val), 1);
  const calOkDays = weekCalBars.filter((b) => b.state === 'ok').length;

  const avgWeight = weekWeights.length
    ? weekWeights.reduce((a, w) => a + w.weightKg, 0) / weekWeights.length
    : null;
  const weightValues = weekWeights.map((w) => w.weightKg);

  const goal = data?.goal;
  const isWeightGoal = !!goal && goal.unit === 'kg' && (goal.type === 'fat_loss' || goal.type === 'muscle_gain');
  const goalPct = isWeightGoal ? clampPct(goal?.progress ?? 0) : 0;
  const goalClick = () => {
    if (!goal) navigate('/pages/onboarding/index?from=nav');
    else navigate('/pages/weight/index');
  };

  const reportScore = trend.data?.stats.avgScore;
  const needPushRenew = !!weeklyPush?.tmplId && (!weeklyPush.enabled || weeklyPush.grants <= 0);

  /* ---------- 首屏 Card 3：自适应今日训练卡 ---------- */
  const trainCard = (() => {
    if (digest == null || digest.state === 'none') {
      return (
        <View className="hm-card hm-train is-calm">
          <View className="hm-train-top">
            <View className="hm-train-copy">
              <Text className="hm-train-eyebrow">今日运动</Text>
              <Text className="hm-train-title">今天怎么动</Text>
              <Text className="hm-train-meta">快走、跑步或按周计划练，消耗会自动计入今日预算</Text>
            </View>
            <View className="hm-train-ico">
              <Image className="hm-train-img" src={icons.cardio} mode="aspectFit" />
            </View>
          </View>
          <View className="hm-train-actions">
            <View className="hm-btn is-soft" onClick={openCardio}>+ 记一次有氧</View>
            <Text className="hm-train-link" onClick={() => openTraining(PLAN_BUILD_URL)}>制定训练计划 ›</Text>
          </View>
        </View>
      );
    }

    if (digest.state === 'rest' || digest.state === 'off') {
      return (
        <View className="hm-card hm-train is-calm">
          <View className="hm-train-top">
            <View className="hm-train-copy">
              <Text className="hm-train-eyebrow">今日运动</Text>
              <Text className="hm-train-title">{digest.state === 'rest' ? '今天休息日' : '今天已请假'}</Text>
              <Text className="hm-train-meta">
                {digest.title ? `下次练「${digest.title}」· 今天可散步或轻松有氧` : '让肌肉充分恢复，也可以顺手散散步'}
              </Text>
            </View>
            <View className="hm-train-ico">
              <Image className="hm-train-img" src={icons.moon} mode="aspectFit" />
            </View>
          </View>
          <View className="hm-train-actions">
            <View className="hm-btn is-soft" onClick={openCardio}>+ 记一次有氧</View>
            <Text className="hm-train-link" onClick={switchToday}>今天改练 ›</Text>
          </View>
        </View>
      );
    }

    if (digest.state === 'done') {
      return (
        <View className="hm-card hm-train is-calm">
          <View className="hm-train-top">
            <View className="hm-train-copy">
              <Text className="hm-train-eyebrow">今日运动 · 已完成</Text>
              <Text className="hm-train-title">{digest.title ? `今天练完了 · ${digest.title}` : '今天训练已完成'}</Text>
              <Text className="hm-train-meta">
                消耗已自动计入今日{todayTrains.length ? ` · 共 ${todayTrains.length} 条记录` : ''}
              </Text>
            </View>
            <View className="hm-train-ico">
              <Image className="hm-train-img" src={icons.train} mode="aspectFit" />
            </View>
          </View>
          <View className="hm-train-actions">
            <View className="hm-btn is-soft" onClick={() => openTraining(TRAINING_LOGS_URL)}>看本次记录</View>
            <Text className="hm-train-link" onClick={() => openTraining(TRAINING_PLAN_URL)}>看计划 ›</Text>
          </View>
        </View>
      );
    }

    const title = digest.title ? `今天练 · ${digest.title}` : '今天计划训练';
    const meta = [
      digest.reassigned ? '已调整为今日' : '',
      digest.items.length ? `${digest.items.length} 个动作` : '',
      digest.estMin > 0 ? `约 ${digest.estMin} 分钟` : '',
      lastTrainText
    ].filter(Boolean).join(' · ');

    return (
      <View className="hm-train is-hero">
        <View className="hm-train-top">
          <View className="hm-train-copy">
            <Text className="hm-train-eyebrow">今日运动</Text>
            <Text className="hm-train-title">{title}</Text>
            <Text className="hm-train-meta">{meta || '按计划开始'}</Text>
          </View>
          <View className="hm-train-ico">
            <Image className="hm-train-img" src={icons.train} mode="aspectFit" />
          </View>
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
            {brief ? '接着练' : digest.dayKey ? '开始训练' : '看今天计划'}
          </View>
          <Text className="hm-train-link" onClick={() => openTraining(TRAINING_PLAN_URL)}>看计划 ›</Text>
        </View>
      </View>
    );
  })();

  return (
    <View className="home-page">
      {/* ---------- 深绿沉浸头图（严格动态避让微信右上角胶囊） ---------- */}
      <View className="hm-hero" style={{ paddingTop: `${NAV.menuTop}px` }}>
        <View
          className="hm-hero-top"
          style={{ height: `${NAV.menuHeight}px`, paddingRight: `${NAV.rightInset}px` }}
        >
          <Text className="hm-brand">轻身记</Text>
          {addFavTip && (
            <View
              className="hm-addfav-tip"
              onClick={() => {
                try { Taro.setStorageSync('bodyos.home.addfav_seen', 1); } catch { /* ignore */ }
                setAddFavTip(false);
              }}
            >
              <Text>点右侧 ··· 添加到我的小程序 ✕</Text>
            </View>
          )}
        </View>

        <View className="hm-hero-main">
          <View className="hm-hero-left">
            <Text className="hm-hero-title">今天</Text>
            <Text className="hm-hero-meta">{formatDate(today)} · {weekday(today)}</Text>
            {data?.streak && data.streak.currentDays >= 2 && (
              <Text className="hm-streak-pill">连续 {data.streak.currentDays} 天</Text>
            )}
          </View>
          {!isNewUser && (
            <View className="hm-share-pill" onClick={shareDaily}>
              <Text>分享卡 ›</Text>
            </View>
          )}
        </View>

        <Image className="hm-hero-wave" src={pic(HOME_WAVES.day, HOME_WAVES.night)} mode="scaleToFill" />
      </View>

      <View className="hm-content">
        {error && !loading && (
          <View className="hm-notice" onClick={refreshAll}>
            <View className="hm-notice-dot" />
            <Text>数据暂未更新，点此重试</Text>
          </View>
        )}

        {/* v1.3.0 断签温和挽回条（仅昨天漏记且前天有记时条件展示，平时不占首屏高度） */}
        {!loading && data?.streak?.canRecoverYesterday && (
          <View
            className="hm-recover-bar"
            onClick={() => {
              track('streak_recover_click', 'home', { recoverableDays: data.streak?.recoverableDays ?? 0 });
              try { Taro.setStorageSync('bodyos.record.jumpDate', addDays(today, -1)); } catch { /* ignore */ }
              go(RoutePath.Record);
            }}
          >
            <View className="hm-recover-copy">
              <Text className="hm-recover-t">
                昨天漏记了 · 补记 1 笔可接续 {data.streak.recoverableDays} 天
              </Text>
              <Text className="hm-recover-s">点此直达昨天补记一餐或体重</Text>
            </View>
            <Text className="hm-recover-btn">去补记 ›</Text>
          </View>
        )}

        {/* ---------- 首屏 Card 1：今日热量预算环 + 通栏三大营养素 ---------- */}
        <View className="hm-card hm-budget-card">
          <View className="hm-budget-top">
            <View className="hm-ring-wrap" onClick={openFood}>
              <BudgetRing
                canvasId="home-budget-ring"
                pct={ringPct}
                over={overBudget}
                empty={loading || failed || (!hasBudget && intake === 0)}
              />
              <View className="hm-ring-center">
                <Text className={`hm-ring-cap${overBudget ? ' is-warn' : ''}`}>
                  {hasBudget ? (overBudget ? '已超预算' : '还可吃') : '今日已吃'}
                </Text>
                <Text className={`hm-ring-num${overBudget ? ' is-warn' : ''}`}>
                  {loading || failed
                    ? '—'
                    : hasBudget && remainingKcal != null
                      ? format(Math.abs(remainingKcal))
                      : format(intake)}
                </Text>
                <Text className="hm-ring-unit">kcal</Text>
              </View>
            </View>

            <View className="hm-budget-metrics">
              <View className="hm-bm-row" onClick={openFood}>
                <Text className="hm-bm-label">已吃热量</Text>
                <View className="hm-bm-val-wrap">
                  <Text className="hm-bm-val">{failed ? '—' : format(intake)}</Text>
                  <Text className="hm-bm-sub">{hasBudget ? ` / ${format(budgetKcal)} kcal` : ' kcal'}</Text>
                </View>
              </View>

              <View
                className="hm-bm-row"
                onClick={() => (profileIncomplete ? openBodyEditor() : go(RoutePath.Exercise))}
              >
                <Text className="hm-bm-label">运动消耗</Text>
                <View className="hm-bm-val-wrap">
                  <Text className="hm-bm-val">{failed ? '—' : format(exerciseKcal)}</Text>
                  <Text className="hm-bm-sub">{profileIncomplete ? ' · 补资料 ›' : ' kcal'}</Text>
                </View>
              </View>

              {!hasBudget && !loading && (
                <Text
                  className="hm-bm-setup"
                  onClick={() => (profileIncomplete ? openBodyEditor() : navigate('/pages/onboarding/index?from=nav'))}
                >
                  {profileIncomplete ? '补全身体资料后自动算每日预算 ›' : '设定目标获取每日热量预算 ›'}
                </Text>
              )}
            </View>
          </View>

          {/* 卡底通栏三列宏量营养素（12px 舒展可读） */}
          <View className="hm-macros-strip" onClick={openFood}>
            <View className="hm-mc-col">
              <View className="hm-mc-head">
                <Text className="hm-mc-name">蛋白质</Text>
                <Text className="hm-mc-num">
                  {proteinG}
                  <Text className="hm-mc-goal">{macroTarget ? `/${macroTarget.proteinG}g` : 'g'}</Text>
                </Text>
              </View>
              <View className="hm-mc-bar">
                <View className="hm-mc-fill is-protein" style={{ width: `${proteinPct}%` }} />
              </View>
            </View>

            <View className="hm-mc-col">
              <View className="hm-mc-head">
                <Text className="hm-mc-name">碳水</Text>
                <Text className="hm-mc-num">
                  {carbG}
                  <Text className="hm-mc-goal">{macroTarget ? `/${macroTarget.carbG}g` : 'g'}</Text>
                </Text>
              </View>
              <View className="hm-mc-bar">
                <View className="hm-mc-fill is-carb" style={{ width: `${carbPct}%` }} />
              </View>
            </View>

            <View className="hm-mc-col">
              <View className="hm-mc-head">
                <Text className="hm-mc-name">脂肪</Text>
                <Text className="hm-mc-num">
                  {fatG}
                  <Text className="hm-mc-goal">{macroTarget ? `/${macroTarget.fatG}g` : 'g'}</Text>
                </Text>
              </View>
              <View className="hm-mc-bar">
                <View className="hm-mc-fill is-fat" style={{ width: `${fatPct}%` }} />
              </View>
            </View>
          </View>
        </View>

        {/* ---------- 首屏 Card 2：今日记录合卡（合并四快捷与四清单） ---------- */}
        <View className="hm-card hm-today-card">
          <View className="hm-card-head">
            <Text className="hm-card-title">今日记录</Text>
            <View className="hm-card-head-ops">
              <Text className="hm-combo-link" onClick={openFood}>固定套餐 ›</Text>
              <Text className="hm-card-link" onClick={() => go(RoutePath.Record)}>记录明细 ›</Text>
            </View>
          </View>

          <View className="hm-rec-list">
            {/* 1. 三餐饮食 */}
            <View className="hm-rec-row" onClick={openFood}>
              <View className="hm-rec-ico">
                <Image className="hm-rec-img" src={icons.food} mode="aspectFit" />
              </View>
              <View className="hm-rec-copy">
                <Text className="hm-rec-title">三餐饮食</Text>
                <Text className="hm-rec-sub">
                  {failed ? '暂未读取' : intake > 0 ? `已记 ${format(intake)} kcal · 蛋白 ${proteinG}g` : '今天还没有记餐'}
                </Text>
              </View>
              <View className="hm-rec-pill is-primary">
                <Text>{mealCta}</Text>
              </View>
            </View>

            {/* 2. 饮水打卡（行尾 +250ml 一键累加，点行身开弹层自定义） */}
            <View className="hm-rec-row" onClick={openWater}>
              <View className="hm-rec-ico is-sky">
                <Image className="hm-rec-img" src={icons.drop} mode="aspectFit" />
              </View>
              <View className="hm-rec-copy">
                <Text className="hm-rec-title">饮水打卡</Text>
                <Text className="hm-rec-sub">
                  {failed ? '暂未读取' : `${format(waterMl)} / ${format(waterGoal)} ml${waterDone ? ' · 已达标' : ''}`}
                </Text>
              </View>
              <View
                className={`hm-rec-pill is-sky${waterQuickBusy ? ' is-busy' : ''}`}
                onClick={(e) => { e.stopPropagation(); quickAddWater(); }}
              >
                <Text>+250</Text>
              </View>
            </View>

            {/* 3. 今日体重 */}
            <View className="hm-rec-row" onClick={openWeight}>
              <View className="hm-rec-ico">
                <Image className="hm-rec-img" src={icons.scale} mode="aspectFit" />
              </View>
              <View className="hm-rec-copy">
                <Text className="hm-rec-title">今日体重</Text>
                <Text className="hm-rec-sub">
                  {failed
                    ? '暂未读取'
                    : todayWeight != null
                      ? `${todayWeight.toFixed(1)} kg${todayWeightDelta != null ? ` · ${weightDeltaLabel(todayWeightDelta, prevWeightPoint?.date ?? null, today)}` : ''}`
                      : displayWeight != null
                        ? `最近 ${displayWeight.toFixed(1)} kg · 今天未称`
                        : '还没记过体重'}
                </Text>
              </View>
              <View className="hm-rec-pill">
                <Text>{todayWeight != null ? '改体重' : '+ 记体重'}</Text>
              </View>
            </View>

            {/* 4. 步数与有氧 */}
            <View className="hm-rec-row" onClick={() => go(RoutePath.DataSources)}>
              <View className="hm-rec-ico is-sky">
                <Image className="hm-rec-img" src={icons.steps} mode="aspectFit" />
              </View>
              <View className="hm-rec-copy">
                <Text className="hm-rec-title">步数与有氧</Text>
                <Text className="hm-rec-sub">
                  {failed ? '暂未读取' : steps > 0 ? `${format(steps)} / ${format(stepGoal)} 步` : '连接微信运动自动同步步数'}
                </Text>
              </View>
              <View
                className="hm-rec-pill"
                onClick={(e) => { e.stopPropagation(); openCardio(); }}
              >
                <Text>+ 有氧</Text>
              </View>
            </View>
          </View>
        </View>

        {/* ---------- 首屏 Card 3：自适应今日训练卡 ---------- */}
        {trainCard}

        {/* ---------- 下滑半屏区：这周（2 张高价值周复盘卡） ---------- */}
        {!isNewUser && (
          <View className="hm-week-zone">
            <View className="hm-zone-head">
              <Text className="hm-zone-title">这周</Text>
              <Text className="hm-zone-sub">{monthDay(weekStart)}–{monthDay(today)} · 近 7 天</Text>
            </View>

            {/* 下滑 Card 1：体重与目标总进度 */}
            <View className="hm-card hm-weight-card">
              <View className="hm-card-head">
                <Text className="hm-card-title">体重与目标</Text>
                <Text className="hm-card-link" onClick={() => go(RoutePath.Trends)}>趋势页 ›</Text>
              </View>
              {weekWeights.length ? (
                <>
                  <View className="hm-wt-main">
                    <View className="hm-wt-nums">
                      <View className="hm-wt-now">
                        <Text className="hm-wt-val">{(latestWeight ?? weekWeights[weekWeights.length - 1].weightKg).toFixed(1)}</Text>
                        <Text className="hm-wt-unit">kg</Text>
                        {weightChange7 != null && Math.abs(weightChange7) >= 0.05 && (
                          <Text className={`hm-wt-delta${weightChange7 > 0 ? ' is-up' : ''}`}>
                            {weightChange7 < 0 ? '↓' : '↑'}{Math.abs(weightChange7).toFixed(1)}
                          </Text>
                        )}
                      </View>
                      <Text className="hm-wt-avg">7 天均重 {(avgWeight ?? 0).toFixed(1)} kg</Text>
                    </View>
                    <View className="hm-spark">
                      <Spark values={weightValues} canvasId="home-weight-spark" height={48} />
                    </View>
                  </View>

                  <View className="hm-goal-box" onClick={goalClick}>
                    <View className="hm-goal-top">
                      <Text className="hm-goal-lbl">
                        {goal
                          ? isWeightGoal
                            ? `阶段目标：${goal.type === 'fat_loss' ? '减重' : '增重'} ${goal.targetValue} kg`
                            : `当前阶段：${goalLabel(goal.type)}`
                          : '还没有阶段目标'}
                      </Text>
                      <Text className="hm-goal-pct">
                        {isWeightGoal ? `已完成 ${goalPct}%` : goal ? '看详情 ›' : '去设定 ›'}
                      </Text>
                    </View>
                    {isWeightGoal && (
                      <View className="hm-goal-bar">
                        <View className="hm-goal-bar__fill" style={{ width: `${goalPct}%` }} />
                      </View>
                    )}
                  </View>
                </>
              ) : (
                <View className="hm-empty-row" onClick={openWeight}>
                  <Text className="hm-empty-txt">本周还没有体重记录</Text>
                  <Text className="hm-empty-go">去记一笔 ›</Text>
                </View>
              )}
            </View>

            {/* 下滑 Card 2：本周达成（7 日热量达标柱 + 运动/步数/连记三格 + 周报提醒） */}
            <View className="hm-card hm-week-card">
              <View className="hm-card-head">
                <Text className="hm-card-title">本周达成</Text>
                <Text className="hm-card-link" onClick={() => go(RoutePath.WeeklyReport)}>看周报 ›</Text>
              </View>

              <View className="hm-cal-week">
                <View className="hm-cw-meta">
                  <Text className="hm-cw-title">7 日热量控制</Text>
                  <Text className="hm-cw-sub">
                    {hasBudget ? `达标 ${calOkDays}/7 天 · 预算 ${format(budgetKcal)} kcal` : `已记录 ${weekCalBars.filter((b) => b.val > 0).length}/7 天`}
                  </Text>
                </View>
                <View className="hm-cw-bars">
                  {weekCalBars.map((b) => {
                    const h = b.val > 0 ? Math.max(18, Math.round((b.val / maxWeekCal) * 100)) : 10;
                    return (
                      <View key={b.date} className="hm-cw-col">
                        <View className="hm-cw-track">
                          <View className={`hm-cw-bar is-${b.state}`} style={{ height: `${h}%` }} />
                        </View>
                        <Text className={`hm-cw-day${b.date === today ? ' is-today' : ''}`}>
                          {weekdayChar(b.date)}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              </View>

              <View className="hm-wk-kpis">
                <View className="hm-wk-kpi" onClick={() => go(RoutePath.Training)}>
                  <Text className="hm-wk-kval">{weekMoveCount} 次</Text>
                  <Text className="hm-wk-klbl">本周运动</Text>
                </View>
                <Picker
                  mode="selector"
                  range={STEP_GOAL_OPTIONS.map((v) => `${format(v)} 步`)}
                  value={STEP_GOAL_OPTIONS.indexOf(stepGoal) >= 0 ? STEP_GOAL_OPTIONS.indexOf(stepGoal) : 6}
                  onChange={(e) => updateStepGoal(STEP_GOAL_OPTIONS[Number(e.detail.value)] ?? stepGoal)}
                >
                  <View className="hm-wk-kpi">
                    <Text className="hm-wk-kval">{format(stepsAvg)}</Text>
                    <Text className="hm-wk-klbl">日均步数 · 改</Text>
                  </View>
                </Picker>
                <View className="hm-wk-kpi" onClick={() => go(RoutePath.Record)}>
                  <Text className="hm-wk-kval">{recordDays}/7 天</Text>
                  <Text className="hm-wk-klbl">已打卡</Text>
                </View>
              </View>

              <View className="hm-wk-report" onClick={() => go(RoutePath.WeeklyReport)}>
                <View className="hm-wr-score">
                  <Text>{reportScore == null ? '—' : reportScore}</Text>
                </View>
                <View className="hm-wr-copy">
                  <Text className="hm-wr-title">每周健康报告</Text>
                  <Text className="hm-wr-sub">
                    {recordDays > 0 ? `记了 ${recordDays} 天 · 运动 ${weekMoveCount} 次` : '记满几天后自动生成'}
                  </Text>
                </View>
                {needPushRenew ? (
                  <View
                    className="hm-wr-renew"
                    onClick={(e) => { e.stopPropagation(); handleRenewWeeklyPush(); }}
                  >
                    <Text>{weeklyPush?.enabled ? '续订提醒 +' : '周一提醒 +'}</Text>
                  </View>
                ) : (
                  <Text className="hm-wr-link">查看 ›</Text>
                )}
              </View>
            </View>
          </View>
        )}

        {/* v1.4.0 新手前 3 天 3 步轻清单（全部完成后永久自动收起，老用户零感知） */}
        {(() => {
          if (starterDismissed || !data) return null;
          const ageDays = Math.round(
            (new Date(`${today}T00:00:00`).getTime() - new Date(`${firstSeenDate}T00:00:00`).getTime()) / 86400000
          );
          if (ageDays > 3 || (data.streak?.longestDays ?? 0) >= 3) return null;
          const stepFood = (data.intakeCalories ?? 0) > 0 || (data.streak?.currentDays ?? 0) > 0;
          const stepWeight = todayWeight != null || latestWeight != null;
          const stepPlan = Boolean(digest && digest.state !== 'none');
          const doneCount = (stepFood ? 1 : 0) + (stepWeight ? 1 : 0) + (stepPlan ? 1 : 0);
          if (doneCount === 3) {
            try { Taro.setStorageSync('bodyos.starter.done', 1); } catch { /* ignore */ }
            track('home_starter_complete', 'activation');
            return null;
          }
          return (
            <View className="hm-card hm-starter">
              <View className="hm-card-head">
                <Text className="hm-card-title">快速上手（{doneCount}/3）</Text>
                <Text className="hm-card-sub">完成后自动隐藏</Text>
              </View>
              <View className="hm-starter-list">
                <View
                  className="hm-starter-row"
                  onClick={() => {
                    if (stepFood) return;
                    track('home_starter_step_click', 'activation', { step: 'food' });
                    navigate(`/${RoutePath.Food}?date=${today}`);
                  }}
                >
                  <View className="hm-st-left">
                    <Text className={`hm-st-dot${stepFood ? ' is-done' : ''}`}>{stepFood ? '✓' : '1'}</Text>
                    <Text className={`hm-st-name${stepFood ? ' is-done' : ''}`}>记下第一餐</Text>
                  </View>
                  <Text className={stepFood ? 'hm-st-done' : 'hm-st-go'}>{stepFood ? '已完成' : '去记餐 ›'}</Text>
                </View>
                <View
                  className="hm-starter-row"
                  onClick={() => {
                    if (stepWeight) return;
                    track('home_starter_step_click', 'activation', { step: 'weight' });
                    setWeightOpen(true);
                  }}
                >
                  <View className="hm-st-left">
                    <Text className={`hm-st-dot${stepWeight ? ' is-done' : ''}`}>{stepWeight ? '✓' : '2'}</Text>
                    <Text className={`hm-st-name${stepWeight ? ' is-done' : ''}`}>记一次初始体重</Text>
                  </View>
                  <Text className={stepWeight ? 'hm-st-done' : 'hm-st-go'}>{stepWeight ? '已完成' : '去称重 ›'}</Text>
                </View>
                <View
                  className="hm-starter-row"
                  onClick={() => {
                    if (stepPlan) return;
                    track('home_starter_step_click', 'activation', { step: 'plan' });
                    openTraining(PLAN_BUILD_URL);
                  }}
                >
                  <View className="hm-st-left">
                    <Text className={`hm-st-dot${stepPlan ? ' is-done' : ''}`}>{stepPlan ? '✓' : '3'}</Text>
                    <Text className={`hm-st-name${stepPlan ? ' is-done' : ''}`}>挑一套起步运动计划</Text>
                  </View>
                  <Text className={stepPlan ? 'hm-st-done' : 'hm-st-go'}>{stepPlan ? '已完成' : '去挑选 ›'}</Text>
                </View>
              </View>
            </View>
          );
        })()}
      </View>

      {/* ---------- 底部快捷弹层 ---------- */}
      <WeightSheet
        open={weightOpen}
        history={false}
        date={today}
        onClose={() => setWeightOpen(false)}
        onSaved={() => {
          track('quick_done', 'home', { kind: 'weight' });
          refreshAll();
        }}
      />

      {waterOpen && (
        <View className="hm-mask" onClick={closeWater}>
          <View
            className="hm-sheet"
            style={{ maxHeight: `calc(100vh - ${NAV.menuBottom + 12}px)` }}
            onClick={(e) => e.stopPropagation()}
          >
            <View className="hm-sheet-handle" />
            <View className="hm-sheet-head">
              <Text className="hm-sheet-title">饮水打卡</Text>
              <View className="hm-sheet-x" onClick={closeWater}>
                <Close size={14} />
              </View>
            </View>
            <ScrollView scrollY className="hm-sheet-scroll">
              <View className="hm-sheet-scroll__inner">
                <WaterQuickAdd
                  date={today}
                  dayName="今天"
                  onBusy={setWaterBusy}
                  onSaved={() => {
                    setWaterSaved(true);
                    track('quick_done', 'home', { kind: 'water' });
                    refreshAll();
                  }}
                />
              </View>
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
          refreshAll();
        }}
      />
    </View>
  );
}

/* ---------- 工具函数 ---------- */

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

function currentMealCta(): string {
  const h = new Date().getHours();
  if (h >= 5 && h < 10) return '+ 记早餐';
  if (h >= 10 && h < 15) return '+ 记午餐';
  if (h >= 15 && h < 20) return '+ 记晚餐';
  return '+ 记加餐';
}

function weightDeltaLabel(delta: number, prevDate: string | null, date: string): string {
  const prefix = prevDate === addDays(date, -1) ? '比昨天' : '比上次';
  return `${prefix} ${delta > 0 ? '+' : ''}${delta.toFixed(1)}`;
}

function goalLabel(type?: string): string {
  return ({ fat_loss: '减脂', muscle_gain: '增肌', maintain: '维持', endurance: '提升体能' } as Record<string, string>)[type ?? ''] ?? '健康管理';
}
