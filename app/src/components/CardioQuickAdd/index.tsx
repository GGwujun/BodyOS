import { useEffect, useState } from 'react';
import { Button, Input, ScrollView, Text, View } from '@tarojs/components';
import { Close } from '@taroify/icons';
import { activityApi, userApi } from '@/services';
import { track } from '@/services/analytics';
import { toast } from '@/utils/ui';
import { nowISO } from '@/utils/date';
import { cardioOf, estimateCalories, parseDistanceKm, parseIncline, paceText } from '@/utils/cardio';
import type { Activity } from '@/services/types';
import './index.scss';

/** 新增的类型一律**追加**在末尾:编辑时按 `indexOf` 反查。表里**没有「力量训练」**—— 力量是另一摊事(计划→开练→逐组→渐进),门在运动 tab 的主卡;在这儿记一条「力量训练」只记了个消耗、不进渐进,是假记录 */
const EX_TYPES = ['跑步', '快走', '骑行', '游泳', '跳绳', '球类', '瑜伽', '徒步', '其他'];
const DUR_CHIPS = [15, 30, 45, 60];

interface CardioQuickAddProps {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  /** 装入要编辑的那条;null = 新记。编辑与新建同一个弹层、同一套字段 */
  edit?: Activity | null;
  /** 埋点里记这扇门开在哪(exercise 页 / 运动 tab) */
  from?: string;
  /** 预选运动类型(如「跳绳」「瑜伽」) */
  defaultType?: string;
  /** 补卡日期 YYYY-MM-DD(为空默认今天) */
  defaultDate?: string;
}

/**
 * 有氧快记弹层 —— 运动页和运动 tab 共用的那一份(像 WeightSheet 之于记体重)。
 *
 * 为什么是 chips 不是表单:有氧的量纲就两个(什么运动、多久),消耗能按体重估。
 * 原来的折叠表单要过 类型选择器→时长→(距离→坡度)→消耗→添加 五六步;
 * chips 把前两步点一下就完,消耗自动按体重估好预填 —— **三步记完一笔**:
 * 点类型、点时长、按保存。
 */
