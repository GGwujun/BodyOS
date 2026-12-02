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
import { todayStr, nowISO } from '@/utils/date';
import { FireOutlined } from '@taroify/icons';
import { cardioSubText, mmss } from '@/utils/cardio';
import { readLiveTracks, toMapPoints, type LiveTrack } from '@/utils/gps-track';
import type { Activity } from '@/services/types';
import './index.scss';

/**
 * 运动页 —— 有氧的「记」和「看」都在这页,力量的门不在这儿(在运动 tab 的主卡)。
 *
 * ## 首屏是什么
 * 以前首屏是「用一句话描述」的 AI 大卡,第二屏才是手动表单 —— 可多数人今天只是
 * 走了八千步或跑了半小时,他要做的是**点两下记完**,不是先读一段 AI 的介绍。
 * 现在首屏 = 「实时记录」主行(GPS,户外有氧的默认记法,docs/10)+「手动记一笔」
 * 次行(跑步机/补记)+ 今日列表;AI 降到页尾,是给说不清的人的进阶口。
 *
 * ## 快记是弹层不是表单
 * 记一笔有氧当场记完,该用弹层(chips 点类型、点时长,消耗按体重估好预填),
 * 三步完事 —— 原来的折叠表单要五六步。弹层是共用组件(components/CardioQuickAdd),
 * 运动 tab 那条「手动记一笔」开的是同一个,两处长一个样。
 */
export default function Exercise() {
  const { data, loading, error, refresh: load } = useAsync(() => activityApi.listActivities(todayStr()), []);
  const activities = data?.items ?? [];
  const [aiText, setAiText] = useState('');
  const [parsing, setParsing] = useState(false);
  /** 快记弹层:新建传 null,编辑传那一条 —— 同一个弹层同一套字段 */
  const [quickOpen, setQuickOpen] = useState(false);
  const [editAct, setEditAct] = useState<Activity | null>(null);
  /** 本机轨迹仓(实时记录入账时存的,见 utils/gps-track)与其弹层。
      每次回到这页重读:刚跑完回来,列表和轨迹要立刻对上 */
  const [tracks, setTracks] = useState<LiveTrack[]>([]);
  const [viewTrk, setViewTrk] = useState<LiveTrack | null>(null);
  const trkOf = useMemo(() => new Map(tracks.map(t => [t.id, t])), [tracks]);

  useDidShow(() => setTracks(readLiveTracks()));

  // 列表不再按模式过滤(以前分「自动同步/手动」两档看,切错档看着像记录丢了):
  // 每条自带「来源:」标签,设备来的和自己记的一屏看完。
  // 「训练」那一档(力量训练模块练完回写的那条,见 pkg-exercise/engine/workout-energy)
  // 在来源标签里就叫「训练」。

  usePullDownRefresh(async () => {
    await load();
    Taro.stopPullDownRefresh();
  });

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
        content: r.activities.map(a => `${a.type} · ${a.durationMin == null ? '时长未提供' : `${a.durationMin}分钟`}`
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
    const ok = await confirmDelete('删除这条运动记录?', '删除后今日消耗将重新计算。');
    if (!ok) return;
    try {
      await activityApi.deleteActivity(id);
      await load();
      toast('已删除');
    } catch {
      toast('删除失败', 'error');
    }
  };

  // 真同步:拉微信运动加密包推后端,成功后刷新列表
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
      {/* 记一笔 —— 两扇门,主次分明:有氧的默认记法是实时(去另一页,›,GPS 三样 +
          跑步机计时);游泳、忘了开 APP 的补记走手动弹层(当场记完,+) */}
      <View className="ex-add" onClick={() => { track('cardio_live_open', 'record', { from: 'exercise' }); navigate('/pkg-exercise/live/index'); }}>
        <Text className="ex-add-t">实时记录 · 跑步 / 骑行 / 跑步机 ›</Text>
        <Text className="ex-add-s">GPS 自动计时计距;跑步机计时,结束填距离</Text>
      </View>
      <View className="ex-add ex-add--manual" onClick={() => openQuick(null)}>
        <Text className="ex-add-t">+ 手动记一笔</Text>
        <Text className="ex-add-s">游泳 · 球类 · 补记 · 三步记完</Text>
      </View>

      {/* 微信运动同步:它是「拉数据」不是「记一笔」,降成一行轻链接。
          数据来源管理不在这儿了:记录页「自动采集数据」区块和我的页都有那个入口 */}
      <Text className="ex-sync-link" onClick={() => !syncing && syncNow()}>
        {syncing ? '正在同步微信运动…' : '同步微信运动步数 ›'}
      </Text>

      {/* 今日运动列表 —— 这一页的主角 */}
      {loading && <Text>正在加载运动记录…</Text>}
      {error && <View className="card"><Text>加载失败：{error}</Text><Button className="btn btn--mini btn--secondary" onClick={() => load()}>重新加载</Button></View>}
      {!loading && !error && <View className="card">
        <View className="between">
          <Text className="fs-h1">今日运动</Text>
          <Text className="fs-mini text-secondary">{activities.length} 条</Text>
        </View>
        {activities.length === 0 && <Text className="fs-mini text-secondary">今天还没有运动记录</Text>}
        {activities.map((a) => {
          /* 训练模块回写的那条**不给改也不给删**:这条记录是训练日志的派生物,
             真身在训练那边(组数/次数/时长)。在这儿改完,下次练完或改时长会按日志
             重新算一遍把它盖回去;删掉也一样 —— 补写会认出「这条日志还没进账」再建一条。
             折腾一轮回到原样,不如一开始就说清楚它打哪儿来、要改去哪儿改。 */
          const fromTraining = a.source === 'training';
          const trk = trkOf.get(a.id);
          return (
            <View key={a.id} className="ex-item">
              <View className="col flex-1">
                <Text className="fs-caption">
                  {a.type}
                  {a.durationMin ? ` · ${a.durationMin}分钟` : ''}
                </Text>
                {cardioSubText(a.type, a.durationMin, a.distanceM, a.inclinePct)
                  ? <Text className="fs-mini ex-cardio">{cardioSubText(a.type, a.durationMin, a.distanceM, a.inclinePct)}</Text>
                  : null}
                <Text className="fs-mini text-secondary">来源:{sourceLabel(a.source)}</Text>
                {fromTraining && (
                  <Text className="fs-mini text-secondary">时长和消耗跟训练记录走</Text>
                )}
              </View>
              <Text className="fs-h2 text-info">{Math.round(a.calories)} kcal</Text>
              {trk && <Text className="fs-mini text-brand row-act" onClick={() => { setViewTrk(trk); track('live_track_view', 'record'); }}>轨迹</Text>}
              {!fromTraining && <Text className="fs-mini text-brand row-act" onClick={() => openQuick(a)}>编辑</Text>}
              {!fromTraining && <Text className="ex-del row-act" onClick={() => onDelete(a.id)}>删除</Text>}
            </View>
          );
        })}
      </View>}

      {/* AI 一句话 —— 降位到页尾:它是给「说不清」的人的进阶口,不是首页脸面。
          能力一点没动,只是不再站在门口 */}
      <View className="card ai-entry">
        <FireOutlined className="card-accent" />
        <Text className="fs-h1">说不清？用一句话记</Text>
        <Textarea
          className="ex-input"
          placeholder="例如:晨跑 30 分钟,配速 6:00"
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
        onSaved={() => load()}
      />

      {/* 轨迹弹层 —— 本机仓里那条线(utils/gps-track,不上服务端):地图整幅 include-points
          自适应塞下全程,分段一行一颗。点遮罩即关 */}
      {viewTrk && <TrackOverlay trk={viewTrk} onClose={() => setViewTrk(null)} />}
    </Screen>
  );
}

