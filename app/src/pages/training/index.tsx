import { useMemo, useState } from 'react';
import { Image, Text, View } from '@tarojs/components';
import Taro, { useDidShow, usePullDownRefresh } from '@tarojs/taro';
import Screen from '@/components/Screen';
import CardioQuickAdd from '@/components/CardioQuickAdd';
import { track } from '@/services/analytics';
import { activityApi, summaryApi, userApi } from '@/services';
import { useAsync } from '@/hooks/useAsync';
import { addDays, mondayOf, todayStr } from '@/utils/date';
import { distanceText, estimateCalories } from '@/utils/cardio';
import { clearLiveDraft, readLiveDraft, type LiveDraft } from '@/utils/gps-track';
import { navigate } from '@/utils/nav';
import { getNavMetrics } from '@/utils/status-bar';
import planIcon from '@/assets/icons/plan.png';
import logIcon from '@/assets/icons/log.png';
import statsIcon from '@/assets/icons/stats.png';
import compassIcon from '@/assets/icons/compass.png';
import runIcon from '@/assets/icons/run.png';
import dumbbellIcon from '@/assets/icons/dumbbell.png';
import timerIcon from '@/assets/icons/timer.png';
import {
  TRAINING_PLAN_URL, digestView,
  loadTrainingDigest, weekDotMap, type TrainingDigest
} from '@/utils/training-digest';
import { loadTrainingProgress, progressView, type TrainingProgress } from '@/utils/training-progress';
import { clearDraft, draftAlreadyDone, draftBrief, loadDraft, type WorkoutDraft } from '@/utils/workout-draft';
import './index.scss';

const NAV = getNavMetrics();
const WEEK_LABELS = ['一', '二', '三', '四', '五', '六', '日'];
const WEEK_FULL = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

const OUTDOOR: { label: string; kind: string; badge: string; hint: string }[] = [
  { label: '跑步', kind: 'run', badge: 'GPS', hint: '实时轨迹与配速 · 自动同步热量' },
  { label: '快走', kind: 'walk', badge: 'GPS', hint: '户外步频与里程 · 自动同步热量' },
  { label: '骑行', kind: 'ride', badge: 'GPS', hint: '骑行轨迹与均速 · 自动同步热量' },
  { label: '跑步机', kind: 'tm', badge: '室内', hint: '室内计时计耗 · 跑完填公里数' }
];

const QUICK_SPORTS: { label: string; type?: string; isMore?: boolean }[] = [
  { label: '跳绳', type: '跳绳' },
  { label: '瑜伽', type: '瑜伽' },
  { label: '球类', type: '球类' },
  { label: '游泳', type: '游泳' },
  { label: '徒步', type: '徒步' },
  { label: '+ 更多', isMore: true }
];

const HUB_LINKS: { name: string; desc: string; url: string; icon: string; tone: 'green' | 'sky' }[] = [
  { name: '训练计划', desc: '周排期 · 模板', url: TRAINING_PLAN_URL, icon: planIcon, tone: 'green' },
  { name: '动作库', desc: '1,324 个动图', url: '/pkg-exercise/library/index', icon: compassIcon, tone: 'sky' },
  { name: '运动历史', desc: '力量 · 轨迹明细', url: '/pages/exercise/index', icon: logIcon, tone: 'sky' },
  { name: '数据统计', desc: '热力图 · PR 纪录', url: '/pkg-exercise/stats/index', icon: statsIcon, tone: 'green' }
];

/**
 * 运动总台 Tab (v1.6 沉浸式驾驶舱)
 * 1. 与首页同源的深林绿沉浸头图（严格避让微信右上胶囊）+ 动态周出勤指标 + 步数毛玻璃胶囊
 * 2. -18px 浮层承接本周 7 日双色节律条（力量绿 / 有氧蓝 / 选中态当日摘要 + 克制补记）
 * 3. 唯一视觉焦点：纯净瓷白精装今日主卡（顶部状态色带 + 序号动作预览 + 实心深林绿主按钮，彻底告别「绿压绿」）
 * 4. 双段有氧运动台（实时追踪 / 快速记时长）+ 显性肌群恢复仪表卡 + 2×2 核心宫格
 */
