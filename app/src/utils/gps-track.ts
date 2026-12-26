/**
 * GPS 实时有氧 —— 距离、配速、草稿。纯函数 + 薄存储,不发请求。
 *
 * ## 为什么落在主包
 * 和 utils/workout-draft.ts 同一个理由:草稿要**两处**读得到 —— 运动 tab(主包,
 * 「上次那趟没记完,继续」)和实时记录页(分包)。分包可以 import 主包,反过来不行。
 *
 * ## 「自动记录」的边界(docs/10 第一节)
 * 小程序切后台约 5 秒被挂起。`startLocationUpdateBackground`(后台持续定位)
 * **不是前端开关**:它要在公众平台接口设置里申请、按类目审 —— 竞品(小步运动)
 * 弹过「使用小程序时和离开后」的授权框,说明运动类批得下来,但批不批是平台的事。
 * 所以页面**先试后台接口、失败退前台**(`live/index.tsx` 的 startLocation):
 * 拿到就切后台不断记,拿不到就保持「前台 + 切后台自动暂停」的旧口径。
 * 这里只管**数学**和**草稿**,不掺和定位调用。
 *
 * ## 点的口径
 * `wx.onLocationChange` 每 1~3 秒给一个点。城市环境里 GPS 单点精度 5~50 米,
 * 两点连线算出来的距离天然偏大(拐角切线、树荫下漂移),所以过滤分三层:
 * 精度太差的点整颗丢;相邻点速度超过人体上限 1.5 倍的当漂移丢;
 * 几乎没动的段落加 0(但基线跟着走,不然静止时的抖动会慢慢攒成里程)。
 * 这是「诚实但简陋」的一版:宁可少记 30 米,不多记 300 米 —— 消耗算少了人只是
 * 少吃一口,算多了是在骗他「今天可以多吃」。
 */
import Taro from '@tarojs/taro';
import { cardioOf, mmss } from './cardio';

/**
 * 实时记录支持的四种 —— 游泳 GPS 收不到(在水里),不进这个门。
 * 「跑步机」是 2026-12-01 加的**计时的那一路**:GPS 在室内收不到几个点,
 * 所以它全程不开定位,只走墙钟 + 结束时手填仪表盘距离(docs/10 §2.6)——
 * 收尾入账的类型是「跑步」(MET 走 cardio.ts 那张表),这里保留「跑步机」
 * 只是为了草稿/恢复认得出它是哪一路。
 */
export const LIVE_TYPES = ['跑步', '快走', '骑行', '跑步机'] as const;
export type LiveType = typeof LIVE_TYPES[number];

/** 各类型的瞬时速度上限(m/s):跑 6 ≈ 21.6km/h(快于它的是电动车),骑 12 ≈ 43km/h。
 *  跑步机不开 GPS、永远走不到这个判定,占位和跑步一致(Record 要齐全) */
const SPEED_CAP: Record<LiveType, number> = { 跑步: 6, 快走: 4, 骑行: 12, 跑步机: 6 };
/** 精度差于它的点整颗丢弃 —— 这个精度下的位移基本是噪声 */
const ACC_MAX_M = 50;
/** 慢于它(m/s)视为静止:加 0 距离,但把基线挪过来(见文件头) */
const STILL_MPS = 0.3;

/** 一个 GPS 点。t 是墙钟毫秒(和 onLocationChange 回调里自己 Date.now() 对齐) */
export interface GeoPoint {
  lat: number;
  lng: number;
  t: number;
  /** 精度半径(米),微信叫 accuracy */
  acc?: number;
}

/** 两点球面距离(米) —— haversine,地球半径取 6371km */
export function haversineM(a: GeoPoint, b: GeoPoint): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(Math.min(1, s)));
}

/**
 * 一个点该收、该丢、还是算静止。
 * - `first`:没有基线,这一颗只当基线,不加距离
 * - `still`:几乎没动 —— 收下基线、加 0(静止时的抖动不该攒成里程)
 * - `acc` / `jump`:整颗丢,**不当基线**(让一颗坏点当基线,会毒化下一颗的判定)
 */
export type PointVerdict = 'first' | 'ok' | 'still' | 'acc' | 'jump';

