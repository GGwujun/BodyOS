import { useMemo, useState } from 'react';
import { View, Text, Input, Button } from '@tarojs/components';
import Screen from '@/components/Screen';
import { track } from '@/services/analytics';
import { navigate } from '@/utils/nav';
import { defaultTune, loadTune, saveTune, makeDraft, parseLimitations, tuneSummary, type TuneProfile } from '../engine/propose';
import { setDraft, clearDraft } from '../engine/draft';
import { schemeText } from '../engine/timed';
import { WEEKDAY_ZH } from '../engine/schedule';
import { accessFor, kitEmpty, kitSummary, loadKit, type Kit } from '../engine/kit';
import { GOAL_ZH, LEVEL_ZH, ACCESS_ZH, ACCESS_DESC, type EquipAccess, type Goal, type Level } from '../engine/types';
import './index.scss';

const GOALS: Goal[] = ['fatloss', 'muscle', 'endurance'];
const GOAL_DESC: Record<Goal, string> = {
  fatloss: '消耗优先,次数偏高、休息更短', muscle: '肌肥大区间,组数与休息充足', endurance: '高次数耐力,节奏紧凑'
};
const LEVELS: Level[] = ['beginner', 'intermediate'];
const LEVEL_DESC: Record<Level, string> = {
  beginner: '刚练或停练很久,动作求稳', intermediate: '熟悉常见动作,想系统进阶'
};
const ACCESSES: EquipAccess[] = ['body', 'dumbbell', 'home', 'gym'];
const DAY_OPTIONS = [2, 3, 4, 5, 6];
const TIME_OPTIONS = [30, 45, 60];

function Chip({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <Text className={`pt-chip${active ? ' active' : ''}`} onClick={onClick}>{label}</Text>
  );
}

/**
 * 帮我排 —— 四个问题一屏答完,底下实时长出这周的样子。
 *
 * 老的六屏问卷拆掉之后的替代品:没有「下一步」,没有进度条,任何一个问题都能跳过 ——
 * 四个问题全有默认值,进来直接看预览、直接按下去,也是一条完整的路。
 * 排出来的东西先进拍板屏(整周看一遍再定),这里不落库。
 */
