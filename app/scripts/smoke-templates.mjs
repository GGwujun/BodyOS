/**
 * 模版/提案/留底/草稿四件 —— 「加训练计划」新链路的引擎冒烟。
 *
 * 最要紧的一条:**模版钉死的动作一个都不能丢**。动作库是脚本生成的,改版重跑会让
 * 个别 id 消失;模版导入时丢一个槽是静默的(宁可少一个动作也不塞空壳),所以只有
 * 这里能拦住「一套课悄悄变薄」这种事。
 */
const mem = new Map();
const storage = {
  getStorageSync: (k) => (mem.has(k) ? mem.get(k) : ''),
  setStorageSync: (k, v) => { mem.set(k, v); },
  removeStorageSync: (k) => { mem.delete(k); }
};
const { createRequire } = await import('module');
const require = createRequire(import.meta.url);
const Module = require('module');
const origLoad = Module._load;
Module._load = function (req, ...rest) {
  if (req === '@tarojs/taro') return { default: storage, ...storage };
  return origLoad.call(this, req, ...rest);
};

const { TEMPLATES, templateToPlan, templateBadges } = require('../.smoke/pkg-exercise/engine/templates.js');
const { generatePlan } = require('../.smoke/pkg-exercise/engine/generator.js');
const {
  defaultTune, loadTune, saveTune, makeDraft, parseLimitations, buildWeek, tuneLines
} = require('../.smoke/pkg-exercise/engine/propose.js');
const { savePrev, peekPrev, takePrev } = require('../.smoke/pkg-exercise/engine/planprev.js');
const { setDraft, getDraft, clearDraft } = require('../.smoke/pkg-exercise/engine/draft.js');

let fail = 0;
const ok = (cond, msg) => {
  if (cond) return;
  fail++;
  console.log(`FAIL ${msg}`);
};

/* ---------- 模版 ---------- */

ok(TEMPLATES.length >= 9, `首批模版应有 9 套,现在 ${TEMPLATES.length}`);
ok(new Set(TEMPLATES.map((t) => t.id)).size === TEMPLATES.length, '模版 id 不得重复');
ok(TEMPLATES.every((t) => ['strength', 'cardio', 'mix'].includes(t.type)), '模版 type 只能是 strength/cardio/mix');

for (const t of TEMPLATES) {
  const plan = templateToPlan(t);
  const slots = t.days.reduce((a, d) => a + d.slots.length, 0);
  ok(plan.days.length === t.days.length, `${t.name}:训练日一个都不能少`);
  ok(plan.days.every((d) => d.items.length > 0), `${t.name}:不许输出空训练日`);
  const items = plan.days.reduce((a, d) => a + d.items.length, 0);
  ok(items === slots, `${t.name}:钉的 ${slots} 个动作只解析出 ${items} 个 —— 有 id 在库里没了,先补模版再改库`);
  ok(plan.days.every((d) => d.estMin > 0), `${t.name}:每个训练日都该有时长`);
  // 计时处方不许超过进阶天花板(HOLD_PROGRESS_CAP_SEC=120),否则「撑到 +5 秒」那条线被焊死
  for (const d of plan.days) {
    for (const it of d.items) {
      if (it.holdSec) ok(it.holdSec.max <= 120, `${t.name}/${it.nameZh}:计时处方上限 ${it.holdSec.max}s 超过 120s 进阶顶`);
    }
  }
  // 日程:一周 7 格、每个 key 都落在周里、轮转与 key 一致
  const sch = plan.schedule;
  ok(sch && sch.mode === 'week' && sch.week.length === 7, `${t.name}:缺 week 日程`);
  const keys = plan.days.map((d) => d.key);
  ok(JSON.stringify([...keys].sort()) === JSON.stringify(sch.rotation.slice().sort()), `${t.name}:rotation 与训练日 key 不一致`);
  const flat = sch.week.flat();
  ok(keys.every((k) => flat.includes(k)), `${t.name}:有训练日没排进周历`);
  // 深拷贝:导入两份互不影响
  const again = templateToPlan(t);
  ok(again.id !== plan.id, `${t.name}:两次导入 id 应不同`);
  plan.days[0].items[0].sets = 99;
  ok(again.days[0].items[0].sets !== 99, `${t.name}:两次导入共享了对象(不是深拷贝)`);
  ok(templateBadges(t).length === 4, `${t.name}:标签行应为 4 格`);
}

