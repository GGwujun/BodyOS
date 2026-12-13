import { useState } from 'react';
import { Text, View } from '@tarojs/components';
import { userApi } from '@/services';
import { track } from '@/services/analytics';
import type { CalibrationSuggestion } from '@/services/trends';
import { toast } from '@/utils/ui';
import './index.scss';

interface Props {
  calibration?: CalibrationSuggestion | null;
  customCalorieTarget?: number | null;
  source: 'trends' | 'weekly_report';
  onUpdated: () => void;
}

/**
 * 自适应热量校准建议卡（trends 与 weekly-report 共用，不重复逻辑）
 */
export default function CalibrateCard({ calibration, customCalorieTarget, source, onUpdated }: Props) {
  const [busy, setBusy] = useState(false);

  if (!calibration && !customCalorieTarget) return null;

  const apply = async (calories: number | null, mode: 'apply' | 'reset') => {
    if (busy) return;
    setBusy(true);
    try {
      await userApi.calibrateCalories(calories);
      if (mode === 'apply') {
        track('calibration_apply', 'other', {
          source,
          status: calibration?.status,
          from: calibration?.currentTargetKcal,
          to: calories
        });
        toast(`已将每日预算调整为 ${calories} kcal`, 'success');
      } else {
        track('calibration_reset', 'other', { source });
        toast('已恢复默认热量计算');
      }
      onUpdated();
    } catch {
      toast('调整失败，请稍后重试', 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!calibration && customCalorieTarget) {
    return (
      <View className="cal-chip-bar">
        <Text className="cal-chip-t">当前使用校准预算 {customCalorieTarget} kcal/天</Text>
        <Text className="cal-chip-op" onClick={() => void apply(null, 'reset')}>
          {busy ? '恢复中…' : '恢复默认 ›'}
        </Text>
      </View>
    );
  }

  if (!calibration) return null;

  return (
    <View className="cal-card">
      <View className="cal-head">
        <Text className="cal-title">{calibration.title}</Text>
        <Text className="cal-badge">近 21 天实测</Text>
      </View>
      <Text className="cal-reason">{calibration.reason}</Text>
      <View className="cal-nums">
        <View className="cal-box">
          <Text className="cal-box-k">当前目标</Text>
          <Text className="cal-box-v is-old">{calibration.currentTargetKcal} kcal</Text>
        </View>
        <Text className="cal-arrow">→</Text>
        <View className="cal-box">
          <Text className="cal-box-k">建议目标</Text>
          <Text className="cal-box-v">{calibration.suggestedTargetKcal} kcal</Text>
        </View>
      </View>
      <View className="cal-actions">
        <View
          className={`cal-btn${busy ? ' is-busy' : ''}`}
          onClick={() => void apply(calibration.suggestedTargetKcal, 'apply')}
        >
          <Text>{busy ? '更新中…' : '一键应用到每日预算'}</Text>
        </View>
        {calibration.isCustomActive && (
          <Text className="cal-reset" onClick={() => void apply(null, 'reset')}>
            恢复默认
          </Text>
        )}
      </View>
    </View>
  );
}
