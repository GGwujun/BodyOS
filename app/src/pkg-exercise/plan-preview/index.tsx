import { useState } from 'react';
import { View, Text, Button } from '@tarojs/components';
import Taro from '@tarojs/taro';
import Screen from '@/components/Screen';
import { toast } from '@/utils/ui';
import { navigate } from '@/utils/nav';
import { track } from '@/services/analytics';
import { getDraft, setDraft, clearDraft, type PlanDraft } from '../engine/draft';
import { loadTune, makeDraft } from '../engine/propose';
import { loadPlan, savePlan } from '../engine/store';
import { savePrev } from '../engine/planprev';
import { TEMPLATES } from '../engine/templates';
import { schemeText } from '../engine/timed';
import { WEEKDAY_ZH } from '../engine/schedule';
import { GOAL_ZH, LEVEL_ZH, ACCESS_ZH } from '../engine/types';
import './index.scss';

/**
 * 拍板屏 —— 三条来路(挑模版 / 帮我排 / 自己搭)在落库之前共用的最后一站。
 *
 * 老流程「生成即落库」的问题是:用户第一次真正看清这套计划,是在它已经替换掉
 * 旧计划**之后**。这里反过来:整周怎么排、每个训练日练什么、组次多少,全都摆开,
 * 「就用这套」按下去才动真格 —— 而且动真格之前先把旧计划留底(30 天内可撤回)。
 */