export function verdictOf(prev: GeoPoint | null, next: GeoPoint, type: LiveType): PointVerdict {
  if (next.acc != null && next.acc > ACC_MAX_M) return 'acc';
  if (!prev) return 'first';
  const dt = (next.t - prev.t) / 1000;
  if (dt <= 0) return 'jump'; // 同一毫秒的两颗(或时钟回拨),算不出速度就别算
  const v = haversineM(prev, next) / dt;
  if (v > SPEED_CAP[type] * 1.5) return 'jump';
  return v < STILL_MPS ? 'still' : 'ok';
}

/** 配速用的轨迹:只存「收下的点」的 (时刻, 累计距离) —— 表盘不画地图,点位串用不上 */
export interface PacePoint {
  t: number;
  distM: number;
}

/**
 * 最近 windowM 米的滚动配速(秒/公里)。窗口不足时给全程配速 —— 起跑前几百米
 * 显示「--」比显示一个被 GPS 热身噪声带偏的荒唐数好,但连全程都没有时就该闭嘴。
 */
export function rollingPaceSec(pts: PacePoint[], windowM = 500): number | null {
  if (pts.length < 2) return null;
  const last = pts[pts.length - 1];
  if (last.distM < windowM) {
    const dt = (last.t - pts[0].t) / 1000;
    return dt > 0 && last.distM > 0 ? (dt / last.distM) * 1000 : null;
  }
  let j = pts.length - 1;
  while (j > 0 && last.distM - pts[j].distM < windowM) j--;
  const d = last.distM - pts[j].distM;
  const dt = (last.t - pts[j].t) / 1000;
  return dt > 0 && d > 0 ? (dt / d) * 1000 : null;
}

/**
 * 表盘那行配速/速度的人话。跑步/快走 → `6'05"/公里`,骑行 → `21.4 公里/小时`
 * (和 utils/cardio.ts 的 paceText 同一套口径,那边吃的是整条记录,这边吃滚动秒数)。
 * 算不出、或不是人能跑/骑出来的数 → 空串(同一哲学:荒唐的数不如没有数)。
 */
export function livePaceText(type: LiveType, paceSecPerKm: number | null): string {
  if (paceSecPerKm == null || !Number.isFinite(paceSecPerKm)) return '';
  if (cardioOf(type)?.kind === 'speed') {
    const kmh = 3600 / paceSecPerKm;
    return kmh >= 5 && kmh <= 60 ? `${kmh.toFixed(1)} 公里/小时` : '';
  }
  return paceSecPerKm >= 120 && paceSecPerKm <= 3600 ? `${mmss(paceSecPerKm)}/公里` : '';
}

/* ============ 每公里分段 ============ */

/** 第 km 公里用了多少秒 —— 表盘上的分段胶囊、收尾弹窗里的分段列表 */
export interface KmSplit {
  km: number;
  sec: number;
}

/**
 * 从配速轨迹算每公里分段。单遍 O(n),过线时刻用线性插值钉在两颗点之间
 * (点距 1~3 秒,不插值每公里会平均多算半颗点的误差,小事但顺手做对)。
 *
 * - 暂停怎么算:`pts[].t` 该是**活动墙钟**(页面在恢复时会把暂停的时长刨掉,
 *   见 live/index.tsx 的 pauseDrift) —— 于是分段秒数 = 活动秒,和表盘的口径一致。
 * - 恢复场景:第一颗点可能已经过了第 k 公里(草稿是从半路捡回来的),锚点直接
 *   跳到 floor(起点距离/1000)+1,这一段从恢复那一刻起算 —— 恢复前的分段丢了
 *   就丢了,别把中断前的时间冤枉地记进第一颗胶囊。
 */
export function splitsOf(pts: PacePoint[], cap = 100): KmSplit[] {
  const out: KmSplit[] = [];
  if (pts.length < 2) return out;
  let prev = pts[0];
  let k = Math.floor(prev.distM / 1000) + 1;
  let segStartT = prev.t;
  for (let i = 1; i < pts.length && out.length < cap; i++) {
    const p = pts[i];
    while (p.distM >= k * 1000 && out.length < cap) {
      const span = p.distM - prev.distM;
      const ratio = span > 0 ? (k * 1000 - prev.distM) / span : 0;
      const crossT = prev.t + (p.t - prev.t) * ratio;
      out.push({ km: k, sec: Math.max(1, Math.round((crossT - segStartT) / 1000)) });
      segStartT = crossT;
      k++;
    }
    prev = p;
  }
  return out;
}

