import { useEffect, useRef, useState } from 'react';
import { View, Text, Button, Input } from '@tarojs/components';
import Taro, { useDidShow } from '@tarojs/taro';
import { Passed, Circle } from '@taroify/icons';
import Screen from '@/components/Screen';
import { userApi } from '@/services';
import { track, trackNow } from '@/services/analytics';
import { toast } from '@/utils/ui';
import { switchTab } from '@/utils/nav';
import './index.scss';

const GOALS = [
  { key: 'fat_loss', title: '减脂', desc: '减少体脂，塑造线条' },
  { key: 'muscle_gain', title: '增肌', desc: '增加肌肉，提升力量' },
  { key: 'maintain', title: '维持', desc: '保持健康，维持现状' },
  { key: 'endurance', title: '提升体能', desc: '增强体能，综合提升' }
] as const;
type GoalKey = (typeof GOALS)[number]['key'];
const DURATIONS = [4, 8, 12, 16];

/** 目标数值按目标的量纲给一个像样的起点 —— 减脂先按体重 5% 估,不知道体重就从 5kg 起 */
function defaultTarget(goal: GoalKey, weightKg: number | null): string {
  if (goal === 'endurance') return '150';
  if (goal === 'maintain') return weightKg != null ? String(Math.round(weightKg)) : '';
  if (goal === 'muscle_gain') return '3';
  return weightKg != null ? String(Math.max(1, Math.round(weightKg * 0.05 * 10) / 10)) : '5';
}

/** 输入框下面的常选项。打字是这个漏斗最容易掉人的一步,能点就别让人敲 */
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

