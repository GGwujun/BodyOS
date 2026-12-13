export interface CalibrationInput {
  goalType: string;
  gender: string;
  currentTargetKcal: number;
  formulaTargetKcal: number;
  /** 最近 21 天体重记录(按日期升序或任意顺序) */
  weights: Array<{ date: string; weightKg: number }>;
  /** 最近 21 天每日摄入热量 */
  dailyIntakes: number[];
}

/** 体重每日线性回归斜率(kg/天) */
function calcWeightSlopePerDay(weights: Array<{ date: string; weightKg: number }>): number {
  const sorted = [...weights].sort((a, b) => a.date.localeCompare(b.date));
  if (sorted.length < 2) return 0;
  const t0 = new Date(`${sorted[0].date}T00:00:00Z`).getTime();
  const pts = sorted.map((w) => ({
    x: (new Date(`${w.date}T00:00:00Z`).getTime() - t0) / 86400000,
    y: w.weightKg
  }));
  const n = pts.length;
  const sumX = pts.reduce((s, p) => s + p.x, 0);
  const sumY = pts.reduce((s, p) => s + p.y, 0);
  const sumXY = pts.reduce((s, p) => s + p.x * p.y, 0);
  const sumXX = pts.reduce((s, p) => s + p.x * p.x, 0);
  const denom = n * sumXX - sumX * sumX;
  return denom === 0 ? 0 : (n * sumXY - sumX * sumY) / denom;
}

export interface CalibrationSuggestion {
  status: 'stall' | 'too_fast' | 'gain_slow' | 'gain_fast';
  title: string;
  reason: string;
  currentTargetKcal: number;
  suggestedTargetKcal: number;
  deltaKcal: number;
  weeklySlopeKg: number;
  avgIntakeKcal: number;
  isCustomActive: boolean;
}

/**
 * 自适应热量校准引擎(纯函数,不碰数据库):
 * 基于近 21 天真实体重趋势与日均饮食摄入,在平台期或增减过快时给出安全微调建议。
 */
export function evaluateCalibration(input: CalibrationInput): CalibrationSuggestion | null {
  const { goalType, gender, currentTargetKcal, formulaTargetKcal, weights, dailyIntakes } = input;
  if (currentTargetKcal <= 0 || weights.length < 4) return null;

  const sorted = [...weights].sort((a, b) => a.date.localeCompare(b.date));
  const firstMs = new Date(`${sorted[0].date}T00:00:00Z`).getTime();
  const lastMs = new Date(`${sorted[sorted.length - 1].date}T00:00:00Z`).getTime();
  const spanDays = (lastMs - firstMs) / 86400000;
  if (!Number.isFinite(spanDays) || spanDays < 10) return null;

  const validDays = dailyIntakes.filter((v) => v >= 800);
  if (validDays.length < 7) return null;

  const avgIntakeKcal = Math.round(validDays.reduce((s, v) => s + v, 0) / validDays.length);
  const slopePerDay = calcWeightSlopePerDay(sorted);
  const weeklySlopeKg = Math.round(slopePerDay * 7 * 100) / 100;
  const safeFloor = gender === 'female' ? 1200 : 1500;
  const isCustomActive = currentTargetKcal !== formulaTargetKcal;

  if (goalType === 'fat_loss') {
    if (weeklySlopeKg > -0.1 && avgIntakeKcal <= currentTargetKcal + 100) {
      const next = Math.max(safeFloor, Math.round((currentTargetKcal - 120) / 10) * 10);
      if (next >= currentTargetKcal) return null;
      return {
        status: 'stall',
        title: '热量预算建议微调',
        reason: `近 ${Math.round(spanDays)} 天饮食已控制（日均 ${avgIntakeKcal} kcal），但体重变化趋缓（${weeklySlopeKg > 0 ? '+' : ''}${weeklySlopeKg} kg/周），可温和下调 ${currentTargetKcal - next} kcal 打破平台。`,
        currentTargetKcal,
        suggestedTargetKcal: next,
        deltaKcal: next - currentTargetKcal,
        weeklySlopeKg,
        avgIntakeKcal,
        isCustomActive
      };
    }
    if (weeklySlopeKg < -1.0) {
      const next = Math.round((currentTargetKcal + 120) / 10) * 10;
      return {
        status: 'too_fast',
        title: '减重偏快，建议适当回调',
        reason: `近期周降幅约 ${Math.abs(weeklySlopeKg)} kg/周（快于安全上限 1 kg），适当加回 120 kcal 更利于保留肌肉与精力。`,
        currentTargetKcal,
        suggestedTargetKcal: next,
        deltaKcal: next - currentTargetKcal,
        weeklySlopeKg,
        avgIntakeKcal,
        isCustomActive
      };
    }
  }

  if (goalType === 'muscle_gain') {
    if (weeklySlopeKg < 0.08 && avgIntakeKcal >= currentTargetKcal - 100) {
      const next = Math.round((currentTargetKcal + 150) / 10) * 10;
      return {
        status: 'gain_slow',
        title: '热量盈余偏低，建议上调',
        reason: `近 ${Math.round(spanDays)} 天日均摄入 ${avgIntakeKcal} kcal，体重增长缓慢（${weeklySlopeKg} kg/周），可温和增加 150 kcal 支撑训练恢复。`,
        currentTargetKcal,
        suggestedTargetKcal: next,
        deltaKcal: next - currentTargetKcal,
        weeklySlopeKg,
        avgIntakeKcal,
        isCustomActive
      };
    }
    if (weeklySlopeKg > 0.6) {
      const next = Math.max(safeFloor, Math.round((currentTargetKcal - 100) / 10) * 10);
      if (next >= currentTargetKcal) return null;
      return {
        status: 'gain_fast',
        title: '增重偏快，建议小幅收紧',
        reason: `近期周增重约 ${weeklySlopeKg} kg/周，温和回调 100 kcal 可减少多余脂肪堆积。`,
        currentTargetKcal,
        suggestedTargetKcal: next,
        deltaKcal: next - currentTargetKcal,
        weeklySlopeKg,
        avgIntakeKcal,
        isCustomActive
      };
    }
  }

  return null;
}