/* ============ 轨迹线 ============ */

/** 落盘的紧凑轨迹:`[lat,lng,t][]`。对象形态省三倍字面量,一条 10 公里 < 20KB */
export type PackedGeo = [number, number, number][];

/** 6 位小数 ≈ 0.1 米 —— 画线绰绰有余,再多的位数只是 JSON 里的脂肪 */
const r6 = (n: number) => Math.round(n * 1e6) / 1e6;

export function packGeo(pts: GeoPoint[]): PackedGeo {
  return pts.map(p => [r6(p.lat), r6(p.lng), Math.round(p.t)]);
}

/**
 * 点太密时抽稀(保首尾)。原速 1~3 秒一颗,一小时跑下来两千颗 —— 画线用不上
 * 这么密,微信 polyline 一次喂几千个点低端机会卡。stride 均匀跳着留,
 * **最后一颗永远在**(收尾的线头不能丢)。
 */
export function decimateGeo(pts: GeoPoint[], max = 800): GeoPoint[] {
  if (pts.length <= max) return pts;
  const stride = Math.ceil(pts.length / max);
  const out: GeoPoint[] = [];
  for (let i = 0; i < pts.length; i += stride) out.push(pts[i]);
  const last = pts[pts.length - 1];
  if (out[out.length - 1] !== last) out.push(last);
  return out;
}

/** GeoPoint[] → map 组件的 points(polyline 吃 {latitude,longitude}) */
export function toMapPoints(pts: GeoPoint[]): { latitude: number; longitude: number }[] {
  return pts.map(p => ({ latitude: p.lat, longitude: p.lng }));
}

/* ============ 草稿 ============ */

const KEY = 'bodyos.live-cardio-draft';
/** 2020-01-01 —— 比这还早的墙钟只可能是坏数据(设备时钟错乱/手改) */
const EPOCH_FLOOR = 1577836800000;
/** 时长上限 12 小时;距离上限沿用 cardio.ts 的 500 公里 */
const MAX_SEC = 43200;

/** 没记完的那一趟 —— 恢复表盘要的全部 */
export interface LiveDraft {
  type: LiveType;
  /** 开跑那一刻的墙钟(显示「从几点开始」用;计时**不**用它,见 sec) */
  startedAt: number;
  /** 截止最后一次写入,这趟已经走了多少**活动**秒(暂停的不算) */
  sec: number;
  /** 截止最后一次写入的累计米数 */
  distM: number;
  /** 轨迹(紧凑形态)—— 恢复的是**带线的表盘**,不只是三个数字;跑步机空着 */
  pts?: PackedGeo;
  /** 已完成的每公里分段 —— 恢复时直接接着长 */
  splits?: KmSplit[];
}

const num = (v: unknown, lo: number, hi: number): number | null => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : null;
  return n == null ? null : Math.min(hi, Math.max(lo, n));
};

/** 轨迹/分段两块脏了只丢自己,不拖累整份草稿 —— 数学能救的救,救不了就当没有 */
const MAX_PTS = 2000; // 抽稀后 800 + 恢复再攒一点,翻倍余量
const MAX_SPLITS = 100; // 100 公里,骑行长途也就到这了

function sanePts(v: unknown): PackedGeo | undefined {
  if (!Array.isArray(v) || v.length === 0) return undefined;
  const out: PackedGeo = [];
  for (const p of v.slice(0, MAX_PTS)) {
    if (!Array.isArray(p) || p.length < 2) return undefined; // 形状不对,整块丢
    const [lat, lng, t] = p;
    if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) return undefined;
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return undefined;
    out.push([r6(lat), r6(lng), typeof t === 'number' && Number.isFinite(t) ? Math.round(t) : 0]);
  }
  return out.length >= 2 ? out : undefined; // 一颗点画不出线,不如没有
}

