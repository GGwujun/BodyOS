/**
 * GPS 实时有氧的冒烟 —— 数学不撒谎、坏点丢得掉、草稿救得回。
 *
 * 这一套钉三条底线(docs/10):
 *   1. **距离是可信的下限** —— 已知坐标对算出的米数要对;漂移点/坏精度点不许进账;
 *   2. **配速说人话** —— 荒唐数(1 分钟/公里)宁可空着也不显示;
 *   3. **草稿救得回、坏数据读不进来** —— 和 workout-draft 同一条线:读坏了
 *      是实时页打不开,重跑一遍反而轻。
 *
 * 用法:
 *   npx tsc -p tsconfig.smoke.json
 *   node scripts/smoke-gps-track.mjs
 */
import { createRequire } from 'module';
const require = createRequire(import.meta.url);

const store = new Map();
let writes = 0;
let boom = false;
const Module = require('module');
const origLoad = Module._load;
Module._load = function (req, ...rest) {
  if (req === '@tarojs/taro') {
    const storage = {
      getStorageSync: (k) => {
        if (boom) throw new Error('storage 读不了');
        return store.has(k) ? store.get(k) : '';
      },
      setStorageSync: (k, v) => {
        if (boom) throw new Error('storage 写不了');
        writes++;
        store.set(k, v);
      },
      removeStorageSync: (k) => store.delete(k)
    };
    return { default: storage, ...storage };
  }
  return origLoad.call(this, req, ...rest);
};

const G = require('../.smoke/utils/gps-track.js');
const KEY = 'bodyos.live-cardio-draft';

let fail = 0;
const ok = (name, cond, extra = '') => {
  if (!cond) fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? `  — ${extra}` : ''}`);
};
const section = (t) => console.log(`\n--- ${t} ---`);
const inject = (obj) => { store.set(KEY, obj); };
const reset = () => { store.clear(); writes = 0; };

/** 北京天安门 → 上海人民广场,公认约 1068 公里 */
const BJ = { lat: 39.9087, lng: 116.3975, t: 0 };
const SH = { lat: 31.2304, lng: 121.4737, t: 0 };

section('haversine —— 已知坐标对,别把地球算成别的形状');
{
  const d = G.haversineM(BJ, SH);
  ok('北京→上海 约 1068km', d > 1050000 && d < 1090000, `${Math.round(d)} m`);
  const one = G.haversineM(BJ, { ...BJ, t: 0 });
  ok('同一点 → 0 米', one === 0);
  // 纬度差 0.001° ≈ 111 米
  const lat1 = G.haversineM(BJ, { lat: 39.9097, lng: 116.3975, t: 0 });
  ok('纬度 0.001° ≈ 111 米', Math.abs(lat1 - 111) < 2, `${lat1.toFixed(1)} m`);
}

section('点过滤 —— 坏的不进账,静止的不攒里程');
{
  const p0 = { lat: 30.5, lng: 120.5, t: 0, acc: 10 };
  ok('第一颗没有基线 → first', G.verdictOf(null, p0, '跑步') === 'first');
  ok('精度 80m → 整颗丢', G.verdictOf(p0, { ...p0, t: 2000, acc: 80 }, '跑步') === 'acc');
  // 2 秒 300 米 = 150m/s,跑步上限 6×1.5=9 → 漂移
  ok('2 秒蹿 300 米 → jump', G.verdictOf(p0, { lat: 30.5027, lng: 120.5, t: 2000, acc: 10 }, '跑步') === 'jump');
  // 2 秒 5.4 米 = 2.7m/s,正常跑步
  ok(`2 秒 5.4 米(配速 6'09") → ok`, G.verdictOf(p0, { lat: 30.500049, lng: 120.5, t: 2000, acc: 10 }, '跑步') === 'ok');
  // 2 秒 0.4 米 = 0.2m/s → 静止:加 0,基线跟走
  ok('原地慢蹭 → still', G.verdictOf(p0, { lat: 30.5000004, lng: 120.5, t: 2000, acc: 10 }, '跑步') === 'still');
  // 骑行上限 12×1.5=18m/s:2 秒 30 米(15m/s,54km/h 冲刺)该收
  ok('骑行 2 秒 30 米(54km/h) → ok', G.verdictOf(p0, { lat: 30.50027, lng: 120.5, t: 2000, acc: 10 }, '骑行') === 'ok');
  ok('同一毫秒两颗 → jump(算不出速度就别算)', G.verdictOf(p0, { ...p0, t: 0 }, '跑步') === 'jump');
}

