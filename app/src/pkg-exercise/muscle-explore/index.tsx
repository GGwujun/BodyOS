import { useEffect, useMemo, useState } from 'react';
import { View, Text, Input, Image, ScrollView } from '@tarojs/components';
import Taro from '@tarojs/taro';
import Screen from '@/components/Screen';
import { track } from '@/services/analytics';
import { mediaUrl } from '@/services/training';
import { param } from '@/utils/url-param';
import { navigate } from '@/utils/nav';
import { matchesQuery, nearMatches } from '../engine/search';
import { demoUrl } from '../engine/ex-media';
import {
  GROUP_ORDER, GROUP_ZH, groupsOf, type MuscleGroup
} from '../engine/muscles';
import {
  EXERCISES, EQUIPMENT_ZH, CATEGORY_ZH, LEVEL_ZH, type ExerciseEntry
} from '../data/exercises';
import BodyMap, { type Tone } from '../muscles/BodyMap';
import './index.scss';

const PAGE_STEP = 60;
const zh = (map: Record<string, string>, key: string): string => map[key] ?? key;

interface GroupExercise {
  ex: ExerciseEntry;
  /** 1 = 主练肌群, 0.5 = 协同肌群 */
  w: number;
}

/**
 * 按肌肉找动作 (v1.5.1 精致重构)
 * - 默认高亮首个肌群并直接出动作列表，告别空态发呆
 * - 彻底移除与肌群重复的「胸/背/肩」部位筛选，仅保留「只看主练 + 器械」精准筛选
 * - 零冗余说明废话，100% 保留正背面精细解剖图与 1,324 动作 GIF
 */