function saneSplits(v: unknown): KmSplit[] | undefined {
  if (!Array.isArray(v) || v.length === 0) return undefined;
  const out: KmSplit[] = [];
  for (const s of v.slice(0, MAX_SPLITS)) {
    // 这里**严验不收窄**:km=0 收成 1 等于凭空造一个「第 1 公里」,比丢掉更坏
    const km = (s as KmSplit)?.km;
    const sec = (s as KmSplit)?.sec;
    if (!Number.isInteger(km) || (km as number) < 1 || (km as number) > 1000) return undefined;
    if (typeof sec !== 'number' || !Number.isFinite(sec) || sec < 1 || sec > MAX_SEC) return undefined;
    out.push({ km: km as number, sec: Math.round(sec) });
  }
  return out.length ? out : undefined;
}

/**
 * 脏数据拒收,口径和 workout-draft 一致:读回来的是**收窄过的**值或整份 null,
 * 不把原始 JSON 抖进渲染。两样都是 0 的不算草稿 —— 「点开就退出」不值得一张「继续」卡。
 */
function sane(raw: unknown): LiveDraft | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as LiveDraft;
  if (!LIVE_TYPES.includes(d.type as LiveType)) return null;
  // startedAt 越界 → 整份拒:把它收窄成 2020 年只会显示「开始于 2020-01-01」,
  // 这份草稿才几个字段,不值得为保它编一个假起点。sec/distM 是累计量,收窄就好。
  const startedAt = d.startedAt;
  if (typeof startedAt !== 'number' || !Number.isFinite(startedAt)
    || startedAt < EPOCH_FLOOR || startedAt > Date.now() + 86400000) return null;
  const sec = num(d.sec, 0, MAX_SEC);
  const distM = num(d.distM, 0, 500000);
  if (sec == null || distM == null) return null;
  if (sec <= 0 && distM <= 0) return null;
  return {
    type: d.type as LiveType,
    startedAt,
    sec: Math.round(sec),
    distM: Math.round(distM),
    pts: sanePts(d.pts),
    splits: saneSplits(d.splits)
  };
}

function readRaw(): unknown {
  try {
    return Taro.getStorageSync(KEY);
  } catch {
    return null;
  }
}

export function readLiveDraft(): LiveDraft | null {
  return sane(readRaw());
}

/** 上次写下去的内容 —— 内容没变就不重复写存储 */
let lastWritten: string | null = null;

/**
 * 落一份快照。页面**节流着调**(约 10 秒一次 + 暂停/结束/卸载时),不是每秒:
 * setStorageSync 是同步落盘,跑步一小时每秒写一次是三千六百次盘,低端机会卡。
 *
 * sec 由页面传(和 workout-draft 不同,那边能用 `now - startedAt` 现算 —— 这边
 * 有暂停,活动秒只有页面自己知道)。恢复时拿 `Date.now() - sec*1000` 反推起点,
 * 隔夜恢复就不会显示「已跑 14 小时」:被打断的那段不算成绩,人觉得少了可以手动补。
 */
export function writeLiveDraft(d: LiveDraft): void {
  let stamp: string;
  try {
    stamp = JSON.stringify(sane(d) ?? d);
  } catch {
    return;
  }
  if (stamp === lastWritten) return;
  try {
    Taro.setStorageSync(KEY, d);
    lastWritten = stamp;
  } catch {
    // 存储满/被禁 —— 静默:草稿是兜底,不该打断正在跑的人
  }
}

/** 记完入账、或用户明确放弃 —— 这趟的归宿到了 */
export function clearLiveDraft(): void {
  lastWritten = null;
  try {
    Taro.removeStorageSync(KEY);
  } catch {
    // 同上
  }
}

/* ============ 历史轨迹仓 ============ */

/**
 * 记完账的一趟留下的轨迹 —— 只在本机,不上服务端。
 * 服务端 ActivityRecord 没有「点序列」的字段,为一个画线功能动库不值得;
 * 轨迹是给本人回看的,换手机丢了就丢了,损失是一条线,不是一笔账。
 * 弹层入口在运动明细页(pages/exercise):有轨迹的那条记录多个「轨迹」动作。
 */
export interface LiveTrack {
  /** 对应 ActivityRecord 的 id(服务端 ID 是数字串) —— 弹层靠它对上「哪一条记录」 */
  id: string;
  type: LiveType;
  startedAt: number;
  sec: number;
  distM: number;
  splits: KmSplit[];
  pts: PackedGeo;
}

