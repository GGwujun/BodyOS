import { useEffect, useMemo, useState } from 'react';
import { View, Text, Input, Button, Picker, Textarea, ScrollView } from '@tarojs/components';
import Taro, { useDidShow, useShareAppMessage, useShareTimeline } from '@tarojs/taro';
import { UserOutlined } from '@taroify/icons';
import { useAsync } from '@/hooks/useAsync';
import { useTabBarMask } from '@/hooks/useTabBarMask';
import Screen from '@/components/Screen';
import { RoutePath, TAB_PAGES } from '@/constants/routes';
import { userApi } from '@/services';
import { track } from '@/services/analytics';
import type { Goal, Profile } from '@/services/types';
import { ASSESSMENTS } from '@/data/assessments';
import { toast } from '@/utils/ui';
import { todayStr } from '@/utils/date';
import { navigate, switchTab } from '@/utils/nav';
import { consumeBodyEditRequest } from '@/utils/profile-edit';
import { getNavMetrics } from '@/utils/status-bar';
import './index.scss';

const NAV = getNavMetrics();

const GENDERS = [
  { key: 'other', label: '未提供 / 其他' },
  { key: 'male', label: '男' },
  { key: 'female', label: '女' }
] as const;

const ACTIVITY = [
  { key: 'sedentary', label: '久坐', factor: 1.2 },
  { key: 'light', label: '轻度活动', factor: 1.375 },
  { key: 'moderate', label: '中度活动', factor: 1.55 },
  { key: 'active', label: '高度活动', factor: 1.725 },
  { key: 'very_active', label: '非常活跃', factor: 1.9 }
];

const WATER_OPTIONS = [1500, 1800, 2000, 2200, 2500, 3000];
const STEP_OPTIONS = [4000, 6000, 8000, 10000, 12000, 15000];

const GOAL_LABEL: Record<string, string> = {
  fat_loss: '减脂',
  muscle_gain: '增肌',
  maintain: '维持',
  endurance: '耐力'
};

const TOOLS_GRID: { name: string; sub: string; url: string }[] = [
  { name: '配料识别', sub: '拍配料表', url: '/pages/ingredient/index' },
  { name: '推荐食谱', sub: '按餐搭配', url: '/pages/recipes/index' },
  { name: '食物估重', sub: '热量对比', url: '/pages/food-tools/index' },
  { name: '营养排行', sub: '高蛋白榜', url: '/pages/food-rank/index' },
  { name: '身体指标', sub: 'BMI/代谢', url: '/pages/tools/index' },
  { name: '健康测评', sub: `${ASSESSMENTS.length}套测评`, url: '/pages/assessment/index' },
  { name: '每日一答', sub: '营养常识', url: '/pages/qa/index' },
  { name: '三餐方案', sub: '热量分配', url: '/pages/plan/index' }
];

/**
 * 我的主 Tab (V1.0 v2 全功能分区目录)
 * 100% 保留现网全部 20 项个人中心能力（零功能删减）：
 * 昵称修改 / 压边三读数 / 身体资料(含实时BMR/TDEE回显) / 目标与三定额(饮食/饮水/步数) /
 * 周报+打卡海报双强卡 / 4×2 全 8 项工具宫格 / 运动装备与动作库 / 数据同步备份导出与客服支持。
 */
