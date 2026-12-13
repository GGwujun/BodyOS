import { useEffect, useRef, useState } from 'react';
import { Button, Canvas, Text, View } from '@tarojs/components';
import Taro, { useShareAppMessage, useShareTimeline } from '@tarojs/taro';
import { Replay } from '@taroify/icons';
import Screen from '@/components/Screen';
import { todayStr, addDays } from '@/utils/date';
import { mediaUrl } from '@/utils/media';
import { toast } from '@/utils/ui';
import { track } from '@/services/analytics';
import { getDailySummary } from '@/services/summary';
import { getTrends, type TrendResult } from '@/services/trends';
import { getDailyQuote, getWxacode } from '@/services/dailyQuote';
import { pickFallbackQuote } from '@/constants/dailyQuotes';
import { dailyVerdict, type DailyVerdict, type VerdictTraining } from '@/engine/dailyVerdict';
import { loadLogs } from '../engine/store';
import {
  drawQuote,
  drawReport,
  drawStage30,
  DAILY_H,
  DAILY_W,
  CARD_STYLES,
  CARD_STYLE_KEYS,
  type CardImages,
  type Ctx2D,
  type Stage30CardData
} from '../engine/daily-card';
import forestBg from '../engine/assets/daily-bg-forest.jpg';
import paperBg from '../engine/assets/daily-bg-paper.jpg';
import type { DailySummary } from '@/services/types';
import './index.scss';

/** 导出 2 倍图:1500×2668,朋友圈点开全屏也清楚 */
const SCALE = 2;
const WEEK_ZH = ['日', '一', '二', '三', '四', '五', '六'];

type StyleKey = (typeof CARD_STYLE_KEYS)[number];
type ContentMode = 'report' | 'quote';
interface CardPick { style: StyleKey; mode: ContentMode }

/** 六种组合全铺开:进来随机开一张,「换一张」从剩下的里抽 */
const ALL_COMBOS: CardPick[] = CARD_STYLE_KEYS.flatMap((style) =>
  (['report', 'quote'] as const).map((mode) => ({ style, mode }))
);

function randomPick(exclude?: CardPick): CardPick {
  const pool = exclude
    ? ALL_COMBOS.filter((c) => !(c.style === exclude.style && c.mode === exclude.mode))
    : ALL_COMBOS;
  return pool[Math.floor(Math.random() * pool.length)];
}

/** 画布节点上用到的那几个方法 —— Taro 官方类型对 2d canvas 的 node 标注不全(scale/createImage 没有),自己列 */
interface CanvasNode {
  width: number;
  height: number;
  getContext(kind: '2d'): CanvasRenderingContext2D & { scale(x: number, y: number): void };
  createImage(): { src: string; onload: (() => void) | null; onerror: (() => void) | null };
}

/** 10月25日 · 周六 —— 卡顶上的日期行(本地时区,和 todayStr 同口径) */
function dateLabel(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dateStr;
  return `${d.getMonth() + 1}月${d.getDate()}日 · 周${WEEK_ZH[d.getDay()]}`;
}

/** 今天练没练:本地日志里找日期命中的那一场(合并训练也是一条日志,不用挑) */
function trainingOfToday(today: string): VerdictTraining | null {
  const hit = loadLogs().find((l) => l.date === today);
  if (!hit) return null;
  return { title: hit.dayTitle, minutes: Math.round(hit.durationSec / 60), sets: hit.totalSets };
}

function verdictOf(today: string, s: DailySummary | null): DailyVerdict {
  return dailyVerdict({
    intakeCalories: s?.intakeCalories ?? 0,
    kcalTarget: s?.macroTarget?.calories ?? 0,
    proteinG: s?.nutrition?.proteinG ?? 0,
    proteinTargetG: s?.macroTarget?.proteinG ?? 0,
    steps: s?.steps ?? 0,
    stepGoal: s?.stepGoal ?? 0,
    training: trainingOfToday(today)
  });
}