section('滚动配速 —— 最近 500 米;窗口不足给全程;荒唐数闭嘴');
{
  const pace = (pts) => G.rollingPaceSec(pts);
  ok('没有点 → null', pace([]) === null);
  ok('只有一个点 → null', pace([{ t: 0, distM: 0 }]) === null);
  // 10 分钟 1 公里 → 600 秒/公里
  ok('全程 1km 用 600s → 600', pace([{ t: 0, distM: 0 }, { t: 600000, distM: 1000 }]) === 600);
  // 不足窗口:0.3km 用 120s → 全程 400 秒/公里
  ok('不足 500m 时给全程配速', pace([{ t: 0, distM: 0 }, { t: 120000, distM: 300 }]) === 400);
  // 前 1km 慢(600s),最近 500m 快(200s)→ 该报 400
  const mixed = [
    { t: 0, distM: 0 },
    { t: 600000, distM: 1000 },
    { t: 800000, distM: 1500 }
  ];
  ok('最近 500m 快了,不拖前一段的后腿', pace(mixed) === 400, `${pace(mixed)}`);
}

section('配速人话 —— 跑步分秒、骑行时速,离谱区间给空串');
{
  ok('跑步 366 秒/公里 → 6\'06"/公里', G.livePaceText('跑步', 366) === `6'06"/公里`);
  ok('跑步 60 秒/公里(世界纪录的 1/2)→ 不显示', G.livePaceText('跑步', 60) === '');
  ok('跑步 4000 秒/公里(散步都不至)→ 不显示', G.livePaceText('跑步', 4000) === '');
  ok('骑行 180 秒/公里 → 20.0 公里/小时', G.livePaceText('骑行', 180) === '20.0 公里/小时');
  ok('骑行快破公路车纪录(90km/h)→ 不显示', G.livePaceText('骑行', 40) === '');
  ok('null → 空串(起跑热身阶段)', G.livePaceText('跑步', null) === '');
}

section('草稿 —— 存得下、读得回、去重不白写');
{
  reset();
  const d = { type: '跑步', startedAt: Date.now() - 600000, sec: 600, distM: 1500 };
  G.writeLiveDraft(d);
  const back = G.readLiveDraft();
  ok('读得回来', !!back);
  ok('四样都在', back?.type === '跑步' && back?.sec === 600 && back?.distM === 1500 && back?.type === '跑步');
  const before = writes;
  G.writeLiveDraft({ ...d });
  ok('内容没变不重写', writes === before, `writes=${writes}`);
  G.writeLiveDraft({ ...d, sec: 610 });
  ok('秒数变了就写', writes === before + 1);
  G.clearLiveDraft();
  ok('清了就读不到', G.readLiveDraft() === null && !store.has(KEY));
  G.writeLiveDraft(d);
  ok('清完再存同样内容照样写得进(去重记录跟着清了)', !!G.readLiveDraft());
}

section('脏数据一律读不进来(读坏了是实时页打不开)');
const bad = [
  ['根本不是对象', 'oops'],
  ['类型不是三种之一', { type: '游泳', startedAt: Date.now(), sec: 60, distM: 100 }],
  ['startedAt 是 0(时钟错乱)', { type: '跑步', startedAt: 0, sec: 60, distM: 100 }],
  ['sec 是字符串', { type: '跑步', startedAt: Date.now(), sec: '十分钟', distM: 100 }],
  ['distM 缺了', { type: '骑行', startedAt: Date.now(), sec: 60 }],
  ['startedAt 是未来(时钟错乱)', { type: '跑步', startedAt: Date.now() + 10 * 86400000, sec: 60, distM: 100 }]
];
for (const [name, payload] of bad) {
  reset();
  inject(payload);
  ok(`拒收:${name}`, G.readLiveDraft() === null);
}
{
  reset();
  inject({ type: '跑步', startedAt: Date.now(), sec: 0, distM: 0 });
  ok('两样都是 0 = 「点开就退出」,不算草稿', G.readLiveDraft() === null);
  inject({ type: '跑步', startedAt: Date.now(), sec: 30, distM: 0 });
  ok('只动了表没动地方(跑步机原地热身)→ 算', G.readLiveDraft()?.sec === 30);
}

