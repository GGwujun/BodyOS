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
import {
  TRAINING_PLAN_URL, digestView,
  loadTrainingDigest, weekDotMap, type TrainingDigest
} from '@/utils/training-digest';
import { loadTrainingProgress, progressView, type TrainingProgress } from '@/utils/training-progress';
import { clearDraft, draftAlreadyDone, draftBrief, loadDraft, type WorkoutDraft } from '@/utils/workout-draft';
import './index.scss';

const NAV = getNavMetrics();
const WEEK_LABELS = ['一', '二', '三', '四', '五', '六', '日'];

const OUTDOOR: { label: string; kind: string }[] = [
  { label: '跑步', kind: 'run' },
  { label: '快走', kind: 'walk' },
  { label: '骑行', kind: 'ride' },
  { label: '跑步机', kind: 'tm' }
];
const QUICK_SPORTS = ['跳绳', '瑜伽', '球类', '游泳', '徒步', '骑行'];

const HUB_LINKS: { name: string; desc: string; url: string; icon: string; tone: 'green' | 'sky' }[] = [
  { name: '运动历史', desc: '力量 · 有氧 · 轨迹', url: '/pages/exercise/index', icon: logIcon, tone: 'sky' },
  { name: '训练计划', desc: '周课表 · 器材配片', url: TRAINING_PLAN_URL, icon: planIcon, tone: 'green' },
  { name: '数据统计', desc: '热力图 · 力量纪录', url: '/pkg-exercise/stats/index', icon: statsIcon, tone: 'green' },
  { name: '动作库', desc: '1,324 个动作图解', url: '/pkg-exercise/library/index', icon: compassIcon, tone: 'sky' }
];

