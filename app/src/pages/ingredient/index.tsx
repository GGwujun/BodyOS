import { useState } from 'react';
import { View, Text, Button, Image } from '@tarojs/components';
import cameraIcon from '@/assets/icons/camera.png';
import Taro from '@tarojs/taro';
import Screen from '@/components/Screen';
import { foodApi, ingredientApi } from '@/services';
import type { IngredientScanResult } from '@/services/types';
import { track } from '@/services/analytics';
import { fileToBase64 } from '@/utils/file';
import { toast } from '@/utils/ui';
import { navigate } from '@/utils/nav';
import { Photograph, BulbOutlined, InfoOutlined } from '@taroify/icons';
import './index.scss';

type ScanState = 'idle' | 'scanning' | 'done' | 'failed';
type Meal = 'breakfast' | 'lunch' | 'dinner' | 'snack';

const MEALS: { key: Meal; label: string }[] = [
  { key: 'breakfast', label: '早餐' },
  { key: 'lunch', label: '午餐' },
  { key: 'dinner', label: '晚餐' },
  { key: 'snack', label: '加餐' }
];

function defaultMealByHour(): Meal {
  const h = new Date().getHours();
  if (h >= 5 && h < 10) return 'breakfast';
  if (h >= 10 && h < 15) return 'lunch';
  if (h >= 15 && h < 20) return 'dinner';
  return 'snack';
}

