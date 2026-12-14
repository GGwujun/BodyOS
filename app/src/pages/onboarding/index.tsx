import { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Button, Input } from '@tarojs/components';
import Taro, { useDidShow } from '@tarojs/taro';
import Screen from '@/components/Screen';
import { userApi } from '@/services';
import { track, trackNow } from '@/services/analytics';
import { toast } from '@/utils/ui';
import { switchTab } from '@/utils/nav';
import './index.scss';

const GOALS = [
  { key: 'fat_loss', title: '减脂', desc: '减少体脂，收紧围度' },
  { key: 'muscle_gain', title: '增肌', desc: '提升力量与肌肉量' },
  { key: 'maintain', title: '维持', desc: '稳定体重与体态' },
  { key: 'endurance', title: '提升体能', desc: '增加每周有氧时长' }
] as const;

type GoalKey = (typeof GOALS)[number]['key'];
const DURATIONS = [4, 8, 12, 16];

function defaultTarget(goal: GoalKey, weightKg: number | null): string {
  if (goal === 'endurance') return '150';
  if (goal === 'maintain') return weightKg != null ? String(Math.round(weightKg)) : '';
  if (goal === 'muscle_gain') return '3';
  return weightKg != null ? String(Math.max(1, Math.round(weightKg * 0.05 * 10) / 10)) : '5';
}

function targetChips(goal: GoalKey, weightKg: number | null): string[] {
  if (goal === 'endurance') return ['120', '150', '210'];
  if (goal === 'muscle_gain') return ['2', '3', '5'];
  if (goal === 'maintain') {
    if (weightKg == null) return [];
    const w = Math.round(weightKg);
    return [String(w), String(w - 2), String(w + 2)];
  }
  return ['3', '5', '8'];
}

/**
 * V1.0 一屏目标与实时速率测算器
 * 合并原 3 步漏斗为 1 屏，实时反馈每周减重/增肌速率与健康节奏提示。
 */
