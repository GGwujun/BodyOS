import { useState } from 'react';
import { Button, Image, Text, View } from '@tarojs/components';
import Taro, { useDidShow } from '@tarojs/taro';
import Screen from '@/components/Screen';
import CardioQuickAdd from '@/components/CardioQuickAdd';
import { track } from '@/services/analytics';
import { summaryApi, userApi } from '@/services';
import { useAsync } from '@/hooks/useAsync';
import { addDays, mondayOf, todayStr } from '@/utils/date';
import { distanceText, estimateCalories } from '@/utils/cardio';
import { clearLiveDraft, readLiveDraft, type LiveDraft } from '@/utils/gps-track';
import { navigate } from '@/utils/nav';
import planIcon from '@/assets/icons/plan.png';
import logIcon from '@/assets/icons/log.png';
import statsIcon from '@/assets/icons/stats.png';
import compassIcon from '@/assets/icons/compass.png';
import timerIcon from '@/assets/icons/timer.png';
import dumbbellIcon from '@/assets/icons/dumbbell.png';
import runIcon from '@/assets/icons/run.png';
import heroBg from '@/assets/training-hero.jpg';
import {
  STATE_TONE, TRAINING_LOGS_URL, TRAINING_PLAN_URL, digestView,
  loadTrainingDigest, weekDotMap, type TrainingDigest, type WeekState
} from '@/utils/training-digest';
import { loadTrainingProgress, progressView, type TrainingProgress } from '@/utils/training-progress';
import { clearDraft, draftAlreadyDone, draftBrief, loadDraft, type WorkoutDraft } from '@/utils/workout-draft';
import './index.scss';

/**
 * 运动 —— tabBar 正中间那一格,出桶(力量/有氧/步数)在主包唯一的落脚点。
 *
 * ## 这一格管的比名字大
 * 2026-12-01 起这一格叫「运动」不叫「训练」:它管的是整个出桶,三层自上而下 ——
 * 力量主卡(顶,有计划的开练台)/ 户外有氧实时记录(中,GPS 边走边记,手动快记
 * 降为卡内小链接,见 docs/10)/ 步数(底,微信运动自动记,这一页只摆个在场证明)。
 * 「训练」两个字会把有氧和步数挡在门外。
 *
 * ## 它不练,它把人送进分包
 * 真正的训练页(`pkg-exercise/workout`)在**分包**里,而小程序的规矩是 tabBar 页
 * 必须落在主包。所以力量那一层是**开练台**:今天该练什么、要练的那几个动作叫什么、
 * 一个「开始练」的按钮 —— 按下去才进分包。有氧不需要分包,弹层当场记完。
 *
 * ## 数据从哪来
 * 主包**引不到**分包的 engine(引了就等于把 1.6MB 的分包整坨搬进主包),
 * 所以这一页读的是分包算完留下的两张小抄:`utils/training-digest`(今天)
 * 和 `utils/training-progress`(攒下来的)。两张都是「读不到就说一句不会错的话」,
 * 见各自的文件头。步数那一行走 summary 接口(首页同一份)。
 *
 * ## 和首页那张卡的关系
 * 话是**同一套**(`digestView`)—— 同一个状态在两个地方说成两句不同的话,用户会
 * 以为是两件事。差别在**别的**:那张卡只有一行字,摆不下今天的动作表,而「今天
 * 要练的六个动作叫什么」恰恰是决定要不要现在开练的那点信息。
 */

/** 周条上那七格的标 —— 周一起头(和 `mondayOf` 一个口径) */
const WEEK_LABELS = ['一', '二', '三', '四', '五', '六', '日'];
const DOT_TONE: Record<WeekState, string> = { done: 'is-done', off: 'is-off', moved: 'is-moved' };

/** 有氧四类型 —— kind 是实时记录页认的代号(docs/10),中文进 query 会转成一串百分号。
 *  前三个走 GPS;跑步机不开 GPS,只计时、结束照仪表盘填公里 */