const TRACKS_KEY = 'bodyos.live-tracks';
/** 最多留 20 条(抽稀后每条 < 20KB,仓顶 ~400KB,离单键 1MB 上限远) */
const TRACKS_MAX = 20;

function saneTrack(raw: unknown): LiveTrack | null {
  if (!raw || typeof raw !== 'object') return null;
  const t = raw as LiveTrack;
  // id 是服务端的数字串(自增主键转过来的);认不出形状的整条丢
  if (typeof t.id !== 'string' || !/^\d{1,15}$/.test(t.id)) return null;
  if (!LIVE_TYPES.includes(t.type as LiveType)) return null;
  const startedAt = t.startedAt;
  if (typeof startedAt !== 'number' || !Number.isFinite(startedAt)
    || startedAt < EPOCH_FLOOR || startedAt > Date.now() + 86400000) return null;
  const sec = num(t.sec, 0, MAX_SEC);
  const distM = num(t.distM, 0, 500000);
  if (sec == null || distM == null || sec <= 0) return null;
  const pts = sanePts(t.pts);
  if (!pts) return null; // 没有线的轨迹没有意义(跑步机本来就不进这个仓)
  return {
    id: t.id,
    type: t.type as LiveType,
    startedAt,
    sec: Math.round(sec),
    distM: Math.round(distM),
    splits: saneSplits(t.splits) ?? [],
    pts
  };
}

/** 入账成功后调用:塞进仓、旧的挤掉(按数组顺序,越靠前越新) */
export function saveLiveTrack(track: LiveTrack): void {
  try {
    const all = readLiveTracks().filter(t => t.id !== track.id);
    all.unshift(track);
    Taro.setStorageSync(TRACKS_KEY, all.slice(0, TRACKS_MAX));
  } catch {
    // 存储满/被禁 —— 轨迹是锦上添花,丢就丢,别拦着人记账
  }
}

export function readLiveTracks(): LiveTrack[] {
  try {
    const raw = Taro.getStorageSync(TRACKS_KEY);
    if (!Array.isArray(raw)) return [];
    return raw.map(saneTrack).filter((t): t is LiveTrack => t != null);
  } catch {
    return [];
  }
}

export interface ColoredPolyline {
  points: { latitude: number; longitude: number }[];
  color: string;
  width: number;
}

const COLOR_FAST = '#0E7A5D';
const COLOR_AVG = '#2579CC';
const COLOR_SLOW = '#D97706';

/**
 * 将历史轨迹按局部速度相对整趟中位速度拆成配速色带折线（快绿 / 均蓝 / 慢橙）。
 * 相邻同色段合并，避免小程序 Map polyline 段数过多导致渲染掉帧。
 */
export function paceColorPolylines(pts: GeoPoint[], width = 4): ColoredPolyline[] {
  if (pts.length < 2) return [];
  const segSpeeds: number[] = [];
  for (let i = 1; i < pts.length; i++) {
    const dt = (pts[i].t - pts[i - 1].t) / 1000;
    const d = haversineM(pts[i - 1], pts[i]);
    segSpeeds.push(dt > 0 && d > 0 ? d / dt : 0);
  }
  const valid = segSpeeds.filter((v) => v > 0.4).sort((a, b) => a - b);
  if (valid.length < 3) {
    return [{
      points: pts.map((p) => ({ latitude: p.lat, longitude: p.lng })),
      color: COLOR_FAST,
      width
    }];
  }
  const med = valid[Math.floor(valid.length / 2)];
  const fastTh = med * 1.12;
  const slowTh = med * 0.85;

  const out: ColoredPolyline[] = [];
  for (let i = 1; i < pts.length; i++) {
    const v = segSpeeds[i - 1];
    const color = v >= fastTh ? COLOR_FAST : v <= slowTh ? COLOR_SLOW : COLOR_AVG;
    const p0 = { latitude: pts[i - 1].lat, longitude: pts[i - 1].lng };
    const p1 = { latitude: pts[i].lat, longitude: pts[i].lng };
    const prev = out[out.length - 1];
    if (prev && prev.color === color) {
      prev.points.push(p1);
    } else {
      out.push({ points: [p0, p1], color, width });
    }
  }
  return out;
}