export default function Onboarding() {
  const [goal, setGoal] = useState<GoalKey>('fat_loss');
  const [weeks, setWeeks] = useState(8);
  const [saving, setSaving] = useState(false);
  const [step, setStep] = useState(1);
  /** 先按减脂给个 5kg 的起点:全新用户进来第 2 步不是空框,愿意改再改 */
  const [target, setTarget] = useState('5');
  const [profileKg, setProfileKg] = useState<number | null>(null);
  /** 用户自己改过目标值后,资料回填就不再覆盖它 */
  const targetTouched = useRef(false);
  /** 已有当前目标时回显并记住 id,保存改为更新而非新建 */
  const goalIdRef = useRef<string | null>(null);
  const unit = goal === 'endurance' ? '分钟/周' : 'kg';
  const targetLabel = goal === 'fat_loss' ? '计划减少的体重' : goal === 'muscle_gain' ? '计划增加的体重' : goal === 'maintain' ? '希望维持的体重' : '每周目标运动时长';
  const chips = targetChips(goal, profileKg);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // 资料里的体重能让减脂/维持的目标值给出一个更贴身的起点;查不到就用通用值
      let weightKg: number | null = null;
      try {
        const profile = await userApi.getProfile();
        weightKg = profile.weightKg ?? null;
        if (!cancelled) setProfileKg(weightKg);
      } catch { /* 资料查不到不影响设目标 */ }
      try {
        const goals = await userApi.listGoals(); // 接口只返回进行中的目标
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
      } catch { /* 回显失败不阻塞全新流程 */ }
    })();
    return () => { cancelled = true; };
  }, []);

  /** 换目标时目标值的量纲也变了(公斤/分钟、减/增/维持),必须一起换掉 */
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
  /**
   * 步骤切换记一条(前进/后退都记,to=到达的步)。
   * start/complete 之间 70% 的流失需要知道死在第几步 ——
   * step2 是填目标数值(要打字,最可能放弃),step1 是选择题。
   */
  const goStep = (next: number) => {
    track('onboarding_step', 'activation', { to: next });
    setStep(next);
  };
  const submit = async () => {
    if (saving) return;
    const value = Number(target);
    if (!Number.isFinite(value) || value <= 0) { toast('请输入有效的目标数值', 'none'); return; }
    setSaving(true);
    try {
      const payload = { type: goal, targetValue: value, unit, durationWeeks: weeks, isActive: true } as const;
      const firstGoal = !goalIdRef.current;
      if (goalIdRef.current) {
        await userApi.updateGoal(goalIdRef.current, payload); // 修改已有目标,保留起始日期
        toast('目标已更新');
      } else {
        await userApi.createGoal(payload);
        trackNow('onboarding_complete', 'activation', { goal, weeks, target: value });
      }
      // 从二级页(我的/方案/体重)进入时返回来源页;其余一律回首页
      const fromNav = Taro.getCurrentInstance().router?.params?.from === 'nav';
      if (fromNav && Taro.getCurrentPages().length > 1) {
        Taro.navigateBack();
      } else {
        /**
         * 不再把人塞进资料编辑面板:刚设完目标就被要求填身高体重,是漏斗尽头
         * 又加一道门(而且他关掉面板后落在「我的」,不是首页)。缺什么首页第一张卡
         * 会直接说,并给一个「补资料」的按钮。
         */
        if (firstGoal) toast('目标已设置，回首页开始记录');
        switchTab('/pages/home/index');
      }
    } catch { toast('保存失败', 'error'); } finally { setSaving(false); }
  };
  return <Screen className="onboarding-page">
    <View className="step-row"><Text>{step} / 3</Text><View className="step-track"><View className="step-bar" style={{width:`${step / 3 * 100}%`}} /></View></View>
    {step === 1 && <>
    <View className="onboarding-head"><Text>你的目标是什么？</Text><Text>我们将为你定制专属计划</Text></View>
    <View className="goal-list">{GOALS.map(item => <View key={item.key} className={`goal-option ${goal===item.key?'active':''}`} onClick={() => pickGoal(item.key)}><View className="goal-copy"><Text>{item.title}</Text><Text>{item.desc}</Text></View>{goal===item.key?<Passed/>:<Circle/>}</View>)}</View>
    <Text className="duration-title">预计达成时间</Text>
    <View className="duration-row">{DURATIONS.map(value => <Text key={value} className={weeks===value?'active':''} onClick={() => setWeeks(value)}>{value}周</Text>)}</View>
    </>}
    {step === 2 && <>
      <View className="onboarding-head"><Text>设定具体目标</Text><Text>{targetLabel}（{unit}）</Text><Input className="head-input" type="digit" value={target} placeholder="输入你的目标数值" onInput={e=>{targetTouched.current=true;setTarget(e.detail.value);}} /></View>
      {chips.length > 0 && <View className="target-chips">{chips.map(value => <Text key={value} className={`target-chip${target===value?' active':''}`} onClick={()=>pickTarget(value)}>{value}</Text>)}</View>}
    </>}
    {step === 3 && <>
      <View className="onboarding-head"><Text>确认你的计划</Text><Text>看一眼没问题，就把它定下来</Text></View>
      <View className="confirm-card">
        <View className="confirm-row"><Text>目标</Text><Text className="confirm-val">{GOALS.find(item=>item.key===goal)?.title}</Text></View>
        <View className="confirm-row"><Text>周期</Text><Text className="confirm-val">{weeks} 周</Text></View>
        <View className="confirm-row"><Text>{targetLabel}</Text><Text className="confirm-val">{target} {unit}</Text></View>
      </View>
      <Text className="confirm-hint">确认后可在「我的 → 我的目标」随时调整</Text>
    </>}
    {step > 1 && <Button className="btn btn--secondary btn--block" onClick={()=>goStep(step-1)}>上一步</Button>}
    <Button className="next-btn" disabled={saving} loading={saving} onClick={()=>{if(step===3){submit();return;}if(step===2 && (!Number.isFinite(Number(target)) || Number(target)<=0)){toast('请输入有效的目标数值','none');return;}goStep(step+1);}}>{step===3?'确认并保存':'下一步'}</Button>
  </Screen>;
}
