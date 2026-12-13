import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateCalibration } from './calibration';

test('数据不足 4 次称重或跨度小于 10 天时不触发校准', () => {
  const res = evaluateCalibration({
    goalType: 'fat_loss',
    gender: 'male',
    currentTargetKcal: 1800,
    formulaTargetKcal: 1800,
    weights: [
      { date: '2026-12-01', weightKg: 75 },
      { date: '2026-12-04', weightKg: 75 },
      { date: '2026-12-08', weightKg: 75 }
    ],
    dailyIntakes: [1750, 1780, 1800, 1720, 1790, 1810, 1760]
  });
  assert.equal(res, null);
});

test('减脂期进入平台期且执行到位时给出温和下调建议并严守安全底线', () => {
  const res = evaluateCalibration({
    goalType: 'fat_loss',
    gender: 'female',
    currentTargetKcal: 1300,
    formulaTargetKcal: 1300,
    weights: [
      { date: '2026-11-20', weightKg: 60.0 },
      { date: '2026-11-26', weightKg: 60.1 },
      { date: '2026-12-02', weightKg: 59.9 },
      { date: '2026-12-08', weightKg: 60.0 }
    ],
    dailyIntakes: [1280, 1310, 1290, 1320, 1250, 1300, 1290]
  });
  assert.ok(res);
  assert.equal(res.status, 'stall');
  // 女性安全底线 1200 kcal
  assert.equal(res.suggestedTargetKcal, 1200);
});

test('减脂掉秤过快(>1kg/周)时建议温和回调热量保护代谢', () => {
  const res = evaluateCalibration({
    goalType: 'fat_loss',
    gender: 'male',
    currentTargetKcal: 1700,
    formulaTargetKcal: 1700,
    weights: [
      { date: '2026-11-20', weightKg: 80.0 },
      { date: '2026-11-26', weightKg: 78.9 },
      { date: '2026-12-02', weightKg: 77.7 },
      { date: '2026-12-08', weightKg: 76.5 }
    ],
    dailyIntakes: [1650, 1680, 1700, 1620, 1690, 1710, 1660]
  });
  assert.ok(res);
  assert.equal(res.status, 'too_fast');
  assert.equal(res.suggestedTargetKcal, 1820);
});