export default function PlanTune() {
  const [p, setP] = useState<TuneProfile>(() => loadTune());
  /** 器材档案 —— 登记过就把器械按清单折算,省得在四档预设里猜 */
  const [kit] = useState<Kit>(() => loadKit());
  /** 两个可不答的问题,默认收着 —— 主位留给四个必答 */
  const [showDays, setShowDays] = useState(p.preferredDays.length > 0);
  const [showLimits, setShowLimits] = useState(false);

  const patch = (part: Partial<TuneProfile>) => setP((x) => ({ ...x, ...part }));

  /** 每改一格重排一次 —— 生成器是纯函数,毫秒级,不需要「生成」按钮 */
  const plan = useMemo(() => makeDraft(p, 0), [p]);

  const toggleDay = (dow: number) => {
    const has = p.preferredDays.includes(dow);
    patch({ preferredDays: has ? p.preferredDays.filter((d) => d !== dow) : [...p.preferredDays, dow].sort((a, b) => a - b) });
  };

  const submit = () => {
    saveTune(p);
    clearDraft();
    setDraft({ plan, source: 'tune', variant: 0 });
    track('training_tune_submit', 'other', {
      goal: p.goal, level: p.level, access: p.access, days: p.daysPerWeek
    });
    navigate('/pkg-exercise/plan-preview/index');
  };

  const limits = parseLimitations(p.limitations);
  const week = plan.schedule?.mode === 'week' ? plan.schedule.week : [];

  return (
    <Screen className="ptune-page">
      <View className="ptune-head">
        <Text className="fs-h1">答四题,帮你排</Text>
        <Text className="fs-small text-secondary">
          每题都有默认 —— 什么都不改,直接按底下那颗也行
        </Text>
      </View>

      <View className="card">
        <Text className="ptune-q">1 · 这次主要想练成什么</Text>
        <View className="ptune-chiprow">
          {GOALS.map((g) => <Chip key={g} label={GOAL_ZH[g]} active={p.goal === g} onClick={() => patch({ goal: g })} />)}
        </View>
        <Text className="fs-nano text-secondary">{GOAL_DESC[p.goal]}</Text>
      </View>

      <View className="card">
        <Text className="ptune-q">2 · 练了多久</Text>
        <View className="ptune-chiprow">
          {LEVELS.map((l) => <Chip key={l} label={LEVEL_ZH[l]} active={p.level === l} onClick={() => patch({ level: l })} />)}
        </View>
        <Text className="fs-nano text-secondary">{LEVEL_DESC[p.level]}</Text>
      </View>

      <View className="card">
        <Text className="ptune-q">3 · 手上有什么</Text>
        {!kitEmpty(kit) && (
          <View className={`pt-kit${p.access === accessFor(kit) ? ' on' : ''}`} onClick={() => patch({ access: accessFor(kit) })}>
            <Text className="pt-kit-t">按我登记的清单:{ACCESS_ZH[accessFor(kit)]}</Text>
            <Text className="fs-nano text-secondary">{kitSummary(kit)}</Text>
          </View>
        )}
        <View className="ptune-chiprow">
          {ACCESSES.map((a) => <Chip key={a} label={ACCESS_ZH[a]} active={p.access === a} onClick={() => patch({ access: a })} />)}
        </View>
        <Text className="fs-nano text-secondary">{ACCESS_DESC[p.access]}</Text>
      </View>

      <View className="card">
        <Text className="ptune-q">4 · 一周练几天、一次多久</Text>
        <View className="ptune-chiprow">
          {DAY_OPTIONS.map((d) => <Chip key={d} label={`${d} 天`} active={p.daysPerWeek === d} onClick={() => patch({ daysPerWeek: d })} />)}
        </View>
        <View className="ptune-chiprow">
          {TIME_OPTIONS.map((t) => <Chip key={t} label={`${t} 分钟`} active={p.sessionMin === t} onClick={() => patch({ sessionMin: t })} />)}
        </View>
      </View>

      {/* 两个可不答的:收成两行小链接,不占主位 */}
      <View className="pt-more">
        <Text className="pt-more-link" onClick={() => setShowDays((v) => !v)}>
          {showDays ? '− 收起「排哪几天」' : '+ 想固定排哪几天(可不选)'}
        </Text>
        {showDays && (
          <View className="pt-days card">
            <View className="ptune-chiprow">
              {WEEKDAY_ZH.map((w, i) => (
                <Chip key={w} label={w} active={p.preferredDays.includes(i)} onClick={() => toggleDay(i)} />
              ))}
            </View>
            <Text className="fs-nano text-secondary">选几天就排几天,没选满的按常见铺法补(不会把两套塞进同一天)</Text>
          </View>
        )}
        <Text className="pt-more-link" onClick={() => setShowLimits((v) => !v)}>
          {showLimits ? '− 收起「避开动作」' : '+ 有想避开的动作(可不填)'}
        </Text>
        {showLimits && (
          <View className="pt-limits card">
            <View className="pt-limit-input-wrap">
              <Input
                className="pt-limit-input"
                value={p.limitations}
                placeholder="动作名,逗号隔开,比如:引体向上、硬拉"
                onInput={(e) => patch({ limitations: e.detail.value })}
                maxlength={120}
              />
            </View>
            {limits.length > 0 && (
              <View className="pt-limit-tags">
                {limits.map((x) => <Text key={x} className="pt-limit-tag">{x}</Text>)}
                <Text className="fs-nano text-secondary">这些会被换掉或拿掉</Text>
              </View>
            )}
            <Text className="fs-nano text-secondary">
              这里只认动作名 —— 身体上的不舒服,请医生说了算,这里不猜
            </Text>
          </View>
        )}
      </View>

      {/* 实时预览:改上面任何一格,这里立刻变 */}
      <View className="card pt-preview">
        <Text className="pt-preview-t">排出来长这样</Text>
        <Text className="fs-small text-secondary">{tuneSummary(p, plan)}</Text>
        <View className="pt-week">
          {week.map((ks, dow) => (
            <View key={dow} className={`pt-week-cell${ks.length ? ' on' : ''}`}>
              <Text className="pt-week-day">{WEEKDAY_ZH[dow]}</Text>
              {ks.length > 0 && <Text className="pt-week-dot">{plan.days.find((d) => d.key === ks[0])?.title ?? '练'}</Text>}
            </View>
          ))}
        </View>
        <View className="pt-day1">
          <Text className="pt-day1-t">第一个训练日 · {plan.days[0]?.title}</Text>
          {plan.days[0]?.items.map((it) => (
            <View key={it.exerciseId} className="pt-day1-row">
              <Text className="pt-day1-name">{it.nameZh}</Text>
              <Text className="pt-day1-scheme">{schemeText(it)}</Text>
            </View>
          ))}
          <Text className="fs-nano text-secondary pt-day1-more" onClick={submit}>
            看整周怎么排 ›
          </Text>
        </View>
      </View>

      <View className="pt-submit-wrap">
        <Button className="btn btn--primary btn--block pt-submit" onClick={submit}>按这个排,去看整周</Button>
      </View>
    </Screen>
  );
}
