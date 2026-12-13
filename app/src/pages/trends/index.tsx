import { useMemo, useState } from 'react';
import { View, Text } from '@tarojs/components';
import Taro, { useDidShow, usePullDownRefresh } from '@tarojs/taro';
import { useAsync } from '@/hooks/useAsync';
import Screen from '@/components/Screen';
import LineChart from '@/components/LineChart';
import CalibrateCard from '@/components/CalibrateCard';
import { trendsApi } from '@/services';
import { track } from '@/services/analytics';
import type { TrendDay } from '@/services/trends';
import { RoutePath } from '@/constants/routes';
import { addDays, todayStr } from '@/utils/date';
import { valueText } from '@/utils/chart';
import { loadAllDailyNotes, type DailyNote } from '@/utils/daily-notes';
import { loadTrainingProgress, progressView, type TrainingProgress } from '@/utils/training-progress';
import { avgMacros, anyMacros, proteinShortBy } from '@/utils/nutrition';
import { getNavMetrics } from '@/utils/status-bar';
import { THEME } from '@/constants/theme';
import { navigate, switchTab } from '@/utils/nav';
import './index.scss';

const NAV = getNavMetrics();

const RANGES: { value: number; label: string }[] = [
  { value: 7, label: '近 7 天' },
  { value: 30, label: '近 30 天' },
  { value: 90, label: '近 90 天' },
  { value: 365, label: '全部' }
];

interface BarBucket {
  key: string;
  label: string;
  sub: string;
  avgKcal: number;
  over: boolean;
}

/**
 * 趋势主 Tab (V1.0)
 * 单一时间窗统领全页四层因果流:
 * 1. 体重、均重与围度变化（联动记录页状态标签）
 * 2. 饮食热量与营养（多粒度带数柱图 + 三大营养素诊断格）
 * 3. 运动与日常恢复 2×2 矩阵
 * 4. 每周小结（周报）与体重管理方案
 */
