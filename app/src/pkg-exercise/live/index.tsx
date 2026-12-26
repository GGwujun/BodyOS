import { useEffect, useRef, useState } from 'react';
import Taro, { useDidHide } from '@tarojs/taro';
import { Button, Input, Map, ScrollView, Text, View } from '@tarojs/components';
import Screen from '@/components/Screen';
import { activityApi, userApi } from '@/services';
import { track } from '@/services/analytics';
/* 注意:utils/date 的 isoOf() 返回的是「YYYY-MM-DD」纯日期串(喂日期字段的),
   而 /activities 的 startedAt 要完整时间戳 —— 这里以前误用 isoOf,线上 400 存不了档,
   2026-12-02 真机一测逮出来的。需要时间的一律 toISOString()。 */
import { distanceText, estimateCalories, mmss, parseDistanceKm } from '@/utils/cardio';
import { setLeaveGuard, syncNativeGuard } from '@/utils/leave-guard';
import { navigate } from '@/utils/nav';
import { toast } from '@/utils/ui';
import {
  LIVE_TYPES, clearLiveDraft, decimateGeo, haversineM, livePaceText, packGeo,
  readLiveDraft, rollingPaceSec, saveLiveTrack, splitsOf, toMapPoints,
  verdictOf, writeLiveDraft,
  type GeoPoint, type KmSplit, type LiveDraft, type LiveType, type PacePoint
} from '@/utils/gps-track';
import './index.scss';

/** 入口的 kind 代号 → 类型。中文直接进 query 会转义成一串百分号,不好看也不好运 */
const KIND2TYPE: Record<string, LiveType> = { run: '跑步', walk: '快走', ride: '骑行', tm: '跑步机' };

/**
 * 页面的五个阶段。没有 idle/running 合体:开始就是开始,按下去计时就走。
 * `filling` 是跑步机专属的收尾步:计时停了,人站在跑步机上照着仪表盘填公里数。
 */
type Phase = 'pick' | 'running' | 'paused' | 'denied' | 'filling';

