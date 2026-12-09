import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { View, Text, Textarea, Button, Input, ScrollView } from '@tarojs/components';
import Taro, { usePullDownRefresh } from '@tarojs/taro';
import Screen from '@/components/Screen';
import { FOOD_CATEGORIES, FOOD_LIBRARY } from '@/data/foods';
import type { FoodEntry } from '@/data/foods';
import { foodApi, mealComboApi, summaryApi } from '@/services';
import type { MealCombo } from '@/services/mealCombos';
import { track } from '@/services/analytics';
import type { CustomFood, FoodItem, FoodLog, FrequentFood, MacroTarget } from '@/services/types';
import { confirmDelete, toast } from '@/utils/ui';
import { todayStr } from '@/utils/date';
import { anyMacros, energyShare, macroLine, shareLine, sumMacros } from '@/utils/nutrition';
import { fileToBase64 } from '@/utils/file';
import { Photograph, BulbOutlined } from '@taroify/icons';
import './index.scss';
import { navigate } from '@/utils/nav';

type Meal = 'breakfast' | 'lunch' | 'dinner' | 'snack';
const MEALS: { key: Meal; label: string }[] = [
  { key: 'breakfast', label: '早餐' },
  { key: 'lunch', label: '午餐' },
  { key: 'dinner', label: '晚餐' },
  { key: 'snack', label: '加餐' }
];

type ParseState = 'idle' | 'parsing' | 'need_confirm' | 'failed';

