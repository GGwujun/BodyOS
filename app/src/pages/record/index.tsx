import { useState } from 'react';
import { View, Text, Button, Image, Picker, ScrollView } from '@tarojs/components';
import { useDidShow } from '@tarojs/taro';
import { ArrowRight, Plus, Passed, ClockOutlined } from '@taroify/icons';
import Screen from '@/components/Screen';
import foodIcon from '@/assets/icons/food.png';
import runIcon from '@/assets/icons/run.png';
import dumbbellIcon from '@/assets/icons/dumbbell.png';
import scaleIcon from '@/assets/icons/scale.png';
import rulerIcon from '@/assets/icons/ruler.png';
import dropIcon from '@/assets/icons/drop.png';
import timerIcon from '@/assets/icons/timer.png';
import { RoutePath, TAB_PAGES } from '@/constants/routes';
import WaterQuickAdd from '@/components/WaterQuickAdd';
import WeightSheet from '@/components/WeightSheet';
import { foodApi, activityApi, dataSourceApi, waterApi, sleepApi, bodyApi } from '@/services';
import { track } from '@/services/analytics';
import { useAsync } from '@/hooks/useAsync';
import { useTabBarMask } from '@/hooks/useTabBarMask';
import { todayStr, localDayOf, addDays } from '@/utils/date';
import { loadTrainingDigest } from '@/utils/training-digest';
import type { TrainingDigest } from '@/utils/training-digest';
import { SLEEP_HOURS, sleepLabel, fmtHours } from '@/utils/sleep';
import type { BodyMeasurement } from '@/services/types';
import './index.scss';
import { sourceStatusLabel } from '@/utils/sourceStatus';
import { navigate, switchTab } from '@/utils/nav';
import { toast } from '@/utils/ui';

/** 一次测量里所有算「围度」的字段(含自建部位)——有一个非空就算今天量过 */
const girthValues = (m: BodyMeasurement) =>
  [m.waistCm, m.chestCm, m.hipCm, m.armCm, m.thighCm, ...Object.values(m.extras ?? {})];

/**
 * 记录页 —— 记这件事的**总枢纽**:目录(要记什么)+ 足迹(今天记了什么)在一页。
 *
 * 每张入口卡的说明行不再说死话,而是**今天的状态**:记过的写数值(✓ 3 笔 · 1,240 千卡),
 * 没记的才是提示语 —— 回来的人第一眼看见的是「今天还空着什么」,而不是一排永远不变的广告词。
 * 判定口径全部抄首页今日习惯那五格(home:356-370),不另起一套。
 */