section('毛病只坏一处 → 收窄,不整份丢');
{
  reset();
  inject({ type: '跑步', startedAt: Date.now() - 600000, sec: 999999, distM: 1234.6 });
  const d = G.readLiveDraft();
  ok('这份还在', !!d);
  ok('秒数收进 12 小时上限', d?.sec === 43200, `${d?.sec}`);
  ok('距离收成整数米', d?.distM === 1235, `${d?.distM}`);
}

section('存储坏了也不许把实时页弄崩');
{
  reset();
  boom = true;
  let threw = false;
  try {
    G.writeLiveDraft({ type: '跑步', startedAt: Date.now(), sec: 60, distM: 500 });
    ok('读不到就当没有', G.readLiveDraft() === null);
    G.clearLiveDraft();
  } catch {
    threw = true;
  }
  ok('写/读/清 都不抛', !threw);
  boom = false;
}

section('每公里分段 —— 插值过线、恢复锚点、封顶');
{
  const sp = (pts) => G.splitsOf(pts);
  ok('没有点 → 空', sp([]).length === 0);
  ok('一颗点 → 空', sp([{ t: 0, distM: 0 }]).length === 0);
  // 整 5 公里、每公里整 300 秒 → 5 段各 300
  const even = [];
  for (let i = 0; i <= 50; i++) even.push({ t: i * 30000, distM: i * 100 });
  const s1 = sp(even);
  ok('5 公里 → 5 段', s1.length === 5, `${s1.length}`);
  ok('每段 300 秒', s1.every(s => s.sec === 300), JSON.stringify(s1.map(s => s.sec)));
  ok('km 序号 1..5', s1[0].km === 1 && s1[4].km === 5);
  // 不足一公里 → 空分段
  ok('只跑 0.9 公里 → 没有分段', sp([{ t: 0, distM: 0 }, { t: 540000, distM: 900 }]).length === 0);
  // 中途长暂停:t 已刨掉暂停(活动墙钟),分段不吃暂停的账
  const paused = [
    { t: 0, distM: 0 },
    { t: 300000, distM: 1000 },
    // 暂停 10 分钟,恢复时页面把 t 挪回连续(活动墙钟),第 2 公里仍 300 秒
    { t: 600000, distM: 2000 }
  ];
  const s2 = sp(paused);
  ok('暂停刨掉后第 2 公里还是 300 秒', s2.length === 2 && s2[1].sec === 300, JSON.stringify(s2));
  // 恢复场景:草稿从 1.4 公里处捡回,锚点从第 2 公里起
  const resumed = [
    { t: 0, distM: 1400 },
    { t: 240000, distM: 2400 }
  ];
  const s3 = sp(resumed);
  ok('恢复锚点:第一段是第 2 公里', s3.length === 1 && s3[0].km === 2, JSON.stringify(s3));
  // 封顶:500 个点全过线也只给 100 段
  const long = [];
  for (let i = 0; i <= 1050; i++) long.push({ t: i * 60000, distM: i * 1000 });
  ok('分段封顶 100', sp(long).length === 100);
}

section('轨迹抽稀/打包 —— 密了要抽、首尾要在、坐标要圆');
{
  const mk = (n) => Array.from({ length: n }, (_, i) => ({ lat: 30.5 + i * 1e-5, lng: 120.5, t: i * 2000 }));
  const thinned = G.decimateGeo(mk(2000), 800);
  ok('2000 颗抽到 ≤800', thinned.length <= 800, `${thinned.length}`);
  ok('第一颗还在', Math.abs(thinned[0].lat - 30.5) < 1e-9);
  ok('最后一颗还在(线头不能丢)', Math.abs(thinned[thinned.length - 1].lat - (30.5 + 1999 * 1e-5)) < 1e-9);
  ok('不超过上限的原图返回', G.decimateGeo(mk(100), 800).length === 100);
  const packed = G.packGeo([{ lat: 30.512345678, lng: 120.598765432, t: 1700000000123 }]);
  ok('打包圆到 6 位小数', packed[0][0] === 30.512346 && packed[0][1] === 120.598765, JSON.stringify(packed[0]));
  ok('时刻圆成整毫秒', packed[0][2] === 1700000000123);
  const mapPts = G.toMapPoints([{ lat: 30.5, lng: 120.5, t: 0 }]);
  ok('map 点位形态', mapPts[0].latitude === 30.5 && mapPts[0].longitude === 120.5);
}