export default function Ingredient() {
  const [state, setState] = useState<ScanState>('idle');
  const [result, setResult] = useState<IngredientScanResult | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [shot, setShot] = useState<string>(''); // 最近一次拍摄的本地预览路径
  const [portionFactor, setPortionFactor] = useState<number>(1);
  const [meal, setMeal] = useState<Meal>(() => defaultMealByHour());
  const [savingFood, setSavingFood] = useState(false);
  const [loggedFood, setLoggedFood] = useState(false);

  const scan = async (sourceType: 'camera' | 'album') => {
    try {
      const media = await Taro.chooseMedia({
        count: 1,
        mediaType: ['image'],
        sizeType: ['compressed'],
        sourceType: [sourceType]
      });
      const file = media.tempFiles[0].tempFilePath;
      setShot(file);
      setState('scanning');
      setErrorMsg('');
      track('ingredient_scan_start', 'other', { source: sourceType });
      const base64 = await fileToBase64(file);
      const r = await ingredientApi.scanIngredients(base64);
      setResult(r);
      setPortionFactor(1);
      setLoggedFood(false);
      setState('done');
      track('ingredient_scan_done', 'other', {
        count: r.ingredients.length,
        hasNutrition: Boolean(r.nutritionPer100g)
      });
    } catch (e) {
      const msg = (e as { message?: string })?.message;
      if (msg?.includes('cancel') || msg?.includes('fail cancel')) return; // 用户取消选图
      setErrorMsg(msg || '没能读出配料表');
      setState('failed');
    }
  };

  const reset = () => {
    setResult(null);
    setShot('');
    setErrorMsg('');
    setLoggedFood(false);
    setState('idle');
  };

  const quickLogNutrition = async () => {
    const nut = result?.nutritionPer100g;
    if (!nut || savingFood) return;
    const baseG = nut.servingG && nut.servingG > 0 ? nut.servingG : 100;
    const grams = Math.round(baseG * portionFactor);
    const ratio = grams / 100;
    const cal = Math.round(nut.calories * ratio);
    const pro = Math.round(nut.proteinG * ratio * 10) / 10;
    const carb = Math.round(nut.carbG * ratio * 10) / 10;
    const fat = Math.round(nut.fatG * ratio * 10) / 10;
    const foodName = nut.name?.trim() || (result.ingredients[0] ? `${result.ingredients[0]}等包装食品` : '包装食品');
    setSavingFood(true);
    try {
      await foodApi.createFoodLog({
        meal,
        items: [{
          name: foodName,
          amount: `${grams}g`,
          calories: cal,
          proteinG: pro,
          carbG: carb,
          fatG: fat,
          grams
        }],
        source: 'ai_image'
      });
      track('ingredient_log_food', 'record', { meal, calories: cal, grams });
      setLoggedFood(true);
      toast(`已记入${MEALS.find((m) => m.key === meal)?.label ?? '今日饮食'}（${cal} kcal）`, 'success');
    } catch {
      toast('记餐失败，请稍后重试', 'error');
    } finally {
      setSavingFood(false);
    }
  };

  return (
    <Screen className="ing-page">
      {state === 'idle' && (
        <View className="card intro-card">
          <View className="intro-icon"><Image className="intro-icon__img" src={cameraIcon} mode="aspectFit" /></View>
          <Text className="fs-h1">看懂配料表</Text>
          <Text className="fs-caption text-secondary">
            拍下食品包装上的配料表，按排列顺序读出配料（排得越靠前，含量越高），并给出选购提示。
          </Text>
          <View className="row intro-actions">
            <Button className="btn btn--primary" onClick={() => scan('camera')}>
              <Photograph /> 拍照识别
            </Button>
            <Button className="btn btn--secondary" onClick={() => scan('album')}>
              从相册选择
            </Button>
          </View>
        </View>
      )}

      {state === 'idle' && (
        <View className="card tip-card">
          <View className="tip-title"><BulbOutlined /><Text>怎么拍更准</Text></View>
          <Text className="fs-mini text-secondary">1. 对准包装背面的配料表区域，让文字铺满画面。</Text>
          <Text className="fs-mini text-secondary">2. 光线充足、避免反光，小字建议凑近拍。</Text>
          <Text className="fs-mini text-secondary">3. 一张图只拍一个产品的配料表，识别更完整。</Text>
        </View>
      )}

      {state === 'scanning' && (
        <View className="card">
          <Text className="fs-caption text-info">正在读取配料表…</Text>
          {shot ? <Text className="fs-mini text-secondary mt-2">通常需要几秒钟，请稍候。</Text> : null}
        </View>
      )}

      {state === 'done' && result && (
        <>
          {result.nutritionPer100g && (() => {
            const nut = result.nutritionPer100g;
            const baseG = nut.servingG && nut.servingG > 0 ? nut.servingG : 100;
            const grams = Math.round(baseG * portionFactor);
            const ratio = grams / 100;
            const estCal = Math.round(nut.calories * ratio);
            const estPro = Math.round(nut.proteinG * ratio * 10) / 10;
            const estCarb = Math.round(nut.carbG * ratio * 10) / 10;
            const estFat = Math.round(nut.fatG * ratio * 10) / 10;
            return (
              <View className="card ing-nut-card">
                <View className="between">
                  <Text className="fs-h1">营养成分 · 一键记餐</Text>
                  <Text className="fs-mini text-secondary">{nut.name || '每 100g'}</Text>
                </View>
                <View className="ing-nut-grid">
                  <View className="ing-nut-cell">
                    <Text className="ing-nut-val">{estCal}</Text>
                    <Text className="ing-nut-lbl">kcal</Text>
                  </View>
                  <View className="ing-nut-cell">
                    <Text className="ing-nut-val">{estPro}g</Text>
                    <Text className="ing-nut-lbl">蛋白</Text>
                  </View>
                  <View className="ing-nut-cell">
                    <Text className="ing-nut-val">{estCarb}g</Text>
                    <Text className="ing-nut-lbl">碳水</Text>
                  </View>
                  <View className="ing-nut-cell">
                    <Text className="ing-nut-val">{estFat}g</Text>
                    <Text className="ing-nut-lbl">脂肪</Text>
                  </View>
                </View>
                <View className="ing-chips">
                  {[
                    { f: 0.5, label: `半份 (${Math.round(baseG * 0.5)}g)` },
                    { f: 1, label: `1 份 (${baseG}g)` },
                    { f: 1.5, label: `1.5 份 (${Math.round(baseG * 1.5)}g)` }
                  ].map((opt) => (
                    <Text
                      key={opt.f}
                      className={`ing-chip${portionFactor === opt.f ? ' is-on' : ''}`}
                      onClick={() => setPortionFactor(opt.f)}
                    >
                      {opt.label}
                    </Text>
                  ))}
                </View>
                <View className="ing-chips">
                  {MEALS.map((m) => (
                    <Text
                      key={m.key}
                      className={`ing-chip${meal === m.key ? ' is-on' : ''}`}
                      onClick={() => setMeal(m.key)}
                    >
                      {m.label}
                    </Text>
                  ))}
                </View>
                <Button
                  className="btn btn--primary btn--block"
                  loading={savingFood}
                  disabled={savingFood || loggedFood}
                  onClick={quickLogNutrition}
                >
                  {loggedFood ? '已记入今日饮食 ✓' : `记入${MEALS.find((m) => m.key === meal)?.label ?? ''}（${estCal} kcal）`}
                </Button>
              </View>
            );
          })()}

          {result.ingredients.length > 0 && (
            <View className="card">
              <View className="between">
                <Text className="fs-h1">配料清单</Text>
                <Text className="fs-mini text-secondary">共 {result.ingredients.length} 项</Text>
              </View>
              <Text className="fs-mini text-secondary">按包装上的排列顺序列出，越靠前含量越高。</Text>
              <View className="ing-list">
                {result.ingredients.map((name, i) => (
                  <View key={`${i}-${name}`} className="ing-row">
                    <Text className={`ing-no${i < 3 ? ' is-top' : ''}`}>{i + 1}</Text>
                    <Text className="ing-name">{name}</Text>
                    {i === 0 && <Text className="ing-flag">含量最高</Text>}
                  </View>
                ))}
              </View>
            </View>
          )}

          {result.notes.length > 0 && (
            <View className="card">
              <Text className="fs-h1">选购提示</Text>
              {result.notes.map((n, i) => (
                <View key={i} className={`note-row note-row--${n.level}`}>
                  <Text className="note-dot">{n.level === 'warn' ? '!' : '✓'}</Text>
                  <Text className="note-text">{n.text}</Text>
                </View>
              ))}
            </View>
          )}

          <View className="card tip-card">
            <View className="tip-title"><InfoOutlined /><Text>小提示</Text></View>
            <Text className="fs-mini text-secondary">
              配料表按含量从高到低排列：前三位基本决定了这个产品的主要成分。营养标签要看「每 100g」一栏，再结合净含量换算。
            </Text>
          </View>

          <Button
            className="btn btn--primary btn--block"
            onClick={() => {
              track('ingredient_to_food', 'record', { count: result.ingredients.length });
              navigate('/pages/food/index');
            }}
          >
            顺手记入今日饮食 ›
          </Button>
          <Button className="btn btn--secondary btn--block mt-2" onClick={reset}>识别另一个产品</Button>
          <Text className="fs-mini text-secondary disclaimer">结果由图像识别生成，可能存在误差，仅供参考。</Text>
        </>
      )}

      {state === 'failed' && (
        <View className="card">
          <Text className="fs-h2 text-danger">识别失败</Text>
          <Text className="fs-caption">{errorMsg}。未影响数据，请对准配料表重试。</Text>
          <View className="row intro-actions">
            <Button className="btn btn--primary" onClick={() => scan('camera')}>重新拍照</Button>
            <Button className="btn btn--secondary" onClick={reset}>返回</Button>
          </View>
        </View>
      )}
    </Screen>
  );
}
