import { useEffect, useState } from 'react';
import { Button, Input, Text, View, ScrollView } from '@tarojs/components';
import Taro from '@tarojs/taro';
import { Close, Delete } from '@taroify/icons';
import { bodyApi } from '@/services';
import { toast } from '@/utils/ui';
import { nowISO, dayAtNowTime, todayStr } from '@/utils/date';
import type { BodyMeasurement } from '@/services/types';
import './index.scss';

type WeightUnit = 'kg' | 'jin';
const UNIT_KEY = 'bodyos.weight.unit';

/** 上次用「斤」的人下次打开还是斤 —— 国内体重秤很多只读斤,每次重选一遍太烦 */
function initialUnit(): WeightUnit {
  try { return Taro.getStorageSync(UNIT_KEY) === 'jin' ? 'jin' : 'kg'; } catch { return 'kg'; }
}

interface WeightSheetProps {
  open: boolean;
  onClose: () => void;
  /** 保存成功后回调,父页面据此刷新数据 */
  onSaved?: () => void;
  /**
   * 要不要带那截历史(默认带)。
   * **记错一笔是常事**(小数点点错、早上称完晚上想改),而删掉它的门以前只有一处:
   * 记录页那个弹层自己写的版本。首页、体重页、方案页用的是这个共用版,没有历史 ——
   * 同一个动作在三个地方三种长相,而且只有在其中一处能改错。
   *
   * 训练中那一次(`workout`)传 false:那一趟是练到一半顺手站上秤,
   * 历史列表会跟「回到训练」抢地方。
   */
  history?: boolean;
  /**
   * 记哪一天(YYYY-MM-DD),默认今天。补记昨天用:体重是「那天的读数」,
   * 早上忘了称、中午想起来补 —— 日期得落在昨天,不然曲线长错地方
   * (measuredAt 的钟点取当下,见 utils/date 的 dayAtNowTime)。
   */
  date?: string;
}