/** 表盘时钟:59:59 以内 m:ss,过了 1 小时 h:mm:ss(跑长距离的人认这个格式) */
function clockOf(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`;
}

/** 表盘上的距离 —— 比列表的 distanceText 多保留一位小数:跑步时 5.42 和 5.4 是两个心理状态 */
function liveDistText(m: number): string {
  return m < 1000 ? `${Math.round(m)} 米` : `${(m / 1000).toFixed(2)} 公里`;
}

/**
 * 实时有氧记录 —— 跑步/骑行/快走/跑步机,按下开始,计时计距计配速(docs/10)。
 *
 * ## 这一页守的三条底线
 * 1. **人在跑,页面不许添乱**:计时器一秒一跳、点位来了就累计,不弹窗不打断;
 *    打断只发生在「切到后台且没有后台定位权限」和「人自己按」。
 * 2. **记不完的不能丢**:每 10 秒 + 暂停/卸载时把快照落本机(utils/gps-track 的草稿,
 *    含轨迹和分段),系统回收、划掉小程序这两条路没有页面回调,草稿是唯一痕迹。
 * 3. **保存失败不许吞数据**:入账请求失败时页面**回到暂停态**,数据还在,能重试 ——
 *    「按了结束却什么都没存上」是这一页唯一不可接受的结局。
 *
 * ## 计时走墙钟,不走计数器
 * setInterval 在小程序被挂起(锁屏/切后台/系统回收)时会整段丢拍,sec++ 会少记;
 * 这里记的是「活动毫秒 + 上次恢复的时刻」,恢复渲染时一步跳到诚实值 ——
 * 跑步机揣兜里跑的那半小时也因此算得回来(暂停过的时间不算,见 freezeSec)。
 *
 * ## 后台记录:先试后台接口,不行退前台
 * `startLocationUpdateBackground` 要在公众平台申请、按类目审。拿到就切后台不断记
 * (bgCap),拿不到就退回 `startLocationUpdate` + 切后台自动暂停的老口径 ——
 * 两条路对用户是同一页,差别只在兜里那十分钟记不记。
 *
 * ## 跑步机不开 GPS
 * 室内收不到几个点,开了也只是攒噪声。计时照走,结束时照仪表盘填公里数,
 * 入账类型存「跑步」(MET、配速、趋势那头全都认它),source 标 timer 区分来路。
 */
export default function Live() {
  const params = Taro.getCurrentInstance().router?.params ?? {};
  const [phase, setPhase] = useState<Phase>('pick');
  const [typeIdx, setTypeIdx] = useState(0);
  const [sec, setSec] = useState(0);
  const [distM, setDistM] = useState(0);
  /** 'wait' 还没收到一个能用的点;'weak' 最近点精度差;'ok' 正常 */
  const [gps, setGps] = useState<'wait' | 'ok' | 'weak'>('wait');
  /** 轨迹线(map 的 points)与分段胶囊 —— 只在点/分段真变了的时候才 set */
  const [mapPts, setMapPts] = useState<{ latitude: number; longitude: number }[]>([]);
  const [mapCenter, setMapCenter] = useState<{ lat: number; lng: number } | null>(null);
  const [splits, setSplits] = useState<KmSplit[]>([]);
  /** 跑步机收尾:仪表盘上抄下来的公里数文本 */
  const [tmKm, setTmKm] = useState('');
  /** 挑选阶段顶上那条「上次没记完」的横幅 */
  const [staleDraft, setStaleDraft] = useState<LiveDraft | null>(null);
  const [ending, setEnding] = useState(false);
  /** 防误触长按结束进度 0..100（时长 > 15s 时需长按 1.2s 触发结束，防揣兜误触） */
  const [holdPct, setHoldPct] = useState(0);
  const holdTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const holdStartRef = useRef(0);
  const holdTriggeredRef = useRef(false);

  /* —— 不参与渲染、但回调里要读的最新值,全走 ref —— */
  const phaseRef = useRef<Phase>('pick');
  const typeRef = useRef<LiveType>('跑步');
  const startedAtRef = useRef(0);
  const secRef = useRef(0);
  const distRef = useRef(0);
  const prevGeoRef = useRef<GeoPoint | null>(null);
  const pacePtsRef = useRef<PacePoint[]>([]);
  /** 整条轨迹(画线用;first/still 的点也算 —— 静止段也是真实位置) */
  const geoRef = useRef<GeoPoint[]>([]);
  const weightRef = useRef<number | null>(null);
  const draftRef = useRef<LiveDraft | null>(null);
  /** 结束流程已走完(保存或放弃)——卸载时不再把草稿写回去 */
  const doneRef = useRef(false);
  /** 每秒写一次存储太频,每 10 秒落一次;暂停/卸载时再兜一次 */
  const nextWriteRef = useRef(10);
  /** 墙钟计时:活动毫秒 + 上次恢复时刻(见文件头「计时走墙钟」) */
  const activeMsRef = useRef(0);
  const lastResumeRef = useRef(0);
  /** 暂停累计(毫秒)—— 配速点/分段的时刻把它刨掉,暂停就不吃配速和分段的账 */
  const pauseDriftRef = useRef(0);
  const pauseWallRef = useRef(0);
  /** 后台定位拿到了吗(拿到才敢在 onHide 里装死不暂停) */
  const bgCapRef = useRef(false);
  /** 后台接口探测的埋点一页只打一次 —— 每次续跑都打就是刷屏 */
  const bgProbedRef = useRef(false);

  const setPhase2 = (p: Phase) => { phaseRef.current = p; setPhase(p); };
  const isTm = () => typeRef.current === '跑步机';

  /* 地图中心只写一次(钉在起点,人跑远了自己拖图)。渲染走 state、回调走 ref 镜像,
     不然 onLoc/getLocation 这些闭包里读到的永远是旧值 */
  const mapCenterRef = useRef<{ lat: number; lng: number } | null>(null);
  const setCenter = (c: { lat: number; lng: number }) => {
    if (mapCenterRef.current) return;
    mapCenterRef.current = c;
    setMapCenter(c);
  };
  const clearCenter = () => { mapCenterRef.current = null; setMapCenter(null); };

  /**
   * 用 getLocation 单点先把地图中心垫出来 —— 全屏地图版式下开跑那一秒不能开天窗:
   * 持续定位的第一个点在室内冷启动要等好几十秒,而 getLocation 立刻回。
   * 精度差没关系,中心只管让图先铺出来;轨迹线和里程照旧只认过滤后的点,两码事。
   */
  const seedCenter = () => {
    Taro.getLocation({
      success: (r) => setCenter({ lat: r.latitude, lng: r.longitude }),
      fail: () => { /* 拿不到就等 onLoc 的第一颗原始点垫 */ }
    });
  };

  const curSec = () =>
    Math.floor((activeMsRef.current + (phaseRef.current === 'running' ? Date.now() - lastResumeRef.current : 0)) / 1000);

  /**
   * 把「现在」折进活动毫秒 —— 暂停/结束/进 denied 前各调一次,表盘就此定格。
   * rebase(把 lastResume 挪到现在)不能省:结束弹窗被「再想想」取消时页面还跑着,
   * 不挪的话下个 tick 会把刚折进去的这段再算一遍 —— 表盘双倍速。
   */
  const freezeSec = () => {
    if (phaseRef.current === 'running') {
      activeMsRef.current += Date.now() - lastResumeRef.current;
      lastResumeRef.current = Date.now();
    }
    secRef.current = Math.floor(activeMsRef.current / 1000);
    setSec(secRef.current);
  };

  /** 落草稿:数字 + 轨迹(抽稀打包)+ 分段,一处拼装,各调用点不再自己抄字段 */
  const writeDraft = () => {
    writeLiveDraft({
      type: typeRef.current,
      startedAt: startedAtRef.current,
      sec: secRef.current,
      distM: Math.round(distRef.current),
      pts: geoRef.current.length >= 2 ? packGeo(decimateGeo(geoRef.current, 500)) : undefined,
      splits: splitsOf(pacePtsRef.current)
    });
  };

  /* ============ 定位 ============ */

  const onLoc = (res: { latitude: number; longitude: number; accuracy?: number }) => {
    if (phaseRef.current !== 'running') return;
    const p: GeoPoint = { lat: res.latitude, lng: res.longitude, t: Date.now(), acc: res.accuracy };
    const v = verdictOf(prevGeoRef.current, p, typeRef.current);
    // 精度差的点和漂移点整颗丢,也不当基线(见 utils/gps-track.ts 文件头);
    // 精度提示带一点迟滞:过了 30m 才喊弱,回到 20m 以内才撤 —— 不然在 25m 附近闪进闪出
    if (res.accuracy != null) {
      if (res.accuracy > 30) setGps('weak');
      else if (res.accuracy <= 20) setGps('ok');
    }
    // 地图中心拿「任何一颗原始点」垫(精度差也行)—— 图先出来,线和里程只吃下面过滤后的点
    setCenter({ lat: p.lat, lng: p.lng });
    if (v === 'acc' || v === 'jump') return;
    if (v === 'first' || v === 'still') {
      prevGeoRef.current = p; // 基线跟上,静止抖动攒不成里程
      if (v === 'first') pacePtsRef.current.push({ t: p.t - pauseDriftRef.current, distM: distRef.current });
      geoRef.current.push(p);
      setMapPts(toMapPoints(geoRef.current));
      return;
    }
    distRef.current += haversineM(prevGeoRef.current as GeoPoint, p);
    prevGeoRef.current = p;
    pacePtsRef.current.push({ t: p.t - pauseDriftRef.current, distM: distRef.current });
    geoRef.current.push(p);
    setDistM(distRef.current);
    setMapPts(toMapPoints(geoRef.current));
    setSplits(splitsOf(pacePtsRef.current));
  };
  const onLocRef = useRef(onLoc);
  onLocRef.current = onLoc;

  /** 授权被拒(或后台接口没批)时统一落到这:看 errMsg 分诊 */
  const locFail = (e: { errMsg?: string }) => {
    const msg = e?.errMsg ?? '';
    if (phaseRef.current === 'running' || phaseRef.current === 'paused') {
      if (/auth|denied|deny/i.test(msg)) {
        freezeSec();
        setPhase2('denied');
        track('live_denied', 'record');
      } else {
        toast('暂时收不到 GPS,计时不受影响', 'none');
      }
    }
  };

  /**
   * 开定位 + 常亮。**先试后台接口**:批下来了这一趟就扛得住切后台(锁屏看眼配速、
   * 过马路回个消息都不丢);没批/用户只给了「仅使用期间」→ 退前台接口照旧记。
   * 两种失败最终都汇到 startLocationUpdate 的 fail —— 用户拒授权才升级成 denied,
   * 单纯没批接口不该把人挡在门外。
   */
  const startLocation = () => {
    Taro.startLocationUpdateBackground({
      success: () => {
        bgCapRef.current = true;
        if (!bgProbedRef.current) { bgProbedRef.current = true; track('live_bg_loc', 'record', { granted: true }); }
      },
      fail: () => {
        if (bgCapRef.current) return;
        if (!bgProbedRef.current) { bgProbedRef.current = true; track('live_bg_loc', 'record', { granted: false }); }
        Taro.startLocationUpdate({ fail: locFail });
      }
    });
  };

  /* ============ 动作:开始 / 暂停 / 继续 ============ */

  const start = (t: LiveType) => {
    typeRef.current = t;
    startedAtRef.current = Date.now();
    secRef.current = 0;
    distRef.current = 0;
    prevGeoRef.current = null;
    pacePtsRef.current = [{ t: Date.now(), distM: 0 }];
    geoRef.current = [];
    activeMsRef.current = 0;
    pauseDriftRef.current = 0;
    nextWriteRef.current = 10;
    setSec(0); setDistM(0); setGps('wait');
    setMapPts([]); clearCenter(); setSplits([]); setTmKm('');
    doneRef.current = false;
    setPhase2('running');
    lastResumeRef.current = Date.now();
    Taro.setKeepScreenOn({ keepScreenOn: true });
    if (!isTm()) { startLocation(); seedCenter(); }
    track('live_start', 'record', { type: t, resume: false });
  };

  /** 恢复一份草稿:停在暂停态等人按「继续」——恢复 ≠ 自动开跑 */
  const restore = (d: LiveDraft) => {
    typeRef.current = d.type;
    startedAtRef.current = d.startedAt;
    secRef.current = d.sec;
    activeMsRef.current = d.sec * 1000;
    pauseDriftRef.current = 0;
    distRef.current = d.distM;
    prevGeoRef.current = null;
    // 配速锚点从「现在」重新起:中断那段的空白不许算进配速
    pacePtsRef.current = [{ t: Date.now(), distM: d.distM }];
    geoRef.current = (d.pts ?? []).map(([lat, lng, t]) => ({ lat, lng, t }));
    nextWriteRef.current = d.sec + 10;
    setTypeIdx(LIVE_TYPES.indexOf(d.type));
    setSec(d.sec); setDistM(d.distM); setGps('wait');
    setMapPts(toMapPoints(geoRef.current));
    // 中心钉回这趟的起点;草稿没带点(起步就进屋那种)就 getLocation 现垫一个,
    // 不然恢复进来的暂停态是一片「正在等定位」而实际没人在听
    const first = geoRef.current[0];
    if (first) setCenter({ lat: first.lat, lng: first.lng });
    else { clearCenter(); if (d.type !== '跑步机') seedCenter(); }
    setSplits(d.splits ?? []);
    doneRef.current = false;
    setPhase2('paused');
  };

  const pause = (reason: 'tap' | 'bg') => {
    if (phaseRef.current !== 'running') return;
    freezeSec();
    setPhase2('paused');
    pauseWallRef.current = Date.now();
    Taro.setKeepScreenOn({ keepScreenOn: false });
    try { Taro.stopLocationUpdate(); } catch { /* 平台不支持时静默 */ }
    prevGeoRef.current = null; // 恢复后的第一颗点重新当基线,暂停期间挪过的路不偷跑
    writeDraft();
    track(reason === 'bg' ? 'live_pause_bg' : 'live_pause_tap', 'record', { sec: secRef.current });
  };

  const resume = () => {
    setPhase2('running');
    lastResumeRef.current = Date.now();
    pauseDriftRef.current += Date.now() - pauseWallRef.current;
    Taro.setKeepScreenOn({ keepScreenOn: true });
    pacePtsRef.current.push({ t: Date.now() - pauseDriftRef.current, distM: distRef.current });
    if (!isTm()) startLocation();
    track('live_resume', 'record', {});
  };

  /** 收尾共用的清理:停定位、熄屏、撤守卫 */
  const settle = () => {
    try { Taro.stopLocationUpdate(); } catch { /* 同上 */ }
    Taro.setKeepScreenOn({ keepScreenOn: false });
    syncNativeGuard(false);
  };

  /* ============ 结束:GPS 弹确认,跑步机先进填空 ============ */

  /** GPS 那趟的确认弹窗内容 —— 分段够一公里才亮出「最快」那一格 */
  const endContent = () => {
    const distLine = distanceText(distRef.current) || '距离还没记到';
    const kcal = estimateCalories(typeRef.current === '跑步机' ? '跑步' : typeRef.current,
      Math.max(1, secRef.current / 60), weightRef.current);
    const best = splits.length ? Math.min(...splits.map(s => s.sec)) : null;
    return [
      `${clockOf(secRef.current)} · ${distLine}${kcal != null ? ` · 约 ${kcal} 千卡` : ''}`,
      best != null ? `最快一公里 ${mmss(best)}` : ''
    ].filter(Boolean).join('\n');
  };

  const end = async () => {
    if (ending) return;
    setEnding(true);
    freezeSec();
    const t = typeRef.current;
    // 跑步机没有 GPS 汇总可核对,直接进填空:数字人自己照仪表盘抄
    if (t === '跑步机') {
      setEnding(false);
      setPhase2('filling');
      Taro.setKeepScreenOn({ keepScreenOn: false });
      return;
    }
    const { confirm } = await Taro.showModal({
      title: `结束这次${t}?`,
      content: `${endContent()}\n保存后计入今天的运动记录。`,
      confirmText: '保存',
      cancelText: '再想想'
    });
    if (!confirm) { setEnding(false); return; }
    try {
      const res = await activityApi.createActivity({
        type: t,
        durationMin: Math.max(1, Math.round(secRef.current / 60)),
        calories: estimateCalories(t, Math.max(1, Math.round(secRef.current / 60)), weightRef.current) ?? 0,
        distanceM: distRef.current >= 1 ? Math.round(distRef.current) : undefined,
        startedAt: new Date(startedAtRef.current).toISOString(),
        source: 'gps'
      });
      saveTrack(res.activity.id);
      doneRef.current = true;
      clearLiveDraft();
      settle();
      track('live_save', 'record', { type: t, sec: secRef.current, dist_m: Math.round(distRef.current), source: 'gps' });
      toast('已保存');
      Taro.navigateBack();
    } catch (e) {
      // 保存失败回到暂停态:数据还在(ref 没清、草稿兜着),能重试
      setEnding(false);
      setPhase2('paused');
      writeDraft();
      toast((e as { message?: string })?.message || '保存失败,数据还在,请重试', 'error');
    }
  };

  /** 轨迹入仓(本机,不上服务端):点不够画线就不凑合 */
  const saveTrack = (id: string) => {
    const pts = decimateGeo(geoRef.current);
    if (pts.length < 2) return;
    saveLiveTrack({
      id,
      type: typeRef.current,
      startedAt: startedAtRef.current,
      sec: secRef.current,
      distM: Math.round(distRef.current),
      splits: splitsOf(pacePtsRef.current),
      pts: packGeo(pts)
    });
  };

  /** 跑步机填空页的保存:类型落「跑步」(MET/配速/趋势那头认它),source 标 timer */
  const saveTm = async () => {
    if (ending) return;
    setEnding(true);
    const km = parseDistanceKm(tmKm);
    if (tmKm.trim() && km == null) {
      setEnding(false);
      toast('公里数没认出来,例如 5.2', 'none');
      return;
    }
    const durationMin = Math.max(1, Math.round(secRef.current / 60));
    try {
      await activityApi.createActivity({
        type: '跑步',
        durationMin,
        calories: estimateCalories('跑步', durationMin, weightRef.current) ?? 0,
        distanceM: km ?? undefined,
        startedAt: new Date(startedAtRef.current).toISOString(),
        source: 'timer'
      });
      doneRef.current = true;
      clearLiveDraft();
      settle();
      track('live_save', 'record', { type: '跑步机', sec: secRef.current, dist_m: km ?? 0, source: 'timer' });
      toast('已保存');
      Taro.navigateBack();
    } catch (e) {
      setEnding(false);
      toast((e as { message?: string })?.message || '保存失败,数据还在,请重试', 'error');
    }
  };

  const discard = async () => {
    const { confirm } = await Taro.showModal({
      title: '放弃这次记录?',
      content: '已经记到的时间和距离都不保留。',
      confirmText: '放弃',
      cancelText: '留着'
    });
    if (!confirm) return;
    doneRef.current = true;
    clearLiveDraft();
    settle();
    track('live_discard', 'record', { sec: secRef.current });
    Taro.navigateBack();
  };

  /* ============ 生命周期 ============ */

  useEffect(() => {
    track('live_view', 'other');
    userApi.getProfile()
      .then((p) => { weightRef.current = p.weightKg ?? null; })
      .catch(() => { /* 估不出就按默认体重,表盘照跑 */ });

    Taro.onLocationChange((r) => onLocRef.current(r as Parameters<typeof onLoc>[0]));

    const draft = readLiveDraft();
    draftRef.current = draft;
    const kindType = params.kind ? KIND2TYPE[params.kind] : undefined;
    if (draft && (params.resume === '1' || kindType === draft.type)) {
      restore(draft);
      track('live_draft_resume', 'record', { from: 'page' });
    } else if (kindType && !draft) {
      start(kindType);
    } else {
      setStaleDraft(draft);
      if (kindType) setTypeIdx(LIVE_TYPES.indexOf(kindType));
    }

    const timer = setInterval(() => {
      if (phaseRef.current !== 'running') return;
      const s = curSec();
      if (s === secRef.current) return;
      secRef.current = s;
      setSec(s);
      if (s >= nextWriteRef.current) {
        nextWriteRef.current = s + 10;
        writeDraft();
      }
    }, 1000);

    // 误触返回别把这一趟带走 —— 草稿虽然兜得住,但「问一句」比「回来发现被暂停了」体面
    setLeaveGuard({
      dirty: () => !doneRef.current && (secRef.current > 5 || distRef.current > 30),
      title: '这次还没记完',
      content: '离开会暂停记录,回来可以接着记。',
      confirmText: '离开'
    });

    return () => {
      clearInterval(timer);
      if (holdTimerRef.current) clearInterval(holdTimerRef.current);
      setLeaveGuard(null);
      try { Taro.offLocationChange(); } catch { /* 平台不支持时静默 */ }
      if (!doneRef.current && (secRef.current > 0 || distRef.current > 0)) {
        freezeSec();
        writeDraft();
      }
      try { Taro.stopLocationUpdate(); } catch { /* 同上 */ }
      Taro.setKeepScreenOn({ keepScreenOn: false });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 原生返回键的守卫跟着阶段走(选择/填空阶段没有可丢的东西)
  useEffect(() => {
    syncNativeGuard(phase === 'running' || phase === 'paused');
  }, [phase]);

  // 切后台:**拿到后台定位就接着记**,没拿到才自动暂停 —— 小程序后台约 5 秒被挂起,
  // 等系统动手不如自己先停得体面。跑步机例外:它不靠定位,揣兜里跑的那段时间
  // 照样算(墙钟在走、人没按暂停),这就是计时走墙钟而不是走计数器的意义。
  useDidHide(() => {
    if (!bgCapRef.current && !isTm()) pause('bg');
  });

  /* ============ 渲染 ============ */

  const type = LIVE_TYPES[typeIdx];
  const curType = phase === 'pick' ? type : typeRef.current;
  const tm = curType === '跑步机';
  const kcal = estimateCalories(tm ? '跑步' : curType, Math.max(1, sec / 60), weightRef.current);
  const paceLine = tm ? '' : livePaceText(curType, rollingPaceSec(pacePtsRef.current));

  const needHoldEnd = sec > 15;
  const stopHoldEnd = (cancelled = false) => {
    if (holdTimerRef.current) {
      clearInterval(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    const wasTriggered = holdTriggeredRef.current;
    const heldMs = holdStartRef.current ? Date.now() - holdStartRef.current : 0;
    holdStartRef.current = 0;
    holdTriggeredRef.current = false;
    setHoldPct(0);
    if (!cancelled && !wasTriggered && needHoldEnd && heldMs > 0 && heldMs < 1100 && !ending) {
      toast('长按 1.2 秒结束，防止运动中误触', 'none');
    }
  };
  const startHoldEnd = () => {
    if (ending) return;
    if (!needHoldEnd) {
      void end();
      return;
    }
    holdTriggeredRef.current = false;
    holdStartRef.current = Date.now();
    setHoldPct(6);
    if (holdTimerRef.current) clearInterval(holdTimerRef.current);
    holdTimerRef.current = setInterval(() => {
      const pct = Math.min(100, Math.round(((Date.now() - holdStartRef.current) / 1200) * 100));
      setHoldPct(pct);
      if (pct >= 100) {
        holdTriggeredRef.current = true;
        if (holdTimerRef.current) {
          clearInterval(holdTimerRef.current);
          holdTimerRef.current = null;
        }
        try { Taro.vibrateShort({ type: 'medium' }); } catch { /* ignore */ }
        setHoldPct(0);
        void end();
      }
    }, 50);
  };

  /* 操作条(暂停/继续 + 防误触长按结束 + 放弃):跑步机嵌在卡片里,GPS 版式沉在屏幕底部 ——
     同一份节点两处用,别复制两遍(改一处漏一处的老坑) */
  const opsNode = (<>
    <View className="live-ops">
      {phase === 'running'
        ? <Button className="btn btn--secondary live-op" onClick={() => pause('tap')}>暂停</Button>
        : <Button className="btn btn--primary live-op" onClick={resume}>继续</Button>}
      {/* 防误触长按结束：运动超过 15 秒需长按 1.2 秒充能触发，防止揣兜或擦汗误触 */}
      <View
        className={`live-hold-btn${phase === 'running' ? ' is-primary' : ' is-secondary'}${ending ? ' is-disabled' : ''}`}
        onTouchStart={startHoldEnd}
        onTouchEnd={() => stopHoldEnd(false)}
        onTouchCancel={() => stopHoldEnd(true)}
      >
        {holdPct > 0 && <View className="live-hold-fill" style={{ width: `${holdPct}%` }} />}
        <Text className="live-hold-text">
          {ending ? '保存中…' : holdPct > 0 ? '继续按住结束…' : needHoldEnd ? '长按结束' : '结束并保存'}
        </Text>
      </View>
    </View>
    <Text className="live-discard" onClick={() => void discard()}>放弃这次记录</Text>
  </>);

  /* 权限被拒:不说教,给真路 —— 去设置里开;已经在记的那一趟给「保存已记部分」,
     别让一次权限拒绝把 20 分钟白跑(草稿兜得住,但别逼人绕那一圈) */
  if (phase === 'denied') {
    return <Screen className="live-page">
      <View className="card live-deny">
        <Text className="fs-h1">需要定位权限</Text>
        <Text className="fs-mini text-secondary">实时记录靠 GPS 计距离和配速。不开也可以手动记一笔。</Text>
        {(sec > 0 || distM > 0) && (
          <Button className="btn btn--primary btn--block" loading={ending} disabled={ending} onClick={() => void end()}>
            保存已记的部分({clockOf(sec)}{distM > 0 ? ` · ${liveDistText(distM)}` : ''})
          </Button>
        )}
        <Button className="btn btn--secondary btn--block" onClick={() => Taro.openSetting({})}>去设置开定位</Button>
        <Button className="btn btn--secondary btn--block" onClick={() => navigate('/pages/exercise/index')}>去手动记</Button>
      </View>
    </Screen>;
  }

  /* 跑步机收尾:计时已定格,人照仪表盘抄公里数 —— 附常用里程快选与 ±0.5km 微调 */
  if (phase === 'filling') {
    const estKm = Math.max(0.5, Math.round((sec / 60) * 0.133 * 10) / 10);
    const stepTmKm = (delta: number) => {
      const base = parseDistanceKm(tmKm) != null ? (parseDistanceKm(tmKm) as number) / 1000 : estKm;
      const next = Math.max(0.1, Math.round((base + delta) * 10) / 10);
      setTmKm(String(next));
    };
    return <Screen className="live-page">
      <View className="card live-fill">
        <Text className="fs-h1">这趟一共 {clockOf(sec)}</Text>
        <Text className="fs-mini text-secondary">照跑步机仪表盘把距离填上，配速和消耗按它算。</Text>
        <Text className="live-label">距离(公里)</Text>
        <Input
          className="live-fill-input"
          type="digit"
          value={tmKm}
          placeholder={`参考约 ${estKm} 公里`}
          focus
          onInput={(e) => setTmKm(e.detail.value)}
        />
        <View className="live-fill-chips">
          <Text className="live-fill-chip" onClick={() => stepTmKm(-0.5)}>−0.5km</Text>
          <Text className="live-fill-chip" onClick={() => stepTmKm(0.5)}>+0.5km</Text>
          {[3, 5, 8].map((km) => (
            <Text key={km} className="live-fill-chip" onClick={() => setTmKm(String(km))}>{km}km</Text>
          ))}
        </View>
        <Button className="btn btn--primary btn--block" loading={ending} disabled={ending} onClick={() => void saveTm()}>保存</Button>
        <Text className="fs-mini text-secondary">不填也能存，只是没有配速和距离。</Text>
        <Text className="live-discard" onClick={() => void discard()}>放弃这次记录</Text>
      </View>
    </Screen>;
  }

  return (
    <Screen className="live-page">
      {phase === 'pick' ? (
        <View className="card live-pick">
          <Text className="fs-h1">开始有氧记录</Text>
          <Text className="fs-mini text-secondary">户外自动计距配速，跑步机按时长记录</Text>
          {staleDraft && (
            <View className="live-stale">
              <Text className="live-stale-line">上次那次{staleDraft.type}还没记完({Math.round(staleDraft.sec / 60)} 分钟 · {distanceText(staleDraft.distM) || '还没记到距离'})</Text>
              <View className="live-stale-ops">
                <Text className="live-stale-go" onClick={() => { const d = staleDraft; setStaleDraft(null); restore(d); track('live_draft_resume', 'record', { from: 'banner' }); }}>继续上次 ›</Text>
                <Text className="live-stale-drop" onClick={() => { clearLiveDraft(); draftRef.current = null; setStaleDraft(null); }}>放弃上次</Text>
              </View>
            </View>
          )}
          <Text className="live-label">选一项</Text>
          <View className="live-kinds">
            {LIVE_TYPES.map((t, i) => (
              <Text key={t} className={`live-kind${i === typeIdx ? ' is-on' : ''}`} onClick={() => setTypeIdx(i)}>{t}</Text>
            ))}
          </View>
          <Button className="btn btn--primary btn--block live-go" onClick={() => void beginPicked()}>开始记录</Button>
          <Text className="fs-mini text-secondary">游泳 GPS 收不到,去运动页手动记一笔。</Text>
        </View>
      ) : tm ? (
        /* 跑步机:没有地图,卡片版式 —— 一块屏全给数字,收尾填空在 filling 阶段 */
        <View className="card live-board">
          <View className="live-head">
            <Text className="live-type">{curType}</Text>
            <Text className={`live-state${phase === 'paused' ? ' is-off' : ''}`}>
              {phase === 'running' ? '记录中' : '已暂停'}
            </Text>
          </View>

          <Text className="live-clock">{clockOf(sec)}</Text>
          <Text className="live-dist">距离结束时填</Text>
          <Text className="live-sub">{kcal != null ? `约 ${kcal} 千卡` : '保存时按距离算配速'}</Text>

          {opsNode}
        </View>
      ) : (
        /* GPS 三类:全屏地图打底,数据卡浮在屏幕上半(视线高度,跑一步瞟一眼),
           操作沉在屏幕底部(拇指高度)——「数据在上/操作在下」。2026-12-02 真机
           反馈第二轮定稿:底部面板那版把大数字压进拇指区、上半屏空着,读着不对劲。
           中心钉在起点(getLocation 先垫 + 首颗原始点兜底),线只跟着过滤后的点长;
           浮层骨架穿透点击(地图能拖),数据卡和操作条各自把事件接回来 */
        <View className="live-full">
          {mapCenter ? (
            <Map
              className="live-full-map"
              latitude={mapCenter.lat}
              longitude={mapCenter.lng}
              scale={16}
              polyline={mapPts.length >= 2 ? [{ points: mapPts, color: '#176b55', width: 4 }] : []}
              showLocation
              /* onError 是 Taro 类型的必填项,而且事件值必须是真函数(别给它非函数) */
              onError={() => { /* 瓦片加载失败也犯不着打断跑步 */ }}
            />
          ) : (
            /* getLocation 没回、持续定位也还没吐点的空窗(通常一两秒):全屏等位态,说清在等什么 */
            <View className="live-full-wait">
              <Text className="live-full-wait-t">{gps === 'weak' ? '信号弱,正在滤掉漂移点…' : '正在等第一个定位点…'}</Text>
              <Text className="live-full-wait-s">拿到信号后这里画出轨迹 · 室外或靠窗会快很多</Text>
            </View>
          )}

          <View className="live-full-ui">
            <View className="card live-panel">
              <View className="live-head">
                <View className="live-head-l">
                  <Text className="live-type">{curType}</Text>
                  <Text className={`live-sig is-${gps}`}>
                    {gps === 'ok' ? 'GPS 良好' : gps === 'weak' ? '信号弱' : '搜星中'}
                  </Text>
                </View>
                <Text className={`live-state${phase === 'paused' ? ' is-off' : ''}`}>
                  {phase === 'running' ? '记录中' : '已暂停'}
                </Text>
              </View>
              <Text className="live-clock">{clockOf(sec)}</Text>
              <Text className="live-dist">{liveDistText(distM)}</Text>
              <Text className="live-sub">
                {[paceLine, kcal != null ? `约 ${kcal} 千卡` : ''].filter(Boolean).join(' · ') || '开始移动后显示配速'}
              </Text>

              {splits.length > 0 && (
                <ScrollView scrollX className="live-splits" enhanced showScrollbar={false}>
                  {splits.map(s => (
                    <Text key={s.km} className="live-split">第{s.km}公里 {mmss(s.sec)}</Text>
                  ))}
                </ScrollView>
              )}

              {gps !== 'ok' && (
                <Text className="live-gps">{gps === 'wait' ? '正在搜索 GPS…' : '信号弱,距离可能偏短'}</Text>
              )}
            </View>
            <View className="live-flex" />
            <View className="live-bottom">{opsNode}</View>
          </View>
        </View>
      )}
    </Screen>
  );

  /** 挑选阶段的「开始」:顶上若挂着一份别的类型的草稿,先问清旧的怎么办,不悄悄覆盖 */
  async function beginPicked() {
    const d = draftRef.current;
    if (d && d.type !== LIVE_TYPES[typeIdx]) {
      const { confirm } = await Taro.showModal({
        title: `上次那次${d.type}还没记完`,
        content: '开始新的会把它放弃(时间和距离不保留)。',
        confirmText: `开始${LIVE_TYPES[typeIdx]}`,
        cancelText: '继续上次'
      });
      if (!confirm) {
        setStaleDraft(null);
        restore(d);
        track('live_draft_resume', 'record', { from: 'conflict' });
        return;
      }
      clearLiveDraft();
    }
    draftRef.current = null;
    setStaleDraft(null);
    start(LIVE_TYPES[typeIdx]);
  }
}