function buildStage30Data(today: string, t: TrendResult | null, recordDays: number): Stage30CardData {
  const since = addDays(today, -29);
  const strengthCount = loadLogs().filter((l) => l.date >= since && l.date <= today).length;
  const cardioCount = t?.cardio?.count ?? 0;
  const totalWorkouts = strengthCount + cardioCount;

  const targetKcal = t?.macroTarget?.calories ?? 0;
  const foodDays = (t?.summaries ?? []).filter((d) => d.intakeCalories > 0);
  const okKcalDays = targetKcal > 0
    ? foodDays.filter((d) => Math.abs(d.intakeCalories - targetKcal) / targetKcal <= 0.15).length
    : 0;

  const wc = t?.stats?.weightChange;
  const weightVal = wc != null ? `${wc > 0 ? '+' : ''}${wc.toFixed(1)} kg` : '记录中';
  const waistC = t?.stats?.waistChange;
  const waistVal = waistC != null ? `${waistC > 0 ? '+' : ''}${waistC.toFixed(1)} cm` : '待测量';

  const days30 = t?.stats?.recordDays ?? foodDays.length;
  const headline = wc != null && wc <= -0.5
    ? '30 天稳步减重'
    : totalWorkouts >= 8
      ? '30 天持续运动'
      : '30 天数据阶段小结';

  const summaryLine = days30 > 0
    ? `近 30 天累计记录 ${days30} 天，完成 ${totalWorkouts} 次运动，用真实数据看见自己的变化。`
    : '开始记录近 30 天的饮食、体重与运动，让每一次坚持都有迹可循。';

  return {
    dateLabel: `${since.slice(5).replace('-', '.')} – ${today.slice(5).replace('-', '.')}`,
    headline,
    cells: [
      { label: '30 天体重变化', value: weightVal, unit: wc != null ? '首末两次称重对比' : '记满 2 次即可对比', tone: wc != null ? 'ok' : 'neutral' },
      { label: '30 天腰围变化', value: waistVal, unit: waistC != null ? '围度记录对比' : '去记围度自动统计', tone: waistC != null ? 'ok' : 'neutral' },
      { label: '累计运动次数', value: `${totalWorkouts} 次`, unit: `力量 ${strengthCount} · 有氧 ${cardioCount}`, tone: totalWorkouts > 0 ? 'sky' : 'neutral' },
      {
        label: '热量达标天数',
        value: targetKcal > 0 && foodDays.length > 0 ? `${okKcalDays}/${foodDays.length} 天` : `${days30} 天`,
        unit: targetKcal > 0 ? '±15% 目标区间内' : '累计有效记录天数',
        tone: days30 > 0 ? 'ok' : 'neutral'
      }
    ],
    summaryLine,
    weightSeries: (t?.weights ?? []).map((w) => w.weightKg),
    recordDays
  };
}

/**
 * 每日分享卡 —— 发到朋友圈/群里的那张图。不挑模版:进来随机开一张
 *   (内容:成绩单 = 今天目的达到没有 / 金句 = 圈外人看得懂的扎心一句 × 板式:墨绿刊/暖纸手账/极简白),
 *   不喜欢点「换一张」再抽,数据不重拉只重画。
 * 隐私下限:图上没有体重、没有照片、没有昵称,只有「坚持记录 N 天」。
 */