/**
 * 运动总台 Tab (V1.0 对齐 training.html)
 * - 顶栏深绿头图（动态避让微信右上胶囊）+ 本周运动天数/消耗 + 今日步数胶囊
 * - 未完成草稿（力量 / GPS有氧）独立置顶，绝不挤掉下方手动补记入口
 * - 有计划态：深林绿力量主卡（唯一主视觉 + 右上白胶囊「开始训练 ›」）→ 有氧快启卡
 * - 无计划态（含首次 digest=null）：有氧卡居首，下方温和展示「自由开练 / 挑套模板 / 帮我排课」
 * - 本周运动双色 7 日条（力量绿 + 有氧蓝 + 次数统计）+ 肌群恢复直通 + 2×2 核心宫格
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
  const { cardioDays, weekKcal } = useMemo(() => {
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
    return { cardioDays: cDays, weekKcal: kcal };
  }, [sum?.weekActs]);

  const strCount = week.filter((d) => dots[d] === 'done').length;
  const carCount = week.filter((d) => cardioDays.has(d)).length;
  const weekActiveDays = week.filter((d) => dots[d] === 'done' || cardioDays.has(d)).length;
  const cumulative = prog ? progressView(prog, 7, today).total : '';

  const resume = () => {
    track('training_tab_resume', 'other', { sets: brief?.sets ?? 0 });
    navigate('/pkg-exercise/workout/index?resume=1');
  };
  const dropDraft = async () => {
    const { confirm } = await Taro.showModal({
      title: '放弃那一场?',
      content: '已经勾过的组会被清掉,不能再恢复。',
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

  // 无计划或首次尚未生成小抄时，均进入温和有氧居首态，不向新手展示空的「看今天的计划」大绿卡
  const isNoPlan = !digest || digest.state === 'none';

  const openQuick = (type?: string, date?: string) => {
    setQuickType(type);
    setQuickDate(date);
    setQuickOpen(true);
  };

  const cardioCard = (
    <View className="card tr-cardio">
      <View className="tr-cd-head">
        <View className="tr-cd-title-wrap">
          <Text className="tr-cd-title">{liveDraft ? '新记有氧' : '有氧运动'}</Text>
          <Text className="tr-cd-sub">GPS 计距配速 · 跑步机计时</Text>
        </View>
        <Text
          className="tr-cd-manual"
          onClick={() => {
            track('cardio_quick_open', 'record', { from: 'sport' });
            openQuick(undefined, undefined);
          }}
        >
          + 手动补记
        </Text>
      </View>
      <View className="tr-cd-bar">
        <View className="tr-cd-pills">
          {OUTDOOR.map((k, i) => (
            <Text
              key={k.kind}
              className={`tr-cd-pill${i === kindIdx ? ' is-on' : ''}`}
              onClick={() => setKindIdx(i)}
            >
              {k.label}
            </Text>
          ))}
        </View>
        <View className="tr-cd-go" onClick={startLive}>
          <Text className="tr-cd-go__t">{liveDraft ? '重开 ›' : '开始 ›'}</Text>
        </View>
      </View>
    </View>
  );

  const isCardioPlanDay = digest?.state === 'todo' && Boolean(digest.cardioKind);
  const strengthCard = isNoPlan ? (
    <View className="card tr-str-starter">
      <View className="tr-st-head">
        <Text className="tr-st-title">力量与塑形</Text>
        <Text className="tr-st-sub">不建计划也能随时记一组</Text>
      </View>
      <View className="tr-st-doors">
        <View
          className="tr-st-door is-primary"
          onClick={() => {
            track('training_free_start', 'other');
            navigate('/pkg-exercise/workout/index?free=1');
          }}
        >
          <Text className="tr-st-door__t">自由开练</Text>
          <Text className="tr-st-door__s">直接选动作</Text>
        </View>
        <View
          className="tr-st-door"
          onClick={() => {
            track('sport_tab_plan_tpl', 'other');
            navigate('/pkg-exercise/plan-build/index?mode=tpl');
          }}
        >
          <Text className="tr-st-door__t">挑套模板</Text>
          <Text className="tr-st-door__s">居家/健身房</Text>
        </View>
        <View
          className="tr-st-door"
          onClick={() => {
            track('sport_tab_plan_tune', 'other');
            navigate('/pkg-exercise/plan-build/index?mode=tune');
          }}
        >
          <Text className="tr-st-door__t">帮我排课</Text>
          <Text className="tr-st-door__s">按条件生成</Text>
        </View>
      </View>
    </View>
  ) : (
    <View className={`tr-str-hero${isCardioPlanDay ? ' is-cardio' : digest.state === 'done' ? ' is-done' : digest.state === 'rest' || digest.state === 'off' ? ' is-rest' : ''}`}>
      <View className="tr-sh-top">
        <View className="tr-sh-copy">
          <Text className="tr-sh-kicker">
            {[
              isCardioPlanDay
                ? '今日有氧计划'
                : digest.state === 'done' ? '今日已完成' : digest.state === 'rest' ? '今日休息' : digest.state === 'off' ? '今日已请假' : '今日计划',
              digest.estMin > 0 ? `约 ${digest.estMin} 分钟` : '',
              !isCardioPlanDay && estKcal != null ? `约 ${estKcal} kcal` : ''
            ].filter(Boolean).join(' · ')}
          </Text>
          <Text className="tr-sh-name">{digest.title || view.title}</Text>
        </View>
        <View className="tr-sh-cta" onClick={() => navigate(view.href)}>
          <Text className="tr-sh-cta__t">{view.action} ›</Text>
        </View>
      </View>

      {isCardioPlanDay ? (
        <Text className="tr-sh-moves">
          {digest.cardioKind === 'manual' ? '完成后手动记时长 · 自动计入本周有氧蓝点' : 'GPS 自动计距配速 · 跑完自动点亮本周蓝点'}
        </Text>
      ) : items.length > 0 && (
        <Text className="tr-sh-moves">
          {items.slice(0, 4).join(' · ')}{items.length > 4 ? ` 等 ${items.length} 个动作` : ''}
        </Text>
      )}

      <View className="tr-sh-ops">
        <View className="tr-sh-ops-left">
          {digest.state === 'todo' && (
            <>
              <Text
                className="tr-sh-op"
                onClick={() => {
                  track('training_tab_switch', 'other');
                  navigate(`${TRAINING_PLAN_URL}?switch=1`);
                }}
              >
                换一套练 ›
              </Text>
              <Text
                className="tr-sh-op"
                onClick={() => {
                  track('training_tab_off', 'other');
                  navigate(`${TRAINING_PLAN_URL}?off=1`);
                }}
              >
                今天休息 ›
              </Text>
            </>
          )}
        </View>
        <Text
          className="tr-sh-op"
          onClick={() => {
            track('training_free_start', 'other');
            navigate('/pkg-exercise/workout/index?free=1');
          }}
        >
          自由开练 ›
        </Text>
      </View>
    </View>
  );

  return (
    <Screen className="training-page">
      {/* 深绿胶囊安全顶栏:仅第一行右侧避让微信胶囊，第二行标题与步数胶囊满宽排布 */}
      <View
        className="tr-top-hero"
        style={{ paddingTop: `${NAV.menuTop}px` }}
      >
        <View
          className="tr-top-nav"
          style={{
            height: `${NAV.menuHeight}px`,
            paddingRight: `${NAV.rightInset}px`
          }}
        >
          <Text className="tr-top-brand">轻身记</Text>
        </View>
        <View className="tr-top-head-row">
          <View className="tr-top-left">
            <Text className="tr-top-title">运动</Text>
            <Text className="tr-top-sub">
              {weekActiveDays > 0
                ? `本周已动 ${weekActiveDays} 天${weekKcal > 0 ? ` · 消耗 ${weekKcal.toLocaleString('en-US')} kcal` : ''}`
                : '本周还没开始运动'}
            </Text>
          </View>
          <Text
            className="tr-steps-pill"
            onClick={() => navigate('/pages/data-sources/index')}
          >
            {daily?.steps != null ? `今日 ${fmtSteps(daily.steps)} 步` : '连微信运动 ›'}
          </Text>
        </View>
      </View>

      <View className="tr-body">
        {/* 草稿横幅 1:未结束的力量训练 */}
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

        {/* 草稿横幅 2:未结束的 GPS/跑步机有氧（独立置顶，不顶掉下方有氧快记卡） */}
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

        {/* 阶段里程碑进度条（纯客观天数，零鸡汤） */}
        <View className="tr-milestone">
          <Text className="tr-ms-t">
            {weekActiveDays >= 3
              ? `本周已运动 ${weekActiveDays} 天 · 已达成本周 3 练目标`
              : `本周已运动 ${weekActiveDays}/3 天 · 再动 ${3 - weekActiveDays} 天达成「本周三练」`}
          </Text>
        </View>

        {/* 有计划时力量主卡居首，无计划时有氧卡居首 */}
        {isNoPlan ? (
          <>
            {cardioCard}
            {strengthCard}
          </>
        ) : (
          <>
            {strengthCard}
            {cardioCard}
          </>
        )}

        {/* 热门轻运动快记条（1 点预选打开记时长） */}
        <View className="card tr-quick-sports">
          <View className="tr-qs-head">
            <Text className="tr-qs-title">热门轻运动快记</Text>
            <Text className="tr-qs-sub">点一下直接记时长</Text>
          </View>
          <View className="tr-qs-grid">
            {QUICK_SPORTS.map((sp) => (
              <Text
                key={sp}
                className="tr-qs-pill"
                onClick={() => {
                  track('training_quick_sport_click', 'record', { type: sp });
                  openQuick(sp, undefined);
                }}
              >
                {sp}
              </Text>
            ))}
          </View>
        </View>

        {/* 本周运动双色可点周日历 + 补卡 + 选中日明细 + 肌群恢复直通 */}
        <View className="card tr-week">
          <View className="tr-sw-head">
            <Text className="tr-sw-title">本周运动（点选日期看明细/补卡）</Text>
            <View className="tr-sw-legend">
              <View className="tr-sw-lg">
                <View className="tr-sw-lg-dot is-str" />
                <Text className="tr-sw-lg-t">力量 {strCount}</Text>
              </View>
              <View className="tr-sw-lg">
                <View className="tr-sw-lg-dot is-car" />
                <Text className="tr-sw-lg-t">有氧 {carCount}</Text>
              </View>
            </View>
          </View>
          <View className="tr-sw-days">
            {week.map((d, i) => {
              const hasStr = dots[d] === 'done';
              const hasCar = cardioDays.has(d);
              const isToday = d === today;
              const isPastEmpty = d < today && !hasStr && !hasCar;
              const isSel = d === selectedDay;
              const cls = hasStr && hasCar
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
                  className={`tr-sw-d${isToday ? ' is-today' : ''}${isSel ? ' is-sel' : ''}`}
                  key={d}
                  onClick={() => {
                    setSelectedDay(d);
                    track('training_day_tap', 'other', { date: d, isPastEmpty });
                    if (isPastEmpty) openQuick(undefined, d);
                  }}
                >
                  <Text className="tr-sw-d-lbl">{WEEK_LABELS[i]}</Text>
                  <View className={`tr-sw-dot ${cls}`}>
                    {hasStr && <View className="tr-sw-core is-str" />}
                    {hasCar && <View className="tr-sw-core is-car" />}
                  </View>
                  {isPastEmpty && <Text className="tr-sw-miss">补</Text>}
                </View>
              );
            })}
          </View>
          {(() => {
            const selActs = (sum?.weekActs ?? []).filter((a) => a.source !== 'wechat_run' && localDateOf(a.startedAt) === selectedDay);
            return (
              <View className="tr-sw-detail" onClick={() => navigate('/pages/exercise/index')}>
                <Text className="tr-sw-detail-t">
                  {selActs.length > 0
                    ? `${fmtDay(selectedDay)}：${selActs.map((a) => `${a.type}${a.durationMin ? ` ${a.durationMin}分` : ''}`).join(' · ')}`
                    : `${fmtDay(selectedDay)}暂无记录 · 点此去记或补卡`}
                </Text>
                <Text className="tr-sw-rec-go">明细 ›</Text>
              </View>
            );
          })()}
          <View className="tr-sw-rec" onClick={() => navigate('/pkg-exercise/muscles/index')}>
            <Text className="tr-sw-rec-t">
              {cumulative ? `肌群恢复与平衡 · ${cumulative}` : '肌群恢复与平衡 · 查看各部位状态'}
            </Text>
            <Text className="tr-sw-rec-go">看恢复 ›</Text>
          </View>
        </View>

        {/* 2×2 核心内页宫格 */}
        <View className="tr-hub-grid">
          {HUB_LINKS.map((l) => (
            <View className="card tr-hub-cell" key={l.url} onClick={() => navigate(l.url)}>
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