const OUTDOOR: { label: string; kind: string }[] = [
  { label: '跑步', kind: 'run' },
  { label: '快走', kind: 'walk' },
  { label: '骑行', kind: 'ride' },
  { label: '跑步机', kind: 'tm' }
];

/** 页尾那几格 —— 运动这摊事里除了「开练/快记」之外最常去的地方。
    「运动记录」排第一:和记录页那格同名同门(一个概念一个名字一个门),
    有氧每一笔和步数同步的明细都在那儿 */
const LINKS: { name: string; desc: string; url: string; icon: string }[] = [
  { name: '运动记录', desc: '有氧每一笔 · 消耗明细', url: '/pages/exercise/index', icon: runIcon },
  { name: '训练计划', desc: '这套怎么排的 · 改动作改组次', url: TRAINING_PLAN_URL, icon: planIcon },
  { name: '训练记录', desc: '练过的每一次 · 请假的日子', url: TRAINING_LOGS_URL, icon: logIcon },
  { name: '训练统计', desc: '打卡热力 · 纪录 · 力量曲线', url: '/pkg-exercise/stats/index', icon: statsIcon },
  { name: '动作库', desc: '按部位 / 器械挑动作', url: '/pkg-exercise/library/index', icon: compassIcon }
];

export default function Training() {
  const today = todayStr();
  const [digest, setDigest] = useState<TrainingDigest | null>(null);
  const [draft, setDraft] = useState<WorkoutDraft | null>(null);
  const [prog, setProg] = useState<TrainingProgress | null>(null);
  /** 有氧快记弹层 —— 和运动页开的是同一个(components/CardioQuickAdd) */
  const [quickOpen, setQuickOpen] = useState(false);
  /** 没记完的那趟户外有氧(实时记录页每 10 秒落的快照,见 utils/gps-track.ts) */
  const [liveDraft, setLiveDraft] = useState<LiveDraft | null>(null);
  /** 户外有氧选的类型(0=跑步) */
  const [kindIdx, setKindIdx] = useState(0);
  /* 步数那一行的数:走 summary(首页同一份接口);顺手把 profile 也拉一路 ——
     主卡的「约 X 千卡」要体重。两路各自失败各自降级,不拦这一页 */
  const { data: sum, refresh: refreshDaily } = useAsync(async () => {
    const [daily, profile] = await Promise.all([
      summaryApi.getDailySummary(today).catch(() => null),
      userApi.getProfile().catch(() => null)
    ]);
    return { daily, profile };
  }, []);
  const daily = sum?.daily ?? null;

  /**
   * 每次落到这一页都重读。**必须用 useDidShow 而不是 useEffect**:从训练页退回来、
   * 从计划页改完回来,那份小抄已经改过口了,而这一页并没有被卸载 ——
   * 只挂载时读一次的话,练完回来这儿还写着「今天练「推日」」。
   */
  useDidShow(() => {
    track('training_tab_view', 'other');
    void refreshDaily();
    const dg = loadTrainingDigest();
    setDigest(dg);
    // 与首页同一条对账:旧版本练完关汇总时会把草稿写回来(见 utils/workout-draft.ts),
    // 不清掉的话这一页也会一边写「今天练完了」、一边摆「还没练完」。
    const d = loadDraft();
    if (d && draftAlreadyDone(d, dg)) {
      clearDraft();
      setDraft(null);
    } else {
      setDraft(d);
    }
    setProg(loadTrainingProgress());
    // 户外那趟没记完的快照:从实时页存完/放弃回来,这张卡要跟着变回默认态
    setLiveDraft(readLiveDraft());
  });

  const state = digest?.state ?? 'todo';
  const view = digestView(digest);
  /**
   * 事前预估消耗 —— 只在「今天该练」时说;拿不到体重就不说这一段(宁缺毋假,
   * 和 cardio.ts「算不出来就不显示」同一哲学)。分钟和千卡天然同源:estMin 是分包
   * estMinutes() 算的,kcal 用主包这张 MET 表换算,不会出现「约 50 分钟 · 500 千卡」。
   * 预估档固定 MET 3.5:练之前不知道强度,练完按实际 RIR 分档修正(docs/09)。
   */
  const estKcal = digest?.state === 'todo' && digest.estMin > 0 && sum?.profile?.weightKg
    ? estimateCalories('力量训练', digest.estMin, sum.profile.weightKg)
    : null;
  const brief = draftBrief(draft);
  /** 动作表只在「今天要练」和「今天练过了」两种状态下摆 —— 请假那天摆出来是在催他 */
  const items = digest && (digest.state === 'todo' || digest.state === 'done') ? digest.items : [];

  // 本周七格:记号是小抄上留下的(练过/请假/改练),没有记号的就是普通一天 ——
  // 轮转制算不出「下周三该练什么」,所以不编(见 training-digest 的 WeekDot)
  const dots = weekDotMap(digest);
  const mon = mondayOf(today);
  const week = Array.from({ length: 7 }, (_, i) => addDays(mon, i));
  const weekDone = week.filter((d) => dots[d] === 'done').length;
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

  return (
    <Screen className="training-page">
      {/* 上次那场没练完 —— 系统回收、从小程序列表里划掉,那两条路都没有页面回调,
          唯一留下痕迹的就是训练页每组写下的草稿(见 utils/workout-draft.ts)。
          摆在「今天练什么」上面:已经付出过的一组一组先收尾,再谈今天该练什么 */}
      {brief && (
        <View className="card tr-live" onClick={resume}>
          <View className="tr-live-main">
            <View className="tr-live-icon-wrap"><Image className="tr-live-icon" src={timerIcon} mode="aspectFit" /></View>
            <View className="tr-live-copy">
              <Text className="tr-live-title">{brief.title || '上次那场'}还没练完</Text>
              <Text className="fs-mini text-secondary">
                {brief.date === today ? '今天' : fmtDay(brief.date)}开始 · 已练 {brief.sets}/{brief.total} 组
              </Text>
            </View>
          </View>
          <View className="tr-live-foot">
            <Text className="tr-live-go">接着练 ›</Text>
            {/* 「放弃」要吃下这次点击,不然顺手就把训练页打开了 */}
            <Text className="tr-live-drop" onClick={(e) => { e.stopPropagation(); void dropDraft(); }}>放弃</Text>
          </View>
        </View>
      )}

      {/* 今天这一套 —— 这一页的主角。话说的是 digestView 那一套(和首页同一份),
          下面那张动作表是这一页多出来的东西:首页那张卡摆不下它 */}
      <View className={`card tr-hero${STATE_TONE[state]}`}>
        {/* 页头的叶子:只做背景。设计稿里它从右侧探进来,让这块渐变不是一张纯色卡 */}
        <Image className="tr-hero-bg" src={heroBg} mode="widthFix" />
        <View className="tr-hero-head">
          <View className="tr-hero-icon"><Image className="tr-hero-icon__img" src={dumbbellIcon} mode="aspectFit" /></View>
          <View className="tr-hero-copy">
            <Text className="tr-hero-title">力量训练</Text>
            <Text className="tr-hero-sub">
              {[digest?.title, view.sub, estKcal != null ? `约 ${estKcal} 千卡` : ''].filter(Boolean).join(' · ')}
            </Text>
          </View>
        </View>

        {/* 动作名压成一行 —— 首页那张卡摆不下,这一页给一句就够;详细的组次开练以后看 */}
        {items.length > 0 && (
          <Text className="tr-hero-items">
            {items.slice(0, 3).join(' · ')}{items.length > 3 ? ` 等 ${items.length} 个动作` : ''}
          </Text>
        )}

        {digest?.state === 'none' ? (
          /* 没计划的人第一次来也有事可做 —— 三条都是真门,不再是一句「先去加计划」把人劝走。
             前两条去 plan-build(各自直达模版/问答弹层),第三条当场开有氧快记弹层 */
          <View className="tr-paths">
            <Text className="tr-path" onClick={(e) => { e.stopPropagation(); track('sport_tab_plan_tpl', 'other'); navigate('/pkg-exercise/plan-build/index?mode=tpl'); }}>挑一个模版 ›</Text>
            <Text className="tr-path" onClick={(e) => { e.stopPropagation(); track('sport_tab_plan_tune', 'other'); navigate('/pkg-exercise/plan-build/index?mode=tune'); }}>帮我排一套 ›</Text>
            <Text className="tr-path tr-path--act" onClick={(e) => { e.stopPropagation(); track('cardio_quick_open', 'record', { from: 'sport' }); setQuickOpen(true); }}>先记一次有氧 +</Text>
          </View>
        ) : (
          <Button className="btn btn--primary btn--block tr-go" onClick={() => navigate(view.href)}>
            {view.action} →
          </Button>
        )}

        {/* 今天该练、但今天练不了 —— 和首页那两条是同一件事、同一条路:
            记请假/改练那套在分包里(主包引不到 engine),所以把人送到计划页再走一遍。
            **门开在 `digest.state` 上,不是上面那个兜底的 `state`**:小抄没读到的时候
            我们并不知道今天该不该练,摆一条「今天不练」等于替他认定了 —— 首页
            (`digest?.state === 'todo'`)也是这么开的,两处得是同一个门 */}
        {digest?.state === 'todo' && (
          <View className="tr-ops">
            <Text
              className="tr-op"
              onClick={(e) => { e.stopPropagation(); track('training_tab_switch', 'other'); navigate(`${TRAINING_PLAN_URL}?switch=1`); }}
            >
              今天改练 ›
            </Text>
            <Text
              className="tr-op"
              onClick={(e) => { e.stopPropagation(); track('training_tab_off', 'other'); navigate(`${TRAINING_PLAN_URL}?off=1`); }}
            >
              今天不练 ›
            </Text>
          </View>
        )}
      </View>

      {/* 中层:有氧 —— GPS 实时记 + 跑步机计时(docs/10)。主入口是「开始记录」:按一下,
          计时计距算配速全自动,这是有氧该有的记法;手动三步快记降成底部小链接,
          留给补记。有没记完的那趟时,整卡让位给「继续」—— 和上面的
          力量草稿卡同一个道理:先收尾已经付出过的,再谈新的一趟 */}
      {/* 同一个 <View> 两副面孔(标签只写一遍、onClick 永远绑着 —— 两分支一边有一边没有
          会让 React 改事件属性时把整棵子树点废,见 utils/taro-events.ts) */}
      <View
        className={`card ${liveDraft ? 'tr-resume' : 'tr-cardio'}`}
        onClick={() => { if (liveDraft) resumeLive(); }}
      >
        {liveDraft ? (
          <>
            <View className="tr-resume-copy">
              <Text className="tr-resume-t">上次那趟{liveDraft.type}还没记完</Text>
              <Text className="fs-mini text-secondary">
                已 {Math.round(liveDraft.sec / 60)} 分钟{liveDraft.distM > 0 ? ` · ${distanceText(liveDraft.distM)}` : ''}
              </Text>
            </View>
            <View className="tr-resume-ops">
              <Text className="tr-resume-go">继续 ›</Text>
              {/* 「放弃」要吃下这次点击,不然顺手就把实时页打开了 */}
              <Text className="tr-resume-drop" onClick={(e) => { e.stopPropagation(); void dropLive(); }}>放弃</Text>
            </View>
          </>
        ) : (
          <>
            <View className="tr-cardio-copy">
              <Text className="tr-cardio-t">有氧 · 边练边记</Text>
              <Text className="fs-mini text-secondary">跑步快走骑行 GPS 自动计时计距;跑步机计时,结束填仪表盘距离</Text>
            </View>
            <View className="tr-kinds">
              {OUTDOOR.map((k, i) => (
                <Text key={k.kind} className={`tr-kind${i === kindIdx ? ' is-on' : ''}`} onClick={() => setKindIdx(i)}>{k.label}</Text>
              ))}
            </View>
            <Button className="btn btn--primary btn--block tr-cardio-go" onClick={startLive}>开始记录</Button>
            {/* 手动那条路留着:忘了开 APP 回来补一笔,是真实场景 */}
            <Text className="tr-cardio-manual" onClick={() => { track('cardio_quick_open', 'record', { from: 'sport' }); setQuickOpen(true); }}>
              忘了开?回来补记一笔 ›
            </Text>
          </>
        )}
      </View>

      {/* 底层:步数 —— 微信运动自动记,这一行只摆个在场证明;没连过的人给一扇门。
          整行去数据源页(去另一页,›) */}
      <View className="tr-steps" onClick={() => navigate('/pages/data-sources/index')}>
        <Text className="fs-mini text-secondary">{daily?.steps != null ? `今天 ${fmtSteps(daily.steps)} 步` : '步数还没连上'}</Text>
        <Text className="tr-steps-link">{daily?.steps != null ? '微信运动' : '去连微信运动'} ›</Text>
      </View>

      {/* 这周 —— 只有「有说头」的几天有记号,练过=绿、请假=灰、改练=另一种。
          未来那几格不画:轮转制下「下周三练什么」取决于你接下来练不练,算不出来。
          标题叫「本周训练」不叫「本周运动」:格子里数的是力量(小抄的 WeekDot),
          有氧步数不在里面 —— 名字说大了就是骗人 */}
      <View className="card tr-week">
        <View className="tr-week-head">
          <Text className="tr-week-title">本周训练</Text>
          <Text className="tr-week-meta">
            {weekDone > 0 ? `练了 ${weekDone} 天` : '还没开张'}
          </Text>
        </View>
        <View className="tr-week-row">
          {week.map((d, i) => {
            const mark = dots[d];
            return (
              <View className={`tr-day${d === today ? ' is-today' : ''}`} key={d}>
                <Text className="tr-day-label">{WEEK_LABELS[i]}</Text>
                {/* 今天还没留下记号时画一个空心圈(设计稿里那一枚) ——
                    它标的是「你在这儿」,不是「你练了」,所以不能和练过的实心点同形 */}
                <View className={`tr-day-dot${mark ? ' ' + DOT_TONE[mark] : ''}${d === today && !mark ? ' is-today-ring' : ''}`} />
              </View>
            );
          })}
        </View>
        {/* 攒下来的那些数 —— 分包每次进训练区会刷新这张小抄,没有就是还没到过训练区 */}
        {!!cumulative && <Text className="fs-mini text-secondary tr-week-total">{cumulative}</Text>}
      </View>

      {/* 页尾入口 —— 只留最常去的四个。整份工具(九格)在计划页页脚,
          那儿是这摊事的目录;这一页是开练台,摆多了又变成一屏目录 */}
      <View className="card tr-links">
        {LINKS.map((l) => (
          <View className="tr-link" key={l.url} onClick={() => navigate(l.url)}>
            <View className="tr-link-icon"><Image className="tr-link-icon__img" src={l.icon} mode="aspectFit" /></View>
            <View className="tr-link-copy">
              <Text className="tr-link-name">{l.name}</Text>
              <Text className="tr-link-desc">{l.desc}</Text>
            </View>
            <Text className="tr-link-arrow">›</Text>
          </View>
        ))}
      </View>

      {/* 有氧快记弹层:与运动页共用(components/CardioQuickAdd) */}
      <CardioQuickAdd
        open={quickOpen}
        from="sport"
        onClose={() => setQuickOpen(false)}
        onSaved={() => void refreshDaily()}
      />
    </Screen>
  );
}

/** 「10月13日」—— 草稿卡上用,只给不是今天的那种 */
function fmtDay(date: string): string {
  const [, m, d] = date.split('-').map(Number);
  return `${m} 月 ${d} 日`;
}

/** 「6,432」—— 步数行用,千分位让人一眼读出量级 */
function fmtSteps(n: number): string {
  return n.toLocaleString('en-US');
}