export default function Onboarding() {
  const [goal, setGoal] = useState<GoalKey>('fat_loss');
  const [weeks, setWeeks] = useState(8);
  const [saving, setSaving] = useState(false);
  const [target, setTarget] = useState('5');
  const [profileKg, setProfileKg] = useState<number | null>(null);
  const targetTouched = useRef(false);
  const goalIdRef = useRef<string | null>(null);

  const unit = goal === 'endurance' ? '分钟/周' : 'kg';
  const targetLabel = goal === 'fat_loss'
    ? '计划减少体重'
    : goal === 'muscle_gain'
      ? '计划增加体重'
      : goal === 'maintain'
        ? '希望维持体重'
        : '每周目标运动时长';
  const chips = targetChips(goal, profileKg);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let weightKg: number | null = null;
      try {
        const profile = await userApi.getProfile();
        weightKg = profile.weightKg ?? null;
        if (!cancelled) setProfileKg(weightKg);
      } catch { /* ignore */ }
      try {
        const goals = await userApi.listGoals();
        const active = goals[0];
        if (cancelled) return;
        if (active) {
          goalIdRef.current = active.id;
          setGoal(active.type);
          if (active.durationWeeks) setWeeks(active.durationWeeks);
          setTarget(String(active.targetValue));
          targetTouched.current = true;
        } else if (!targetTouched.current) {
          setTarget(defaultTarget('fat_loss', weightKg));
        }
      } catch { /* ignore */ }
    })();
    return () => { cancelled = true; };
  }, []);

  const pickGoal = (next: GoalKey) => {
    if (next === goal) return;
    setGoal(next);
    setTarget(defaultTarget(next, profileKg));
    targetTouched.current = false;
  };

  const pickTarget = (value: string) => {
    targetTouched.current = true;
    setTarget(value);
  };

  useDidShow(() => { track('onboarding_start', 'activation'); });

  const skipOnboarding = () => {
    try {
      Taro.setStorageSync('bodyos.onboarding.skipped', 1);
    } catch { /* ignore */ }
    track('onboarding_skip', 'activation');
    switchTab('/pages/home/index');
  };

  const paceNote = useMemo(() => {
    const val = Number(target);
    if (!Number.isFinite(val) || val <= 0) return null;
    if (goal === 'fat_loss') {
      const perWeek = val / weeks;
      const dailyDeficit = Math.round((perWeek * 7700) / 7);
      const tone = perWeek > 1 ? 'warn' : 'ok';
      const verdict = perWeek > 1
        ? '节奏偏快，建议拉长周期更易坚持'
        : perWeek < 0.25
          ? '节奏温和，适合长期无压力保持'
          : '健康稳健节奏（建议 0.4~0.8 kg/周）';
      return {
        headline: `平均每周减 ${perWeek.toFixed(2)} kg · 日均缺口约 ${dailyDeficit} kcal`,
        verdict,
        tone
      };
    }
    if (goal === 'muscle_gain') {
      const perWeek = val / weeks;
      const tone = perWeek > 0.5 ? 'warn' : 'ok';
      return {
        headline: `平均每周增 ${perWeek.toFixed(2)} kg`,
        verdict: perWeek > 0.5 ? '增重偏快，易伴随脂肪增加' : '干净增肌节奏，配合力量训练效果更好',
        tone
      };
    }
    if (goal === 'endurance') {
      return {
        headline: `每周 ${Math.round(val)} 分钟 · 约 ${Math.max(1, Math.round(val / 30))} 次 30 分钟有氧`,
        verdict: '持续 8 周以上可明显提升心肺耐力',
        tone: 'ok'
      };
    }
    return {
      headline: `目标维持在 ${val.toFixed(1)} kg 附近（±0.5 kg 属正常波动）`,
      verdict: '摄入与每日总消耗大致持平即可',
      tone: 'ok'
    };
  }, [goal, target, weeks]);

  const submit = async () => {
    if (saving) return;
    const value = Number(target);
    if (!Number.isFinite(value) || value <= 0) {
      toast('请输入有效的目标数值', 'none');
      return;
    }
    setSaving(true);
    try {
      const payload = { type: goal, targetValue: value, unit, durationWeeks: weeks, isActive: true } as const;
      const firstGoal = !goalIdRef.current;
      if (goalIdRef.current) {
        await userApi.updateGoal(goalIdRef.current, payload);
        toast('目标已更新');
      } else {
        await userApi.createGoal(payload);
        trackNow('onboarding_complete', 'activation', { goal, weeks, target: value });
      }
      const fromNav = Taro.getCurrentInstance().router?.params?.from === 'nav';
      if (fromNav && Taro.getCurrentPages().length > 1) {
        Taro.navigateBack();
      } else {
        if (firstGoal) toast('目标已设置，回首页开始记录');
        switchTab('/pages/home/index');
      }
    } catch {
      toast('保存失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen className="onboarding-page">
      <View className="ob-head">
        <View className="ob-head-top">
          <Text className="ob-title">设定你的目标</Text>
          <Text className="ob-skip" onClick={skipOnboarding}>先逛逛，跳过 ›</Text>
        </View>
        <Text className="ob-sub">选好方向、数值与周期，实时测算每周节奏</Text>
      </View>

      {/* 1. 目标方向 2×2 */}
      <View className="ob-goal-grid">
        {GOALS.map((item) => (
          <View
            key={item.key}
            className={`ob-goal-card${goal === item.key ? ' is-on' : ''}`}
            onClick={() => pickGoal(item.key)}
          >
            <Text className="ob-goal-t">{item.title}</Text>
            <Text className="ob-goal-d">{item.desc}</Text>
          </View>
        ))}
      </View>

      {/* 2. 目标数值 + 快捷芯片 */}
      <View className="card ob-card">
        <View className="ob-row-head">
          <Text className="ob-label">{targetLabel}</Text>
          <Text className="ob-unit-tag">{unit}</Text>
        </View>
        <Input
          className="ob-num-input"
          type="digit"
          value={target}
          placeholder="输入目标数值"
          onInput={(e) => {
            targetTouched.current = true;
            setTarget(e.detail.value);
          }}
        />
        {chips.length > 0 && (
          <View className="ob-chips">
            {chips.map((v) => (
              <Text
                key={v}
                className={`ob-chip${target === v ? ' is-on' : ''}`}
                onClick={() => pickTarget(v)}
              >
                {v} {unit}
              </Text>
            ))}
          </View>
        )}

        {/* 3. 计划周期 */}
        <Text className="ob-label ob-mt">计划周期</Text>
        <View className="ob-weeks">
          {DURATIONS.map((w) => (
            <Text
              key={w}
              className={`ob-week${weeks === w ? ' is-on' : ''}`}
              onClick={() => setWeeks(w)}
            >
              {w} 周
            </Text>
          ))}
        </View>
      </View>

      {/* 4. 实时节奏评估卡 */}
      {paceNote && (
        <View className={`ob-pace is-${paceNote.tone}`}>
          <Text className="ob-pace-h">{paceNote.headline}</Text>
          <Text className="ob-pace-v">{paceNote.verdict}</Text>
        </View>
      )}

      <Button className="btn btn--primary btn--block ob-submit" disabled={saving} loading={saving} onClick={submit}>
        保存目标
      </Button>
      <Text className="ob-foot-hint">保存后可在「我的 → 调目标」随时修改</Text>
    </Screen>
  );
}