export default function PlanPreview() {
  const [draft, setLocal] = useState<PlanDraft | null>(() => getDraft());
  /** 展开的训练日 —— 默认展开第一个,其余收着:先看形状,想细看再点 */
  const [openKey, setOpenKey] = useState<string | null>(() => getDraft()?.plan.days[0]?.key ?? null);
  /** 一次全摊开 —— 急着核对整套的人不该逐个点 */
  const [openAll, setOpenAll] = useState(false);

  /** 换一版:胶囊屏的四个回答还在本机,拿它们排下一版 */
  const reroll = () => {
    if (!draft || draft.source !== 'tune') return;
    const nextVariant = (draft.variant ?? 0) + 1;
    const next = makeDraft(loadTune(), nextVariant);
    setDraft({ plan: next, source: 'tune', variant: nextVariant });
    setLocal({ plan: next, source: 'tune', variant: nextVariant });
    setOpenKey(next.days[0]?.key ?? null);
    track('training_tune_reroll', 'other', { variant: nextVariant });
  };

  /** 模版的「先拿去改」:草稿原样带到搭建器当种子(source 仍是 template,搭建器认它) */
  const goBuild = () => {
    if (!draft) return;
    track('training_build_seed', 'other', { id: draft.tplId ?? '' });
    navigate('/pkg-exercise/plan-build/index');
  };

  /** 落库:留底旧计划 → 存新计划 → 清草稿 → 落在计划页的「今天」 */
  const confirm = () => {
    if (!draft) return;
    const old = loadPlan();
    if (old) savePrev(old); // 换计划可撤回的兜底:没留底,「换错了」就只能是既成事实
    savePlan(draft.plan);
    clearDraft();
    track('training_plan_import', 'other', { source: draft.source, id: draft.tplId ?? '' });
    toast('已换成这套计划');
    navigate('/pkg-exercise/plan-view/index', { replace: true });
  };

  /* 直接刷新/从别处闯进来:草稿槽是内存里的,页面重开就没了 —— 老实指回挑一套 */
  if (!draft) {
    return (
      <Screen className="pprev-page">
        <View className="card pprev-missing">
          <Text className="fs-body">这份方案已经不在了</Text>
          <Text className="fs-mini text-secondary">暂存的方案在页面重开后就会清空</Text>
          <Button className="btn btn--primary pprev-missing-btn" onClick={() => navigate('/pkg-exercise/plan-pick/index', { replace: true })}>去挑一套</Button>
        </View>
      </Screen>
    );
  }

  const { plan, source } = draft;
  const tpl = source === 'template' ? TEMPLATES.find((t) => t.id === draft.tplId) : undefined;
  const week = plan.schedule?.mode === 'week' ? plan.schedule.week : [];
  const totalItems = plan.days.reduce((a, d) => a + d.items.length, 0);

  return (
    <Screen className="pprev-page">
      <View className="pprev-head">
        <Text className="fs-h1">{tpl ? tpl.name : source === 'tune' ? '帮你排的这一版' : '你搭的这套'}</Text>
        <Text className="fs-small text-secondary">
          {tpl ? tpl.oneLine : source === 'tune' ? '整周先看一遍,顺手再按下去' : '整周看一遍,没问题就定下来'}
        </Text>
        <View className="pprev-caps">
          <Text className="pprev-cap">{GOAL_ZH[plan.goal]}</Text>
          <Text className="pprev-cap">{LEVEL_ZH[plan.level]}</Text>
          <Text className="pprev-cap">{ACCESS_ZH[plan.access]}</Text>
          <Text className="pprev-cap">每周 {plan.days.length} 练</Text>
          <Text className="pprev-cap">{totalItems} 个动作</Text>
          <Text className="pprev-cap">单次约 {plan.sessionMin} 分钟</Text>
        </View>
      </View>

      {/* 一周的形状:哪天练哪个训练日,一眼扫完 */}
      <View className="card pprev-week">
        {week.length === 7 && (
          <View className="pprev-week-strip">
            {week.map((ks, dow) => (
              <View key={dow} className={`pprev-week-cell${ks.length ? ' on' : ''}`}>
                <Text className="pprev-week-day">{WEEKDAY_ZH[dow]}</Text>
                {ks.length > 0 && (
                  <Text className="pprev-week-what">{plan.days.find((d) => d.key === ks[0])?.title}</Text>
                )}
              </View>
            ))}
          </View>
        )}
        <Text className="fs-nano text-secondary pprev-week-note">
          日子只是建议 —— 哪天练都行,按顺序轮着来也可以(计划页随时能改)
        </Text>
      </View>

      {/* 每个训练日一张卡:默认只开第一个,点开看动作和组次 */}
      <View className="pprev-days-head">
        <Text className="fs-mini text-secondary">共 {totalItems} 个动作</Text>
        <Text className="pprev-expand" onClick={() => setOpenAll((v) => !v)}>{openAll ? '全部收起' : '全部展开'}</Text>
      </View>
      <View className="pprev-days">
        {plan.days.map((d) => {
          const open = openAll || openKey === d.key;
          return (
            <View key={d.key} className="card pprev-day" onClick={() => { setOpenAll(false); setOpenKey(open ? null : d.key); }}>
              <View className="pprev-day-head">
                <View className="pprev-day-copy">
                  <Text className="pprev-day-title">{d.title}</Text>
                  <Text className="pprev-day-sub">{d.focus} · 约 {d.estMin} 分钟 · {d.items.length} 个动作</Text>
                </View>
                <Text className="pprev-day-arrow">{open ? '−' : '+'}</Text>
              </View>
              {open && (
                <View className="pprev-items">
                  {d.items.map((it) => (
                    <View key={it.exerciseId + it.patternId} className="pprev-item">
                      <Text className="pprev-item-name">{it.nameZh}</Text>
                      <Text className="pprev-item-scheme">
                        {schemeText(it)}{it.weightKg != null ? ` · ${it.weightKg}kg 起` : ''}
                      </Text>
                    </View>
                  ))}
                </View>
              )}
            </View>
          );
        })}
      </View>

      <Text className="fs-nano text-secondary pprev-note">{plan.lastNote}</Text>

      {/* 按 source 出按钮:每条来路都留一条「不选这套」的活路 */}
      <View className="pprev-actions">
        <Button className="btn btn--primary btn--block pprev-confirm" onClick={confirm}>就用这套</Button>
        {source === 'tune' && (
          <View className="pprev-altrow">
            <Text className="pprev-alt" onClick={reroll}>换个排法</Text>
            <Text className="pprev-alt-sep">·</Text>
            <Text className="pprev-alt" onClick={() => navigate('/pkg-exercise/plan-tune/index', { replace: true })}>改改回答</Text>
          </View>
        )}
        {source === 'template' && (
          <View className="pprev-altrow">
            <Text className="pprev-alt" onClick={goBuild}>先拿去改,再定</Text>
            <Text className="pprev-alt-sep">·</Text>
            <Text className="pprev-alt" onClick={() => navigate('/pkg-exercise/plan-pick/index', { replace: true })}>换一套看</Text>
          </View>
        )}
        {source === 'build' && (
          <View className="pprev-altrow">
            <Text className="pprev-alt" onClick={() => Taro.navigateBack()}>回去再改</Text>
          </View>
        )}
      </View>
    </Screen>
  );
}