export default function DailySharePage() {
  const today = useRef(todayStr()).current;
  const [tab, setTab] = useState<'daily' | 'stage30'>('daily');
  useShareAppMessage(() => ({
    title: tab === 'stage30' ? '轻身记 · 我的近 30 天身体变化记录' : '轻身记 · 记录，是改变的开始',
    path: `/pages/home/index?ref=${tab === 'stage30' ? 'stage_share' : 'daily_share'}`
  }));
  useShareTimeline(() => ({
    title: tab === 'stage30' ? '轻身记 · 我的近 30 天身体变化记录' : '轻身记 · 记录，是改变的开始'
  }));
  const [pick, setPick] = useState<CardPick>(() => randomPick());
  const [tmp, setTmp] = useState('');
  const [ready, setReady] = useState(false);
  const [spin, setSpin] = useState(false);
  const pack = useRef<{
    verdict: DailyVerdict;
    quote: { text: string; sub: string };
    recordDays: number;
    stage30: Stage30CardData | null;
  } | null>(null);
  const imgs = useRef<CardImages>({});
  const qrUrl = useRef('');
  const stageQrUrl = useRef('');
  const stageQrImg = useRef<unknown>(undefined);

  useEffect(() => {
    track('daily_share_view', 'other');
    let alive = true;
    (async () => {
      const [summaryR, quoteR, qrR, trendsR, stageQrR] = await Promise.allSettled([
        getDailySummary(today),
        getDailyQuote(today),
        getWxacode('daily'),
        getTrends(30),
        getWxacode('ref_stage')
      ]);
      if (!alive) return;
      const summary = summaryR.status === 'fulfilled' ? summaryR.value : null;
      const fallback = pickFallbackQuote(today);
      const quote =
        quoteR.status === 'fulfilled' && quoteR.value?.quote?.text
          ? { text: quoteR.value.quote.text, sub: quoteR.value.quote.sub }
          : { text: fallback.text, sub: fallback.sub };
      const recordDays = quoteR.status === 'fulfilled' ? quoteR.value.recordDays : 0;
      const trends30 = trendsR.status === 'fulfilled' ? trendsR.value : null;
      pack.current = {
        verdict: verdictOf(today, summary),
        quote,
        recordDays,
        stage30: buildStage30Data(today, trends30, recordDays)
      };
      if (qrR.status === 'fulfilled' && qrR.value?.url) {
        qrUrl.current = mediaUrl(qrR.value.url);
      }
      if (stageQrR.status === 'fulfilled' && stageQrR.value?.url) {
        stageQrUrl.current = mediaUrl(stageQrR.value.url);
      }
      setReady(true);
    })();
    return () => { alive = false; };
  }, [today]);

  useEffect(() => {
    if (!ready || !pack.current) return;
    const timer = setTimeout(paint, 60);
    return () => clearTimeout(timer);
  }, [ready, pick, tab]);

  /** canvas 的 Image 是异步加载的;失败返回 null,让绘制层走兜底 */
  const loadImg = (canvas: CanvasNode, src: string): Promise<unknown> =>
    new Promise((resolve) => {
      const img = canvas.createImage();
      const timer = setTimeout(() => resolve(null), 5000);
      img.onload = () => { clearTimeout(timer); resolve(img); };
      img.onerror = () => { clearTimeout(timer); resolve(null); };
      img.src = src;
    });

  const paint = () => {
    const data = pack.current;
    if (!data) return;
    const query = Taro.createSelectorQuery();
    query.select('#daily-card').fields({ node: true, size: true }).exec(async (res) => {
      const canvas = res?.[0]?.node as CanvasNode | undefined;
      if (!canvas) return;
      canvas.width = DAILY_W * SCALE;
      canvas.height = DAILY_H * SCALE;
      const ctx = canvas.getContext('2d');
      ctx.scale(SCALE, SCALE);

      // 图片只加载一次,后续切模板/板式直接复用
      if (qrUrl.current && imgs.current.qr === undefined) {
        imgs.current.qr = await loadImg(canvas, qrUrl.current);
      }
      if (stageQrUrl.current && stageQrImg.current === undefined) {
        stageQrImg.current = await loadImg(canvas, stageQrUrl.current);
      }
      // AI 背景同样只加载一次;哪张失败哪张不传,引擎自己退回纯代码画
      if (imgs.current.bg === undefined) imgs.current.bg = {};
      if (imgs.current.bg.forest === undefined) imgs.current.bg.forest = await loadImg(canvas, forestBg);
      if (imgs.current.bg.paper === undefined) imgs.current.bg.paper = await loadImg(canvas, paperBg);

      const style = CARD_STYLES[pick.style];
      if (tab === 'stage30' && data.stage30) {
        const stageImgs: CardImages = {
          bg: imgs.current.bg,
          qr: stageQrImg.current ?? imgs.current.qr
        };
        drawStage30(ctx as unknown as Ctx2D, data.stage30, stageImgs, style);
      } else if (pick.mode === 'report') {
        drawReport(ctx as unknown as Ctx2D, { dateLabel: dateLabel(today), verdict: data.verdict, recordDays: data.recordDays }, imgs.current, style);
      } else {
        drawQuote(ctx as unknown as Ctx2D, { dateLabel: dateLabel(today), quote: data.quote, recordDays: data.recordDays }, imgs.current, style);
      }
      Taro.canvasToTempFilePath({
        canvas,
        destWidth: DAILY_W * SCALE,
        destHeight: DAILY_H * SCALE,
        success: (r: { tempFilePath: string }) => setTmp(r.tempFilePath),
        fail: () => toast('图片生成失败,退出去重进试试')
      } as never);
    });
  };

  const saveToAlbum = async () => {
    if (!tmp) { toast('图片还在生成,稍等一下'); return; }
    try {
      await Taro.saveImageToPhotosAlbum({ filePath: tmp });
      track('daily_share_save', 'other');
      toast('已存到相册');
    } catch (e) {
      const msg = String((e as { errMsg?: string })?.errMsg ?? e);
      if (msg.includes('auth') || msg.includes('deny')) {
        const { confirm } = await Taro.showModal({
          title: '需要相册权限',
          content: '存图要允许「保存到相册」,去设置里打开一下。'
        });
        if (confirm) Taro.openSetting({});
      } else if (!msg.includes('cancel')) {
        toast('保存失败,请再试一次');
      }
    }
  };

  const shareImage = () => {
    if (!tmp) { toast('图片还在生成,稍等一下'); return; }
    track('daily_share_send', 'other');
    // 微信自带的图片分享面板(能给好友/朋友圈,菜单里自带保存/收藏)。
    // 老基础库没这个 API、或调起失败 → 退回存相册:保存能力从显性按钮降级成兜底路径,不能丢
    const fn = (Taro as unknown as { showShareImageMenu?: (o: { path: string }) => Promise<unknown> }).showShareImageMenu;
    if (!fn) { saveToAlbum(); return; }
    fn.call(Taro, { path: tmp }).catch((e) => {
      const msg = String((e as { errMsg?: string })?.errMsg ?? e);
      if (!msg.includes('cancel')) saveToAlbum();
    });
  };

  const switchTab = (next: 'daily' | 'stage30') => {
    if (next === tab) return;
    setTab(next);
    if (next === 'stage30') track('daily_share_stage_view', 'other');
  };

  /** 换一换:从其余板式/内容里抽,只重画 canvas */
  const shuffle = () => {
    if (!tmp) { toast('图片还在生成,稍等一下'); return; }
    track('daily_share_shuffle', 'other', { tab });
    setSpin(true);
    setTimeout(() => setSpin(false), 200);
    if (tab === 'stage30') {
      const idx = CARD_STYLE_KEYS.indexOf(pick.style);
      const nextStyle = CARD_STYLE_KEYS[(idx + 1) % CARD_STYLE_KEYS.length];
      setPick({ ...pick, style: nextStyle });
    } else {
      setPick(randomPick(pick));
    }
  };

  return (
    <Screen className="ds-page">
      <View className="ds-seg">
        <Text className={`ds-seg-item${tab === 'daily' ? ' is-on' : ''}`} onClick={() => switchTab('daily')}>
          今日打卡
        </Text>
        <Text className={`ds-seg-item${tab === 'stage30' ? ' is-on' : ''}`} onClick={() => switchTab('stage30')}>
          近 30 天成果
        </Text>
      </View>

      <View className="card ds-stage">
        <Canvas type="2d" id="daily-card" className="ds-canvas" />
        {!tmp && <Text className="fs-mini text-secondary ds-hint">图片生成中…</Text>}
      </View>

      {/* 双键排沿用旧格局,只是左边从「保存到相册」换成「换一换」——保存收进分享菜单的兜底路径 */}
      <View className="ds-actions">
        <Button className={`btn btn--secondary ds-btn${spin ? ' spinning' : ''}`} disabled={!tmp} onClick={shuffle}>
          <Replay size={16} />
          换一换
        </Button>
        <Button className="btn btn--primary ds-btn" disabled={!tmp} onClick={shareImage}>分享给朋友</Button>
      </View>
    </Screen>
  );
}
