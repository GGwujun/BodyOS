/**
 * 首页 C/A 两套主题用到的位图。集中在这里,页面里只按 `pick(day, night)` 取一份 ——
 * 小程序不能动态 require,所以波浪和图标只能静态逐张引进来。
 * 五段环不在这里:它是 Canvas 画的(components/Ring5),2x/3x 屏才不糊。
 */
import waveDay from './wave-day.png';
import waveNight from './wave-night.png';
import iconFoodDay from './icon-food-day.png';
import iconFoodNight from './icon-food-night.png';
import iconScaleDay from './icon-scale-day.png';
import iconScaleNight from './icon-scale-night.png';
import iconDropDay from './icon-drop-day.png';
import iconDropNight from './icon-drop-night.png';
import iconCardioDay from './icon-cardio-day.png';
import iconCardioNight from './icon-cardio-night.png';
import iconTrainDay from './icon-train-day.png';
import iconTrainNight from './icon-train-night.png';
import stepsDay from './steps-day.png';
import stepsNight from './steps-night.png';
import moonDay from './moon-day.png';
import moonNight from './moon-night.png';

export const HOME_WAVES = { day: waveDay, night: waveNight };

export const HOME_ICONS = {
  day: {
    food: iconFoodDay,
    scale: iconScaleDay,
    drop: iconDropDay,
    cardio: iconCardioDay,
    train: iconTrainDay,
    steps: stepsDay,
    moon: moonDay
  },
  night: {
    food: iconFoodNight,
    scale: iconScaleNight,
    drop: iconDropNight,
    cardio: iconCardioNight,
    train: iconTrainNight,
    steps: stepsNight,
    moon: moonNight
  }
};