export default function Food() {
  const routerParams = Taro.getCurrentInstance().router?.params ?? {};
  const paramDate = typeof routerParams.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(routerParams.date)
    ? routerParams.date
    : '';
  const today = paramDate || todayStr();
  const initMeal: Meal = (['breakfast', 'lunch', 'dinner', 'snack'] as const).includes(routerParams.meal as Meal)
    ? (routerParams.meal as Meal)
    : 'breakfast';
  const [meal, setMeal] = useState<Meal>(initMeal);
  /** 食物库/常用食物弹层。以前这两样和「快速识别」并排当页头四格分段,
   *  现在快速识别是页面唯一主体,它们降级成一行小字点开的弹层 */
  const [libOpen, setLibOpen] = useState(false);
  const [freqOpen, setFreqOpen] = useState(false);
  const [source, setSource] = useState<FoodLog['source']>('manual');
  const [text, setText] = useState(() => {
    try { return routerParams.q ? decodeURIComponent(routerParams.q) : ''; } catch { return ''; }
  });
  const [state, setState] = useState<ParseState>('idle');
  const [saving, setSaving] = useState(false);
  const [items, setItems] = useState<FoodItem[]>([]);
  const [resultConf, setResultConf] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  /** 失败分两种:额度/限流 → 直接转手动;其他 → 可以重试 */
  const [errorKind, setErrorKind] = useState<'quota' | 'other'>('other');
  const [logs, setLogs] = useState<FoodLog[]>([]);
  /** 今天的宏量合计与供能占比(占比在没有克数时是 null —— 没有分母) */
  const dayMacro = useMemo(() => sumMacros(logs), [logs]);
  const dayShare = useMemo(() => energyShare(dayMacro), [dayMacro]);
  /**
   * 每天该吃多少(蛋白/碳水/脂肪)—— 引擎按体重、目标类型、活动水平算,随 daily-summary 下发。
   * 只在挂载时拉一次:目标跟着目标和资料走,不跟着一顿饭走(记完饭不用重拉)。
   * 拉不到就保持 null,那三行退回「只有克数」的老样子,不拿半份目标出来比。
   */
  const [macroTarget, setMacroTarget] = useState<MacroTarget | null>(null);
  useEffect(() => {
    summaryApi.getDailySummary(today)
      .then((r) => { setMacroTarget(r.macroTarget ?? null); })
      .catch(() => undefined);
  }, [today]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState('');
  const [manualOpen, setManualOpen] = useState(false);
  const [manualName, setManualName] = useState('');
  const [manualKcal, setManualKcal] = useState('');
  /* 热量输入框的「用户原样敲的文本」。它是受控的 number:
     清空 → Number('')||0 → 0,于是退格删不掉那一位(删完立刻回弹成 0)。
     草稿只在编辑这一餐期间有效,换一批 items 就整个丢掉(行号会串)。 */
  const [kcalDraft, setKcalDraft] = useState<Record<number, string>>({});
  const [editId, setEditId] = useState<string | null>(null);

  // v1.3.0 我的固定套餐：挂载时加载，1 键整套入账
  const [combos, setCombos] = useState<MealCombo[]>([]);
  const [comboBusyId, setComboBusyId] = useState('');
  const loadCombos = useCallback(() => {
    mealComboApi.listCombos()
      .then((r) => setCombos(r.items ?? []))
      .catch(() => undefined);
  }, []);
  useEffect(() => { loadCombos(); }, [loadCombos]);

  const applyCombo = async (combo: MealCombo) => {
    if (comboBusyId) return;
    setComboBusyId(combo.id);
    try {
      await foodApi.createFoodLog({
        meal,
        items: combo.items,
        source: 'manual',
        ...(paramDate ? { loggedAt: `${today}T12:00:00+08:00` } : {})
      });
      void mealComboApi.markComboUsed(combo.id).then(() => loadCombos()).catch(() => undefined);
      track('meal_combo_use', 'record', { id: combo.id, name: combo.name, meal, count: combo.items.length });
      toast(`已记入「${combo.name}」`);
      await loadLogs();
    } catch {
      toast('记入失败，请重试', 'error');
    } finally {
      setComboBusyId('');
    }
  };

  const saveAsCombo = async () => {
    if (!items.length) return;
    const mealName = MEALS.find((m) => m.key === meal)?.label ?? '一餐';
    const res = await Taro.showModal({
      title: '存为固定套餐',
      placeholderText: `例如：减脂${mealName}`,
      editable: true,
      confirmText: '保存'
    } as Parameters<typeof Taro.showModal>[0]) as { confirm: boolean; content?: string };
    if (!res.confirm) return;
    const name = (res.content || '').trim() || `我的${mealName}套餐`;
    try {
      await mealComboApi.createCombo({ name, mealHint: meal, items });
      track('meal_combo_save', 'record', { name, meal, count: items.length, from: 'food' });
      toast(`已存为「${name}」`);
      loadCombos();
    } catch (e) {
      toast((e as { message?: string })?.message || '保存失败', 'error');
    }
  };

  const removeCombo = async (combo: MealCombo) => {
    const ok = await confirmDelete(`删除套餐「${combo.name}」?`, '删除后不会影响历史饮食记录。');
    if (!ok) return;
    try {
      await mealComboApi.deleteCombo(combo.id);
      setCombos((prev) => prev.filter((c) => c.id !== combo.id));
      toast('已删除');
    } catch {
      toast('删除失败', 'error');
    }
  };

  // 常用食物库:首次打开弹层懒加载(近 30 天频次聚合),失败可点击重试
  const [frequent, setFrequent] = useState<FrequentFood[] | null>(null);
  const [frequentError, setFrequentError] = useState(false);
  const loadFrequent = () => {
    foodApi.listFrequentFoods()
      .then((r) => { setFrequent(r.items); setFrequentError(false); })
      .catch(() => { setFrequent([]); setFrequentError(true); });
  };
  useEffect(() => {
    if (!freqOpen || frequent !== null) return;
    loadFrequent();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [freqOpen, frequent]);

  // 内置食物库:本地静态数据,搜索 + 分类筛选
  const [libKw, setLibKw] = useState('');
  const [libCat, setLibCat] = useState<string>('全部');
  const libFiltered = useMemo(() => {
    const kw = libKw.trim();
    return FOOD_LIBRARY.filter((f) => (libCat === '全部' || f.category === libCat) && (!kw || f.name.includes(kw)));
  }, [libKw, libCat]);

  // 我的食物(自己存的条目):弹层里切到「我的」分组时懒加载,失败给空列表(下次进来重试)
  const [myFoods, setMyFoods] = useState<CustomFood[] | null>(null);
  useEffect(() => {
    if (!libOpen || libCat !== '我的' || myFoods !== null) return;
    foodApi.listCustomFoods()
      .then((r) => setMyFoods(r.items))
      .catch(() => setMyFoods([]));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [libOpen, libCat, myFoods]);
  const myFiltered = useMemo(() => {
    const kw = libKw.trim();
    return (myFoods ?? []).filter((f) => !kw || f.name.includes(kw));
  }, [myFoods, libKw]);
  const addFromLibrary = (f: FoodEntry) => {
    setSource('manual');
    setResultConf(null);
    setItems((prev) => [...prev, { name: f.name, amount: f.amount, calories: f.calories, proteinG: f.proteinG, carbG: f.carbG, fatG: f.fatG }]);
    setState('need_confirm');
  };

  /** 存进「我的食物」:核对过一次的条目(名字/份量/热量)下次一键加回,不用再敲第二遍。
   *  同名同份量服务端按 upsert 处理 —— 再存就是改数字,不会攒出重复行。 */
  const saveToMyFoods = async (it: FoodItem) => {
    if (!it.name.trim()) { toast('先填上名称再存', 'none'); return; }
    try {
      await foodApi.saveCustomFood({
        name: it.name.trim(), amount: it.amount || '', calories: it.calories,
        proteinG: it.proteinG, carbG: it.carbG, fatG: it.fatG
      });
      track('custom_food_save', 'other');
      setMyFoods(null); // 让「我的」分组重新拉一次(存完数字是最新的)
      toast('已存入我的食物');
    } catch { toast('没能存上,请重试', 'error'); }
  };
  const delMyFood = async (id: string) => {
    const confirmed = await confirmDelete('从我的食物里删除?', '只移出这份收藏,不影响已经记下的餐。');
    if (!confirmed) return;
    try {
      await foodApi.deleteCustomFood(id);
      setMyFoods((prev) => (prev ? prev.filter((f) => f.id !== id) : prev));
    } catch { toast('删除失败', 'error'); }
  };

  const loadLogs = useCallback(async () => {
    setLogsLoading(true);
    try {
      const r = await foodApi.listFoodLogs(today);
      setLogs(r.items);
      setLogsError('');
    } catch (e) {
      setLogsError((e as { message?: string })?.message || '加载失败');
    } finally {
      setLogsLoading(false);
    }
  }, [today]);

  usePullDownRefresh(async () => {
    await loadLogs();
    Taro.stopPullDownRefresh();
  });

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  /** 这轮识别结果有没有被用户手动改过(改热量/删行/补一条)——
      confirm 率只说「信不信」,这个数说「识别差多少才要人动手」,合起来才是识别质量的两个面 */
  const aiEditedRef = useRef(false);
  const markAiEdited = () => {
    if (!editId && source.startsWith('ai_')) aiEditedRef.current = true;
  };

  const parse = async (useImage = false) => {
    if (!useImage && !text.trim()) {
      toast('请输入食物描述', 'none');
      return;
    }
    setState('parsing');
    setErrorMsg('');
    setErrorKind('other');
    track('ai_food_parse_start', 'ai', { mode: useImage ? 'image' : 'text' });
    try {
      let r;
      if (useImage) {
        const media = await Taro.chooseMedia({ count: 1, mediaType: ['image'], sizeType: ['compressed'] });
        const file = media.tempFiles[0].tempFilePath;
        const base64 = await fileToBase64(file);
        r = await foodApi.parseFood({ image: base64 });
      } else {
        r = await foodApi.parseFood({ text });
      }
      setItems(r.items);
      setKcalDraft({});
      aiEditedRef.current = false;
      setSource(useImage ? 'ai_image' : 'ai_text');
      setResultConf(typeof r.confidence === 'number' ? r.confidence : null);
      setState('need_confirm');
    } catch (e) {
      const err = e as { message?: string; code?: number };
      /* 额度用完时重试只会再失败一次:服务端把食物识别额度错误单独回成 429,
         这里据此把按钮换成「手动记一条」。 */
      const quota = err.code === 429 || /额度|限流/.test(err.message ?? '');
      setErrorKind(quota ? 'quota' : 'other');
      track('ai_food_parse_fail', 'ai', {
        mode: useImage ? 'image' : 'text',
        reason: quota ? 'quota' : 'other'
      });
      // 兜底不要和上面那句标题同名 —— 渲染出来会变成「识别失败:识别失败」
      setErrorMsg(quota ? '识别额度暂时用完了' : err.message || '没能读出内容');
      setState('failed');
    }
  };

  const addManual = () => {
    const kcal = Number(manualKcal);
    if (!manualName.trim() || !Number.isFinite(kcal) || kcal <= 0) {
      toast('请填写名称和热量', 'none');
      return;
    }
    setItems((prev) => [
      ...prev,
      { name: manualName, amount: '1 份', calories: kcal, proteinG: 0, carbG: 0, fatG: 0 }
    ]);
    setManualName('');
    setManualKcal('');
    markAiEdited();
    setManualOpen(false);
    setErrorMsg('');
    setState('need_confirm');
  };

  /** 轻入口「手动记一条」:还没有待保存卡时新起一张空的,已经在核对识别结果时
   *  只是把卡里那行「+ 手动添加一条」展开 —— 两种情况落进同一个编辑器 */
  const startManual = (seed?: unknown) => {
    if (state === 'parsing') return;
    if (state !== 'need_confirm') {
      setSource('manual');
      setResultConf(null);
      setItems([]);
      setKcalDraft({});
      setEditId(null);
      setState('need_confirm');
    }
    /* 从失败态转过来时把刚才的描述带进名称框 —— 用户已经打过一遍字,
       不该因为服务不可用再打一遍。onClick 直接传事件对象时 seed 不是字符串,忽略。 */
    if (typeof seed === 'string' && seed.trim() && !manualName.trim()) {
      setManualName(seed.trim().slice(0, 30));
    }
    setManualOpen(true);
  };

  const updateItem = (i: number, patch: Partial<FoodItem>) => {
    markAiEdited();
    setItems((prev) => prev.map((it, idx) => (idx === i ? { ...it, ...patch } : it)));
  };
  const removeItem = (i: number) => {
    markAiEdited();
    setItems((prev) => prev.filter((_, idx) => idx !== i));
    // 草稿是按行号存的,删了一行后面全部前移 —— 不跟着挪就会串行
    setKcalDraft({});
  };

  const totalKcal = items.reduce((s, i) => s + (Number(i.calories) || 0), 0);

  const save = async () => {
    if (saving) return;
    if (items.length === 0) { toast('请先添加至少一种食物', 'none'); return; }
    if (items.some(item => !item.name.trim() || !Number.isFinite(item.calories) || item.calories < 0)) {
      toast('请检查食物名称和热量', 'none'); return;
    }
    /**
     * 这一页只让用户改热量,不让改蛋白/碳水/脂肪。改完热量后如果宏量还是旧值,
     * 一条「120 kcal、蛋白 30g」的记录会同时进热量合计和营养素合计 ——
     * 两个数各自看都对,加起来自相矛盾。按热量比例把宏量一起缩放
     * (4/4/9 的能量关系保持原样);原数据本来就没有克数的(手动只填热量)不动。
     */
    const itemsForSave = items.map((it) => {
      const macroKcal = it.proteinG * 4 + it.carbG * 4 + it.fatG * 9;
      if (it.calories <= 0 || macroKcal <= 0) return it;
      const ratio = it.calories / macroKcal;
      if (Math.abs(ratio - 1) < 0.1) return it;
      const r1 = (v: number) => Math.round(v * 10) / 10;
      return { ...it, proteinG: r1(it.proteinG * ratio), carbG: r1(it.carbG * ratio), fatG: r1(it.fatG * ratio) };
    });
    setSaving(true);
    setErrorMsg('');
    try {
      if (editId) {
        await foodApi.updateFoodLog(editId, { meal, items: itemsForSave });
        toast('已更新');
      } else {
        await foodApi.createFoodLog({
          meal,
          items: itemsForSave,
          source,
          loggedAt: today !== todayStr() ? `${today}T12:00:00+08:00` : undefined
        });
        // 手动记录不该算进识别确认率 —— 以前这里不看 source,confirm 率被手动条目抬高
        if (source.startsWith('ai_')) {
          track('ai_food_parse_confirm', 'ai', { items: items.length });
          if (aiEditedRef.current) track('ai_food_parse_edit', 'ai', { items: items.length });
        }
        aiEditedRef.current = false;
        toast('已保存');
      }
      setState('idle');
      setEditId(null);
      setText('');
      setItems([]);
      setKcalDraft({});
      await loadLogs();
    } catch (e) {
      setErrorMsg((e as { message?: string })?.message || '数据没能存上,请重试');
      toast('保存失败，请重试', 'error');
    } finally {
      setSaving(false);
    }
  };

  /** 编辑已保存的记录:载入本餐编辑器 */
  const onEditLog = (log: FoodLog) => {
    setEditId(log.id);
    setMeal(log.meal);
    setSource(log.source);
    setKcalDraft({});
    setItems(log.items.map((it) => ({ ...it })));
    setState('need_confirm');
  };
  const cancelEdit = () => {
    setEditId(null);
    setItems([]);
    setKcalDraft({});
    setState('idle');
  };

  const onDeleteLog = async (id: string) => {
    const ok = await confirmDelete('删除这条记录?', '删除后今日能量汇总将重新计算。');
    if (!ok) return;
    try {
      await foodApi.deleteFoodLog(id);
      await loadLogs();
      toast('已删除');
    } catch (e) {
      toast('删除失败', 'error');
    }
  };

  return (
    <Screen className="food-page">
      {/* 餐次选择 */}
      <View className="meal-tabs">
        {MEALS.map((m) => (
          <Text
            key={m.key}
            className={`meal-tab ${meal === m.key ? 'active' : ''}`}
            onClick={() => setMeal(m.key)}
          >
            {m.label}
          </Text>
        ))}
      </View>

      {/* v1.3.0 我的固定套餐：1 键整套入账 */}
      {combos.length > 0 && (
        <View className="card fd-combo-box">
          <View className="between">
            <Text className="fd-combo-title">我的固定套餐</Text>
            <Text className="fs-mini text-secondary">点一下整套记入{MEALS.find((m) => m.key === meal)?.label}</Text>
          </View>
          <ScrollView scrollX enhanced showScrollbar={false} className="fd-combo-scroll">
            <View className="fd-combo-row">
              {combos.map((c) => (
                <View key={c.id} className="fd-combo-card">
                  <View className="between">
                    <Text className="fd-combo-name">{c.name}</Text>
                    <Text className="fd-combo-del" onClick={() => void removeCombo(c)}>×</Text>
                  </View>
                  <Text className="fd-combo-items">
                    {c.items.map((it) => it.name).slice(0, 3).join(' · ')}{c.items.length > 3 ? ` 等${c.items.length}样` : ''}
                  </Text>
                  <Text className="fd-combo-kcal">{Math.round(c.totalCalories)} kcal · 蛋{Math.round(c.proteinG)}g</Text>
                  <View className="fd-combo-btn" onClick={() => void applyCombo(c)}>
                    <Text className="fd-combo-btn__t">{comboBusyId === c.id ? '记入中…' : `1 键记入`}</Text>
                  </View>
                </View>
              ))}
            </View>
          </ScrollView>
        </View>
      )}

      {/* 文本输入 */}
      <View className="food-prompt">
        <View className="prompt-title"><BulbOutlined /><Text>说说你吃了什么</Text></View>
        <Textarea
          className="food-input"
          placeholder="例如:一碗牛肉面、一个煎蛋、一杯豆浆"
          value={text}
          onInput={(e) => setText(e.detail.value)}
        />
        <View className="row between mt-3" style={{ gap: 8 }}>
          <Button className="btn btn--mini photo-btn" onClick={() => parse(true)}>
            <Photograph /> 拍照识别
          </Button>
          <Button
            className="btn btn--mini parse-btn"
            loading={state === 'parsing'}
            onClick={() => parse(false)}
          >
            立即识别
          </Button>
        </View>
      </View>

      {/* 次要入口:三个都是「往本餐里加东西」的辅助路径,降级成一行小字 ——
          「加入本餐」都依赖上面选中的餐次,所以留在本页,不搬去个人中心 */}
      <View className="fd-links">
        <Text className="fd-link" onClick={() => setFreqOpen(true)}>常用食物</Text>
        <Text className="fd-dot">·</Text>
        <Text className="fd-link" onClick={() => setLibOpen(true)}>食物库</Text>
        <Text className="fd-dot">·</Text>
        <Text className="fd-link" onClick={startManual}>手动记一条</Text>
      </View>

      {state === 'parsing' && (
        <View className="card ai-card">
          <Text className="fs-caption text-info">正在识别…</Text>
        </View>
      )}

      {state === 'need_confirm' && (
        <View className="card">
          <View className="between">
            <Text className="fs-h1">{editId ? '正在编辑记录' : '本餐待保存'}</Text>
            <Text className="fs-mini text-brand">合计 {Math.round(totalKcal)} kcal</Text>
          </View>
          {!editId && source !== 'manual' && resultConf != null && <Text className="fs-mini text-secondary">
            置信度 {Math.round(resultConf * 100)}%{resultConf < 0.8 ? ' · 部分为估算,建议核对份量' : ' · 热量来自食物库'}
          </Text>}
          {errorMsg && <Text className="fs-caption text-danger">{errorMsg}</Text>}
          {items.map((it, i) => (
            <View key={i} className="edit-item">
              <Input
                className="edit-name"
                value={it.name}
                onInput={(e) => updateItem(i, { name: e.detail.value })}
              />
              <View className="row" style={{ gap: 8, alignItems: 'center' }}>
                <Input
                  className="edit-kcal"
                  type="number"
                  value={kcalDraft[i] ?? String(it.calories)}
                  onInput={(e) => {
                    const raw = e.detail.value;
                    setKcalDraft((d) => ({ ...d, [i]: raw }));
                    updateItem(i, { calories: Number(raw) || 0 });
                  }}
                />
                <Text className="fs-mini text-secondary">kcal</Text>
                {/* 行尾两个动作:存进我的食物 / 从本餐移除。存只收这一行,不动别的 */}
                <Text className="edit-save" onClick={() => { void saveToMyFoods(it); }}>存</Text>
                <Text className="edit-del" onClick={() => removeItem(i)}>✕</Text>
              </View>
            </View>
          ))}
          {!manualOpen ? (
            <Text className="add-manual" onClick={() => setManualOpen(true)}>+ 手动添加一条</Text>
          ) : (
            <View className="manual-row">
              <Input className="edit-name" placeholder="食物名" value={manualName} onInput={(e) => setManualName(e.detail.value)} />
              <Input className="edit-kcal" type="number" placeholder="热量" value={manualKcal} onInput={(e) => setManualKcal(e.detail.value)} />
              <Button size="mini" className="btn btn--primary" onClick={addManual}>加</Button>
            </View>
          )}
          {editId && <Text className="add-manual" onClick={cancelEdit}>取消编辑</Text>}
          <View className="fd-confirm-actions mt-3">
            {!editId && (
              <Button className="btn btn--secondary fd-save-combo-btn" onClick={() => void saveAsCombo()}>
                存为套餐
              </Button>
            )}
            <Button className="btn btn--primary fd-save-main-btn" loading={saving} onClick={save}>
              {editId ? '保存修改' : `保存到${MEALS.find((m) => m.key === meal)?.label}`}
            </Button>
          </View>
        </View>
      )}

      {state === 'failed' && (
        <View className="card">
          <Text className="fs-h2 text-danger">{errorKind === 'quota' ? '识别暂时用不了' : '识别失败'}</Text>
          {errorKind === 'quota' ? (
            <Text className="fs-caption">识别额度暂时用完了，先用下面的手动记录。今天的汇总照样算。</Text>
          ) : (
            <Text className="fs-caption">{errorMsg}。未影响数据，请重试或换一种描述。</Text>
          )}
          <Button
            className="btn btn--primary btn--block"
            style={{ marginTop: 10 }}
            onClick={() => startManual(text)}
          >手动记一条</Button>
          {errorKind !== 'quota' && (
            <Text
              className="fs-mini text-brand"
              style={{ display: 'block', marginTop: 10 }}
              onClick={() => parse()}
            >再试一次</Text>
          )}
        </View>
      )}

      {/* 当日记录:按餐次分组 */}
      <View className="card">
        <Text className="fs-h1">今日记录</Text>
        {/* 今日三大营养素合计 —— 以前这一页只有每餐的热量,「今天蛋白吃了多少」
            在哪儿都看不到(服务端一直存着,见 types.FoodLog)。这里是「记的时候看」的那处,
            窗口日均与目标在趋势页 —— 两处口径同源(utils/nutrition)。
            手动只填名字+热量的记录克数是 0,一整天都这么记就不显示,免得摆一份假的 0 */}
        {anyMacros(logs) && <View className="day-macros">
          {macroTarget ? (
            /* 有目标 → 三行「吃了多少 / 该吃多少」。趋势页那句日均蛋白差多少是**回顾**,
               这里是**当天**:记完一顿立刻看到还差多少,差距才有机会在下一顿补上。
               超了封顶在 100%(条不越界),数字照实写 —— 超了多少本身是条信息 */
            <View className="day-macros__goals">
              {([
                ['p', '蛋白', dayMacro.proteinG, macroTarget.proteinG],
                ['c', '碳水', dayMacro.carbG, macroTarget.carbG],
                ['f', '脂肪', dayMacro.fatG, macroTarget.fatG]
              ] as const).map(([k, label, got, target]) => {
                const pct = target > 0 ? Math.min(100, Math.round((got / target) * 100)) : 0;
                return (
                  <View className="day-macros__goal" key={k}>
                    <Text className={`day-macros__glabel is-${k}`}>{label}</Text>
                    <View className="day-macros__gtrack">
                      <View
                        className={`day-macros__gfill is-${k}${got > target ? ' is-over' : ''}`}
                        style={{ width: `${pct}%` }}
                      />
                    </View>
                    <Text className="day-macros__gval">
                      {Math.round(got)}/{target}g{got > target ? ' · 超了' : ''}
                    </Text>
                  </View>
                );
              })}
            </View>
          ) : (
            <View className="day-macros__bar">
              {dayShare && ([['p', dayShare.proteinG], ['c', dayShare.carbG], ['f', dayShare.fatG]] as const).map(([k, pct]) => (
                <View key={k} className={`day-macros__seg is-${k}`} style={{ width: `${pct}%` }} />
              ))}
            </View>
          )}
          <Text className="day-macros__line">{macroLine(dayMacro)}</Text>
          {dayShare && <Text className="day-macros__share">{shareLine(dayShare)}</Text>}
        </View>}
        {logsLoading && logs.length === 0 && <Text className="fs-mini text-secondary">正在加载…</Text>}
        {logsError && <Text className="fs-mini text-secondary" onClick={() => { setLogsError(''); void loadLogs(); }}>今日记录加载失败，点击重试</Text>}
        {!logsLoading && !logsError && logs.length === 0 && <Text className="fs-mini text-secondary">还没有记录</Text>}
        {MEALS.map((m) => {
          const group = logs.filter((l) => l.meal === m.key);
          if (group.length === 0) return null;
          const subtotal = group.reduce((s, l) => s + l.totalCalories, 0);
          return (
            <View key={m.key} className="meal-group">
              <View className="between">
                <Text className="fs-caption text-secondary">{m.label}</Text>
                <Text className="fs-mini text-secondary">{Math.round(subtotal)} kcal</Text>
              </View>
              {group.map((log) => (
                <View key={log.id} className="log-item">
                  <View className="col flex-1">
                    <Text className="fs-caption">
                      {(log.items as { name: string }[]).map((i) => i.name).join('、')}
                    </Text>
                    <Text className="fs-mini text-secondary">{Math.round(log.totalCalories)} kcal</Text>
                  </View>
                  <Text className="fs-mini text-brand row-act" onClick={() => onEditLog(log)}>编辑</Text>
                  <Text className="edit-del row-act" onClick={() => onDeleteLog(log.id)}>删除</Text>
                </View>
              ))}
            </View>
          );
        })}
      </View>

      {/* 食物库弹层:搜索 + 分类筛选 + 「我的」。行内的「加入」都进当前餐次 */}
      {libOpen && (
        <View className="fd-mask" onClick={() => setLibOpen(false)}>
          {/* scroll-view:小程序里 CSS overflow-y 滚不动,弹层根必须是 ScrollView */}
          <ScrollView scrollY className="fd-sheet" onClick={(e) => e.stopPropagation()}>
            <View className="fd-handle" />
            <Text className="fd-sheet-title">食物库</Text>
            <Text className="fs-mini text-secondary fd-sheet-sub">{libCat === '我的' ? '存过的条目,一键加回' : '180+ 种食物,按常见份量估热量'}</Text>
            <Text className="lib-tool-link" onClick={() => navigate('/pages/food-tools/index')}>小工具:食物对比 · 估重参考 · 红黑榜 ›</Text>
            <Input className="lib-search" placeholder="搜索食物名称,如:鸡胸肉" value={libKw} onInput={(e) => setLibKw(e.detail.value)} />
            <View className="lib-chips">
              {['我的', ...FOOD_CATEGORIES].map((c) => <Text key={c} className={`lib-chip${libCat === c ? ' active' : ''}`} onClick={() => setLibCat(c)}>{c}</Text>)}
            </View>
            {/* 「我的」是服务端数据,其余分组是本地静态库 —— 两边行长相近,但「我的」多一个删除 */}
            {libCat === '我的' && <>
              {myFoods === null && <Text className="fs-mini text-secondary">正在加载…</Text>}
              {myFoods !== null && myFoods.length === 0 && <Text className="fs-mini text-secondary">记一餐时点行尾的「存」,存过的会出现在这里</Text>}
              {myFoods !== null && myFoods.length > 0 && myFiltered.length === 0 && <Text className="fs-mini text-secondary">「我的」里没有匹配的,换个关键词试试。</Text>}
              {myFiltered.map((f) => (
                <View className="edit-item" key={f.id}>
                  <View className="col flex-1">
                    <Text className="fs-caption">{f.name} · 约 {Math.round(f.calories)} kcal</Text>
                    <Text className="fs-mini text-secondary">{f.amount || '1 份'} · 蛋白 {Math.round(f.proteinG)}g / 碳水 {Math.round(f.carbG)}g / 脂肪 {Math.round(f.fatG)}g</Text>
                  </View>
                  <View className="row" style={{ gap: 8, alignItems: 'center' }}>
                    <Button className="btn btn--mini btn--secondary" onClick={() => { addFromLibrary({ name: f.name, amount: f.amount || '1 份', calories: f.calories, proteinG: f.proteinG, carbG: f.carbG, fatG: f.fatG, category: '我的' }); setLibOpen(false); }}>加入</Button>
                    <Text className="edit-del" onClick={() => { void delMyFood(f.id); }}>✕</Text>
                  </View>
                </View>
              ))}
            </>}
            {libCat !== '我的' && <>
              {libFiltered.length === 0 && <Text className="fs-mini text-secondary">没有找到相关食物,换个关键词试试。</Text>}
              {libFiltered.slice(0, 60).map((f) => (
                <View className="edit-item" key={`${f.category}-${f.name}`}>
                  <View className="col flex-1">
                    <Text className="fs-caption">{f.name} · 约 {f.calories} kcal</Text>
                    <Text className="fs-mini text-secondary">{f.amount} · 蛋白 {f.proteinG}g / 碳水 {f.carbG}g / 脂肪 {f.fatG}g</Text>
                  </View>
                  <Button className="btn btn--mini btn--secondary" onClick={() => { addFromLibrary(f); setLibOpen(false); }}>加入</Button>
                </View>
              ))}
              {libFiltered.length > 60 && <Text className="lib-more fs-mini text-secondary">共 {libFiltered.length} 条,仅显示前 60 条,输入名称可精确搜索</Text>}
            </>}
          </ScrollView>
        </View>
      )}

      {/* 常用食物弹层:近 30 天频次聚合;还没有沉淀时拿「今日吃过」兜底 */}
      {freqOpen && (
        <View className="fd-mask" onClick={() => setFreqOpen(false)}>
          <ScrollView scrollY className="fd-sheet" onClick={(e) => e.stopPropagation()}>
            <View className="fd-handle" />
            <Text className="fd-sheet-title">常用食物</Text>
            <Text className="fs-mini text-secondary fd-sheet-sub">按近 30 天记录自动沉淀</Text>
            {frequent === null && <Text className="fs-mini text-secondary">正在加载…</Text>}
            {frequentError && <Text className="fs-mini text-secondary" onClick={loadFrequent}>常用食物加载失败，点击重试</Text>}
            {frequent !== null && !frequentError && frequent.length === 0 && <>
              <Text className="fs-mini text-secondary">还没有常用食物,多记录几天就会出现在这里。</Text>
              {logs.length > 0 && <Text className="fs-h2 fd-today-head">今日吃过</Text>}
            </>}
            {(frequent ?? []).map((f) => <View className="edit-item" key={f.name}>
              <View className="col flex-1">
                <Text className="fs-caption">{f.name} · 约 {f.calories} kcal</Text>
                <Text className="fs-mini text-secondary">{f.amount || '1 份'} · 近 30 天 {f.count} 次</Text>
              </View>
              <Button className="btn btn--mini btn--secondary" onClick={() => {
                setSource('manual');
                setResultConf(null);
                setItems(prev => [...prev, { name: f.name, amount: f.amount || '1 份', calories: f.calories, proteinG: f.proteinG, carbG: f.carbG, fatG: f.fatG }]);
                setState('need_confirm');
                setFreqOpen(false);
              }}>加入本餐</Button>
            </View>)}
            {frequent !== null && frequent.length === 0 && Array.from(new Map(logs.flatMap(log => log.items).map(item => [item.name, item])).values()).map(item => <View className="edit-item" key={item.name}>
              <Text className="fs-caption">{item.name} · {item.calories} kcal</Text>
              <Button className="btn btn--mini btn--secondary" onClick={() => { setSource('manual'); setResultConf(null); setItems(prev => [...prev, {...item}]); setState('need_confirm'); setFreqOpen(false); }}>加入本餐</Button>
            </View>)}
          </ScrollView>
        </View>
      )}
    </Screen>
  );
}