/** 轨迹弹层:纯展示,数据进来时已经 sane 过,不用再防 */
function TrackOverlay({ trk, onClose }: { trk: LiveTrack; onClose: () => void }) {
  const pts = useMemo(() => trk.pts.map(([lat, lng, t]) => ({ lat, lng, t })), [trk]);
  const mapPts = useMemo(() => toMapPoints(pts), [pts]);
  const d = new Date(trk.startedAt);
  const head = `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const clock = trk.sec >= 3600
    ? `${Math.floor(trk.sec / 3600)}:${String(Math.floor(trk.sec % 3600 / 60)).padStart(2, '0')}:${String(trk.sec % 60).padStart(2, '0')}`
    : `${Math.floor(trk.sec / 60)}:${String(trk.sec % 60).padStart(2, '0')}`;
  const best = trk.splits.length ? Math.min(...trk.splits.map(s => s.sec)) : null;
  return (
    <View className="trk-mask" onClick={onClose}>
      {/* 卡片自己要吃掉点击,不然点分段列表会把弹层关了 */}
      <View className="trk-card" onClick={(e) => e.stopPropagation()}>
        <View className="between">
          <Text className="fs-h2">{trk.type} · {head}</Text>
          <Text className="trk-close" onClick={onClose}>收起</Text>
        </View>
        <TaroMap
          className="trk-map"
          latitude={pts[0].lat}
          longitude={pts[0].lng}
          polyline={mapPts.length >= 2 ? [{ points: mapPts, color: '#176b55', width: 4 }] : []}
          includePoints={mapPts}
          showLocation={false}
          onError={() => { /* 瓦片加载失败,弹层里更犯不着报警 */ }}
        />
        <Text className="trk-stats">
          {clock}{trk.distM > 0 ? ` · ${(trk.distM / 1000).toFixed(2)} 公里` : ''}{best != null ? ` · 最快 ${mmss(best)}/公里` : ''}
        </Text>
        {trk.splits.length > 0 && (
          <ScrollView scrollY className="trk-splits">
            {trk.splits.map(s => (
              <View key={s.km} className="trk-split">
                <Text className="fs-mini text-secondary">第 {s.km} 公里</Text>
                <Text className="fs-caption">{mmss(s.sec)}</Text>
              </View>
            ))}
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
    // GPS 实时记的那条(pkg-exercise/live):时长/距离/配速都是当场逐点记的,
    // 和「手动填个数」是一眼要能区分的两回事
    gps: 'GPS 实时',
    // 跑步机那趟(live 页计时 + 照仪表盘填距离):类型落「跑步」,这个来源戳穿来路
    timer: '跑步机计时',
    wechat: '微信运动',
    apple_health: 'Apple 健康',
    mi: '小米运动',
    huami: '华米',
    // 力量训练模块练完自己写回来的那条(见 pkg-exercise/engine/workout-energy)。
    // 漏了这一项不会报错,只会把原始 key 抖出来 —— 界面上写「来源:training」
    training: '训练'
  };
  return source ? m[source] ?? source : '手动';
}
