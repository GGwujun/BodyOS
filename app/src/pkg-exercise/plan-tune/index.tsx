import { useMemo, useState } from 'react';
import { View, Text, Input, Button } from '@tarojs/components';
import Screen from '@/components/Screen';
import { track } from '@/services/analytics';
import { navigate } from '@/utils/nav';
import { loadTune, saveTune, makeDraft, parseLimitations, tuneSummary, type TuneProfile } from '../engine/propose';
import { setDraft, clearDraft } from '../engine/draft';
import { schemeText } from '../engine/timed';
import { WEEKDAY_ONE, WEEKDAY_ZH } from '../engine/schedule';
import { accessFor, kitEmpty, kitSummary, loadKit, type Kit } from '../engine/kit';
import { GOAL_ZH, LEVEL_ZH, ACCESS_ZH, type EquipAccess, type Goal, type Level } from '../engine/types';
import './index.scss';

const GOALS: Goal[] = ['fatloss', 'muscle', 'endurance'];
const LEVELS: Level[] = ['beginner', 'intermediate'];
const ACCESSES: EquipAccess[] = ['body', 'dumbbell', 'home', 'gym'];
const DAY_OPTIONS = [2, 3, 4, 5, 6];
const TIME_OPTIONS = [30, 45, 60];

function Chip({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <Text className={`pt-chip${active ? ' active' : ''}`} onClick={onClick}>{label}</Text>
  );
}

/**
 * 帮我排 —— 一屏胶囊:五个选择挤进一张卡,底下实时长出这周的样子。
 *
 * 老的六屏问卷拆掉之后的替代品:没有「下一步」,没有进度条,每一行都有默认 ——
 * 进来什么都不改直接按 CTA,也是一条完整的路。
 * 排出来的东西先进拍板屏(整周看一遍再定),这里不落库。
 */
export default function PlanTune() {
  const [p, setP] = useState<TuneProfile>(() => loadTune());
  /** 器材档案 —— 登记过就多一个「按清单」的快捷项,但不替用户做主 */
  const [kit] = useState<Kit>(() => loadKit());
  /** 两个可不答的问题,默认收着 —— 主位留给五个必答 */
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
  const kitAccess = kitEmpty(kit) ? null : accessFor(kit);
  const day1 = plan.days[0];

  return (
    <Screen className="ptune-page">
      <View className="ptune-head">
        <Text className="fs-h1">答一下,帮你排</Text>
        <Text className="fs-small text-secondary">全都有默认,不想选就直接按底下的</Text>
      </View>

      {/* 五排选择合进一张卡 —— 省掉四张卡的壳,也不写每题的说明书 */}
      <View className="card pt-card">
        <View className="pt-row">
          <Text className="pt-row-label">想练成</Text>
          <View className="pt-row-chips">
            {GOALS.map((g) => <Chip key={g} label={GOAL_ZH[g]} active={p.goal === g} onClick={() => patch({ goal: g })} />)}
          </View>
        </View>
        <View className="pt-row">
          <Text className="pt-row-label">经验</Text>
          <View className="pt-row-chips">
            {LEVELS.map((l) => <Chip key={l} label={LEVEL_ZH[l]} active={p.level === l} onClick={() => patch({ level: l })} />)}
          </View>
        </View>
        <View className="pt-row">
          <Text className="pt-row-label">器械</Text>
          <View className="pt-row-chips">
            {kitAccess && (
              <Chip label="按我的清单" active={p.access === kitAccess} onClick={() => patch({ access: kitAccess })} />
            )}
            {ACCESSES.map((a) => <Chip key={a} label={ACCESS_ZH[a]} active={p.access === a} onClick={() => patch({ access: a })} />)}
          </View>
        </View>
        <View className="pt-row">
          <Text className="pt-row-label">每周</Text>
          <View className="pt-row-chips">
            {DAY_OPTIONS.map((d) => <Chip key={d} label={`${d} 天`} active={p.daysPerWeek === d} onClick={() => patch({ daysPerWeek: d })} />)}
          </View>
        </View>
        <View className="pt-row">
          <Text className="pt-row-label">单次</Text>
          <View className="pt-row-chips">
            {TIME_OPTIONS.map((t) => <Chip key={t} label={`${t} 分`} active={p.sessionMin === t} onClick={() => patch({ sessionMin: t })} />)}
          </View>
        </View>
        <Text className="pt-note">
          {kitAccess && p.access === kitAccess ? `按登记清单折算 · ${kitSummary(kit)}` : '器械决定动作池,目标决定组次与休息 · 排完还能改'}
        </Text>
      </View>

      {/* 两个可不答的:两行小链接,不占主位 */}
      <View className="pt-more">
        <View className="pt-more-links">
          <Text className="pt-more-link" onClick={() => setShowDays((v) => !v)}>
            {showDays ? '− 收起排哪几天' : '+ 固定排哪几天'}
          </Text>
          <Text className="pt-more-link" onClick={() => setShowLimits((v) => !v)}>
            {showLimits ? '− 收起避开动作' : '+ 有想避开的动作'}
          </Text>
        </View>
        {showDays && (
          <View className="pt-panel">
            <View className="pt-row-chips">
              {WEEKDAY_ZH.map((w, i) => (
                <Chip key={w} label={WEEKDAY_ONE[i]} active={p.preferredDays.includes(i)} onClick={() => toggleDay(i)} />
              ))}
            </View>
            <Text className="fs-nano text-secondary">选几天排几天,没选满的按常见铺法补;不会把两套塞进同一天</Text>
          </View>
        )}
        {showLimits && (
          <View className="pt-panel">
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
                <Text className="fs-nano text-secondary">会被换掉或拿掉</Text>
              </View>
            )}
            <Text className="fs-nano text-secondary">这里只认动作名 —— 身体上的不舒服,请医生说了算</Text>
          </View>
        )}
      </View>

      {/* 实时预览:改上面任何一格,这里立刻变 */}
      <View className="card pt-preview">
        <View className="pt-preview-head">
          <Text className="pt-preview-t">排出来长这样</Text>
          <Text className="pt-preview-sum">{tuneSummary(p, plan)}</Text>
        </View>
        <View className="pt-week">
          {week.map((ks, dow) => (
            <View key={dow} className={`pt-week-cell${ks.length ? ' on' : ''}`}>
              <Text className="pt-week-day">{WEEKDAY_ONE[dow]}</Text>
              <Text className="pt-week-dot">{ks.length ? plan.days.find((d) => d.key === ks[0])?.title?.slice(0, 2) ?? '练' : ''}</Text>
            </View>
          ))}
        </View>
        {day1 && (
          <View className="pt-day1">
            <Text className="pt-day1-t">{day1.title} · {day1.items.length} 个动作</Text>
            {day1.items.slice(0, 3).map((it) => (
              <View key={it.exerciseId} className="pt-day1-row">
                <Text className="pt-day1-name">{it.nameZh}</Text>
                <Text className="pt-day1-scheme">{schemeText(it)}</Text>
              </View>
            ))}
            {day1.items.length > 3 && (
              <Text className="fs-nano text-secondary">还有 {day1.items.length - 3} 个动作</Text>
            )}
          </View>
        )}
      </View>

      <View className="pt-submit-wrap">
        <Button className="btn btn--primary btn--block pt-submit" onClick={submit}>按这个排,去看整周</Button>
      </View>
    </Screen>
  );
}