export default function Training() {
  const today = todayStr();
  const mon = mondayOf(today);
  const week = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(mon, i)), [mon]);

  const [digest, setDigest] = useState<TrainingDigest | null>(null);
  const [draft, setDraft] = useState<WorkoutDraft | null>(null);
  const [prog, setProg] = useState<TrainingProgress | null>(null);
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickType, setQuickType] = useState<string | undefined>(undefined);
  const [quickDate, setQuickDate] = useState<string | undefined>(undefined);
  const [selectedDay, setSelectedDay] = useState<string>(today);
  const [liveDraft, setLiveDraft] = useState<LiveDraft | null>(null);
  const [kindIdx, setKindIdx] = useState(0);
  const [cardioTab, setCardioTab] = useState<'live' | 'quick'>('live');

  const { data: sum, refresh: refreshDaily } = useAsync(async () => {
    const [daily, profile, weekActs] = await Promise.all([
      summaryApi.getDailySummary(today).catch(() => null),
      userApi.getProfile().catch(() => null),
      activityApi.listActivitiesRange(mon, today, 1, 100).catch(() => null)
    ]);
    return { daily, profile, weekActs: weekActs?.items ?? [] };
  }, [mon, today]);

  const daily = sum?.daily ?? null;

  useDidShow(() => {
    track('training_tab_view', 'other');
    void refreshDaily();
    const dg = loadTrainingDigest();
    setDigest(dg);
    const d = loadDraft();
    if (d && draftAlreadyDone(d, dg)) {
      clearDraft();
      setDraft(null);
    } else {
      setDraft(d);
    }
    setProg(loadTrainingProgress());
    setLiveDraft(readLiveDraft());
  });

  usePullDownRefresh(async () => {
    await refreshDaily();
    setDigest(loadTrainingDigest());
    setProg(loadTrainingProgress());
    setLiveDraft(readLiveDraft());
    Taro.stopPullDownRefresh();
  });

  const view = digestView(digest);
  const estKcal = digest?.state === 'todo' && digest.estMin > 0 && sum?.profile?.weightKg
    ? estimateCalories('力量训练', digest.estMin, sum.profile.weightKg)
    : null;
  const brief = draftBrief(draft);
  const items = digest && (digest.state === 'todo' || digest.state === 'done') ? digest.items : [];

  // 本周力量 + 有氧双色统计
  const dots = weekDotMap(digest);
  const { cardioDays, weekKcal, strCount, carCount } = useMemo(() => {
    const cDays = new Set<string>();
    let kcal = 0;
    for (const a of sum?.weekActs ?? []) {
      if (a.source === 'wechat_run') continue;
      kcal += Math.round(a.calories || 0);
      if (a.source === 'training') continue;
      if (a.calories <= 0 && !a.durationMin) continue;
      const dayKey = localDateOf(a.startedAt);
      if (dayKey) cDays.add(dayKey);
    }
    const sCnt = week.filter((d) => dots[d] === 'done').length;
    return { cardioDays: cDays, weekKcal: kcal, strCount: sCnt, carCount: cDays.size };
  }, [sum?.weekActs, week, dots]);

  const weekActiveDays = week.filter((d) => dots[d] === 'done' || cardioDays.has(d)).length;
  const weekTarget = Math.max(3, Math.min(6, weekActiveDays > 3 ? weekActiveDays : 3));
  const cumulative = prog ? progressView(prog, 7, today).total : '';
  const isNoPlan = !digest || digest.state === 'none';
  const isCardioPlanDay = digest?.state === 'todo' && Boolean(digest.cardioKind);

  const selIdx = Math.max(0, week.indexOf(selectedDay));
  const selActs = useMemo(
    () => (sum?.weekActs ?? []).filter((a) => a.source !== 'wechat_run' && localDateOf(a.startedAt) === selectedDay),
    [sum?.weekActs, selectedDay]
  );
  const selHasStr = dots[selectedDay] === 'done';
  const selHasAny = selActs.length > 0 || selHasStr;

  const resume = () => {
    track('training_tab_resume', 'other', { sets: brief?.sets ?? 0 });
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
    clearDraft();
    setDraft(null);
  };

  const startLive = () => {
    track('cardio_live_open', 'record', { from: 'sport', kind: OUTDOOR[kindIdx].kind });
    navigate(`/pkg-exercise/live/index?kind=${OUTDOOR[kindIdx].kind}`);
  };
  const resumeLive = () => {
    track('live_draft_resume', 'record', { from: 'sport' });
    navigate('/pkg-exercise/live/index?resume=1');
  };
  const dropLive = async () => {
    const { confirm } = await Taro.showModal({
      title: '放弃那趟记录?',
      content: '已经记到的时间和距离都不保留。',
      confirmText: '放弃',
      cancelText: '留着'
    });
    if (!confirm) return;
    clearLiveDraft();
    setLiveDraft(null);
    track('live_discard', 'record', { from: 'sport' });
  };

  const openQuick = (type?: string, date?: string) => {
    setQuickType(type);
    setQuickDate(date);
    setQuickOpen(true);
  };

  return (
    <Screen className="training-page">
      {/* 1. 沉浸深林绿头图（与首页同源，严格避让微信右上胶囊） */}
      <View className="tr-hero-hdr" style={{ paddingTop: `${NAV.menuTop}px` }}>
        <View
          className="tr-hero-bar"
          style={{
            height: `${NAV.menuHeight}px`,
            paddingRight: `${NAV.rightInset}px`
          }}
        >
          <Text className="tr-hero-brand">轻身记</Text>
        </View>

        <View className="tr-hero-main">
          <View className="tr-hero-left">
            <Text className="tr-hero-title">运动</Text>
            <View className="tr-hero-meta">
              <View className="tr-mini-bars">
                {Array.from({ length: weekTarget }, (_, i) => (
                  <View key={i} className={`tr-mini-bar${i < weekActiveDays ? ' is-on' : ''}`} />
                ))}
              </View>
              <Text className="tr-hero-sub">
                {weekActiveDays > 0
                  ? `本周已动 ${weekActiveDays} 天${weekKcal > 0 ? ` · ${weekKcal.toLocaleString('en-US')} kcal` : ''}`
                  : '本周还没开练 · 随时开始'}
              </Text>
            </View>
          </View>

          <View
            className="tr-steps-pill"
            onClick={() => navigate('/pages/data-sources/index')}
          >
            <View className="tr-steps-dot" />
            <Text className="tr-steps-t">
              {daily?.steps != null ? `${fmtSteps(daily.steps)} 步 ›` : '连微信运动 ›'}
            </Text>
          </View>
        </View>
      </View>

      {/* 主内容流（-18px 浮层叠入头图，形成立体景深） */}
      <View className="tr-body">
        {/* 草稿横幅 1：未结束的力量训练 */}
        {brief && (
          <View className="tr-draft-banner" onClick={resume}>
            <View className="tr-db-copy">
              <Text className="tr-db-tag">力量训练进行中 · {brief.date === today ? '今天' : fmtDay(brief.date)}</Text>
              <Text className="tr-db-title">{brief.title || '上次那场'}还没练完</Text>
              <Text className="tr-db-sub">已完成 {brief.sets}/{brief.total} 组</Text>
            </View>
            <View className="tr-db-right">
              <Text className="tr-db-cta">接着练 ›</Text>
              <Text className="tr-db-drop" onClick={(e) => { e.stopPropagation(); void dropDraft(); }}>放弃</Text>
            </View>
          </View>
        )}

        {/* 草稿横幅 2：未结束的 GPS/跑步机有氧 */}
        {liveDraft && (
          <View className="tr-draft-banner is-cardio" onClick={resumeLive}>
            <View className="tr-db-copy">
              <Text className="tr-db-tag">实时记录暂停中</Text>
              <Text className="tr-db-title">{liveDraft.type}还没结束</Text>
              <Text className="tr-db-sub">
                已记 {fmtClock(liveDraft.sec)}{liveDraft.distM > 0 ? ` · ${distanceText(liveDraft.distM)}` : ''}
              </Text>
            </View>
            <View className="tr-db-right">
              <Text className="tr-db-cta">继续 ›</Text>
              <Text className="tr-db-drop" onClick={(e) => { e.stopPropagation(); void dropLive(); }}>放弃</Text>
            </View>
          </View>
        )}

        {/* 2. 悬浮本周 7 日运动节律条 */}
        <View className="tr-card tr-week-strip">
          <View className="tr-ws-head">
            <Text className="tr-ws-title">本周节律</Text>
            <View className="tr-ws-legend">
              <View className="tr-ws-lg"><View className="tr-ws-lg-dot is-str" /><Text className="tr-ws-lg-t">力量 {strCount}</Text></View>
              <View className="tr-ws-lg"><View className="tr-ws-lg-dot is-car" /><Text className="tr-ws-lg-t">有氧 {carCount}</Text></View>
            </View>
          </View>
          <View className="tr-ws-days">
            {week.map((d, i) => {
              const hasStr = dots[d] === 'done';
              const hasCar = cardioDays.has(d);
              const isToday = d === today;
              const isSel = d === selectedDay;
              const dotCls = hasStr && hasCar
                ? 'is-both'
                : hasStr
                  ? 'is-str'
                  : hasCar
                    ? 'is-car'
                    : isToday
                      ? 'is-today-ring'
                      : '';
              return (
                <View
                  key={d}
                  className={`tr-ws-day${isToday ? ' is-today' : ''}${isSel ? ' is-sel' : ''}`}
                  onClick={() => {
                    setSelectedDay(d);
                    track('training_day_tap', 'other', { date: d, isPastEmpty: d < today && !hasStr && !hasCar });
                  }}
                >
                  <Text className="tr-ws-lbl">{WEEK_LABELS[i]}</Text>
                  <View className={`tr-ws-dot ${dotCls}`}>
                    {hasStr && <View className="tr-ws-core is-str" />}
                    {hasCar && <View className="tr-ws-core is-car" />}
                  </View>
                </View>
              );
            })}
          </View>
          <View className="tr-ws-foot">
            <Text className="tr-ws-summary">
              {selActs.length > 0
                ? `${WEEK_FULL[selIdx]} · ${selActs.map((a) => `${a.type}${a.durationMin ? ` ${a.durationMin}分` : ''}`).join(' · ')}`
                : selHasStr
                  ? `${WEEK_FULL[selIdx]} · 已完成力量训练`
                  : `${WEEK_FULL[selIdx]} · 暂无运动记录`}
            </Text>
            <Text
              className={`tr-ws-act${!selHasAny && selectedDay > today ? ' is-muted' : ''}`}
              onClick={() => {
                if (selHasAny) {
                  navigate('/pages/exercise/index');
                  return;
                }
                if (selectedDay <= today) {
                  track('cardio_quick_open', 'record', { from: 'sport_week' });
                  openQuick(undefined, selectedDay);
                }
              }}
            >
              {selHasAny ? '明细 ›' : selectedDay <= today ? '+ 补记 ›' : '未到'}
            </Text>
          </View>
        </View>

        {/* 3. 唯一视觉焦点：纯净瓷白精装今日主卡（顶部状态色带 + 唯一实心主按钮，彻底告别绿压绿） */}
        {isNoPlan ? (
          <View className="tr-card tr-focus-card is-starter">
            <View className="tr-fc-accent" />
            <View className="tr-fc-head">
              <View className="tr-fc-copy">
                <View className="tr-fc-eyebrow">
                  <Image className="tr-fc-ico" src={dumbbellIcon} mode="aspectFit" />
                  <Text className="tr-fc-kicker">力量与塑形</Text>
                </View>
                <Text className="tr-fc-title">今天想怎么练？</Text>
                <Text className="tr-fc-desc">不建计划也能随时记几组，或 30 秒挑一套周课表</Text>
              </View>
            </View>
            <View className="tr-st-btns">
              <View
                className="tr-st-btn is-primary"
                onClick={() => {
                  track('training_free_start', 'other');
                  navigate('/pkg-exercise/workout/index?free=1');
                }}
              >
                <Text className="tr-st-btn__t">开始自由训练 ›</Text>
              </View>
              <View
                className="tr-st-btn is-ghost"
                onClick={() => {
                  track('sport_tab_plan_tpl', 'other');
                  navigate('/pkg-exercise/plan-build/index?mode=tpl');
                }}
              >
                <Text className="tr-st-btn__t">挑套计划模板</Text>
              </View>
            </View>
          </View>
        ) : (
          <View className={`tr-card tr-focus-card${isCardioPlanDay ? ' is-cardio' : digest.state === 'done' ? ' is-done' : digest.state === 'rest' || digest.state === 'off' ? ' is-rest' : ''}`}>
            <View className="tr-fc-accent" />
            <View className="tr-fc-head">
              <View className="tr-fc-copy">
                <View className="tr-fc-eyebrow">
                  <View className="tr-fc-badge">
                    <Text className="tr-fc-badge__t">
                      {isCardioPlanDay
                        ? '今日有氧'
                        : digest.state === 'done' ? '已完成' : digest.state === 'rest' ? '休息日' : digest.state === 'off' ? '已请假' : '今日计划'}
                    </Text>
                  </View>
                  <Text className="tr-fc-meta">
                    {[
                      digest.estMin > 0 ? `约 ${digest.estMin} 分钟` : '',
                      !isCardioPlanDay && estKcal != null ? `约 ${estKcal} kcal` : ''
                    ].filter(Boolean).join(' · ')}
                  </Text>
                </View>
                <Text className="tr-fc-title">{digest.title || view.title}</Text>
              </View>

              <View className="tr-fc-cta" onClick={() => navigate(view.href)}>
                <Text className="tr-fc-cta__t">{view.action} ›</Text>
              </View>
            </View>

            {isCardioPlanDay ? (
              <View className="tr-fc-chips">
                <View className="tr-fc-chip">
                  <Text className="tr-fc-chip__t">
                    {digest.cardioKind === 'manual' ? '完成后手动记时长' : 'GPS 自动计距与配速'}
                  </Text>
                </View>
              </View>
            ) : items.length > 0 && (
              <View className="tr-fc-chips">
                {items.slice(0, 3).map((name, idx) => (
                  <View key={`${name}-${idx}`} className="tr-fc-chip">
                    <Text className="tr-fc-chip__n">{idx + 1}</Text>
                    <Text className="tr-fc-chip__t">{name}</Text>
                  </View>
                ))}
                {items.length > 3 && (
                  <View className="tr-fc-chip is-more">
                    <Text className="tr-fc-chip__t">共 {items.length} 个动作</Text>
                  </View>
                )}
              </View>
            )}

            <View className="tr-fc-ops">
              <View className="tr-fc-ops-l">
                {digest.state === 'todo' && (
                  <>
                    <Text
                      className="tr-fc-op"
                      onClick={() => {
                        track('training_tab_switch', 'other');
                        navigate(`${TRAINING_PLAN_URL}?switch=1`);
                      }}
                    >
                      换一套
                    </Text>
                    <Text
                      className="tr-fc-op"
                      onClick={() => {
                        track('training_tab_off', 'other');
                        navigate(`${TRAINING_PLAN_URL}?off=1`);
                      }}
                    >
                      今天休息
                    </Text>
                  </>
                )}
              </View>
              <Text
                className="tr-fc-op is-brand"
                onClick={() => {
                  track('training_free_start', 'other');
                  navigate('/pkg-exercise/workout/index?free=1');
                }}
              >
                自由开练 ›
              </Text>
            </View>
          </View>
        )}

        {/* 4. 有氧与日常（双段切换台 + 柔和次级按钮，绝不抢主卡视觉） */}
        <View className="tr-card tr-cardio">
          <View className="tr-cd-head">
            <View className="tr-cd-title-row">
              <Image className="tr-cd-ico" src={cardioTab === 'live' ? runIcon : timerIcon} mode="aspectFit" />
              <Text className="tr-cd-title">有氧与日常</Text>
            </View>
            <View className="tr-seg">
              <Text
                className={`tr-seg-item${cardioTab === 'live' ? ' is-on' : ''}`}
                onClick={() => setCardioTab('live')}
              >
                实时追踪
              </Text>
              <Text
                className={`tr-seg-item${cardioTab === 'quick' ? ' is-on' : ''}`}
                onClick={() => setCardioTab('quick')}
              >
                快速记时长
              </Text>
            </View>
          </View>

          {cardioTab === 'live' ? (
            <>
              <View className="tr-gps-grid">
                {OUTDOOR.map((k, i) => (
                  <View
                    key={k.kind}
                    className={`tr-gps-item${i === kindIdx ? ' is-on' : ''}`}
                    onClick={() => setKindIdx(i)}
                  >
                    <Text className="tr-gps-badge">{k.badge}</Text>
                    <Text className="tr-gps-lbl">{k.label}</Text>
                  </View>
                ))}
              </View>
              <View className="tr-cd-bar">
                <Text className="tr-cd-hint">{OUTDOOR[kindIdx].hint}</Text>
                <View className="tr-cd-go" onClick={startLive}>
                  <Text className="tr-cd-go__t">
                    {liveDraft ? '重开 ›' : `开始${OUTDOOR[kindIdx].label} ›`}
                  </Text>
                </View>
              </View>
            </>
          ) : (
            <>
              <View className="tr-quick-grid">
                {QUICK_SPORTS.map((sp) => (
                  <View
                    key={sp.label}
                    className={`tr-q-pill${sp.isMore ? ' is-more' : ''}`}
                    onClick={() => {
                      if (sp.isMore) {
                        track('cardio_quick_open', 'record', { from: 'sport_more' });
                        openQuick(undefined, undefined);
                      } else {
                        track('training_quick_sport_click', 'record', { type: sp.type });
                        openQuick(sp.type, undefined);
                      }
                    }}
                  >
                    <Text className="tr-q-pill__t">{sp.label}</Text>
                  </View>
                ))}
              </View>
              <Text className="tr-cd-hint">点选项目填时长，自动按体重估算消耗</Text>
            </>
          )}
        </View>

        {/* 5. 肌群恢复与解剖图入口卡 */}
        <View
          className="tr-card tr-muscle-strip"
          onClick={() => navigate(isNoPlan ? '/pkg-exercise/muscle-explore/index' : '/pkg-exercise/muscles/index')}
        >
          <View className="tr-ms-icon">
            <Image className="tr-ms-icon__img" src={dumbbellIcon} mode="aspectFit" />
          </View>
          <View className="tr-ms-copy">
            <Text className="tr-ms-title">{isNoPlan ? '按肌肉找动作' : '肌群恢复与解剖图'}</Text>
            <Text className="tr-ms-sub">
              {isNoPlan
                ? '点选正背面解剖部位，直达对应动作'
                : (cumulative || '查看胸背腿肩各部位恢复度与推拉平衡')}
            </Text>
          </View>
          <View className="tr-ms-pill">
            <Text className="tr-ms-go">{isNoPlan ? '去点选 ›' : '看解剖 ›'}</Text>
          </View>
        </View>

        {/* 6. 2×2 核心工具宫格 */}
        <View className="tr-hub-grid">
          {HUB_LINKS.map((l) => (
            <View className="tr-card tr-hub-cell" key={l.url} onClick={() => navigate(l.url)}>
              <View className={`tr-hub-icon is-${l.tone}`}>
                <Image className="tr-hub-icon__img" src={l.icon} mode="aspectFit" />
              </View>
              <View className="tr-hub-copy">
                <Text className="tr-hub-name">{l.name}</Text>
                <Text className="tr-hub-desc">{l.desc}</Text>
              </View>
            </View>
          ))}
        </View>
      </View>

      <CardioQuickAdd
        open={quickOpen}
        from="sport"
        defaultType={quickType}
        defaultDate={quickDate}
        onClose={() => setQuickOpen(false)}
        onSaved={() => void refreshDaily()}
      />
    </Screen>
  );
}

function fmtDay(date: string): string {
  const [, m, d] = date.split('-').map(Number);
  return `${m} 月 ${d} 日`;
}

function fmtClock(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function fmtSteps(n: number): string {
  return n.toLocaleString('en-US');
}

function localDateOf(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