section('草稿带线 —— 轨迹/分段存得下、脏了只丢自己');
{
  reset();
  const d = {
    type: '跑步', startedAt: Date.now() - 900000, sec: 800, distM: 2000,
    pts: [[30.5, 120.5, 1700000000000], [30.501, 120.5, 1700000030000]],
    splits: [{ km: 1, sec: 380 }, { km: 2, sec: 400 }]
  };
  G.writeLiveDraft(d);
  const back = G.readLiveDraft();
  ok('线读得回', back?.pts?.length === 2);
  ok('分段读得回', back?.splits?.length === 2 && back?.splits?.[1]?.sec === 400);
  // pts 形状坏 → 只丢线,四个数还在
  inject({ ...d, pts: [[30.5], 'oops'] });
  const b2 = G.readLiveDraft();
  ok('线坏了只丢线', b2?.sec === 800 && b2?.pts === undefined);
  // 分段脏 → 只丢分段
  inject({ ...d, splits: [{ km: 0, sec: -5 }] });
  const b3 = G.readLiveDraft();
  ok('分段脏了只丢分段', b3?.pts?.length === 2 && b3?.splits === undefined);
  // 纬度越界 → 丢线
  inject({ ...d, pts: [[95, 120.5, 0], [30.5, 120.5, 1]] });
  ok('纬度 95° → 整块丢', G.readLiveDraft()?.pts === undefined);
  // 跑步机草稿:没线没分段,秒数在就算
  inject({ type: '跑步机', startedAt: Date.now() - 600000, sec: 600, distM: 0 });
  ok('跑步机草稿认得回', G.readLiveDraft()?.type === '跑步机');
  inject({ type: '游泳', startedAt: Date.now(), sec: 60, distM: 100 });
  ok('游泳仍然不认', G.readLiveDraft() === null);
}

section('轨迹仓 —— 入账留线、坏了滤掉、超量挤掉');
{
  reset();
  const TRACKS_KEY = 'bodyos.live-tracks';
  const base = {
    type: '跑步', startedAt: Date.now() - 1800000, sec: 1500, distM: 5000,
    splits: [{ km: 1, sec: 300 }],
    pts: Array.from({ length: 50 }, (_, i) => [30.5 + i * 1e-4, 120.5, 1700000000000 + i * 3000])
  };
  G.saveLiveTrack({ id: '101', ...base });
  G.saveLiveTrack({ id: '102', ...base });
  let all = G.readLiveTracks();
  ok('两条都在、新的在前', all.length === 2 && all[0].id === '102');
  // 同 id 重存 = 覆盖不重复
  G.saveLiveTrack({ id: '101', ...base, sec: 1600 });
  all = G.readLiveTracks();
  ok('同 id 重存不重复', all.filter(t => t.id === '101').length === 1);
  // 没线的轨迹进不了仓(跑步机不进)
  G.saveLiveTrack({ id: '103', type: '跑步', startedAt: Date.now(), sec: 60, distM: 100, splits: [], pts: [] });
  ok('空轨迹拒入仓', !G.readLiveTracks().some(t => t.id === '103'));
  // 仓库里躺着脏数据 → 读的时候滤掉,不炸
  store.set(TRACKS_KEY, [{ id: 'abc', type: '跑步' }, 'oops', { id: '104', ...base }, { id: '105', ...base }]);
  all = G.readLiveTracks();
  ok('脏轨迹读时滤掉、好的留下', all.length === 2 && all.some(t => t.id === '104'));
  // 超量挤掉最旧
  store.set(TRACKS_KEY, Array.from({ length: 30 }, (_, i) => ({ id: String(200 + i), ...base })));
  G.saveLiveTrack({ id: '999', ...base });
  all = G.readLiveTracks();
  ok('仓顶 20 条、新的在最前', all.length === 20 && all[0].id === '999');
}

console.log(`\n${fail ? `❌ ${fail} 个用例失败` : '✅ 全部通过'}`);
process.exit(fail ? 1 : 0);