export default function ProfilePage() {
  const go = (p: RoutePath) => (TAB_PAGES.includes(p) ? switchTab(`/${p}`) : navigate(`/${p}`));

  useShareAppMessage(() => ({ title: '轻身记 · 记录饮食、运动与身体变化', path: '/pages/home/index' }));
  useShareTimeline(() => ({ title: '轻身记 · 记录饮食、运动与身体变化' }));

  const { data: profile, refresh: refreshProfile } = useAsync<Profile>(() => userApi.getProfile(), []);
  const { data: goals, refresh: refreshGoals } = useAsync<Goal[]>(() => userApi.listGoals(), []);
  const { data: me, refresh: refreshMe } = useAsync(() => userApi.getMe(), []);

  const [editRequested, setEditRequested] = useState(false);

  useDidShow(() => {
    track('profile_view', 'other');
    void refreshProfile();
    void refreshGoals();
    void refreshMe();
    if (consumeBodyEditRequest()) setEditRequested(true);
  });

  const [editing, setEditing] = useState(false);
  const [height, setHeight] = useState('');
  const [weight, setWeight] = useState('');
  const [actIdx, setActIdx] = useState(2);
  const [birth, setBirth] = useState('');
  const [genderIdx, setGenderIdx] = useState(0);
  const [savingBody, setSavingBody] = useState(false);
  const [bodyError, setBodyError] = useState('');

  const [dietEditing, setDietEditing] = useState(false);
  const [diet, setDiet] = useState('');
  const [savingDiet, setSavingDiet] = useState(false);
  const [dietError, setDietError] = useState('');

  const [nickEditing, setNickEditing] = useState(false);
  const [nick, setNick] = useState('');
  const [savingNick, setSavingNick] = useState(false);
  const [nickError, setNickError] = useState('');

  useTabBarMask(editing || dietEditing || nickEditing);

  const openNick = () => {
    const current = me?.nickname || '';
    setNick(current && current !== '微信用户' && current !== '用户' ? current : '');
    setNickError('');
    setNickEditing(true);
  };

  const saveNick = async () => {
    if (savingNick) return;
    const value = nick.trim();
    if (!value) {
      setNickError('请输入昵称，或点键盘上方一键填入微信昵称');
      return;
    }
    setSavingNick(true);
    setNickError('');
    try {
      await userApi.updateMe({ nickname: value });
      await refreshMe();
      setNickEditing(false);
      toast('昵称已保存');
    } catch (e) {
      setNickError((e as { message?: string })?.message || '保存失败，请重试');
    } finally {
      setSavingNick(false);
    }
  };

  const openDiet = () => {
    if (!profile) { toast('资料尚未加载，请稍后重试', 'error'); return; }
    setDiet(profile.dietPreference || '');
    setDietError('');
    setDietEditing(true);
  };

  const saveDiet = async () => {
    if (savingDiet) return;
    setSavingDiet(true);
    setDietError('');
    try {
      await userApi.updateProfile({ dietPreference: diet.trim() });
      await refreshProfile();
      setDietEditing(false);
      toast('饮食偏好已保存');
    } catch (e) {
      setDietError((e as { message?: string })?.message || '保存失败，请重试');
    } finally {
      setSavingDiet(false);
    }
  };

  const updateWaterGoal = async (nextMl: number) => {
    try {
      await userApi.updateProfile({ waterGoalMl: nextMl });
      track('profile_quota_change', 'other', { kind: 'water', value: nextMl });
      await refreshProfile();
      toast(`饮水目标已设为 ${nextMl} ml`);
    } catch {
      toast('保存失败，请重试', 'error');
    }
  };

  const updateStepGoal = async (nextSteps: number) => {
    try {
      await userApi.updateProfile({ stepGoal: nextSteps });
      track('profile_quota_change', 'other', { kind: 'step', value: nextSteps });
      await refreshProfile();
      toast(`步数目标已设为 ${nextSteps.toLocaleString('en-US')} 步`);
    } catch {
      toast('保存失败，请重试', 'error');
    }
  };

  const goal = goals?.[0];

  const openEdit = () => {
    if (!profile) { toast('资料尚未加载，请稍后重试', 'error'); return; }
    setHeight(profile.heightCm ? String(profile.heightCm) : '');
    setWeight(profile.weightKg ? String(profile.weightKg) : '');
    setBirth(profile.birthDate?.slice(0, 10) || '');
    setGenderIdx(Math.max(0, GENDERS.findIndex((g) => g.key === profile.gender)));
    setBodyError('');
    const i = ACTIVITY.findIndex((a) => a.key === profile.activityLevel);
    setActIdx(i >= 0 ? i : 2);
    setEditing(true);
  };

  useEffect(() => {
    if (editRequested && profile) {
      setEditRequested(false);
      openEdit();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editRequested, profile]);

  const save = async () => {
    if (savingBody) return;
    if ([height, weight].some((v) => v.trim() && (!Number.isFinite(Number(v)) || Number(v) <= 0))) {
      setBodyError('身高和体重必须为大于 0 的数字');
      return;
    }
    if (birth && birth > todayStr()) {
      setBodyError('出生日期不能晚于今天');
      return;
    }
    const weightValue = weight.trim() ? Number(weight) : null;
    if (weightValue != null && (weightValue < 30 || weightValue > 150)) {
      const { confirm } = await Taro.showModal({
        title: '确认体重',
        content: `这次填的是 ${weightValue} kg。如果是按「斤」称的，请先除以 2；数字没错再保存。`,
        confirmText: '没错，保存',
        cancelText: '改一下'
      });
      if (!confirm) return;
    }
    setSavingBody(true);
    setBodyError('');
    try {
      await userApi.updateProfile({
        heightCm: height.trim() ? Number(height) : null,
        weightKg: weight.trim() ? Number(weight) : null,
        birthDate: birth ? `${birth}T00:00:00.000Z` : null,
        gender: GENDERS[genderIdx].key,
        activityLevel: ACTIVITY[actIdx].key as Profile['activityLevel']
      });
      toast('已保存');
      setEditing(false);
      await refreshProfile();
    } catch (e) {
      setBodyError((e as { message?: string })?.message || '保存失败，请重试');
    } finally {
      setSavingBody(false);
    }
  };

  // 弹层内实时代谢 BMR / TDEE 回显
  const liveMetabolism = useMemo(() => {
    const h = Number(height);
    const w = Number(weight);
    if (!Number.isFinite(h) || h < 100 || !Number.isFinite(w) || w < 25) return null;
    const birthYear = birth ? Number(birth.slice(0, 4)) : 1995;
    const age = Math.max(12, Math.min(90, new Date().getFullYear() - (Number.isFinite(birthYear) ? birthYear : 1995)));
    const gKey = GENDERS[genderIdx].key;
    const offset = gKey === 'male' ? 5 : gKey === 'female' ? -161 : -78;
    const bmr = Math.round(10 * w + 6.25 * h - 5 * age + offset);
    const tdee = Math.round(bmr * (ACTIVITY[actIdx]?.factor ?? 1.55));
    return { bmr, tdee };
  }, [height, weight, birth, genderIdx, actIdx]);

  const bmiInfo = useMemo(() => {
    if (!profile?.heightCm || !profile?.weightKg) return null;
    const m = profile.heightCm / 100;
    const v = profile.weightKg / (m * m);
    const tag = v < 18.5 ? '偏瘦' : v < 24 ? '标准' : v < 28 ? '偏胖' : '肥胖';
    return { val: v.toFixed(1), tag };
  }, [profile?.heightCm, profile?.weightKg]);

  const showAbout = () =>
    Taro.showModal({
      title: '关于轻身记',
      content: '轻身记 v1.0.0\n\n记录饮食、运动与身体数据，看清每一天的变化。\n\n数据安全：所有数据仅用于你的身体管理和分析，不会提供给第三方。',
      showCancel: false
    });

  const waterGoal = profile?.waterGoalMl ?? 2000;
  const stepGoal = profile?.stepGoal ?? 8000;

  return (
    <Screen className="profile-page">
      {/* 深绿胶囊安全顶栏:仅第一行避让微信胶囊，用户信息与「身体资料 ›」满宽排布在下方 */}
      <View className="pf-hero" style={{ paddingTop: `${NAV.menuTop}px` }}>
        <View
          className="pf-nav"
          style={{
            height: `${NAV.menuHeight}px`,
            paddingRight: `${NAV.rightInset}px`
          }}
        >
          <Text className="pf-brand">我的</Text>
        </View>
        <View className="pf-user-row">
          <View className="pf-avatar" onClick={openNick}>
            <UserOutlined />
          </View>
          <View className="pf-user-copy" onClick={openNick}>
            <View className="pf-name-line">
              <Text className="pf-user-name">{me?.nickname || '轻身记用户'}</Text>
              <Text className="pf-edit-mark">✎</Text>
            </View>
            <Text className="pf-user-sub">
              {goal
                ? `${GOAL_LABEL[goal.type] ?? goal.type}${goal.durationWeeks ? ` · ${goal.durationWeeks} 周计划` : ''}`
                : '记录饮食、运动与身体变化'}
            </Text>
          </View>
          <Text className="pf-body-pill" onClick={openEdit}>身体资料 ›</Text>
        </View>
      </View>

      <View className="pf-body">
        {/* 压边三格身体基础白卡 */}
        <View className="card pf-stat-card" onClick={openEdit}>
          <View className="pf-stat-cell">
            <Text className="pf-stat-k">身高</Text>
            <Text className="pf-stat-v">
              {profile?.heightCm != null ? `${Math.round(profile.heightCm)}` : '—'}
              <Text className="pf-stat-u"> cm</Text>
            </Text>
          </View>
          <View className="pf-stat-div" />
          <View className="pf-stat-cell">
            <Text className="pf-stat-k">体重</Text>
            <Text className="pf-stat-v">
              {profile?.weightKg != null ? `${profile.weightKg.toFixed(1)}` : '—'}
              <Text className="pf-stat-u"> kg</Text>
            </Text>
          </View>
          <View className="pf-stat-div" />
          <View className="pf-stat-cell">
            <Text className="pf-stat-k">{bmiInfo ? `BMI (${bmiInfo.tag})` : '目标周期'}</Text>
            <Text className="pf-stat-v">
              {bmiInfo
                ? bmiInfo.val
                : goal?.durationWeeks != null
                  ? `${goal.durationWeeks} 周`
                  : '未设置'}
            </Text>
          </View>
        </View>

        {/* 卡片 1:目标与日常定额（饮食偏好 / 饮水目标 / 步数目标） */}
        <View className="card pf-card">
          <View className="pf-card-head">
            <Text className="pf-card-title">目标与日常定额</Text>
            <View className="pf-card-links">
              <Text className="pf-head-link" onClick={() => navigate('/pages/plan/index')}>三餐方案 ›</Text>
              <Text className="pf-head-link" onClick={() => navigate('/pages/onboarding/index?from=nav')}>调目标 ›</Text>
            </View>
          </View>
          <View className="pf-quota-grid">
            <View className="pf-quota-cell" onClick={openDiet}>
              <Text className="pf-quota-k">饮食偏好</Text>
              <Text className="pf-quota-v">{profile?.dietPreference || '未设置'}</Text>
            </View>
            <Picker
              mode="selector"
              range={WATER_OPTIONS.map((v) => `${v} ml`)}
              value={Math.max(0, WATER_OPTIONS.indexOf(waterGoal))}
              onChange={(e) => void updateWaterGoal(WATER_OPTIONS[Number(e.detail.value)] ?? waterGoal)}
            >
              <View className="pf-quota-cell">
                <Text className="pf-quota-k">饮水目标</Text>
                <Text className="pf-quota-v">{waterGoal.toLocaleString('en-US')} ml</Text>
              </View>
            </Picker>
            <Picker
              mode="selector"
              range={STEP_OPTIONS.map((v) => `${v.toLocaleString('en-US')} 步`)}
              value={Math.max(0, STEP_OPTIONS.indexOf(stepGoal))}
              onChange={(e) => void updateStepGoal(STEP_OPTIONS[Number(e.detail.value)] ?? stepGoal)}
            >
              <View className="pf-quota-cell">
                <Text className="pf-quota-k">步数目标</Text>
                <Text className="pf-quota-v">{stepGoal.toLocaleString('en-US')} 步</Text>
              </View>
            </Picker>
          </View>
        </View>

        {/* 卡片 2:周报 + 每日打卡海报双强入口 */}
        <View className="pf-dual-grid">
          <View className="card pf-dual-card" onClick={() => go(RoutePath.WeeklyReport)}>
            <Text className="pf-dual-t">每周健康报告</Text>
            <Text className="pf-dual-s">体重、热量达标与下周行动 ›</Text>
          </View>
          <View className="card pf-dual-card" onClick={() => navigate('/pkg-exercise/daily-share/index')}>
            <Text className="pf-dual-t">每日打卡海报</Text>
            <Text className="pf-dual-s">晒今日饮食运动记录 ›</Text>
          </View>
        </View>

        {/* 卡片 3:健康工具箱 4×2 全 8 项直达宫格 */}
        <View className="card pf-card">
          <View className="pf-card-head">
            <Text className="pf-card-title">健康工具箱</Text>
            <Text className="pf-head-link" onClick={() => navigate('/pages/toolbox/index')}>全部工具 ›</Text>
          </View>
          <View className="pf-tools-grid">
            {TOOLS_GRID.map((t) => (
              <View
                key={t.url}
                className="pf-tool-cell"
                onClick={() => {
                  track('profile_tool_click', 'other', { tool: t.name, url: t.url });
                  navigate(t.url);
                }}
              >
                <Text className="pf-tool-name">{t.name}</Text>
                <Text className="pf-tool-sub">{t.sub}</Text>
              </View>
            ))}
          </View>
        </View>

        {/* 卡片 4:运动装备与训练配置 */}
        <View className="card pf-menu-card">
          <Text className="pf-sec-label">运动装备与训练配置</Text>
          <MenuRow label="我的器材与配片" value="哑铃 · 杠铃片计算" onTap={() => navigate('/pkg-exercise/kit/index')} />
          <MenuRow label="动作库与自建动作" value="1,324 动图 · 找肌肉" onTap={() => navigate('/pkg-exercise/library/index')} />
          <MenuRow label="训练提醒与保屏" value="开练提醒 · 到点震动" onTap={() => navigate('/pkg-exercise/reminder/index')} last />
        </View>

        {/* 卡片 5:数据安全与客服支持（完整保留全部 7 项） */}
        <View className="card pf-menu-card">
          <Text className="pf-sec-label">数据安全与客服支持</Text>
          <MenuRow label="数据源管理" value="微信运动步数同步" onTap={() => go(RoutePath.DataSources)} />
          <MenuRow label="训练云端同步" value="换手机不丢计划与日志" onTap={() => navigate('/pkg-exercise/sync/index')} />
          <MenuRow label="离线备份与恢复" value="复制一段文本带走" onTap={() => navigate('/pkg-exercise/backup/index')} />
          <MenuRow label="数据导出" value="体重 · 饮食 CSV" onTap={() => navigate('/pages/data-export/index')} />
          <MenuRow label="意见反馈" value="问题 · 建议" onTap={() => navigate('/pages/feedback/index')} />
          <Button className="pf-row pf-row--btn" openType="contact">
            <Text className="pf-row-label">联系客服</Text>
            <Text className="pf-row-val">在线对话</Text>
            <Text className="pf-row-arrow">›</Text>
          </Button>
          <MenuRow label="关于轻身记" value="v1.0.0" onTap={showAbout} last />
        </View>
      </View>

      {/* 饮食偏好弹层 */}
      {dietEditing && (
        <View className="pf-mask" onClick={() => !savingDiet && setDietEditing(false)}>
          <View className="pf-sheet" catchMove onClick={(e) => e.stopPropagation()}>
            <View className="pf-sheet-handle" />
            <Text className="pf-sheet-title">编辑饮食偏好</Text>
            <Text className="pf-sheet-help">填写口味、忌口及过敏原；留空可清除偏好。</Text>
            <Textarea
              className="pf-diet-input"
              value={diet}
              maxlength={500}
              onInput={(e) => setDiet(e.detail.value)}
              placeholder="例如：不吃香菜、乳糖不耐受、清淡少油"
            />
            <Text className="pf-diet-count">{diet.length}/500</Text>
            {dietError && <Text className="pf-error">{dietError}</Text>}
            <Button className="btn btn--primary btn--block pf-sheet-btn" loading={savingDiet} disabled={savingDiet} onClick={saveDiet}>
              保存偏好
            </Button>
            <Button className="btn btn--secondary btn--block pf-sheet-cancel" disabled={savingDiet} onClick={() => setDietEditing(false)}>
              取消
            </Button>
          </View>
        </View>
      )}

      {/* 昵称设置弹层 */}
      {nickEditing && (
        <View className="pf-mask" onClick={() => !savingNick && setNickEditing(false)}>
          <View className="pf-sheet" catchMove onClick={(e) => e.stopPropagation()}>
            <View className="pf-sheet-handle" />
            <Text className="pf-sheet-title">设置昵称</Text>
            <Text className="pf-sheet-help">点击键盘上方的微信昵称可一键填入。</Text>
            <Input
              className="pf-nick-input"
              type="nickname"
              value={nick}
              maxlength={30}
              onInput={(e) => setNick(e.detail.value)}
              placeholder="输入昵称"
            />
            {nickError && <Text className="pf-error">{nickError}</Text>}
            <Button className="btn btn--primary btn--block pf-sheet-btn" loading={savingNick} disabled={savingNick} onClick={saveNick}>
              保存昵称
            </Button>
            <Button className="btn btn--secondary btn--block pf-sheet-cancel" disabled={savingNick} onClick={() => setNickEditing(false)}>
              取消
            </Button>
          </View>
        </View>
      )}

      {/* 身体信息弹层（ScrollView + __inner，含实时 BMR / TDEE 回显） */}
      {editing && (
        <View className="pf-mask" onClick={() => !savingBody && setEditing(false)}>
          <ScrollView
            scrollY
            className="pf-sheet pf-body-sheet"
            style={{ maxHeight: `calc(100vh - ${NAV.menuBottom + 12}px)` }}
            onClick={(e) => e.stopPropagation()}
          >
            <View className="pf-body-sheet__inner">
              <View className="pf-sheet-handle" />
              <Text className="pf-sheet-title">编辑身体资料</Text>
              <Text className="pf-sheet-help">填齐身高、体重与出生日期，即可精确测算基础代谢与每日热量预算。</Text>

              {liveMetabolism && (
                <View className="pf-meta-preview">
                  <View className="pf-meta-cell">
                    <Text className="pf-meta-k">估算基础代谢 (BMR)</Text>
                    <Text className="pf-meta-v">{liveMetabolism.bmr} kcal/天</Text>
                  </View>
                  <View className="pf-meta-cell">
                    <Text className="pf-meta-k">每日总消耗 (TDEE)</Text>
                    <Text className="pf-meta-v">{liveMetabolism.tdee} kcal/天</Text>
                  </View>
                </View>
              )}

              <Field label="性别（用于代谢公式）">
                <Picker mode="selector" range={GENDERS.map((g) => g.label)} value={genderIdx} onChange={(e) => setGenderIdx(Number(e.detail.value))}>
                  <View className="pf-picker-val">{GENDERS[genderIdx].label}</View>
                </Picker>
              </Field>
              <Field label="出生日期">
                <Picker mode="date" end={todayStr()} value={birth} onChange={(e) => setBirth(String(e.detail.value))}>
                  <View className="pf-picker-val">{birth || '请选择出生日期'}</View>
                </Picker>
                {birth && <Text className="pf-clear-link" onClick={() => setBirth('')}>清除</Text>}
              </Field>
              <Field label="身高 (cm)">
                <Input className="pf-form-input" type="digit" value={height} onInput={(e) => setHeight(e.detail.value)} placeholder="例如 170" />
              </Field>
              <Field label="体重 (kg)">
                <Input className="pf-form-input" type="digit" value={weight} onInput={(e) => setWeight(e.detail.value)} placeholder="单位：公斤" />
              </Field>
              <Field label="日常活动水平">
                <Picker mode="selector" range={ACTIVITY.map((a) => a.label)} value={actIdx} onChange={(e) => setActIdx(Number(e.detail.value))}>
                  <View className="pf-picker-val">{ACTIVITY[actIdx].label}</View>
                </Picker>
              </Field>

              {bodyError && <Text className="pf-error">{bodyError}</Text>}
              <Button className="btn btn--primary btn--block pf-sheet-btn" loading={savingBody} disabled={savingBody} onClick={save}>
                保存身体资料
              </Button>
              <Button className="btn btn--secondary btn--block pf-sheet-cancel" disabled={savingBody} onClick={() => setEditing(false)}>
                取消
              </Button>
            </View>
          </ScrollView>
        </View>
      )}
    </Screen>
  );
}

function MenuRow({ label, value, onTap, last }: { label: string; value?: string; onTap: () => void; last?: boolean }) {
  return (
    <View
      className={`pf-row${last ? ' is-last' : ''}`}
      onClick={() => {
        track('profile_menu_click', 'other', { item: label });
        onTap();
      }}
    >
      <Text className="pf-row-label">{label}</Text>
      {value && <Text className="pf-row-val">{value}</Text>}
      <Text className="pf-row-arrow">›</Text>
    </View>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View className="pf-field">
      <Text className="pf-field-lbl">{label}</Text>
      <View className="pf-field-ctrl">{children}</View>
    </View>
  );
}
