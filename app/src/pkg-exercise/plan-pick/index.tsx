import { useMemo, useState } from 'react';
import { View, Text } from '@tarojs/components';
import Screen from '@/components/Screen';
import { track } from '@/services/analytics';
import { navigate } from '@/utils/nav';
import { TEMPLATES, templateBadges, templateToPlan, type PlanTemplate, type TemplateType } from '../engine/templates';
import { setDraft, clearDraft } from '../engine/draft';
import { accessFor, kitEmpty, loadKit } from '../engine/kit';
import type { EquipAccess } from '../engine/types';
import './index.scss';

/** 筛选器的「全部」档 —— 不筛比筛错友好,进来先看到所有套 */
const ALL = 'all' as const;
type AccessFilter = EquipAccess | typeof ALL;
type DayFilter = number | typeof ALL;
type TypeFilter = TemplateType | typeof ALL;

const ACCESS_FILTERS: { v: AccessFilter; label: string }[] = [
  { v: ALL, label: '全部器械' },
  { v: 'body', label: '徒手' },
  { v: 'dumbbell', label: '哑铃' },
  { v: 'home', label: '居家' },
  { v: 'gym', label: '健身房' }
];
const DAY_FILTERS: { v: DayFilter; label: string }[] = [
  { v: ALL, label: '全部天数' },
  { v: 2, label: '每周 2 练' },
  { v: 3, label: '3 练' },
  { v: 4, label: '4 练' }
];
const TYPE_FILTERS: { v: TypeFilter; label: string }[] = [
  { v: ALL, label: '全部类型' },
  { v: 'strength', label: '力量' },
  { v: 'cardio', label: '有氧' },
  { v: 'mix', label: '力量+有氧' }
];

/**
 * 挑一套计划 —— 「加训练计划」的落地页。
 *
 * 三条来路(挑现成 / 帮我排 / 自己搭)都从这一页出发,但**只把模版列表当主位**:
 * 模版是零问题零等待的那条路,该占屏;另外两条是小入口,不该和它平起平坐 ——
 * 平起平坐就是老「两扇门」的毛病(先逼人做一个自己答不上来的选择)。
 */
export default function PlanPick() {
  // 登记过器材的人,进来就按他的条件筛 —— 他不该在「健身房」的课里翻半天
  const [access, setAccess] = useState<AccessFilter>(() => {
    const kit = loadKit();
    return kitEmpty(kit) ? ALL : accessFor(kit);
  });
  const [days, setDays] = useState<DayFilter>(ALL);
  const [type, setType] = useState<TypeFilter>(ALL);

  const list = useMemo(() => TEMPLATES.filter((t) =>
    (access === ALL || t.access === access)
    && (days === ALL || t.days.length === days)
    && (type === ALL || t.type === type)
  ), [access, days, type]);

  const open = (t: PlanTemplate) => {
    // 进拍板屏的是「这份模版当场转成的计划」—— 拍板屏不认识模版,只认识计划
    setDraft({ plan: templateToPlan(t), source: 'template', tplId: t.id });
    track('training_tpl_open', 'other', { id: t.id });
    navigate('/pkg-exercise/plan-preview/index');
  };
  const goTune = () => {
    track('training_tune_entry', 'other', { from: 'pick' });
    navigate('/pkg-exercise/plan-tune/index');
  };
  const goBuild = () => {
    clearDraft(); // 不清的话,上次「先拿去改」留在槽里的种子会悄悄混进新建
    track('training_build_entry', 'other', { from: 'pick' });
    navigate('/pkg-exercise/plan-build/index');
  };

  const reset = () => { setAccess(ALL); setDays(ALL); setType(ALL); };

  return (
    <Screen className="ppick-page">
      <View className="ppick-head">
        <Text className="fs-h1 ppick-title">挑一套计划</Text>
        <Text className="fs-small text-secondary">
          现成的先翻一遍 —— 都点进去看过的人,最后多半也是从里面改出自己那套
        </Text>
      </View>

      {/* 另外两条路:轻入口。帮排/自建是「看过模版之后还想要更多」的人走的 */}
      <View className="ppick-altrow">
        <View className="ppick-alt" onClick={goTune}>
          <View className="ppick-alt-copy">
            <Text className="ppick-alt-t">答四题,帮我排</Text>
            <Text className="ppick-alt-d">目标、经验、器械、几天</Text>
          </View>
          <Text className="ppick-alt-arrow">›</Text>
        </View>
        <View className="ppick-alt" onClick={goBuild}>
          <View className="ppick-alt-copy">
            <Text className="ppick-alt-t">自己搭一套</Text>
            <Text className="ppick-alt-d">挑动作就行,组次有默认</Text>
          </View>
          <Text className="ppick-alt-arrow">›</Text>
        </View>
      </View>

      <View className="ppick-filters">
        <View className="ppick-chiprow">
          {ACCESS_FILTERS.map((f) => (
            <Text key={f.v} className={`ppick-chip${access === f.v ? ' active' : ''}`} onClick={() => setAccess(f.v)}>{f.label}</Text>
          ))}
        </View>
        <View className="ppick-chiprow">
          {DAY_FILTERS.map((f) => (
            <Text key={f.v} className={`ppick-chip${days === f.v ? ' active' : ''}`} onClick={() => setDays(f.v)}>{f.label}</Text>
          ))}
        </View>
        <View className="ppick-chiprow">
          {TYPE_FILTERS.map((f) => (
            <Text key={f.v} className={`ppick-chip${type === f.v ? ' active' : ''}`} onClick={() => setType(f.v)}>{f.label}</Text>
          ))}
        </View>
      </View>

      {list.length === 0 ? (
        <View className="card ppick-empty">
          <Text className="fs-body">这几项条件下没有现成的</Text>
          <Text className="fs-mini text-secondary">去掉一个筛选再看,或者干脆自己搭一套</Text>
          <View className="ppick-empty-actions">
            <Text className="ppick-empty-btn" onClick={reset}>清除筛选</Text>
            <Text className="ppick-empty-btn primary" onClick={goBuild}>自己搭一套</Text>
          </View>
        </View>
      ) : (
        <View className="ppick-list">
          {list.map((t) => (
            <View key={t.id} className="card ppick-tpl" onClick={() => open(t)}>
              <View className="ppick-tpl-head">
                <Text className="ppick-tpl-name">{t.name}</Text>
                <Text className="ppick-tpl-arrow">›</Text>
              </View>
              <Text className="ppick-tpl-line">{t.oneLine}</Text>
              <View className="ppick-tpl-badges">
                {templateBadges(t).map((b) => <Text key={b} className="ppick-badge">{b}</Text>)}
              </View>
              <Text className="ppick-tpl-suit">适合:{t.suit}</Text>
            </View>
          ))}
        </View>
      )}

      <Text className="fs-nano text-secondary ppick-foot">
        每套都能进拍板屏整周看一遍再定;定了之后换动作、调组次,和普通计划一样。
      </Text>
    </Screen>
  );
}