export default function MuscleExplore() {
  const initial = param(Taro.getCurrentInstance().router?.params?.mg);
  const [selected, setSelected] = useState<MuscleGroup>(
    (GROUP_ORDER as string[]).includes(initial) ? (initial as MuscleGroup) : GROUP_ORDER[0]
  );
  const [kw, setKw] = useState('');
  const [eq, setEq] = useState('');
  const [primaryOnly, setPrimaryOnly] = useState(false);
  const [shown, setShown] = useState(PAGE_STEP);

  useEffect(() => { track('training_muscle_explore', 'other'); }, []);

  const byGroup = useMemo(() => {
    const map = Object.fromEntries(GROUP_ORDER.map((g) => [g, [] as GroupExercise[]])) as
      Record<MuscleGroup, GroupExercise[]>;
    for (const ex of EXERCISES) {
      for (const hit of groupsOf(ex.id)) map[hit.group].push({ ex, w: hit.w });
    }
    for (const g of GROUP_ORDER) map[g].sort((a, b) => b.w - a.w || a.ex.nameZh.localeCompare(b.ex.nameZh, 'zh'));
    return map;
  }, []);

  const pick = (g: MuscleGroup) => {
    setSelected(g);
    setKw('');
    setEq('');
    setShown(PAGE_STEP);
    track('training_muscle_explore_pick', 'other', { group: g });
  };

  const searched = useMemo(() => {
    const base = primaryOnly
      ? byGroup[selected].filter((x) => x.w === 1)
      : byGroup[selected];
    const q = kw.trim();
    return q ? base.filter((x) => matchesQuery(x.ex, q)) : base;
  }, [selected, kw, primaryOnly, byGroup]);

  const eqOptions = useMemo(() => {
    const present = new Set(searched.map((x) => x.ex.equipment));
    return Object.keys(EQUIPMENT_ZH).filter((k) => present.has(k));
  }, [searched]);

  const eqOn = eqOptions.includes(eq) ? eq : '';
  const rows = eqOn ? searched.filter((x) => x.ex.equipment === eqOn) : searched;
  const visible = rows.slice(0, shown);

  const fuzzy = !rows.length && kw.trim()
    ? nearMatches(byGroup[selected].map((x) => x.ex), kw, 4)
    : [];

  const tone = GROUP_ORDER.reduce((m, g) => {
    m[g] = selected === g ? 'fresh' : 'none';
    return m;
  }, {} as Record<MuscleGroup, Tone>);

  const setQuery = (v: string) => {
    setKw(v);
    setShown(PAGE_STEP);
  };
  const chooseEq = (v: string) => {
    setEq(v);
    setShown(PAGE_STEP);
  };
  const open = (ex: ExerciseEntry) => {
    track('training_muscle_explore_to_ex', 'other', { exerciseId: ex.id });
    navigate(`/pkg-exercise/library/index?focus=${encodeURIComponent(ex.id)}`);
  };
  const addToPlan = (ex: ExerciseEntry) => {
    track('training_muscle_explore_to_plan', 'other', { exerciseId: ex.id });
    navigate(`/pkg-exercise/library/index?focus=${encodeURIComponent(ex.id)}&plan=1`);
  };

  return (
    <Screen className="me-page">
      {/* 双模式切换 */}
      <View className="me-mode-seg">
        <View
          className="me-mode-item"
          onClick={() => navigate('/pkg-exercise/library/index', { replace: true })}
        >
          <Text className="me-mode-t">全部动作库</Text>
        </View>
        <View className="me-mode-item is-on">
          <Text className="me-mode-t">按肌肉找动作</Text>
        </View>
      </View>

      {/* 正背面精细解剖图 + 横滑肌群胶囊 */}
      <View className="card me-map">
        <View className="me-map-row">
          <BodyMap tone={tone} side="front" active={selected} onPick={pick} />
          <BodyMap tone={tone} side="back" active={selected} onPick={pick} />
        </View>
        <ScrollView scrollX className="me-scroll" enhanced showScrollbar={false}>
          <View className="me-chip-row">
            {GROUP_ORDER.map((g) => (
              <View
                key={g}
                className={`me-chip${selected === g ? ' is-on' : ''}`}
                onClick={() => pick(g)}
              >
                <Text className="me-chip-name">{GROUP_ZH[g]}</Text>
                <Text className="me-chip-count">{byGroup[g].length}</Text>
              </View>
            ))}
          </View>
        </ScrollView>
      </View>

      {/* 选中肌群结果头 + 「只看主练」轻量开关 */}
      <View className="me-head">
        <View className="me-head-l">
          <Text className="me-head-title">{GROUP_ZH[selected]}部动作</Text>
          <Text className="me-head-count">{rows.length} 个</Text>
        </View>
        <Text
          className={`me-primary-toggle${primaryOnly ? ' is-on' : ''}`}
          onClick={() => {
            setPrimaryOnly((v) => !v);
            setShown(PAGE_STEP);
          }}
        >
          {primaryOnly ? '只看主练 ✓' : '只看主练'}
        </Text>
      </View>

      {/* 搜索 + 仅器械筛选（不再重复出现胸/背/肩部位筛选） */}
      <View className="me-search">
        <Input
          className="me-search-input"
          value={kw}
          placeholder={`在${GROUP_ZH[selected]}部动作中搜索`}
          placeholderClass="me-search-ph"
          confirmType="search"
          onInput={(e) => setQuery(e.detail.value)}
        />
        {kw && <Text className="me-search-clear" onClick={() => setQuery('')}>✕</Text>}
      </View>

      {eqOptions.length > 1 && (
        <ScrollView scrollX className="me-scroll me-scroll--filters" enhanced showScrollbar={false}>
          <View className="me-filter-row">
            <Text
              className={`me-filter-chip${!eqOn ? ' is-on' : ''}`}
              onClick={() => chooseEq('')}
            >
              全部器械
            </Text>
            {eqOptions.map((k) => (
              <Text
                key={k}
                className={`me-filter-chip${eqOn === k ? ' is-on' : ''}`}
                onClick={() => chooseEq(k)}
              >
                {zh(EQUIPMENT_ZH, k)}
              </Text>
            ))}
          </View>
        </ScrollView>
      )}

      {/* 动作列表 */}
      <View className="card me-list">
        {visible.map(({ ex, w }) => {
          const url = demoUrl(ex.id);
          return (
            <View className="me-row" key={ex.id} onClick={() => open(ex)}>
              {url ? (
                <Image
                  className="me-row-thumb"
                  src={mediaUrl(url)}
                  mode="aspectFit"
                  lazyLoad
                />
              ) : (
                <View className="me-row-thumb me-row-thumb--none">
                  <Text className="me-row-thumb-t">＋</Text>
                </View>
              )}
              <View className="me-row-body">
                <View className="me-row-main">
                  <Text className="me-row-name">{ex.nameZh}</Text>
                  <Text className={`me-tag${w === 1 ? ' is-primary' : ''}`}>
                    {w === 1 ? '主练' : '协同'}
                  </Text>
                  {ex.level && <Text className="me-tag">{LEVEL_ZH[ex.level]}</Text>}
                </View>
                <Text className="me-row-sub">
                  {zh(EQUIPMENT_ZH, ex.equipment)}
                  {ex.category ? ` · ${zh(CATEGORY_ZH, ex.category)}` : ''}
                </Text>
              </View>
              <Text
                className="me-plan"
                onClick={(ev) => { ev.stopPropagation(); addToPlan(ex); }}
              >
                ＋ 计划
              </Text>
            </View>
          );
        })}

        {!rows.length && (
          <View className="me-none">
            <Text className="me-none-title">暂无匹配动作</Text>
            <Text className="me-none-sub">换个关键词或切换全部器械</Text>
            {fuzzy.length > 0 && (
              <View className="me-fuzzy">
                {fuzzy.map((ex) => (
                  <Text key={ex.id} className="me-fuzzy-chip" onClick={() => open(ex)}>
                    {ex.nameZh}
                  </Text>
                ))}
              </View>
            )}
          </View>
        )}

        {rows.length > shown && (
          <Text className="me-more" onClick={() => setShown((n) => n + PAGE_STEP)}>
            展开更多（剩余 {rows.length - shown} 个）›
          </Text>
        )}
      </View>
    </Screen>
  );
}