/** 记录体重底部弹层 — 首页 / 记录 / 体重数据 / 方案 / 训练中 共用 */
export default function WeightSheet({ open, onClose, onSaved, history = true, date }: WeightSheetProps) {
  const [weight, setWeight] = useState('');
  const [unit, setUnit] = useState<WeightUnit>(initialUnit);
  const [saving, setSaving] = useState(false);
  // 历史:每次打开都重拉(含刚存进去的那笔),失败可就地重试
  const [list, setList] = useState<BodyMeasurement[] | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [deletingId, setDeletingId] = useState('');

  const loadList = () => {
    setListLoading(true);
    bodyApi.listBodyMeasurements({ pageSize: 20 })
      .then((r) => setList(r.items.filter((m) => m.weightKg != null)))
      .catch(() => setList(null))
      .finally(() => setListLoading(false));
  };
  useEffect(() => {
    if (open && history) loadList();
    // 关掉时把上一次的列表清掉:再打开时不该先闪一眼旧数据
    if (!open) setList(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, history]);

  if (!open) return null;

  const remove = async (id: string) => {
    if (deletingId) return;
    const { confirm } = await Taro.showModal({ title: '删除记录', content: '确定删除这条体重记录吗？' });
    if (!confirm) return;
    setDeletingId(id);
    try {
      await bodyApi.deleteBodyMeasurement(id);
      setList((l) => l?.filter((m) => m.id !== id) ?? null);
      toast('已删除');
      onSaved?.();
    } catch (e) {
      toast((e as { message?: string })?.message || '删除失败，请重试', 'error');
    } finally {
      setDeletingId('');
    }
  };

  const pickUnit = (next: WeightUnit) => {
    setUnit(next);
    try { Taro.setStorageSync(UNIT_KEY, next); } catch { /* 存不下也不影响这一次 */ }
  };

  const save = async () => {
    if (saving) return;
    const value = Number(weight);
    if (!weight.trim() || !Number.isFinite(value) || value <= 0) { toast('请输入大于 0 的体重', 'none'); return; }
    // 服务端只存 kg:斤按 1 斤 = 0.5 kg 换算。历史上有人把 160 斤直接当 160 kg 记进去,
    // 首页的 BMR/TDEE 跟着一起离谱 —— 单位摆出来,超范围再确认一次。
    const kg = unit === 'jin' ? value / 2 : value;
    if (kg < 20 || kg > 400) { toast('体重超出合理范围，请检查', 'none'); return; }
    if (kg < 30 || kg > 150) {
      const { confirm } = await Taro.showModal({
        title: '确认体重',
        content: `这次记的是 ${kg.toFixed(1)} kg${unit === 'jin' ? `（${value} 斤）` : ''}，数字对吗？`,
        confirmText: '对，保存',
        cancelText: '改一下'
      });
      if (!confirm) return;
    }
    setSaving(true);
    try {
      await bodyApi.createBodyMeasurement({
        measuredAt: date ? dayAtNowTime(date) : nowISO(),
        weightKg: Math.round(kg * 10) / 10
      });
      toast('已记录');
      setWeight('');
      onClose();
      onSaved?.();
    } catch (e) {
      toast((e as { message?: string })?.message || '保存失败，请重试', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <View className="ws-mask" onClick={() => !saving && onClose()}>
      <View className="ws-sheet" catchMove onClick={(e) => e.stopPropagation()}>
        <View className="ws-handle" />
        <View className="ws-head">
          <View className="ws-head-copy">
            <Text className="ws-title">记录体重</Text>
            <Text className="ws-sub">
              {!date || date === todayStr() ? '只记今天的读数' : `${monthDay(date)} 的读数`}
            </Text>
          </View>
          <View className="ws-x" onClick={() => !saving && onClose()}>
            <Close size={13} />
          </View>
        </View>
        <View className="ws-weight-row">
          <View className="ws-weight-big">
            <Input
              className="ws-input" type="digit" placeholder="输入体重"
              placeholderClass="ws-input-ph" disabled={saving}
              value={weight} onInput={(e) => setWeight(e.detail.value)} focus
            />
            <Text className="ws-weight-unit">{unit === 'jin' ? '斤' : 'kg'}</Text>
          </View>
          <View className="ws-unit-switch">
            <Text className={`ws-unit-opt${unit === 'kg' ? ' active' : ''}`} onClick={() => pickUnit('kg')}>kg</Text>
            <Text className={`ws-unit-opt${unit === 'jin' ? ' active' : ''}`} onClick={() => pickUnit('jin')}>斤</Text>
          </View>
        </View>
        <Button className="ws-save" loading={saving} disabled={saving} onClick={save}>
          {saving ? '正在保存…' : '保存记录'}
        </Button>

        {history && <View className="ws-history">
          <Text className="ws-history__title">历史记录</Text>
          {listLoading && <Text className="ws-history__empty">正在加载…</Text>}
          {!listLoading && list?.length === 0 && <Text className="ws-history__empty">暂无体重记录</Text>}
          {!listLoading && list == null && (
            <Text className="ws-history__empty" onClick={loadList}>历史加载失败，点击重试</Text>
          )}
          {/* scroll-view:小程序里 CSS overflow-y 滚不动,历史列表要用 ScrollView */}
          <ScrollView scrollY className="ws-history__list">
            {(list ?? []).map((m) => (
              <View className="ws-history__row" key={m.id}>
                <Text className="ws-history__date">{fmtMeasured(m.measuredAt)}</Text>
                <Text className="ws-history__value">{m.weightKg != null ? `${m.weightKg} kg` : '—'}</Text>
                <Text
                  className={`ws-history__del${deletingId === m.id ? ' is-busy' : ''}`}
                  onClick={() => remove(m.id)}
                >
                  <Delete size={16} />
                </Text>
              </View>
            ))}
          </ScrollView>
        </View>}
      </View>
    </View>
  );
}

/** 弹层副标题用:YYYY-MM-DD -> M月D日(只给补记昨天那种非今天用) */
function monthDay(date: string): string {
  const [, m, d] = date.split('-').map(Number);
  return `${m}月${d}日`;
}

/** 日期按**本地**算:measuredAt 是 UTC,直接切字符串在 UTC+8 的上午会退回前一天 */
function fmtMeasured(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