export default function Trends() {
  const today = todayStr();
  const [range, setRange] = useState<number>(7);
  const [dualCurve, setDualCurve] = useState(false);
  const { data, loading, error, refresh } = useAsync(() => trendsApi.getTrends(range), [range]);
  const [progress, setProgress] = useState<TrainingProgress | null>(null);
  const [dailyNotes, setDailyNotes] = useState<Record<string, DailyNote>>({});

  useDidShow(() => {
    track('trends_view', 'other', { range });
    void refresh();
    setProgress(loadTrainingProgress());
    setDailyNotes(loadAllDailyNotes());
  });

  const switchRange = (next: number) => {
    if (next === range) return;
    track('trends_window_switch', 'other', { from: range, to: next });
    setRange(next);
  };

  const drillTo = (target: string, url: string) => {
    track('trends_drill_click', 'other', { target, range });
    navigate(url);
  };

  usePullDownRefresh(async () => {
    await refresh();
    setProgress(loadTrainingProgress());
    setDailyNotes(loadAllDailyNotes());
    Taro.stopPullDownRefresh();
  });

  const weights = data?.weights ?? [];
  const waists = data?.waists ?? [];
  const canDualCurve = weights.length >= 2 && waists.length >= 2;
  const summaries = data?.summaries ?? [];
  const stats = data?.stats;
  const change = stats?.weightChange;
  const firstWeight = weights[0];
  const lastWeight = weights[weights.length - 1];

  // 目标方向判色
  const goalType = data?.goal?.type;
  const changeTone = change == null || !goalType
    ? 'muted'
    : goalType === 'muscle_gain'
      ? (change >= 0 ? 'good' : 'warn')
      : goalType === 'maintain'
        ? (Math.abs(change) <= 0.5 ? 'good' : 'warn')
        : goalType === 'endurance'
          ? 'muted'
          : (change <= 0 ? 'good' : 'warn');

  // 7 日移动均重与 BMI
  const avgWeight7 = useMemo(() => {
    const recent = weights.slice(-7);
    if (!recent.length) return null;
    const sum = recent.reduce((a, b) => a + b.weightKg, 0);
    return (sum / recent.length).toFixed(1);
  }, [weights]);

  const bmi = useMemo(() => {
    const w = stats?.currentWeight;
    const h = stats?.heightCm;
    if (!w || !h || h <= 0) return null;
    const m = h / 100;
    return (w / (m * m)).toFixed(1);
  }, [stats?.currentWeight, stats?.heightCm]);

  // 联动记录页打过的状态备注（聚餐偏咸 / 生理期 / 熬夜 / 饮酒）
  const windowTags = useMemo(() => {
    const start = addDays(today, -(range - 1));
    const list: { date: string; tags: string[] }[] = [];
    for (const [d, item] of Object.entries(dailyNotes)) {
      if (d >= start && d <= today && item.tags.length > 0) {
        list.push({ date: d, tags: item.tags });
      }
    }
    return list.sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 4);
  }, [dailyNotes, range, today]);

  // 饮食热量与预算核算
  const budgetKcal = data?.macroTarget?.calories != null ? Math.round(data.macroTarget.calories) : null;
  const intakeDays = useMemo(() => summaries.filter((s) => s.intakeCalories > 0), [summaries]);
  const avgIntake = intakeDays.length
    ? Math.round(intakeDays.reduce((a, b) => a + b.intakeCalories, 0) / intakeDays.length)
    : null;
  const hitDays = budgetKcal
    ? intakeDays.filter((s) => s.intakeCalories <= budgetKcal).length
    : null;

  // 自适应带数柱图分桶（7天按日 / 30天按周 / 90天与全部按月）
  const barBuckets = useMemo<BarBucket[]>(() => {
    return buildCalorieBuckets(summaries, range, budgetKcal);
  }, [summaries, range, budgetKcal]);

  const barMax = useMemo(() => {
    const vals = barBuckets.map((b) => b.avgKcal);
    if (budgetKcal) vals.push(budgetKcal);
    return Math.max(1200, ...vals) * 1.12;
  }, [barBuckets, budgetKcal]);

  // 日均三大营养素诊断
  const macroDays = useMemo(() => intakeDays.filter((s) => anyMacros([s.nutrition])), [intakeDays]);
  const avgMacro = useMemo(() => avgMacros(macroDays.map((s) => s.nutrition), macroDays.length), [macroDays]);
  const proteinShort = proteinShortBy(avgMacro, data?.macroTarget ?? null);

  // 运动与日常恢复 2×2 指标
  const trainView = useMemo(
    () => (progress ? progressView(progress, Math.min(range, 90), today) : null),
    [progress, range, today]
  );
  const stepDays = useMemo(() => summaries.filter((s) => s.steps > 0), [summaries]);
  const avgSteps = stepDays.length
    ? Math.round(stepDays.reduce((a, b) => a + b.steps, 0) / stepDays.length)
    : null;
  const sleepDays = useMemo(() => summaries.filter((s) => s.sleepMinutes > 0), [summaries]);
  const avgSleep = sleepDays.length
    ? (sleepDays.reduce((a, b) => a + b.sleepMinutes, 0) / sleepDays.length / 60).toFixed(1)
    : null;
  const waterDays = useMemo(() => summaries.filter((s) => (s.waterMl ?? 0) > 0), [summaries]);
  const avgWaterL = waterDays.length
    ? (waterDays.reduce((a, b) => a + (b.waterMl ?? 0), 0) / waterDays.length / 1000).toFixed(1)
    : null;

  const targetWeight = data?.goal?.unit === 'kg' && data.goal.targetValue > 0
    ? { value: data.goal.targetValue, label: '目标' }
    : null;

  return (
    <Screen className="trends-page">
      {/* 深绿胶囊安全顶栏:仅第一行右侧避让微信胶囊，标题行与时间窗满宽排布 */}
      <View
        className="trd-hero"
        style={{ paddingTop: `${NAV.menuTop}px` }}
      >
        <View
          className="trd-nav"
          style={{
            height: `${NAV.menuHeight}px`,
            paddingRight: `${NAV.rightInset}px`
          }}
        >
          <Text className="trd-brand">轻身记</Text>
        </View>
        <View className="trd-hero-head">
          <Text className="trd-hero-title">趋势</Text>
          <View
            className="trd-weekly-pill"
            onClick={() => drillTo('weekly_report', '/pages/weekly-report/index')}
          >
            <View className="trd-weekly-dot" />
            <Text className="trd-weekly-pill__t">每周小结 ›</Text>
          </View>
        </View>
        <View className="trd-range-bar">
          {RANGES.map((r) => (
            <View
              key={r.value}
              className={`trd-range-item${range === r.value ? ' is-on' : ''}`}
              onClick={() => switchRange(r.value)}
            >
              <Text className="trd-range-t">{r.label}</Text>
            </View>
          ))}
        </View>
      </View>

      <View className="trd-body">
        {loading && <Text className="trd-status">正在加载趋势…</Text>}
        {error && (
          <View className="card trd-error" onClick={() => refresh()}>
            <Text className="fs-small">加载失败，点击重试</Text>
          </View>
        )}

        {!loading && !error && (
          <>
            {/* 第 1 卡:身体结果 — 体重、均重、状态备注与围度体脂 */}
            <View className="card trd-card">
              <View className="trd-card-head" onClick={() => drillTo('weight', '/pages/weight/index')}>
                <View>
                  <Text className="trd-card-title">体重与围度变化</Text>
                  <View className="trd-weight-row">
                    <Text className="trd-big-num">{stats?.currentWeight?.toFixed(1) ?? '—'}</Text>
                    <Text className="trd-unit">kg</Text>
                    {change != null && (
                      <Text className={`trd-delta is-${changeTone}`}>
                        {change > 0 ? `+${change.toFixed(1)}` : change.toFixed(1)} kg
                      </Text>
                    )}
                  </View>
                </View>
                <View className="trd-weight-meta">
                  <Text className="trd-meta-line">7日均重 {avgWeight7 ? `${avgWeight7} kg` : '—'}</Text>
                  <Text className="trd-meta-line">BMI {bmi ?? '—'} · 详情 ›</Text>
                </View>
              </View>

              {weights.length > 0 ? (
                <>
                  {canDualCurve && (
                    <View className="trd-dual-bar">
                      <Text className="trd-dual-hint">
                        {dualCurve ? '同窗对比：体重（绿）与腰围（蓝）变化' : '支持与腰围同窗对比'}
                      </Text>
                      <Text
                        className={`trd-dual-btn${dualCurve ? ' is-on' : ''}`}
                        onClick={() => {
                          const next = !dualCurve;
                          setDualCurve(next);
                          track('trends_dual_curve_toggle', 'other', { on: next, range });
                        }}
                      >
                        {dualCurve ? '收起腰围曲线' : '体重×腰围对比'}
                      </Text>
                    </View>
                  )}
                  <LineChart
                    canvasId="weight-trend"
                    height={dualCurve && canDualCurve ? 132 : 176}
                    color={THEME.primary}
                    unit="kg"
                    hint={false}
                    target={targetWeight}
                    points={weights.map((w) => ({ label: w.date.slice(5), value: w.weightKg }))}
                  />
                  {dualCurve && canDualCurve && (
                    <View className="trd-waist-chart">
                      <View className="trd-dual-sub">
                        <Text className="trd-dual-sub__t">腰围曲线（cm）</Text>
                        {stats?.waistChange != null && (
                          <Text className="trd-dual-sub__d">
                            区间 {stats.waistChange > 0 ? `+${stats.waistChange}` : stats.waistChange} cm
                          </Text>
                        )}
                      </View>
                      <LineChart
                        canvasId="waist-trend"
                        height={128}
                        color={THEME.sky}
                        unit="cm"
                        hint={false}
                        points={waists.map((w) => ({ label: w.date.slice(5), value: w.waistCm }))}
                      />
                    </View>
                  )}
                </>
              ) : (
                <View className="trd-empty-box" onClick={() => switchTab(`/${RoutePath.Record}`)}>
                  <Text className="fs-mini text-secondary">所选时间内暂无体重记录 · 去记一次 ›</Text>
                </View>
              )}

              {firstWeight && lastWeight && weights.length >= 2 && (
                <View className="trd-range-foot">
                  <Text className="trd-range-foot__t">{firstWeight.date.slice(5)} · {valueText(firstWeight.weightKg)}kg</Text>
                  <Text className="trd-range-foot__t">{lastWeight.date.slice(5)} · {valueText(lastWeight.weightKg)}kg</Text>
                </View>
              )}

              {/* 联动记录页的状态标签，解释涨秤/波动原因 */}
              {windowTags.length > 0 && (
                <View className="trd-tag-ribbon">
                  <Text className="trd-tag-ribbon__label">期间状态</Text>
                  <View className="trd-tag-list">
                    {windowTags.map((t) => (
                      <Text key={t.date} className="trd-tag-chip">
                        {t.date.slice(5)} {t.tags.join('/')}
                      </Text>
                    ))}
                  </View>
                </View>
              )}

              {data?.plateau && (
                <View className="trd-plateau">
                  <Text className="trd-plateau__t">
                    近 {data.plateau.days} 天体重基本没动（{data.plateau.changeKg > 0 ? '+' : ''}{Number(data.plateau.changeKg).toFixed(1)}kg）。平台期常见，可微调饮食热量或训练强度。
                  </Text>
                </View>
              )}

              <CalibrateCard
                calibration={data?.calibration}
                customCalorieTarget={data?.customCalorieTarget}
                source="trends"
                onUpdated={() => { void refresh(); }}
              />

              {/* 底栏直透腰围与体脂率区间变化 */}
              <View className="trd-girth-bar" onClick={() => drillTo('measure', '/pages/measure/index')}>
                <View className="trd-girth-cell">
                  <Text className="trd-girth-k">腰围</Text>
                  <Text className="trd-girth-v">
                    {stats?.waistLatest != null ? `${stats.waistLatest.toFixed(1)} cm` : '未记'}
                    {stats?.waistChange != null ? ` (${stats.waistChange > 0 ? '+' : ''}${stats.waistChange.toFixed(1)})` : ''}
                  </Text>
                </View>
                <View className="trd-girth-div" />
                <View className="trd-girth-cell">
                  <Text className="trd-girth-k">体脂率</Text>
                  <Text className="trd-girth-v">
                    {stats?.bodyFatLatest != null ? `${stats.bodyFatLatest.toFixed(1)}%` : '未记'}
                    {stats?.bodyFatChange != null ? ` (${stats.bodyFatChange > 0 ? '+' : ''}${stats.bodyFatChange.toFixed(1)}%)` : ''}
                  </Text>
                </View>
                <Text className="trd-girth-arrow">围度 ›</Text>
              </View>
            </View>

            {/* 第 2 卡:饮食原因 — 自适应带数柱图 + 日均营养诊断三宫格 */}
            <View className="card trd-card">
              <View className="trd-card-head">
                <Text className="trd-card-title">饮食热量与营养</Text>
                <Text className="trd-card-sub">
                  {intakeDays.length ? `${intakeDays.length} 天有记录` : '暂无记录'}
                </Text>
              </View>

              <View className="trd-cal-stats">
                <View className="trd-cal-stat">
                  <Text className="trd-cal-k">日均摄入</Text>
                  <Text className="trd-cal-v">{avgIntake != null ? `${avgIntake}` : '—'} <Text className="trd-cal-u">kcal</Text></Text>
                </View>
                <View className="trd-cal-stat">
                  <Text className="trd-cal-k">每日预算</Text>
                  <Text className="trd-cal-v">{budgetKcal != null ? `${budgetKcal}` : '—'} <Text className="trd-cal-u">kcal</Text></Text>
                </View>
                <View className="trd-cal-stat">
                  <Text className="trd-cal-k">未超预算</Text>
                  <Text className="trd-cal-v">
                    {hitDays != null && intakeDays.length ? `${hitDays}/${intakeDays.length}` : '—'} <Text className="trd-cal-u">天</Text>
                  </Text>
                </View>
              </View>

              {barBuckets.length > 0 ? (
                <>
                  <View className="trd-bar-legend">
                    <View className="trd-bar-lg-left">
                      <View className="trd-bar-lg-item">
                        <View className="trd-bar-sq is-ok" />
                        <Text className="trd-bar-lg-t">未超预算</Text>
                      </View>
                      <View className="trd-bar-lg-item">
                        <View className="trd-bar-sq is-over" />
                        <Text className="trd-bar-lg-t">超预算</Text>
                      </View>
                      {budgetKcal != null && (
                        <Text className="trd-bar-lg-budget">┄ 预算 {budgetKcal}</Text>
                      )}
                    </View>
                    <Text className="trd-bar-lg-t">
                      {range <= 7 ? '按日(kcal)' : range <= 30 ? '周日均(kcal)' : '月日均(kcal)'}
                    </Text>
                  </View>
                  <View className="trd-bars-wrap">
                    {budgetKcal != null && (
                      <View
                        className="trd-budget-line"
                        style={{ bottom: `${Math.min(88, Math.max(16, Math.round((budgetKcal / barMax) * 100)))}%` }}
                      />
                    )}
                    <View className="trd-bars">
                      {barBuckets.map((b) => {
                        const pct = b.avgKcal > 0 ? Math.max(10, Math.min(100, Math.round((b.avgKcal / barMax) * 100))) : 0;
                        return (
                          <View key={b.key} className="trd-bar-col">
                            <Text className={`trd-bar-val${b.over ? ' is-over' : ''}`}>{b.avgKcal > 0 ? b.avgKcal : ''}</Text>
                            <View className="trd-bar-track">
                              {pct > 0 && (
                                <View
                                  className={`trd-bar-fill${b.over ? ' is-over' : ''}`}
                                  style={{ height: `${pct}%` }}
                                />
                              )}
                            </View>
                            <Text className="trd-bar-lbl">{b.label}</Text>
                            {b.sub ? <Text className="trd-bar-sub">{b.sub}</Text> : null}
                          </View>
                        );
                      })}
                    </View>
                  </View>
                </>
              ) : (
                <View className="trd-empty-box">
                  <Text
                    className="fs-mini text-secondary"
                    onClick={() => switchTab(`/${RoutePath.Record}`)}
                  >
                    所选时间内暂无饮食记录 · 去记一餐 ›
                  </Text>
                </View>
              )}

              {/* 日均三大营养素诊断三宫格（与首页绿/蓝/金色完全统一） */}
              {avgMacro && (
                <View className="trd-macro-grid">
                  {renderMacroCell('蛋白', avgMacro.proteinG, data?.macroTarget?.proteinG ?? null, 'p')}
                  {renderMacroCell('碳水', avgMacro.carbG, data?.macroTarget?.carbG ?? null, 'c')}
                  {renderMacroCell('脂肪', avgMacro.fatG, data?.macroTarget?.fatG ?? null, 'f')}
                </View>
              )}
              {proteinShort != null && (
                <Text
                  className="trd-macro-tip"
                  onClick={() => drillTo('protein_rank', '/pages/food-rank/index?tab=protein')}
                >
                  日均蛋白还差约 {proteinShort}g（≈ {Math.max(1, Math.round(proteinShort / 12))} 个鸡蛋 + 1 盒奶）· 看高蛋白食物 ›
                </Text>
              )}
            </View>

            {/* 第 3 卡:运动与日常恢复 2×2 矩阵 */}
            <View className="card trd-card">
              <View className="trd-card-head">
                <Text className="trd-card-title">运动与日常恢复</Text>
                <Text className="trd-card-sub">近 {range === 365 ? '全部' : `${range} 天`}</Text>
              </View>
              <View className="trd-matrix">
                <View className="trd-mcell" onClick={() => drillTo('training_stats', '/pkg-exercise/stats/index')}>
                  <Text className="trd-mcell-k">力量训练</Text>
                  <Text className="trd-mcell-v">{trainView ? trainView.recent : '暂无记录'}</Text>
                  <Text className="trd-mcell-s">{trainView ? (trainView.delta || trainView.total || '查看热力图与 PR ›') : '去安排计划 ›'}</Text>
                </View>
                <View className="trd-mcell" onClick={() => drillTo('exercise_history', '/pages/exercise/index')}>
                  <Text className="trd-mcell-k">有氧运动</Text>
                  <Text className="trd-mcell-v">
                    {data?.cardio ? `${data.cardio.count} 次 · ${data.cardio.minutes} 分` : '暂无记录'}
                  </Text>
                  <Text className="trd-mcell-s">
                    {data?.cardio?.km ? `累计 ${Number(data.cardio.km).toFixed(1)} 公里 ›` : '查看运动历史 ›'}
                  </Text>
                </View>
                <View className="trd-mcell" onClick={() => navigate(`/${RoutePath.DataSources}`)}>
                  <Text className="trd-mcell-k">日常步数</Text>
                  <Text className="trd-mcell-v">{avgSteps != null ? `${avgSteps.toLocaleString('en-US')} 步` : '未同步'}</Text>
                  <Text className="trd-mcell-s">
                    {stepDays.length ? `日均 · ${stepDays.length} 天有数据` : '去连微信运动 ›'}
                  </Text>
                </View>
                <View className="trd-mcell" onClick={() => switchTab(`/${RoutePath.Record}`)}>
                  <Text className="trd-mcell-k">睡眠与饮水</Text>
                  <Text className="trd-mcell-v">
                    {avgSleep ? `${avgSleep}h` : '—'} · {avgWaterL ? `${avgWaterL}L` : '—'}
                  </Text>
                  <Text className="trd-mcell-s">
                    {sleepDays.length || waterDays.length ? '日均时长与饮水' : '去记录页打卡 ›'}
                  </Text>
                </View>
              </View>
            </View>

            {/* 第 4 卡:阶段复盘 — 周报与热量方案 */}
            <View className="card trd-links-card">
              <View className="trd-link-row" onClick={() => drillTo('weekly_report', '/pages/weekly-report/index')}>
                <View className="trd-link-copy">
                  <Text className="trd-link-t">每周小结（周报）</Text>
                  <Text className="trd-link-s">本周体重与热量达标复盘 · 下周 2 条具体行动</Text>
                </View>
                <Text className="trd-link-arrow">›</Text>
              </View>
              <View className="trd-link-div" />
              <View className="trd-link-row" onClick={() => drillTo('plan', '/pages/plan/index')}>
                <View className="trd-link-copy">
                  <Text className="trd-link-t">体重管理方案</Text>
                  <Text className="trd-link-s">BMR / TDEE 测算与早中晚三餐热量分配</Text>
                </View>
                <Text className="trd-link-arrow">›</Text>
              </View>
            </View>
          </>
        )}
      </View>
    </Screen>
  );
}