export default function Record() {
  const today = todayStr();
  /* 补记昨天的目标日:忘的是昨天的事,不是「往前 24 小时」—— 跨月/跨年都对 */
  const yesterday = addDays(today, -1);
  const go = (p: RoutePath) => TAB_PAGES.includes(p)
    ? switchTab(`/${p}`)
    : navigate(`/${p}`);
  const [showWeight, setShowWeight] = useState(false);
  const [showWater, setShowWater] = useState(false);
  const [waterBusy, setWaterBusy] = useState(false);
  /** 补昨天弹层 / 它里面套的昨天体重弹层(开 WeightSheet 之前先把它关掉,不叠两层遮罩) */
  const [showBackfill, setShowBackfill] = useState(false);
  const [showWeightY, setShowWeightY] = useState(false);
  const [backfillBusy, setBackfillBusy] = useState(false);
  /** 训练分包留的小抄:练没练、今天练什么,只认它(见 utils/training-digest) */
  const [digest, setDigest] = useState<TrainingDigest | null>(null);
  useTabBarMask(showWeight || showWater || showBackfill || showWeightY);

  /* 六路各自降级:数据源挂了不该连「今天记了什么」一起陪葬 —— 各自 catch 成 null,
     只有六路全空才当整页失败。个别一路没读到时按「还没记」展示(网络通常是整批挂的,
     单路失败极少见,不值得为它再铺一层三态)。
     末尾那一路是昨天的水 —— 补记入口靠它知道「昨天缺什么」,同样降级 */
  const { data, loading, refresh: load } = useAsync(async () => {
    const date = todayStr();
    const yst = addDays(date, -1);
    const [food, acts, sources, water, sleep, body, waterY] = await Promise.all([
      foodApi.listFoodLogs(date).catch(() => null),
      activityApi.listActivities(date).catch(() => null),
      dataSourceApi.listDataSources().catch(() => null),
      waterApi.getWater(date).catch(() => null),
      sleepApi.getSleep(date).catch(() => null),
      bodyApi.listBodyMeasurements({ pageSize: 10 }).catch(() => null),
      waterApi.getWater(yst).catch(() => null),
    ]);
    return { food, acts, sources, water, sleep, body, waterY };
  }, []);

  useDidShow(() => {
    track('record_view', 'record');
    /* 小抄每次 show 都重读 —— 从训练页/计划页回来时它已经改过口了(和首页同一姿势) */
    setDigest(loadTrainingDigest());
    load();
  });

  const foodItems = data?.food?.items ?? [];
  const actItems = data?.acts?.items ?? [];
  const water = data?.water ?? null;
  const sleepMinutes = data?.sleep?.minutes ?? null;
  /* 比「本地那一天」(localDayOf),不然早上八点前称的重会算到昨天 */
  const todayWeight = (data?.body?.items ?? []).find(
    (m) => m.weightKg != null && localDayOf(m.measuredAt) === today,
  ) ?? null;
  const todayGirth = (data?.body?.items ?? []).find(
    (m) => localDayOf(m.measuredAt) === today && girthValues(m).some((v) => v != null),
  ) ?? null;
  /* 昨天的缺口(补记入口的口径):体重 + 喝水。**睡眠不进** —— 它的 key 天然滞后一天,
     「昨晚睡了多久」记在**今天**的格子里,今天那格空着本身就是它的补记口,
     搬进「昨天」的弹层反而补错一晚。力量训练也不补:逐组重量次数补不回来,那是假账 */
  const yWeight = (data?.body?.items ?? []).find(
    (m) => m.weightKg != null && localDayOf(m.measuredAt) === yesterday,
  ) ?? null;
  const yWaterMl = data?.waterY?.amountMl ?? null;
  /* 昨天的数读到了才说「缺什么」;没读到就不吭声 —— 不能拿猜的缺口劝人补 */
  const yKnown = !loading && data != null && data.waterY != null && data.body != null;
  const yGaps = yKnown ? [
    ...(yWeight == null ? ['体重'] : []),
    ...((yWaterMl ?? 0) > 0 ? [] : ['喝水']),
  ] : [];

  const foodKcal = Math.round(foodItems.reduce((sum, f) => sum + f.totalCalories, 0));
  const actKcal = Math.round(actItems.reduce((sum, a) => sum + (a.calories ?? 0), 0));
  const trainDone = digest?.state === 'done';
  /* 训练那格说的是小抄里「今天」那一句话:练完写成绩,没练写安排,没计划劝一句 */
  const trainingDesc = digest == null || digest.state === 'none'
    ? '先加一个训练计划'
    : digest.state === 'done' ? `今天练完 · ${digest.title}`
      : digest.state === 'rest' ? '今天排的是休息日'
        : digest.state === 'off' ? '今天请假了'
          : `今天 · ${digest.title}`;

  /**
   * 入口即足迹。kind 是右边的承诺:page 带箭头(点了去另一页),sheet/sleep 不带
   * (当场记完,弹层/选择器就在本页)—— 箭头不许骗人。
   * 力量训练**不是**「运动记录」的一种:那边记的是一次运动 + 消耗(有氧那种记法),
   * 这里是按计划练、逐组记重量次数、下次自动渐进。它的门只有运动 tab 一个
   * (开练台),不再直落分包 plan-view —— 免得同一个动作两个第一屏。
   */
  const entries: {
    key: string; label: string; desc: string; done: boolean;
    kind: 'page' | 'sheet' | 'sleep';
    path?: RoutePath; href?: string; sheet?: 'weight' | 'water';
    icon: string; tone: string;
  }[] = [
    { key: 'food', label: '饮食记录', desc: foodItems.length ? `${foodItems.length} 笔 · ${foodKcal} 千卡` : '搜索或拍照,记一餐', done: foodItems.length > 0, kind: 'page', path: RoutePath.Food, icon: foodIcon, tone: 'mint' },
    { key: 'exercise', label: '运动记录', desc: actItems.length ? `${actItems.length} 笔 · ${actKcal} 千卡` : '三步记一笔有氧', done: actItems.length > 0, kind: 'page', path: RoutePath.Exercise, icon: runIcon, tone: 'warm' },
    { key: 'training', label: '力量训练', desc: trainingDesc, done: trainDone, kind: 'page', path: RoutePath.Training, icon: dumbbellIcon, tone: 'mint' },
    { key: 'weight', label: '体重记录', desc: todayWeight ? `${todayWeight.weightKg} kg · 今天记过` : '早起空腹称,最准', done: todayWeight != null, kind: 'sheet', sheet: 'weight', icon: scaleIcon, tone: 'warm' },
    { key: 'measure', label: '围度记录', desc: todayGirth ? (todayGirth.waistCm != null ? `腰围 ${todayGirth.waistCm} cm · 今天量过` : '今天量过') : '量腰胸臀臂腿的变化', done: todayGirth != null, kind: 'page', path: RoutePath.Measure, icon: rulerIcon, tone: 'mint' },
    /* 进度照片整个功能 2026-11-29 删了:不是「每天记一笔」的东西,也不进任何反馈回路
       (连 owner 都问它是干啥的)。历史数据留在本机 storage(bodyos.photos),不再读写。 */
    { key: 'water', label: '喝水打卡', desc: water ? `${water.amountMl} / ${water.goalMl} ml` : '点一下 +250 ml', done: (water?.amountMl ?? 0) > 0, kind: 'sheet', sheet: 'water', icon: dropIcon, tone: 'sky' },
    /* 睡眠原先只在速记页(藏二级页 4 步)—— 它和喝水一样是「选一下就记完」的事,
       该在目录里有一格。Picker 半小时一格,和速记页同一份档位(utils/sleep) */
    { key: 'sleep', label: '睡眠记录', desc: sleepMinutes ? `昨晚睡了 ${fmtHours(sleepMinutes)} 小时` : '记一下昨晚睡了多久', done: (sleepMinutes ?? 0) > 0, kind: 'sleep', icon: timerIcon, tone: 'blue' },
    /* 推荐食谱不在这儿了:它是「照着吃」的浏览页,不是记录。入口留在
       工具箱(三餐照着吃)和饮食计划页(每餐推荐位 + 查看全部食谱) */
  ];

  const openEntry = (item: typeof entries[number]) => {
    track('record_entry_tap', 'record', { entry: item.key });
    if (item.href) return navigate(item.href);
    if (item.path) return go(item.path);
    if (item.sheet === 'weight') return setShowWeight(true);
    if (item.sheet === 'water') return setShowWater(true);
    /* sleep 那一格的点击由外层 Picker 接管,这里没有它的事 */
  };

  const pickSleep = (idx: number) => {
    const hours = SLEEP_HOURS[idx] ?? 7.5;
    sleepApi.setSleep(Math.round(hours * 60), today)
      .then(() => {
        track('record_sleep_save', 'record', { hours });
        toast('已记上');
        load();
      })
      .catch(() => toast('没记上，请重试', 'error'));
  };

  const availableSources = (data?.sources ?? []).filter((s) => s.available);
  const allFailed = !loading && data != null
    && [data.food, data.acts, data.water, data.sleep, data.body].every((x) => x == null);

  return <Screen className="record-page">
    {/* 顶上那条「一键记录」收掉了:速记页的三件事(喝水/体重/睡眠)这一页目录里全有,
        那扇门成了重复的门 —— 一个概念一个名字一个门(原 pages/quick-record 已删) */}
    <View className="record-header">
      <View className="record-header-copy">
        <Text className="record-title">今天要记录什么？</Text>
      </View>
    </View>
    <View className="entry-list">
      {entries.map((item) => {
        const card = (
          <View key={item.key} className={`entry-card${item.done ? ' is-done' : ''}`} onClick={() => openEntry(item)}>
            <View className={`entry-icon ${item.tone}`}><Image className="entry-icon__img" src={item.icon} mode="aspectFit" /></View>
            <View className="entry-copy"><Text className="entry-name">{item.label}</Text><Text className={`entry-desc${item.done ? ' is-done' : ''}`}>{item.done ? `✓ ${item.desc}` : item.desc}</Text></View>
            {item.kind === 'page' ? <ArrowRight className="entry-arrow" /> : <Plus className="entry-arrow" />}
          </View>
        );
        return item.kind === 'sleep'
          ? <Picker key={item.key} mode="selector" range={SLEEP_HOURS.map(sleepLabel)} value={Math.min(24, Math.round((sleepMinutes ?? 450) / 30))} onChange={(e) => pickSleep(Number(e.detail.value))}>{card}</Picker>
          : card;
      })}
    </View>
    {/* 补昨天:昨天欠的账在脚底下摆一行轻链接,不进上面的目录 —— 它不是「要记什么」的
        常驻项,是临时提醒,补齐了这行自己消失(轻的事轻的放) */}
    {yGaps.length > 0 && (
      <Text
        className="backfill-link"
        onClick={() => { setShowBackfill(true); track('record_backfill_open', 'record', { gaps: yGaps.join(',') }); }}
      >
        昨天还空着:{yGaps.join('、')} · 补一下 ›
      </Text>
    )}
    {/* 今天的明细:入口说「记了几个、共多少」,这里说「具体是什么」。行可点,溢出有出口。
        体重/水/睡眠是单值,入口行已经说了,不在这里再画一遍 */}
    {!loading && (foodItems.length > 0 || actItems.length > 0 || trainDone) && <View className="recent-card">
      <Text className="recent-title">今天的记录</Text>
      {foodItems.slice(0, 3).map((f) => <View className="recent-line" key={f.id} onClick={() => go(RoutePath.Food)}>
        <Text>{mealLabel(f.meal)}{f.items.length ? ` · ${f.items.length} 样` : ''}</Text>
        <Text>{Math.round(f.totalCalories)} 千卡</Text>
      </View>)}
      {foodItems.length > 3 && <View className="recent-line" onClick={() => go(RoutePath.Food)}>
        <Text>今天共 {foodItems.length} 笔</Text><Text className="recent-more">去饮食页看 ›</Text>
      </View>}
      {actItems.slice(0, 2).map((a) => <View className="recent-line" key={a.id} onClick={() => go(RoutePath.Exercise)}>
        <Text>{a.type}</Text>
        <Text>{Math.round(a.calories ?? 0)} 千卡</Text>
      </View>)}
      {actItems.length > 2 && <View className="recent-line" onClick={() => go(RoutePath.Exercise)}>
        <Text>今天共 {actItems.length} 笔</Text><Text className="recent-more">去运动页看 ›</Text>
      </View>}
      {trainDone && digest && <View className="recent-line" onClick={() => go(RoutePath.Training)}>
        <Text>力量训练 · {digest.title}</Text>
        <Text className="recent-more">练完 ›</Text>
      </View>}
    </View>}
    {/* 数据源沉到页底:它是「顺手连一下」的设置项,不该压在「今天记了什么」上面 */}
    <Text className="section-kicker">自动采集数据</Text>
    {loading && <Text className="record-empty">正在加载记录和数据源…</Text>}
    {allFailed && <View className="record-load-error"><Text>今天的记录没读到，请检查网络后重试</Text><Button className="btn btn--mini btn--secondary" onClick={() => load()}>重新加载</Button></View>}
    {!loading && !allFailed && availableSources.length > 0 && <View className="source-card">{availableSources.map((source, index) => {
      const connected = source.status === 'synced' || source.status === 'connected';
      return <View className="source-row" key={source.provider} onClick={() => go(RoutePath.DataSources)}><View className={`source-icon s${index % 4}`}><ClockOutlined /></View><View className="source-copy"><Text>{source.name}</Text><Text>{sourceStatusLabel(source.status, source.lastSyncAt)}</Text></View>{connected ? <Passed className="source-ok" /> : <View className="source-empty" />}</View>;
    })}</View>}
    {!loading && !allFailed && availableSources.length === 0 && <Text className="record-empty" onClick={() => go(RoutePath.DataSources)}>暂无数据源，点击前往连接</Text>}
    {/* 体重弹层走共用组件(首页/体重页那一份也是它)—— 以前这一页自己写了一套,
        于是「记体重」在三个地方三种长相,而且只有这一处能删掉记错的那一笔 */}
    <WeightSheet
      open={showWeight}
      onClose={() => setShowWeight(false)}
      onSaved={() => { track('record_weight_save', 'record'); load(); }}
    />

    {/* 喝水弹层:壳必须是 ScrollView —— 14 处弹层统一过的口径,View 当宿主内容多了不滚 */}
    {showWater && <View className="mask" onClick={() => !waterBusy && setShowWater(false)}>
      <ScrollView scrollY className="weight-sheet" onClick={(e) => e.stopPropagation()}>
        <View className="sheet-handle" />
        <Text className="sheet-title">喝水打卡</Text>
        <WaterQuickAdd onBusy={setWaterBusy} onSaved={() => load()} />
      </ScrollView>
    </View>}

    {/* 补昨天弹层:体重一行 + 喝水一块(喝水那套档位/自定义/清零是完整控件,直接铺开,
        不再折一行)。壳同样用 ScrollView */}
    {showBackfill && (
      <View className="mask" onClick={() => !backfillBusy && setShowBackfill(false)}>
        <ScrollView scrollY className="weight-sheet" onClick={(e) => e.stopPropagation()}>
          <View className="sheet-handle" />
          <Text className="sheet-title">补记昨天</Text>
          <View
            className="backfill-row"
            onClick={() => { setShowBackfill(false); setShowWeightY(true); }}
          >
            <Text className="backfill-name">昨天体重</Text>
            <Text className={`backfill-val${yWeight ? ' is-done' : ''}`}>
              {yWeight?.weightKg != null ? `✓ ${yWeight.weightKg} kg` : '去记 ›'}
            </Text>
          </View>
          <View className="backfill-water">
            <Text className="backfill-water-title">昨天喝水</Text>
            <WaterQuickAdd
              date={yesterday}
              dayName="昨天"
              onBusy={setBackfillBusy}
              onSaved={() => { track('record_backfill_save', 'record', { kind: 'water' }); load(); }}
            />
          </View>
        </ScrollView>
      </View>
    )}

    {/* 昨天体重:还是那个共用弹层,只把日期换到昨天 —— 单位切换/超范围确认/删错的门
        都跟平时记体重是同一套,不为「补」再造一个变体 */}
    <WeightSheet
      open={showWeightY}
      date={yesterday}
      onClose={() => setShowWeightY(false)}
      onSaved={() => { track('record_backfill_save', 'record', { kind: 'weight' }); load(); }}
    />
  </Screen>;
}
function mealLabel(meal: string): string { return ({ breakfast: '早餐', lunch: '午餐', dinner: '晚餐', snack: '加餐' } as Record<string, string>)[meal] ?? meal; }
