import { useMemo, useState } from 'react';
import { Input, Picker, ScrollView, Switch, Text, View } from '@tarojs/components';
import Taro, { useDidShow, usePullDownRefresh } from '@tarojs/taro';
import { Close } from '@taroify/icons';
import { useAsync } from '@/hooks/useAsync';
import { useTabBarMask } from '@/hooks/useTabBarMask';
import { RoutePath } from '@/constants/routes';
import {
  activityApi, bodyApi, dataSourceApi, foodApi, mealComboApi, sleepApi, summaryApi, trendsApi, waterApi
} from '@/services';
import type { BodyMeasurement, FoodItem, FoodLog } from '@/services/types';
import { track } from '@/services/analytics';
import { addDays, dayDiff, localDayOf, mondayOf, parseDay, todayStr } from '@/utils/date';
import { getNavMetrics } from '@/utils/status-bar';
import { SLEEP_HOURS, fmtHours, sleepLabel } from '@/utils/sleep';
import {
  DAILY_NOTE_TAGS, loadDailyNote, loadRecordBodyPrefs, saveDailyNote, saveRecordBodyPrefs,
  type DailyNote, type RecordBodyPrefs
} from '@/utils/daily-notes';
import { confirmDelete, toast } from '@/utils/ui';
import { navigate } from '@/utils/nav';
import WeightSheet from '@/components/WeightSheet';
import WaterQuickAdd from '@/components/WaterQuickAdd';
import CardioQuickAdd from '@/components/CardioQuickAdd';
import ReminderTopUpBar from '@/components/ReminderTopUpBar';
import './index.scss';

type Meal = 'breakfast' | 'lunch' | 'dinner' | 'snack';

const NAV = getNavMetrics();
const BASE_MEALS: { key: Meal; label: string }[] = [
  { key: 'breakfast', label: '早餐' },
  { key: 'lunch', label: '午餐' },
  { key: 'dinner', label: '晚餐' }
];
const MEAL_LABEL: Record<Meal, string> = {
  breakfast: '早餐',
  lunch: '午餐',
  dinner: '晚餐',
  snack: '加餐'
};

interface LocalTrainLog {
  id?: string;
  date?: string;
  title?: string;
  dayName?: string;
  setsDone?: number;
  kcal?: number;
}

const girthValues = (m: BodyMeasurement) =>
  [m.waistCm, m.chestCm, m.hipCm, m.armCm, m.thighCm, ...Object.values(m.extras ?? {})];

