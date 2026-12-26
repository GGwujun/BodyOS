import { useMemo, useState } from 'react';
import { View, Text, Textarea, Button, Map as TaroMap, ScrollView } from '@tarojs/components';
import Taro, { usePullDownRefresh, useDidShow } from '@tarojs/taro';
import Screen from '@/components/Screen';
import CardioQuickAdd from '@/components/CardioQuickAdd';
import { activityApi, dataSourceApi } from '@/services';
import { track } from '@/services/analytics';
import { useAsync } from '@/hooks/useAsync';
import { confirmDelete, toast } from '@/utils/ui';
import { navigate } from '@/utils/nav';
import { addDays, todayStr, nowISO } from '@/utils/date';
import { FireOutlined } from '@taroify/icons';
import { cardioSubText, mmss } from '@/utils/cardio';
import { paceColorPolylines, readLiveTracks, toMapPoints, type LiveTrack } from '@/utils/gps-track';
import type { Activity } from '@/services/types';
import './index.scss';

type RangeKey = '7d' | '30d' | 'today';
type FilterKey = 'all' | 'strength' | 'cardio';

const RANGES: { key: RangeKey; label: string; days: number }[] = [
  { key: '30d', label: '近 30 天', days: 29 },
  { key: '7d', label: '近 7 天', days: 6 },
  { key: 'today', label: '今天', days: 0 }
];

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'strength', label: '力量' },
  { key: 'cardio', label: '有氧' }
];

/**
 * 统一运动历史 (V1.0)
 * - 默认拉取近 30 天记录（解决原版写死 todayStr 导致昨天的 5 公里 GPS 轨迹过零点失踪的 Bug）
 * - 支持 [全部 | 力量 | 有氧] 分栏筛选与按日分组
 * - 完整承接本机最近 20 条 GPS 轨迹回放、手动补记、微信运动同步与力量明细直达
 */