export default function CardioQuickAdd({ open, onClose, onSaved, edit = null, from = 'exercise', defaultType, defaultDate }: CardioQuickAddProps) {
  const [typeIdx, setTypeIdx] = useState(0);
  const [duration, setDuration] = useState('');
  const [calories, setCalories] = useState('');
  /** 距离按「公里」收,存的时候转米;坡度按跑步机上的百分数收 */
  const [distance, setDistance] = useState('');
  const [incline, setIncline] = useState('');
  const [saving, setSaving] = useState(false);
  /** 估算消耗要用体重;拿不到就按默认体重估,字段下那行说明照实写 */
  const [weightKg, setWeightKg] = useState<number | undefined>(undefined);

  /* 每次打开都按「新记/编辑」装载一遍 —— 关掉时的残留不能带到下一次 */
  useEffect(() => {
    if (!open) return;
    if (edit) {
      const idx = EX_TYPES.indexOf(edit.type);
      setTypeIdx(idx >= 0 ? idx : EX_TYPES.length - 1);
      setDuration(edit.durationMin != null ? String(edit.durationMin) : '');
      setCalories(String(Math.round(edit.calories)));
      // 米 → 公里(留一位小数就够;存的是米,显示不该多出「5.200」这种尾巴)
      setDistance(edit.distanceM != null ? String(Math.round(edit.distanceM / 100) / 10) : '');
      setIncline(edit.inclinePct != null ? String(edit.inclinePct) : '');
    } else {
      const idx = defaultType ? EX_TYPES.indexOf(defaultType) : -1;
      setTypeIdx(idx >= 0 ? idx : 0);
      setDuration(''); setCalories(''); setDistance(''); setIncline('');
    }
  }, [open, edit, defaultType]);

  useEffect(() => {
    userApi.getProfile()
      .then((p) => setWeightKg(p.weightKg ?? undefined))
      .catch(() => { /* 估不出就按默认体重,那行说明照实写 */ });
  }, []);

  // 当前选的这项运动要不要问距离/坡度;问的话算一下配速给个即时反馈
  const spec = cardioOf(EX_TYPES[typeIdx]);
  const durNum = duration ? Number(duration) : null;
  const typedDistanceM = spec ? parseDistanceKm(distance) : null;
  const pace = spec ? paceText(EX_TYPES[typeIdx], durNum, typedDistanceM) : '';
  /** 按体重估的消耗 —— 类型或时长一变就重算。只在消耗框**空着**时预填:
   *  用户改过的数不覆盖(那是他的数,不替他做主);编辑模式也从不动 */
  const guess = durNum && durNum > 0 ? estimateCalories(EX_TYPES[typeIdx], durNum, weightKg) : null;
  useEffect(() => {
    if (!open || edit) return;
    if (guess != null && calories.trim() === '') setCalories(String(guess));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guess, open]);

  const canSave = calories.trim() !== '' && Number.isFinite(Number(calories)) && Number(calories) >= 0;

  const save = async () => {
    if (saving) return;
    const cal = Number(calories);
    const dur = duration ? Number(duration) : undefined;
    const type = EX_TYPES[typeIdx];
    if (!calories.trim() || !Number.isFinite(cal) || cal < 0) {
      toast('请填写非负的消耗热量', 'none');
      return;
    }
    if (dur !== undefined && (!Number.isInteger(dur) || dur <= 0)) {
      toast('运动时长必须为正整数分钟', 'none'); return;
    }
    // 距离/坡度只对「按距离算的运动」有意义,填错了当场说,不能悄悄丢掉
    const distanceM = spec && distance.trim() ? parseDistanceKm(distance) : null;
    if (spec && distance.trim() && distanceM == null) {
      toast('距离请按公里填,比如 5.2', 'none'); return;
    }
    const inclinePct = spec && incline.trim() ? parseIncline(incline) : null;
    if (spec && incline.trim() && inclinePct == null) {
      toast('坡度填 0-40 之间的数,比如 6', 'none'); return;
    }
    setSaving(true);
    try {
      if (edit) {
        await activityApi.updateActivity(edit.id, {
          type,
          durationMin: dur,
          calories: cal,
          // 显式传 null:换成不问距离的运动时,要把上一次的距离真的清掉
          distanceM: distanceM ?? null,
          inclinePct: inclinePct ?? null
        });
        toast('已更新');
      } else {
        await activityApi.createActivity({
          type,
          durationMin: dur,
          calories: cal,
          distanceM: distanceM ?? undefined,
          inclinePct: inclinePct ?? undefined,
          startedAt: defaultDate ? `${defaultDate}T18:00:00+08:00` : nowISO(),
          source: 'manual'
        });
        toast('已添加');
      }
      track('cardio_quick_save', 'record', { from, type, duration_min: dur ?? 0, edit: !!edit });
      onClose();
      onSaved();
    } catch (e) {
      toast((e as { message?: string })?.message || (edit ? '更新失败，请重试' : '添加失败，请重试'), 'error');
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;
  return (
    <View className="cq-mask" onClick={() => !saving && onClose()}>
      <ScrollView scrollY className="cq-sheet" onClick={(e) => e.stopPropagation()}>
        <View className="cq-handle" />
        <View className="cq-head">
          <View className="cq-head-copy">
            <Text className="cq-title">{edit ? '编辑运动记录' : '记一笔运动'}</Text>
            <Text className="cq-sub">选类型、选时长，消耗自动估</Text>
          </View>
          <View className="cq-x" onClick={() => !saving && onClose()}>
            <Close size={13} />
          </View>
        </View>

        {/* 类型:一排可换行的 chips,点一下选中。不横滑 —— 横滑藏起来的选项等于没有 */}
        <Text className="cq-label">什么运动</Text>
        <View className="cq-chips">
          {EX_TYPES.map((t, i) => (
            <Text key={t} className={`cq-chip${i === typeIdx ? ' is-on' : ''}`} onClick={() => setTypeIdx(i)}>{t}</Text>
          ))}
        </View>

        {/* 时长:常用档点一下,别的直接在同一行里输 —— 单独占一整行会让弹层高出一截 */}
        <Text className="cq-label">多久(分钟)</Text>
        <View className="cq-dur-row">
          {DUR_CHIPS.map((n) => (
            <Text key={n} className={`cq-chip${duration === String(n) ? ' is-on' : ''}`} onClick={() => setDuration(String(n))}>{n}</Text>
          ))}
          <Input
            className="cq-input cq-dur-input"
            type="number"
            placeholder="自定"
            placeholderClass="cq-ph"
            value={DUR_CHIPS.some((n) => String(n) === duration) ? '' : duration}
            onInput={(e) => setDuration(e.detail.value)}
          />
        </View>

        {/* 距离/坡度只对按距离算的运动出现 —— 给瑜伽问「跑了多远」是没话找话 */}
        {spec && (
          <>
            <View className="cq-fields">
              <View className="cq-field">
                <Text className="cq-label">距离(公里)</Text>
                <Input className="cq-input" type="digit" placeholder="选填，比如 5.2" placeholderClass="cq-ph" value={distance} onInput={(e) => setDistance(e.detail.value)} />
              </View>
              {spec.kind === 'pace' && (
                <View className="cq-field">
                  <Text className="cq-label">坡度(%)</Text>
                  <Input className="cq-input" type="digit" placeholder="跑步机才有" placeholderClass="cq-ph" value={incline} onInput={(e) => setIncline(e.detail.value)} />
                </View>
              )}
            </View>
            {pace && <Text className="cq-pace">{pace}</Text>}
          </>
        )}

        <View className="cq-kcal-row">
          <Input className="cq-input cq-kcal" type="number" value={calories} onInput={(e) => setCalories(e.detail.value)} />
          <Text className="cq-kcal-hint">{guess != null ? 'kcal · 按体重估的，可改' : 'kcal'}</Text>
        </View>

        <Button className="cq-save" loading={saving} disabled={saving || !canSave} onClick={save}>
          {saving ? '正在保存…' : edit ? '保存修改' : '添加这笔'}
        </Button>
        <Text className="cq-cancel" onClick={() => !saving && onClose()}>先不记了</Text>
      </ScrollView>
    </View>
  );
}