export default function Record() {
  const today = todayStr();
  const [activeDate, setActiveDate] = useState(today);
  const [weekEnd, setWeekEnd] = useState(today);
  const isToday = activeDate === today;
  const prevDate = addDays(activeDate, -1);

  /* ---------- 7 日可翻周日历条 ---------- */
  const weekDates = useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDays(weekEnd, -6 + i)),
    [weekEnd]
  );
  const canNextWeek = weekEnd < today;

  const shiftWeek = (deltaDays: number) => {
    const nextEnd = addDays(weekEnd, deltaDays);
    const clampedEnd = nextEnd > today ? today : nextEnd;
    setWeekEnd(clampedEnd);
    const nextActive = addDays(activeDate, deltaDays);
    setActiveDate(nextActive > today ? today : nextActive);
  };

  const selectDate = (d: string) => {
    const clamped = d > today ? today : d;
    if (clamped !== activeDate) {
      track('record_date_switch', 'record', { date: clamped, isToday: clamped === today });
    }
    setActiveDate(clamped);
    if (clamped < addDays(weekEnd, -6) || clamped > weekEnd) {
      setWeekEnd(clamped > today ? today : clamped);
    }
    setNoteDraft(loadDailyNote(clamped));
  };

  /* ---------- 弹层与交互态 ---------- */
  const [quickText, setQuickText] = useState('');
  const [copyingMeal, setCopyingMeal] = useState<Meal | null>(null);
  const [mealModal, setMealModal] = useState<Meal | null>(null);
  const [showWeight, setShowWeight] = useState(false);
  const [showWater, setShowWater] = useState(false);
  const [waterBusy, setWaterBusy] = useState(false);
  const [waterQuickBusy, setWaterQuickBusy] = useState(false);
  const [waterBonus, setWaterBonus] = useState(0);
  const [showCardio, setShowCardio] = useState(false);
  const [syncingWeRun, setSyncingWeRun] = useState(false);
  const [showPrefs, setShowPrefs] = useState(false);
  const [bodyPrefs, setBodyPrefs] = useState<RecordBodyPrefs>(() => loadRecordBodyPrefs());
  const [noteDraft, setNoteDraft] = useState<DailyNote>(() => loadDailyNote(today));
  const [localTrains, setLocalTrains] = useState<LocalTrainLog[]>([]);

  useTabBarMask(showWeight || showWater || showCardio || mealModal != null || showPrefs);

  /* ---------- 按 activeDate 拉取当日 + 昨日三餐 + 身体测量 ---------- */
  const { data, loading, refresh } = useAsync(async () => {
    const [summary, food, foodPrev, acts, water, sleep, body, trend7] = await Promise.all([
      summaryApi.getDailySummary(activeDate).catch(() => null),
      foodApi.listFoodLogs(activeDate).catch(() => null),
      foodApi.listFoodLogs(prevDate).catch(() => null),
      activityApi.listActivities(activeDate).catch(() => null),
      waterApi.getWater(activeDate).catch(() => null),
      sleepApi.getSleep(activeDate).catch(() => null),
      bodyApi.listBodyMeasurements({ pageSize: 30 }).catch(() => null),
      trendsApi.getTrends(7).catch(() => null)
    ]);
    return { summary, food, foodPrev, acts, water, sleep, body, trend7 };
  }, [activeDate]);

  const loadLocalTrains = () => {
    try {
      const raw = Taro.getStorageSync('bodyos.training.logs');
      setLocalTrains(Array.isArray(raw) ? (raw as LocalTrainLog[]) : []);
    } catch {
      setLocalTrains([]);
    }
  };

  const refreshAll = () => {
    setWaterBonus(0);
    loadLocalTrains();
    setNoteDraft(loadDailyNote(activeDate));
    void refresh();
  };

  useDidShow(() => {
    track('record_view', 'record');
    try {
      const jump = Taro.getStorageSync('bodyos.record.jumpDate') as string;
      if (jump && /^\d{4}-\d{2}-\d{2}$/.test(jump)) {
        Taro.removeStorageSync('bodyos.record.jumpDate');
        selectDate(jump);
      }
    } catch { /* ignore */ }
    refreshAll();
  });

  usePullDownRefresh(async () => {
    setWaterBonus(0);
    loadLocalTrains();
    await refresh();
    Taro.stopPullDownRefresh();
  });

  /* ---------- 饮食与预算口径 ---------- */
  const foodLogs = data?.food?.items ?? [];
  const prevFoodLogs = data?.foodPrev?.items ?? [];
  const intakeKcal = Math.round(
    foodLogs.reduce((sum, l) => sum + l.totalCalories, 0) || (data?.summary?.intakeCalories ?? 0)
  );
  const proteinG = Math.round(
    foodLogs.reduce((sum, l) => sum + (l.proteinG ?? 0), 0) || (data?.summary?.nutrition?.proteinG ?? 0)
  );
  const macroTarget = data?.summary?.macroTarget ?? null;
  const budgetKcal = macroTarget?.calories ?? null;
  const remainKcal = budgetKcal != null ? Math.round(budgetKcal - intakeKcal) : null;

  // v1.4.0 周预算弹性视角：仅本周视图且本周已记 >= 2 天时展示，消除单日超标破罐破摔焦虑
  const weekFlexText = useMemo(() => {
    if (!isToday || !budgetKcal || !data?.trend7?.summaries?.length) return '';
    const mon = mondayOf(today);
    const logged = data.trend7.summaries.filter((s) => s.date >= mon && s.date <= today && s.intakeCalories > 0);
    if (logged.length < 2) return '';
    const sumIntake = logged.reduce((a, b) => a + b.intakeCalories, 0);
    const weekDiff = Math.round(budgetKcal * logged.length - sumIntake);
    const dow = parseDay(today).getDay(); // 0=周日, 1..6=周一..六
    const daysLeft = dow === 0 ? 0 : 7 - dow;
    if (remainKcal != null && remainKcal < 0) {
      if (weekDiff >= 0) {
        return `今日虽超 ${format(Math.abs(remainKcal))} kcal，本周仍有余量 +${format(weekDiff)} kcal · 节奏稳健`;
      }
      if (daysLeft > 0) {
        const perDay = Math.max(30, Math.round(Math.abs(weekDiff) / daysLeft));
        return `今日超 ${format(Math.abs(remainKcal))} kcal · 未来 ${daysLeft} 天每日少吃 ${format(perDay)} kcal 即可拉平`;
      }
    }
    if (weekDiff > 60) {
      return `本周累计余量 +${format(weekDiff)} kcal · 偶有聚餐也从容`;
    }
    return '';
  }, [isToday, budgetKcal, data?.trend7, today, remainKcal]);

  const logsByMeal = (m: Meal) => foodLogs.filter((l) => l.meal === m);
  const prevByMeal = (m: Meal) => prevFoodLogs.filter((l) => l.meal === m);
  const hasSnack = logsByMeal('snack').length > 0;
  const visibleMeals: { key: Meal; label: string }[] = hasSnack
    ? [...BASE_MEALS, { key: 'snack', label: '加餐' }]
    : BASE_MEALS;

  const goFood = (meal?: Meal, query?: string) => {
    const m = meal ?? defaultMealByHour();
    const qs = [`date=${activeDate}`, `meal=${m}`];
    if (query && query.trim()) qs.push(`q=${encodeURIComponent(query.trim())}`);
    navigate(`/${RoutePath.Food}?${qs.join('&')}`);
  };

  const handleQuickInputGo = () => {
    const q = quickText.trim();
    setQuickText('');
    goFood(defaultMealByHour(), q);
  };

  /** 照昨天记：一键复制前一天同餐次到 activeDate */
  const copyFromPrevDay = async (meal: Meal) => {
    if (copyingMeal) return;
    const prevList = prevByMeal(meal);
    if (!prevList.length) return;
    const items: FoodItem[] = prevList.flatMap((l) => l.items);
    if (!items.length) return;
    setCopyingMeal(meal);
    try {
      await foodApi.createFoodLog({
        meal,
        items,
        source: 'manual',
        loggedAt: isToday ? undefined : `${activeDate}T12:00:00+08:00`
      });
      track('record_copy_yesterday_meal', 'record', { meal });
      toast(`已照昨天记入${MEAL_LABEL[meal]}`);
      refreshAll();
    } catch {
      toast('复制失败，请重试', 'error');
    } finally {
      setCopyingMeal(null);
    }
  };

  const handleSaveCustomFood = async (it: FoodItem) => {
    try {
      await foodApi.saveCustomFood({
        name: it.name,
        amount: it.amount || '1 份',
        calories: it.calories,
        proteinG: it.proteinG,
        carbG: it.carbG,
        fatG: it.fatG
      });
      toast(`已将「${it.name}」存为常吃`);
    } catch {
      toast('保存失败，请重试', 'error');
    }
  };

  const handleDeleteFoodLog = async (id: string) => {
    const ok = await confirmDelete('删除这条饮食记录？', '删除后会同步重算当日热量与营养。');
    if (!ok) return;
    try {
      await foodApi.deleteFoodLog(id);
      toast('已删除');
      refreshAll();
    } catch {
      toast('删除失败，请重试', 'error');
    }
  };

  const handleSaveMealAsCombo = async (meal: Meal) => {
    const allItems = logsByMeal(meal).flatMap((l) => l.items);
    if (!allItems.length) return;
    const res = await Taro.showModal({
      title: '存为固定套餐',
      placeholderText: `例如：减脂${MEAL_LABEL[meal]}`,
      editable: true,
      confirmText: '保存'
    } as Parameters<typeof Taro.showModal>[0]) as { confirm: boolean; content?: string };
    if (!res.confirm) return;
    const name = (res.content || '').trim() || `我的${MEAL_LABEL[meal]}套餐`;
    try {
      await mealComboApi.createCombo({ name, mealHint: meal, items: allItems });
      track('meal_combo_save', 'record', { name, meal, count: allItems.length, from: 'record' });
      toast(`已存为「${name}」，下次记餐 1 键套用`);
    } catch (e) {
      toast((e as { message?: string })?.message || '保存失败', 'error');
    }
  };

  /* ---------- 身体指标 2×2 口径 ---------- */
  const bodyItems = data?.body?.items ?? [];
  const dayWeight = bodyItems.find((m) => m.weightKg != null && localDayOf(m.measuredAt) === activeDate) ?? null;
  const latestWeight = bodyItems.find((m) => m.weightKg != null) ?? null;
  const latestGirth = bodyItems.find((m) => girthValues(m).some((v) => v != null)) ?? null;
  const latestFat = bodyItems.find((m) => m.bodyFatPct != null) ?? null;
  const girthDaysAgo = latestGirth ? Math.max(0, dayDiff(localDayOf(latestGirth.measuredAt), today)) : null;

  const waterMl = (data?.water?.amountMl ?? data?.summary?.waterMl ?? 0) + waterBonus;
  const waterGoal = data?.water?.goalMl ?? data?.summary?.waterGoalMl ?? 2000;
  const sleepMinutes = data?.sleep?.minutes ?? data?.summary?.sleepMinutes ?? 0;

  const quickAddWater = () => {
    if (waterQuickBusy) return;
    setWaterQuickBusy(true);
    setWaterBonus((b) => b + 250);
    waterApi.addWater(250, activeDate)
      .then(() => {
        track('record_water_quick', 'record', { amountMl: 250, date: activeDate });
        toast('+250 ml');
        void refresh();
      })
      .catch(() => {
        setWaterBonus((b) => Math.max(0, b - 250));
        toast('打卡失败，请重试', 'error');
      })
      .finally(() => setWaterQuickBusy(false));
  };

  const pickSleep = (idx: number) => {
    const hours = SLEEP_HOURS[idx] ?? 7.5;
    sleepApi.setSleep(Math.round(hours * 60), activeDate)
      .then(() => {
        track('record_sleep_save', 'record', { hours, date: activeDate });
        toast(`已记 ${hours} 小时`);
        refreshAll();
      })
      .catch(() => toast('没记上，请重试', 'error'));
  };

  const toggleBodyFatPref = (show: boolean) => {
    const next = { ...bodyPrefs, showBodyFat: show };
    setBodyPrefs(next);
    saveRecordBodyPrefs(next);
  };

  /* ---------- 运动与步数实况 ---------- */
  const actItems = data?.acts?.items ?? [];
  const dayLocalTrains = localTrains.filter((l) => l.date === activeDate);
  const steps = data?.summary?.steps ?? 0;
  const stepGoal = data?.summary?.stepGoal ?? 8000;
  const activeKcal = Math.round(data?.summary?.activeCalories ?? 0);

  const handleSyncWeRun = async () => {
    if (syncingWeRun) return;
    setSyncingWeRun(true);
    try {
      await dataSourceApi.syncWechatRun();
      toast('微信步数已同步');
      refreshAll();
    } catch (e) {
      toast((e as { message?: string })?.message || '同步失败，请到数据源页检查授权', 'none');
    } finally {
      setSyncingWeRun(false);
    }
  };

  /* ---------- 当日备注标签 ---------- */
  const toggleNoteTag = (tag: string) => {
    const exists = noteDraft.tags.includes(tag);
    const nextTags = exists ? noteDraft.tags.filter((t) => t !== tag) : [...noteDraft.tags, tag];
    const next = { ...noteDraft, tags: nextTags };
    setNoteDraft(next);
    saveDailyNote(activeDate, next);
    track('record_note_tag', 'record', { tag, on: !exists, date: activeDate });
  };

  const updateNoteText = (val: string) => {
    const next = { ...noteDraft, note: val };
    setNoteDraft(next);
    saveDailyNote(activeDate, next);
  };

  const modalLogs: FoodLog[] = mealModal ? logsByMeal(mealModal) : [];

  return (
    <View className="record-v1">
      {/* ---------- 顶部深绿头图（动态胶囊避让 + 7 日翻周条 + 预算决策条） ---------- */}
      <View className="rc-hero" style={{ paddingTop: `${NAV.menuTop}px` }}>
        <View
          className="rc-nav"
          style={{ height: `${NAV.menuHeight}px`, paddingRight: `${NAV.rightInset}px` }}
        >
          <Text className="rc-title">记录</Text>
          <Picker mode="date" end={today} value={activeDate} onChange={(e) => selectDate(String(e.detail.value))}>
            <View className="rc-month-pill">
              <Text>{formatMonthDay(activeDate)} ▾</Text>
            </View>
          </Picker>
          {!isToday && (
            <View className="rc-today-btn" onClick={() => selectDate(today)}>
              <Text>回今天</Text>
            </View>
          )}
        </View>

        {/* 可左右翻周的 7 日日历滑轨 */}
        <View className="rc-week-strip">
          <View className="rc-wk-arrow" onClick={() => shiftWeek(-7)}>
            <Text>‹</Text>
          </View>
          <View className="rc-wk-days">
            {weekDates.map((d) => {
              const selected = d === activeDate;
              const isCurToday = d === today;
              return (
                <View
                  key={d}
                  className={`rc-wk-day${selected ? ' is-on' : ''}${isCurToday ? ' is-today' : ''}`}
                  onClick={() => selectDate(d)}
                >
                  <Text className="rc-wd-w">{weekdayChar(d)}</Text>
                  <Text className="rc-wd-d">{Number(d.slice(8, 10))}</Text>
                </View>
              );
            })}
          </View>
          <View
            className={`rc-wk-arrow${canNextWeek ? '' : ' is-disabled'}`}
            onClick={() => (canNextWeek ? shiftWeek(7) : undefined)}
          >
            <Text>›</Text>
          </View>
        </View>

        {/* 当日热量与蛋白决策条 */}
        <View className="rc-budget-bar">
          {remainKcal != null ? (
            <Text className="rc-bb-main">
              {remainKcal >= 0 ? `还可吃 ${format(remainKcal)} kcal` : `已超出 ${format(Math.abs(remainKcal))} kcal`}
            </Text>
          ) : (
            <Text className="rc-bb-main">已吃 {format(intakeKcal)} kcal</Text>
          )}
          <Text className="rc-bb-sub">
            已吃 {format(intakeKcal)}{budgetKcal ? `/${format(budgetKcal)}` : ''} · 蛋白 {proteinG}{macroTarget ? `/${macroTarget.proteinG}g` : 'g'}
            {data?.summary?.burnCalories != null ? ` · 运动消耗 ${Math.round(data.summary.burnCalories)}` : ''}
          </Text>
        </View>
        {weekFlexText && (
          <View
            className="rc-week-flex"
            onClick={() => track('record_weekly_budget_view', 'record')}
          >
            <Text className="rc-wf-t">{weekFlexText}</Text>
          </View>
        )}
      </View>

      <View className="rc-body">
        {isToday && logsByMeal('dinner').length > 0 && <ReminderTopUpBar source="dinner" />}
        {/* v1.5.0 零门槛查食物 / 防踩坑工具直达条（对标薄荷健康） */}
        <View className="rc-food-tools">
          {[
            { label: '搜食物热量', url: `/${RoutePath.Food}?date=${activeDate}`, key: 'food' },
            { label: '热量红黑榜', url: '/pages/food-rank/index', key: 'rank' },
            { label: '减脂食谱', url: `/${RoutePath.Recipes}`, key: 'recipes' },
            { label: '拍配料表', url: '/pages/ingredient/index', key: 'ingredient' }
          ].map((t) => (
            <Text
              key={t.key}
              className="rc-ft-pill"
              onClick={() => {
                track('record_tool_shortcut', 'record', { tool: t.key });
                navigate(t.url);
              }}
            >
              {t.label}
            </Text>
          ))}
        </View>
        {/* ---------- 主区 1：三餐记录（内嵌快记 + 展开明细 + 照昨天记） ---------- */}
        <View className="rc-card">
          <View className="rc-card-head">
            <Text className="rc-card-title">三餐记录</Text>
            <Text className="rc-card-link" onClick={() => goFood('snack')}>+ 加餐 · 食物库 ›</Text>
          </View>

          {/* 卡内一句话 / 拍照直记栏 */}
          <View className="rc-quick-food">
            <Input
              className="rc-qf-input"
              value={quickText}
              confirmType="done"
              placeholder="一句话记餐，如：牛肉面加卤蛋"
              onInput={(e) => setQuickText(e.detail.value)}
              onConfirm={handleQuickInputGo}
            />
            {quickText.trim() ? (
              <View className="rc-qf-btn is-primary" onClick={handleQuickInputGo}>
                <Text>识别</Text>
              </View>
            ) : (
              <View className="rc-qf-btn" onClick={() => goFood()}>
                <Text>拍照记餐</Text>
              </View>
            )}
          </View>

          {/* 早 / 午 / 晚（+ 有记录时自动长出加餐行） */}
          <View className="rc-meal-list">
            {visibleMeals.map((m) => {
              const list = logsByMeal(m.key);
              const kcal = Math.round(list.reduce((s, l) => s + l.totalCalories, 0));
              const names = list.flatMap((l) => l.items.map((it) => it.name));
              const prevList = prevByMeal(m.key);
              const prevKcal = Math.round(prevList.reduce((s, l) => s + l.totalCalories, 0));
              const hasLogged = list.length > 0;

              return (
                <View
                  key={m.key}
                  className="rc-meal-row"
                  onClick={() => (hasLogged ? setMealModal(m.key) : goFood(m.key))}
                >
                  <View className="rc-meal-copy">
                    <View className="rc-meal-top">
                      <Text className="rc-meal-name">{m.label}</Text>
                      {hasLogged && <Text className="rc-meal-kcal">{format(kcal)} kcal</Text>}
                    </View>
                    <Text className="rc-meal-desc">
                      {hasLogged
                        ? names.slice(0, 3).join(' · ') + (names.length > 3 ? ` 等 ${names.length} 样` : '')
                        : loading
                          ? '读取中…'
                          : '还没有记录'}
                    </Text>
                  </View>

                  {hasLogged ? (
                    <Text className="rc-meal-edit">明细 ›</Text>
                  ) : prevList.length > 0 ? (
                    <View
                      className={`rc-copy-pill${copyingMeal === m.key ? ' is-busy' : ''}`}
                      onClick={(e) => { e.stopPropagation(); void copyFromPrevDay(m.key); }}
                    >
                      <Text>照昨天记 · {prevKcal}</Text>
                    </View>
                  ) : (
                    <View
                      className="rc-add-pill"
                      onClick={(e) => { e.stopPropagation(); goFood(m.key); }}
                    >
                      <Text>+ 记</Text>
                    </View>
                  )}
                </View>
              );
            })}
          </View>
        </View>

        {/* ---------- 主区 2：身体记录 2×2 直操宫格（按生理周期诚实显示） ---------- */}
        <View className="rc-card">
          <View className="rc-card-head">
            <Text className="rc-card-title">身体记录</Text>
            <Text className="rc-card-link" onClick={() => setShowPrefs(true)}>显示项 ⚙</Text>
          </View>

          <View className="rc-body-grid">
            {/* 1. 体重 */}
            <View className="rc-bg-cell" onClick={() => setShowWeight(true)}>
              <View className="rc-bg-top">
                <Text className="rc-bg-lbl">体重</Text>
                <Text className="rc-bg-act">{dayWeight ? '改' : '+ 记'}</Text>
              </View>
              <Text className="rc-bg-val">
                {dayWeight?.weightKg != null
                  ? `${dayWeight.weightKg.toFixed(1)} kg`
                  : latestWeight?.weightKg != null
                    ? `${latestWeight.weightKg.toFixed(1)} kg`
                    : '未记录'}
              </Text>
              <Text className="rc-bg-sub">
                {dayWeight ? `${isToday ? '今天' : formatMonthDay(activeDate)}已称` : latestWeight ? '最近一次 · 点此记今天' : '早起空腹称最准'}
              </Text>
            </View>

            {/* 2. 饮水（角落独立 +250 胶囊，0 弹层加一杯） */}
            <View className="rc-bg-cell" onClick={() => setShowWater(true)}>
              <View className="rc-bg-top">
                <Text className="rc-bg-lbl">饮水</Text>
                <View
                  className={`rc-water-plus${waterQuickBusy ? ' is-busy' : ''}`}
                  onClick={(e) => { e.stopPropagation(); quickAddWater(); }}
                >
                  <Text>+250</Text>
                </View>
              </View>
              <Text className="rc-bg-val">{format(waterMl)} ml</Text>
              <Text className="rc-bg-sub">目标 {format(waterGoal)} ml{waterMl >= waterGoal ? ' · 已达标' : ''}</Text>
            </View>

            {/* 3. 睡眠（Picker 半小时步进） */}
            <Picker
              mode="selector"
              range={SLEEP_HOURS.map(sleepLabel)}
              value={Math.min(24, Math.round((sleepMinutes || 450) / 30))}
              onChange={(e) => pickSleep(Number(e.detail.value))}
            >
              <View className="rc-bg-cell">
                <View className="rc-bg-top">
                  <Text className="rc-bg-lbl">睡眠</Text>
                  <Text className="rc-bg-act">{sleepMinutes > 0 ? '改' : '+ 记'}</Text>
                </View>
                <Text className="rc-bg-val">{sleepMinutes > 0 ? `${fmtHours(sleepMinutes)} 小时` : '未记录'}</Text>
                <Text className="rc-bg-sub">{sleepMinutes > 0 ? '昨晚睡眠时长' : '点选昨晚睡了多久'}</Text>
              </View>
            </Picker>

            {/* 4. 围度（周频去焦虑：显示最近真实读数与距今天数） */}
            <View className="rc-bg-cell" onClick={() => navigate(`/${RoutePath.Measure}`)}>
              <View className="rc-bg-top">
                <Text className="rc-bg-lbl">腰围 / 围度</Text>
                <Text className="rc-bg-act">更新 ›</Text>
              </View>
              <Text className="rc-bg-val">
                {latestGirth?.waistCm != null ? `${latestGirth.waistCm} cm` : latestGirth ? '已量围度' : '未量过'}
              </Text>
              <Text className="rc-bg-sub">
                {girthDaysAgo == null
                  ? '每周量一次就够了'
                  : girthDaysAgo === 0
                    ? '今天刚更新'
                    : girthDaysAgo >= 7
                      ? `${girthDaysAgo} 天前 · 满一周可复测`
                      : `${girthDaysAgo} 天前 · 按周记录即可`}
              </Text>
            </View>

            {/* 可选扩展格：体脂率 */}
            {bodyPrefs.showBodyFat && (
              <View className="rc-bg-cell" onClick={() => navigate(`/${RoutePath.Measure}`)}>
                <View className="rc-bg-top">
                  <Text className="rc-bg-lbl">体脂率</Text>
                  <Text className="rc-bg-act">更新 ›</Text>
                </View>
                <Text className="rc-bg-val">{latestFat?.bodyFatPct != null ? `${latestFat.bodyFatPct}%` : '未记录'}</Text>
                <Text className="rc-bg-sub">{latestFat ? `${localDayOf(latestFat.measuredAt)} 测得` : '体脂秤或围度估算'}</Text>
              </View>
            )}
          </View>
        </View>

        {/* ---------- 主区 3：运动与步数实况（不重复摆催练按钮） ---------- */}
        <View className="rc-card">
          <View className="rc-card-head">
            <Text className="rc-card-title">运动与步数</Text>
            <Text className="rc-card-link" onClick={() => setShowCardio(true)}>+ 记运动</Text>
          </View>

          <View className="rc-act-list">
            {dayLocalTrains.map((t, idx) => (
              <View
                key={t.id || `tr-${idx}`}
                className="rc-act-row"
                onClick={() => navigate('/pkg-exercise/log-history/index')}
              >
                <View className="rc-act-copy">
                  <Text className="rc-act-name">力量训练 · {t.title || t.dayName || '完成训练'}</Text>
                  <Text className="rc-act-sub">{t.setsDone ? `完成 ${t.setsDone} 组` : '已计入当日消耗'}</Text>
                </View>
                <Text className="rc-act-kcal">{t.kcal ? `${Math.round(t.kcal)} kcal` : '详情 ›'}</Text>
              </View>
            ))}

            {actItems.map((a) => (
              <View key={a.id} className="rc-act-row" onClick={() => navigate(`/${RoutePath.Exercise}`)}>
                <View className="rc-act-copy">
                  <Text className="rc-act-name">{a.type}</Text>
                  <Text className="rc-act-sub">
                    {[
                      a.durationMin ? `${a.durationMin} 分钟` : '',
                      a.distanceM ? `${(a.distanceM / 1000).toFixed(2)} km` : ''
                    ].filter(Boolean).join(' · ') || '手动或自动同步'}
                  </Text>
                </View>
                <Text className="rc-act-kcal">{Math.round(a.calories ?? 0)} kcal</Text>
              </View>
            ))}

            <View className="rc-act-row" onClick={() => navigate(`/${RoutePath.DataSources}`)}>
              <View className="rc-act-copy">
                <Text className="rc-act-name">日常步数</Text>
                <Text className="rc-act-sub">
                  {steps > 0 ? `${format(steps)} / ${format(stepGoal)} 步 · 约 ${activeKcal} kcal` : '暂未同步微信运动步数'}
                </Text>
              </View>
              {isToday ? (
                <View
                  className={`rc-sync-pill${syncingWeRun ? ' is-busy' : ''}`}
                  onClick={(e) => { e.stopPropagation(); void handleSyncWeRun(); }}
                >
                  <Text>{syncingWeRun ? '同步中' : '↻ 同步'}</Text>
                </View>
              ) : (
                <Text className="rc-meal-edit">数据源 ›</Text>
              )}
            </View>
          </View>
        </View>

        {/* ---------- 主区 4：当日状态备注（同步至趋势页解释次日体重波动） ---------- */}
        <View className="rc-card rc-note-card">
          <View className="rc-note-head">
            <Text className="rc-note-title">状态备注</Text>
            <Text className="rc-note-hint">标记后趋势图会自动标注波动原因</Text>
          </View>
          <View className="rc-note-tags">
            {DAILY_NOTE_TAGS.map((tag) => {
              const on = noteDraft.tags.includes(tag);
              return (
                <View
                  key={tag}
                  className={`rc-ntag${on ? ' is-on' : ''}`}
                  onClick={() => toggleNoteTag(tag)}
                >
                  <Text>{tag}</Text>
                </View>
              );
            })}
          </View>
          <Input
            className="rc-note-input"
            value={noteDraft.note}
            maxlength={80}
            placeholder="顺手记一句，如：中午在外面吃咸了"
            onInput={(e) => updateNoteText(e.detail.value)}
          />
        </View>
      </View>

      {/* ---------- 弹层 1：本餐明细（查看、存为常吃、删除、补加） ---------- */}
      {mealModal && (
        <View className="rc-mask" onClick={() => setMealModal(null)}>
          <View
            className="rc-sheet"
            style={{ maxHeight: `calc(100vh - ${NAV.menuBottom + 12}px)` }}
            onClick={(e) => e.stopPropagation()}
          >
            <View className="rc-sheet-handle" />
            <View className="rc-sheet-head">
              <Text className="rc-sheet-title">{formatMonthDay(activeDate)} · {MEAL_LABEL[mealModal]}明细</Text>
              <View className="rc-sheet-x" onClick={() => setMealModal(null)}><Close size={14} /></View>
            </View>
            <ScrollView scrollY className="rc-sheet-scroll">
              <View className="rc-sheet-scroll__inner">
                {modalLogs.map((log) => (
                  <View key={log.id} className="rc-mlog-box">
                    {log.items.map((it, idx) => (
                      <View key={`${log.id}-${idx}`} className="rc-mlog-item">
                        <View className="rc-mlog-copy">
                          <Text className="rc-mlog-name">{it.name} {it.amount ? `· ${it.amount}` : ''}</Text>
                          <Text className="rc-mlog-sub">
                            {Math.round(it.calories)} kcal · 蛋{Math.round(it.proteinG)}g 碳{Math.round(it.carbG)}g 脂{Math.round(it.fatG)}g
                          </Text>
                        </View>
                        <Text className="rc-mlog-fav" onClick={() => void handleSaveCustomFood(it)}>存为常吃</Text>
                      </View>
                    ))}
                    <View className="rc-mlog-foot">
                      <Text className="rc-mlog-sum">本笔合计 {Math.round(log.totalCalories)} kcal</Text>
                      <Text className="rc-mlog-del" onClick={() => void handleDeleteFoodLog(log.id)}>删除本笔</Text>
                    </View>
                  </View>
                ))}
                <View className="rc-sheet-acts">
                  <View className="rc-sheet-sub" onClick={() => void handleSaveMealAsCombo(mealModal)}>
                    <Text>存为固定套餐</Text>
                  </View>
                  <View className="rc-sheet-cta" onClick={() => { const m = mealModal; setMealModal(null); goFood(m); }}>
                    <Text>+ 继续补加{MEAL_LABEL[mealModal]}</Text>
                  </View>
                </View>
              </View>
            </ScrollView>
          </View>
        </View>
      )}

      {/* ---------- 弹层 2：显示项管理 ---------- */}
      {showPrefs && (
        <View className="rc-mask" onClick={() => setShowPrefs(false)}>
          <View
            className="rc-sheet"
            style={{ maxHeight: `calc(100vh - ${NAV.menuBottom + 12}px)` }}
            onClick={(e) => e.stopPropagation()}
          >
            <View className="rc-sheet-handle" />
            <View className="rc-sheet-head">
              <Text className="rc-sheet-title">身体记录显示项</Text>
              <View className="rc-sheet-x" onClick={() => setShowPrefs(false)}><Close size={14} /></View>
            </View>
            <ScrollView scrollY className="rc-sheet-scroll">
              <View className="rc-sheet-scroll__inner">
                <View className="rc-pref-row">
                  <View className="rc-pref-copy">
                    <Text className="rc-pref-name">显示「体脂率」格</Text>
                    <Text className="rc-pref-sub">关闭仅隐藏入口，不会删除已记录的历史体脂数据</Text>
                  </View>
                  <Switch
                    checked={bodyPrefs.showBodyFat}
                    color="#0e7a5d"
                    onChange={(e) => toggleBodyFatPref(Boolean(e.detail.value))}
                  />
                </View>
              </View>
            </ScrollView>
          </View>
        </View>
      )}

      {/* ---------- 弹层 3：体重弹层（支持历史 activeDate 补记） ---------- */}
      <WeightSheet
        open={showWeight}
        date={activeDate}
        onClose={() => setShowWeight(false)}
        onSaved={() => { track('record_weight_save', 'record'); refreshAll(); }}
      />

      {/* ---------- 弹层 4：饮水自定义与清零 ---------- */}
      {showWater && (
        <View className="rc-mask" onClick={() => !waterBusy && setShowWater(false)}>
          <View
            className="rc-sheet"
            style={{ maxHeight: `calc(100vh - ${NAV.menuBottom + 12}px)` }}
            onClick={(e) => e.stopPropagation()}
          >
            <View className="rc-sheet-handle" />
            <View className="rc-sheet-head">
              <Text className="rc-sheet-title">{isToday ? '今天' : formatMonthDay(activeDate)}饮水打卡</Text>
              <View className="rc-sheet-x" onClick={() => !waterBusy && setShowWater(false)}><Close size={14} /></View>
            </View>
            <ScrollView scrollY className="rc-sheet-scroll">
              <View className="rc-sheet-scroll__inner">
                <WaterQuickAdd
                  date={activeDate}
                  dayName={isToday ? '今天' : formatMonthDay(activeDate)}
                  onBusy={setWaterBusy}
                  onSaved={() => refreshAll()}
                />
              </View>
            </ScrollView>
          </View>
        </View>
      )}

      {/* ---------- 弹层 5：补记有氧运动 ---------- */}
      <CardioQuickAdd
        open={showCardio}
        from="record"
        onClose={() => setShowCardio(false)}
        onSaved={() => { track('quick_done', 'record', { kind: 'cardio' }); refreshAll(); }}
      />
    </View>
  );
}

/* ---------- 小工具 ---------- */

function format(v?: number | null): string {
  return v == null ? '—' : Math.round(v).toLocaleString();
}

function formatMonthDay(date: string): string {
  const [, m, d] = date.split('-').map(Number);
  return `${m}月${d}日`;
}

function weekdayChar(date: string): string {
  return '日一二三四五六'[parseDay(date).getDay()];
}

function defaultMealByHour(): Meal {
  const h = new Date().getHours();
  if (h >= 5 && h < 10) return 'breakfast';
  if (h >= 10 && h < 15) return 'lunch';
  if (h >= 15 && h < 20) return 'dinner';
  return 'snack';
}
