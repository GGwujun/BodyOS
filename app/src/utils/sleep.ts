/**
 * 睡眠记录的三件小工具。原先只在速记页(quick-record)里 —— 睡眠进了记录页目录后
 * 两处都要用,照 WaterQuickAdd 的教训(两处各写一遍,迟早两处记的不一样)搬来共享。
 */
/** 睡眠档位:0–12 小时,半小时一格。0 是「没睡」(通宵也是一条值得记的数据) */
export const SLEEP_HOURS = Array.from({ length: 25 }, (_, i) => i / 2);

export const sleepLabel = (h: number) => (h === 0 ? '没睡' : `${h} 小时`);

/** 分钟数展示成小时:整数不带小数(7 → 「7」,7.5 → 「7.5」) */
export const fmtHours = (minutes: number) => {
  const h = minutes / 60;
  return Number.isInteger(h) ? String(h) : h.toFixed(1);
};