/* ---------- 提案(胶囊屏) ---------- */

const p = defaultTune();
ok(p.goal === 'fatloss' && p.daysPerWeek === 3, '默认回答:减脂 · 每周 3 练');
saveTune(p);
ok(JSON.stringify(loadTune()) === JSON.stringify(p), '回答存取应一致');
saveTune({ ...p, goal: '不存在的目标' });
ok(loadTune().goal === 'fatloss', '坏回答落库后读取应退回默认');

const d0 = makeDraft(p, 0);
ok(d0.days.length >= 2, '默认回答应排出至少两个训练日');
ok(d0.schedule && d0.schedule.week.flat().length === d0.days.length, '排出的训练日都应进周历');
ok(d0.lastNote.includes('摸索合适重量'), '起手提示应带在 lastNote');

// variant=0 与不传 variant 完全一致(旧计划不因新字段出现而变)
const bare = generatePlan({ goal: p.goal, level: p.level, access: p.access, daysPerWeek: p.daysPerWeek, sessionMin: p.sessionMin });
const v0 = generatePlan({ goal: p.goal, level: p.level, access: p.access, daysPerWeek: p.daysPerWeek, sessionMin: p.sessionMin, variant: 0 });
ok(JSON.stringify(bare.days) === JSON.stringify(v0.days), 'variant=0 必须与不传 variant 字节一致');

// 换一版:同参数第 1 版至少换一个动作,训练日数量不动
const d1 = makeDraft(p, 1);
ok(d1.days.length === d0.days.length, '换一版不应改变训练日数量');
const ids0 = d0.days.flatMap((d) => d.items.map((i) => i.exerciseId));
const ids1 = d1.days.flatMap((d) => d.items.map((i) => i.exerciseId));
ok(ids0.some((x) => !ids1.includes(x)), '换一版应该至少换掉一个动作');

// 同参数同版两次:排法一致(确定性,只比动作序列)
const d0b = makeDraft(p, 0);
ok(JSON.stringify(ids0) === JSON.stringify(d0b.days.flatMap((d) => d.items.map((i) => i.exerciseId))), '同回答同版应排出同样的动作');

// 避开:引体向上从模版/生成结果里消失,或被换成备选
const noPull = makeDraft({ ...p, access: 'gym', limitations: '引体向上、硬拉' }, 0);
const names = noPull.days.flatMap((d) => d.items.map((i) => i.nameZh));
ok(!names.some((n) => n.includes('引体向上') || n.includes('硬拉')), '避开名单里的动作不应出现');
ok(noPull.lastNote.includes('已避开'), '避开动作应写进 lastNote');

ok(parseLimitations('引体向上、硬拉,深蹲不能做').join() === '引体向上,硬拉,深蹲', '限制解析:顿号/逗号/「不能做」前缀');
ok(buildWeek(['a', 'b', 'c'], [5, 6]).flat().length === 3, '周历:指定的日子优先');
ok(tuneLines(p).length === 4, '输入回显:默认回答 4 行');

/* ---------- 留底(撤回) ---------- */

ok(peekPrev() === null, '没留过底应为 null');
savePrev(d0);
ok(peekPrev() && peekPrev().id === d0.id, '留底后能看见');
const taken = takePrev();
ok(taken && taken.id === d0.id, '取走留底应拿到原计划');
ok(takePrev() === null && peekPrev() === null, '撤回是一次性的');
savePrev({ ...d0, days: [{ key: 'x', title: '', items: [] }] });
ok(peekPrev() === null, '坏了的留底应整份不要');

/* ---------- 草稿槽 ---------- */

ok(getDraft() === null, '草稿槽初始为空');
setDraft({ plan: d0, source: 'tune', variant: 2 });
ok(getDraft().variant === 2, '草稿槽可读写');
clearDraft();
ok(getDraft() === null, '草稿槽可清空');

if (fail) {
  console.log(`templates: ${fail} failed`);
  process.exit(1);
}
console.log('templates: all passed');
process.exit(0);