function renderMacroCell(label: string, val: number, target: number | null, tone: 'p' | 'c' | 'f') {
  const rVal = Math.round(val);
  const rTarget = target != null ? Math.round(target) : null;
  let verdict = '';
  let vCls = 'is-ok';
  if (rTarget && rTarget > 0) {
    const ratio = val / rTarget;
    if (tone === 'p') {
      verdict = ratio < 0.85 ? '偏少' : '达标';
      vCls = ratio < 0.85 ? 'is-warn' : 'is-ok';
    } else {
      verdict = ratio > 1.15 ? '偏高' : ratio < 0.7 ? '偏低' : '适中';
      vCls = ratio > 1.15 ? 'is-warn' : 'is-ok';
    }
  }
  return (
    <View className={`trd-macro-cell is-${tone}`}>
      <View className="trd-macro-top">
        <Text className="trd-macro-k">日均{label}</Text>
        {verdict && <Text className={`trd-macro-badge ${vCls}`}>{verdict}</Text>}
      </View>
      <Text className="trd-macro-val">
        {rVal}g{rTarget ? <Text className="trd-macro-tgt"> / {rTarget}g</Text> : null}
      </Text>
    </View>
  );
}

function buildCalorieBuckets(summaries: TrendDay[], range: number, budgetKcal: number | null): BarBucket[] {
  const withFood = summaries.filter((s) => s.intakeCalories > 0);
  if (!withFood.length) return [];

  if (range <= 7) {
    return summaries.slice(-7).map((s) => ({
      key: s.date,
      label: s.date.slice(5),
      sub: '',
      avgKcal: Math.round(s.intakeCalories),
      over: budgetKcal != null && s.intakeCalories > budgetKcal
    }));
  }

  if (range <= 30) {
    const out: BarBucket[] = [];
    const chunkSize = 7;
    const sliced = summaries.slice(-28);
    for (let i = 0; i < sliced.length; i += chunkSize) {
      const chunk = sliced.slice(i, i + chunkSize);
      const valid = chunk.filter((c) => c.intakeCalories > 0);
      const avg = valid.length
        ? Math.round(valid.reduce((a, b) => a + b.intakeCalories, 0) / valid.length)
        : 0;
      const hit = budgetKcal ? valid.filter((c) => c.intakeCalories <= budgetKcal).length : 0;
      const idx = Math.floor(i / chunkSize) + 1;
      out.push({
        key: `w-${idx}`,
        label: i + chunkSize >= sliced.length ? '本周' : `第${idx}周`,
        sub: valid.length && budgetKcal ? `${hit}/${valid.length}达标` : '',
        avgKcal: avg,
        over: budgetKcal != null && avg > budgetKcal
      });
    }
    return out;
  }

  // 90 天 / 全部: 按自然月聚合
  const map = new Map<string, TrendDay[]>();
  for (const s of withFood) {
    const ym = s.date.slice(0, 7);
    const list = map.get(ym);
    if (list) list.push(s);
    else map.set(ym, [s]);
  }
  return Array.from(map.entries()).slice(-6).map(([ym, list]) => {
    const avg = Math.round(list.reduce((a, b) => a + b.intakeCalories, 0) / list.length);
    const hit = budgetKcal ? list.filter((c) => c.intakeCalories <= budgetKcal).length : 0;
    const m = Number(ym.slice(5, 7));
    return {
      key: ym,
      label: `${m}月`,
      sub: budgetKcal ? `${hit}/${list.length}天` : `${list.length}天`,
      avgKcal: avg,
      over: budgetKcal != null && avg > budgetKcal
    };
  });
}
