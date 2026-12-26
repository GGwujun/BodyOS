import { useEffect, useMemo, useState } from 'react';
import { Image, Input, ScrollView, Text, View } from '@tarojs/components';
import { mediaUrl } from '@/services/training';
import dumbbellIcon from '@/assets/icons/dumbbell.png';
import { BODYPART_ZH, EQUIPMENT_ZH, EXERCISES, type ExerciseEntry } from '../../data/exercises';
import { customEntries } from '../../engine/custom';
import { demoUrl } from '../../engine/ex-media';
import { matchesQuery } from '../../engine/search';
import './index.scss';

export interface ExercisePickerSheetProps {
  open: boolean;
  title: string;
  multi?: boolean;
  activeIds?: string[];
  showNewCustom?: boolean;
  onNewCustom?: () => void;
  onClose: () => void;
  onPick: (ex: ExerciseEntry) => void;
  onConfirmMulti?: (list: ExerciseEntry[]) => void;
}

const BODYPART_KEYS = Object.keys(BODYPART_ZH);
const MAX_SHOW = 80;
const zh = (map: Record<string, string>, key: string): string => map[key] ?? key;

export default function ExercisePickerSheet({
  open,
  title,
  multi = false,
  activeIds = [],
  showNewCustom = false,
  onNewCustom,
  onClose,
  onPick,
  onConfirmMulti
}: ExercisePickerSheetProps) {
  const [bp, setBp] = useState<string>('chest');
  const [kw, setKw] = useState('');
  const [picked, setPicked] = useState<string[]>([]);

  useEffect(() => {
    if (open) {
      setPicked([]);
      setKw('');
    }
  }, [open]);

  const allExercises = useMemo(() => [...customEntries(), ...EXERCISES], [open]);
  const activeSet = useMemo(() => new Set(activeIds), [activeIds]);
  const pickedSet = useMemo(() => new Set(picked), [picked]);

  const list = useMemo(() => {
    const q = kw.trim();
    const pool = q
      ? allExercises.filter((e) => matchesQuery(e, q))
      : bp === 'all'
        ? allExercises
        : allExercises.filter((e) => e.bodyPart === bp);
    return pool.slice(0, MAX_SHOW);
  }, [allExercises, bp, kw]);

  if (!open) return null;

  const toggleItem = (ex: ExerciseEntry) => {
    if (!multi) {
      onPick(ex);
      return;
    }
    setPicked((prev) =>
      prev.includes(ex.id) ? prev.filter((id) => id !== ex.id) : [...prev, ex.id]
    );
  };

  const confirmMulti = () => {
    if (!picked.length) return;
    const byId = new Map(allExercises.map((e) => [e.id, e]));
    const selected = picked.map((id) => byId.get(id)).filter(Boolean) as ExerciseEntry[];
    if (onConfirmMulti) {
      onConfirmMulti(selected);
    } else if (selected[0]) {
      onPick(selected[0]);
    }
    setPicked([]);
  };

  return (
    <View className="eps-mask" onClick={onClose}>
      <View className="eps-sheet" onClick={(e) => e.stopPropagation()}>
        <View className="eps-head">
          <Text className="eps-title">{title}</Text>
          <Text className="eps-close" onClick={onClose}>收起</Text>
        </View>

        <View className="eps-search-row">
          <Input
            className="eps-search"
            value={kw}
            placeholder="搜动作名、部位或器械"
            placeholderClass="eps-search-ph"
            confirmType="search"
            onInput={(e) => setKw(e.detail.value)}
          />
          {kw && (
            <Text className="eps-clear" onClick={() => setKw('')}>清除</Text>
          )}
          {showNewCustom && onNewCustom && (
            <Text className="eps-new" onClick={onNewCustom}>＋ 自建</Text>
          )}
        </View>

        <View className="eps-main">
          {!kw.trim() && (
            <ScrollView scrollY className="eps-rail">
              <View className="eps-rail__inner">
                {BODYPART_KEYS.map((key) => (
                  <View
                    key={key}
                    className={`eps-rail-item${bp === key ? ' is-on' : ''}`}
                    onClick={() => setBp(key)}
                  >
                    <Text className="eps-rail-t">{zh(BODYPART_ZH, key)}</Text>
                  </View>
                ))}
              </View>
            </ScrollView>
          )}

          <ScrollView scrollY className="eps-grid-wrap">
            <View className="eps-grid">
              {list.map((ex) => {
                const isPicked = pickedSet.has(ex.id);
                const isActive = activeSet.has(ex.id);
                const gif = demoUrl(ex.id);
                const imgSrc = gif ? mediaUrl(gif) : '';
                return (
                  <View
                    key={ex.id}
                    className={`eps-card${isPicked ? ' is-picked' : ''}${isActive ? ' is-active' : ''}`}
                    onClick={() => toggleItem(ex)}
                  >
                    <View className="eps-thumb">
                      {imgSrc ? (
                        <Image className="eps-thumb__img" src={imgSrc} mode="aspectFill" lazyLoad />
                      ) : (
                        <Image className="eps-thumb__ph" src={dumbbellIcon} mode="aspectFit" />
                      )}
                      {isPicked && <Text className="eps-badge is-picked">✓</Text>}
                      {!isPicked && isActive && <Text className="eps-badge is-active">已选</Text>}
                    </View>
                    <Text className="eps-name">{ex.nameZh}</Text>
                    <Text className="eps-sub">{zh(EQUIPMENT_ZH, ex.equipment)}</Text>
                  </View>
                );
              })}
              {list.length === 0 && (
                <View className="eps-empty">
                  <Text className="eps-empty-t">没找到匹配的动作</Text>
                </View>
              )}
            </View>
          </ScrollView>
        </View>

        {multi && (
          <View className="eps-foot">
            <Text className="eps-foot-info">
              {picked.length > 0 ? `已选 ${picked.length} 个动作` : '点选动作，支持多选'}
            </Text>
            <View
              className={`eps-confirm${picked.length === 0 ? ' is-off' : ''}`}
              onClick={confirmMulti}
            >
              <Text className="eps-confirm__t">
                {picked.length > 0 ? `确认添加 (${picked.length})` : '确认添加'}
              </Text>
            </View>
          </View>
        )}
      </View>
    </View>
  );
}