export default function Exercise() {
  const today = todayStr();
  const [range, setRange] = useState<RangeKey>('30d');
  const [filter, setFilter] = useState<FilterKey>('all');

  const fromDate = useMemo(() => {
    const r = RANGES.find((x) => x.key === range) ?? RANGES[0];
    return addDays(today, -r.days);
  }, [range, today]);

  const { data, loading, error, refresh: load } = useAsync(
    () => (fromDate === today
      ? activityApi.listActivities(today, 1, 100)
      : activityApi.listActivitiesRange(fromDate, today, 1, 100)),
    [fromDate, today]
  );

  const activities = data?.items ?? [];
  const [aiText, setAiText] = useState('');
  const [parsing, setParsing] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [editAct, setEditAct] = useState<Activity | null>(null);
  const [tracks, setTracks] = useState<LiveTrack[]>([]);
  const [viewTrk, setViewTrk] = useState<LiveTrack | null>(null);
  const trkOf = useMemo(() => new Map(tracks.map((t) => [t.id, t])), [tracks]);

  useDidShow(() => {
    setTracks(readLiveTracks());
    void load();
  });

  usePullDownRefresh(async () => {
    setTracks(readLiveTracks());
    await load();
    Taro.stopPullDownRefresh();
  });

  const filtered = useMemo(() => {
    return activities.filter((a) => {
      if (filter === 'strength') return a.source === 'training' || a.type.includes('力量');
      if (filter === 'cardio') return a.source !== 'training' && !a.type.includes('力量');
      return true;
    });
  }, [activities, filter]);

  const totalKcal = useMemo(
    () => filtered.reduce((acc, a) => acc + Math.round(a.calories || 0), 0),
    [filtered]
  );

  const grouped = useMemo(() => {
    const map = new Map<string, Activity[]>();
    for (const a of filtered) {
      const day = localDateOf(a.startedAt, today);
      const list = map.get(day);
      if (list) list.push(a);
      else map.set(day, [a]);
    }
    return Array.from(map.entries()).sort((a, b) => (a[0] < b[0] ? 1 : -1));
  }, [filtered, today]);

  const matchedTrackIds = useMemo(() => {
    const ids = new Set<string>();
    for (const a of filtered) {
      if (trkOf.has(a.id)) ids.add(a.id);
    }
    return ids;
  }, [filtered, trkOf]);

  const unmatchedTracks = useMemo(
    () => (filter === 'strength' ? [] : tracks.filter((t) => !matchedTrackIds.has(t.id))),
    [filter, tracks, matchedTrackIds]
  );

  const openQuick = (edit: Activity | null) => {
    setEditAct(edit);
    setQuickOpen(true);
    track('cardio_quick_open', 'record', { from: 'exercise', edit: !!edit });
  };

  const parse = async () => {
    if (parsing) return;
    if (!aiText.trim()) {
      toast('请输入运动描述', 'none');
      return;
    }
    setParsing(true);
    track('ai_activity_parse_start', 'ai');
    try {
      const r = await activityApi.parseActivity(aiText);
      if (!r.activities.length) { toast('未识别到运动，请补充描述', 'none'); return; }
      const confirmation = await Taro.showModal({
        title: '确认运动记录',
        content: r.activities.map((a) => `${a.type} · ${a.durationMin == null ? '时长未提供' : `${a.durationMin}分钟`}`
          + (cardioSubText(a.type, a.durationMin, a.distanceM, a.inclinePct)
            ? ` · ${cardioSubText(a.type, a.durationMin, a.distanceM, a.inclinePct)}` : '')
          + ` · 估算${a.calories} kcal`).join('\n'),
        confirmText: '确认保存',
        cancelText: '暂不保存'
      });
      if (!confirmation.confirm) return;
      for (const a of r.activities) {
        await activityApi.createActivity({
          type: a.type,
          durationMin: a.durationMin,
          calories: a.calories,
          distanceM: a.distanceM,
          inclinePct: a.inclinePct,
          startedAt: a.startedAt ?? nowISO(),
          source: 'ai_text'
        });
      }
      track('ai_activity_parse_confirm', 'ai', { items: r.activities.length });
      toast(`已添加 ${r.activities.length} 条`);
      setAiText('');
      await load();
    } catch (e) {
      toast((e as { message?: string })?.message || '解析失败', 'error');
    } finally {
      setParsing(false);
    }
  };

  const onDelete = async (id: string) => {
    const ok = await confirmDelete('删除这条运动记录?', '删除后当日消耗将重新计算。');
    if (!ok) return;
    try {
      await activityApi.deleteActivity(id);
      await load();
      toast('已删除');
    } catch {
      toast('删除失败', 'error');
    }
  };

  const [syncing, setSyncing] = useState(false);
  const syncNow = async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      const r = await dataSourceApi.syncWechatRun();
      toast(r.syncedCount > 0 ? `已同步 ${r.syncedCount} 条新记录` : '运动数据已是最新');
      await load();
    } catch (e) {
      toast((e as { message?: string })?.message || '同步失败，请重试', 'error');
    } finally {
      setSyncing(false);
    }
  };

  return (
    <Screen className="exercise-page">
      {/* 顶部双快捷入口:实时 GPS + 手动补记 */}
      <View className="ex-top-actions">
        <View
          className="ex-add"
          onClick={() => {
            track('cardio_live_open', 'record', { from: 'exercise' });
            navigate('/pkg-exercise/live/index');
          }}
        >
          <Text className="ex-add-t">实时记录 (GPS) ›</Text>
          <Text className="ex-add-s">跑步 / 骑行 / 跑步机</Text>
        </View>
        <View className="ex-add ex-add--manual" onClick={() => openQuick(null)}>
          <Text className="ex-add-t">+ 手动补记</Text>
          <Text className="ex-add-s">游泳 / 球类 / 补录</Text>
        </View>
      </View>

      {/* 轻工具条:微信运动同步 + 力量训练组次详情 */}
      <View className="ex-sub-links">
        <Text className="ex-sync-link" onClick={() => !syncing && syncNow()}>
          {syncing ? '正在同步微信运动…' : '↻ 同步微信运动'}
        </Text>
        <Text
          className="ex-sync-link"
          onClick={() => navigate('/pkg-exercise/log-history/index')}
        >
          力量训练详细组次 ›
        </Text>
      </View>

      {/* 筛选与时间范围 */}
      <View className="card ex-filter-card">
        <View className="ex-seg">
          {FILTERS.map((f) => (
            <View
              key={f.key}
              className={`ex-seg-item${filter === f.key ? ' is-on' : ''}`}
              onClick={() => setFilter(f.key)}
            >
              <Text className="ex-seg-t">{f.label}</Text>
            </View>
          ))}
        </View>
        <View className="ex-range-row">
          <View className="ex-ranges">
            {RANGES.map((r) => (
              <Text
                key={r.key}
                className={`ex-range-chip${range === r.key ? ' is-on' : ''}`}
                onClick={() => setRange(r.key)}
              >
                {r.label}
              </Text>
            ))}
          </View>
          <Text className="ex-sum-stat">
            {filtered.length} 条 · {totalKcal} kcal
          </Text>
        </View>
      </View>

      {/* 运动历史列表(按日期分组,完整保留跨日 GPS 轨迹回放) */}
      {loading && <Text className="fs-mini text-secondary">正在加载运动记录…</Text>}
      {error && (
        <View className="card">
          <Text className="fs-small">加载失败：{error}</Text>
          <Button className="btn btn--mini btn--secondary mt-2" onClick={() => load()}>重新加载</Button>
        </View>
      )}
      {!loading && !error && grouped.length === 0 && (
        <View className="card ex-empty">
          <Text className="fs-caption text-secondary">当前范围内还没有运动记录</Text>
          <Text className="fs-mini text-secondary">点上方「实时记录」或「手动补记」记下第一笔</Text>
        </View>
      )}
      {!loading && !error && grouped.map(([day, list]) => (
        <View key={day} className="card ex-day-card">
          <View className="ex-day-head">
            <Text className="ex-day-title">{fmtDayTitle(day, today)}</Text>
            <Text className="ex-day-meta">
              {list.length} 条 · {list.reduce((s, x) => s + Math.round(x.calories || 0), 0)} kcal
            </Text>
          </View>
          {list.map((a) => {
            const fromTraining = a.source === 'training';
            const trk = trkOf.get(a.id);
            return (
              <View key={a.id} className="ex-item">
                <View className="col flex-1">
                  <Text className="fs-caption ex-item-title">
                    {a.type}
                    {a.durationMin ? ` · ${a.durationMin}分钟` : ''}
                  </Text>
                  {cardioSubText(a.type, a.durationMin, a.distanceM, a.inclinePct)
                    ? <Text className="fs-mini ex-cardio">{cardioSubText(a.type, a.durationMin, a.distanceM, a.inclinePct)}</Text>
                    : null}
                  <Text className="fs-mini text-secondary">
                    来源：{sourceLabel(a.source)}{fromTraining ? ' · 时长与消耗跟力量记录走' : ''}
                  </Text>
                </View>
                <View className="ex-item-right">
                  <Text className="ex-kcal">{Math.round(a.calories)} kcal</Text>
                  <View className="ex-item-acts">
                    {fromTraining && (
                      <Text
                        className="ex-trk-pill"
                        onClick={() => navigate('/pkg-exercise/log-history/index')}
                      >
                        看组次 ›
                      </Text>
                    )}
                    {trk && (
                      <Text
                        className="ex-trk-pill"
                        onClick={() => {
                          setViewTrk(trk);
                          track('live_track_view', 'record');
                        }}
                      >
                        看轨迹
                      </Text>
                    )}
                    {!fromTraining && (
                      <Text className="fs-mini text-brand row-act" onClick={() => openQuick(a)}>编辑</Text>
                    )}
                    {!fromTraining && (
                      <Text className="ex-del row-act" onClick={() => onDelete(a.id)}>删除</Text>
                    )}
                  </View>
                </View>
              </View>
            );
          })}
        </View>
      ))}

      {/* 本机历史 GPS 轨迹兜底（即使切到「今天」或离线，最近 20 条轨迹也永不失踪） */}
      {unmatchedTracks.length > 0 && (
        <View className="card ex-day-card">
          <View className="ex-day-head">
            <Text className="ex-day-title">本机历史 GPS 轨迹</Text>
            <Text className="ex-day-meta">{unmatchedTracks.length} 条可回放</Text>
          </View>
          {unmatchedTracks.map((t) => {
            const dt = new Date(t.startedAt);
            const label = `${dt.getMonth() + 1}月${dt.getDate()}日 ${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
            return (
              <View key={t.id} className="ex-item">
                <View className="col flex-1">
                  <Text className="fs-caption ex-item-title">{t.type} · {label}</Text>
                  <Text className="fs-mini ex-cardio">
                    {Math.max(1, Math.round(t.sec / 60))} 分钟{t.distM > 0 ? ` · ${(t.distM / 1000).toFixed(2)} 公里` : ''}
                  </Text>
                </View>
                <Text
                  className="ex-trk-pill"
                  onClick={() => {
                    setViewTrk(t);
                    track('live_track_view', 'record');
                  }}
                >
                  看轨迹
                </Text>
              </View>
            );
          })}
        </View>
      )}

      {/* 一句话快记（零 AI 字眼） */}
      <View className="card ai-entry">
        <FireOutlined className="card-accent" />
        <Text className="fs-h2">说不清？用一句话记</Text>
        <Textarea
          className="ex-input"
          placeholder="例如：晨跑 30 分钟，配速 6:00"
          value={aiText}
          onInput={(e) => setAiText(e.detail.value)}
        />
        <Button className="btn btn--primary btn--block mt-3" loading={parsing} onClick={parse}>
          快速记录
        </Button>
      </View>

      <CardioQuickAdd
        open={quickOpen}
        edit={editAct}
        from="exercise"
        onClose={() => setQuickOpen(false)}
        onSaved={() => void load()}
      />

      {viewTrk && <TrackOverlay trk={viewTrk} onClose={() => setViewTrk(null)} />}
    </Screen>
  );
}

function localDateOf(iso: string | undefined, fallback: string): string {
  if (!iso) return fallback;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10) || fallback;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function fmtDayTitle(day: string, today: string): string {
  if (day === today) return '今天';
  if (day === addDays(today, -1)) return '昨天';
  const [, m, d] = day.split('-').map(Number);
  return `${m} 月 ${d} 日`;
}

function TrackOverlay({ trk, onClose }: { trk: LiveTrack; onClose: () => void }) {
  const pts = useMemo(() => trk.pts.map(([lat, lng, t]) => ({ lat, lng, t })), [trk]);
  const mapPts = useMemo(() => toMapPoints(pts), [pts]);
  const polylines = useMemo(() => paceColorPolylines(pts, 4), [pts]);
  const d = new Date(trk.startedAt);
  const head = `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const clock = trk.sec >= 3600
    ? `${Math.floor(trk.sec / 3600)}:${String(Math.floor(trk.sec % 3600 / 60)).padStart(2, '0')}:${String(trk.sec % 60).padStart(2, '0')}`
    : `${Math.floor(trk.sec / 60)}:${String(trk.sec % 60).padStart(2, '0')}`;
  const best = trk.splits.length ? Math.min(...trk.splits.map((s) => s.sec)) : null;
  const worst = trk.splits.length ? Math.max(...trk.splits.map((s) => s.sec)) : null;
  const avgPace = trk.distM >= 200 ? Math.round((trk.sec / trk.distM) * 1000) : null;
  return (
    <View className="trk-mask" onClick={onClose}>
      <View className="trk-card" onClick={(e) => e.stopPropagation()}>
        <View className="between">
          <Text className="fs-h2">{trk.type} · {head}</Text>
          <Text className="trk-close" onClick={onClose}>收起</Text>
        </View>
        <TaroMap
          className="trk-map"
          latitude={pts[0].lat}
          longitude={pts[0].lng}
          polyline={polylines}
          includePoints={mapPts}
          showLocation={false}
          onError={() => {}}
        />
        <View className="trk-legend">
          <Text className="trk-leg-item"><Text className="trk-dot is-fast" />快段</Text>
          <Text className="trk-leg-item"><Text className="trk-dot is-avg" />均速</Text>
          <Text className="trk-leg-item"><Text className="trk-dot is-slow" />慢段</Text>
        </View>
        <Text className="trk-stats">
          {clock}
          {trk.distM > 0 ? ` · ${(trk.distM / 1000).toFixed(2)} 公里` : ''}
          {avgPace != null ? ` · 均配 ${mmss(avgPace)}` : ''}
          {best != null ? ` · 最快 ${mmss(best)}` : ''}
        </Text>
        {trk.splits.length > 0 && (
          <ScrollView scrollY className="trk-splits">
            <View className="trk-splits__inner">
              {trk.splits.map((s) => {
                const isBest = best != null && s.sec === best;
                const span = worst != null && best != null && worst > best ? worst - best : 1;
                // 配速越快柱条越长（55% ~ 100% 视觉区间，拉开差异但不塌陷）
                const pct = worst != null && best != null && worst > best
                  ? Math.round(55 + ((worst - s.sec) / span) * 45)
                  : 82;
                return (
                  <View key={s.km} className="trk-split">
                    <Text className="trk-sp-km">第 {s.km} km</Text>
                    <View className="trk-sp-track">
                      <View
                        className={`trk-sp-bar${isBest ? ' is-best' : ''}`}
                        style={{ width: `${pct}%` }}
                      />
                    </View>
                    <Text className={`trk-sp-val${isBest ? ' is-best' : ''}`}>
                      {mmss(s.sec)}{isBest ? ' 最快' : ''}
                    </Text>
                  </View>
                );
              })}
            </View>
          </ScrollView>
        )}
      </View>
    </View>
  );
}

function sourceLabel(source?: string): string {
  const m: Record<string, string> = {
    manual: '手动',
    ai_text: '快捷记录',
    gps: 'GPS 实时',
    timer: '跑步机计时',
    wechat: '微信运动',
    wechat_run: '微信运动',
    apple_health: 'Apple 健康',
    mi: '小米运动',
    huami: '华米',
    training: '力量训练'
  };
  return source ? m[source] ?? source : '手动';
}
