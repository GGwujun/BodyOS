import { useEffect, useState } from 'react';
import { Button, Switch, Text, View } from '@tarojs/components';
import { useDidShow } from '@tarojs/taro';
import Screen from '@/components/Screen';
import { track } from '@/services/analytics';
import { toast } from '@/utils/ui';
import { kitDocEmpty, loadKitDoc } from '../engine/kit';
import { loadLogs, loadNotes, loadPlan } from '../engine/store';
import {
  autoSyncOn, lastSyncedAt, setAutoSync, syncNow, type SyncSummary
} from '../engine/sync';
import './index.scss';
import { THEME } from '@/constants/theme';

/** 「10-15 20:11」这种够用的时间;同步时间看到分钟即可 */
function when(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 本机有什么,同步前先让人看见自己攒了多少东西 */
function localCounts() {
  const logs = loadLogs();
  const notes = Object.keys(loadNotes()).length;
  return {
    plan: loadPlan() ? 1 : 0,
    logs: logs.length,
    notes,
    // 数的是**整份**(几套器材都算)—— 传上去的就是整份,这里只数当前那套的话,
    // 数字和真正要传的东西对不上
    kit: kitDocEmpty(loadKitDoc()) ? 0 : 1
  };
}

/**
 * 训练数据同步 —— 计划/渐进/日志/备注/器材本来只在这台手机上,换手机就没了。
 * 这里把它们镜像到账号下;合并规则(谁改得晚听谁的)在 engine/sync.ts。
 */
export default function SyncPage() {
  const [counts, setCounts] = useState(localCounts);
  const [last, setLast] = useState<string | null>(lastSyncedAt);
  const [auto, setAuto] = useState(autoSyncOn);
  const [step, setStep] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SyncSummary | null>(null);

  useEffect(() => { track('sync_view', 'other'); }, []);
  /* 回到这一页时重算「本机有什么」:用户可能刚从训练页练完一次再点回来
     (push 进来的页面回来不重挂载,只在挂载时算会一直停在旧数字上 —— 显示的份数
     和实际要传的东西对不上,是这页最容易让人看不懂的地方)。上次同步时间同理,
     别处(训练完成后的静默同步)也会让它往前走。 */
  useDidShow(() => { setCounts(localCounts()); setLast(lastSyncedAt()); });

  const run = async () => {
    if (busy) return;
    setBusy(true);
    setResult(null);
    try {
      const r = await syncNow(setStep);
      setResult(r);
      setLast(lastSyncedAt());
      setCounts(localCounts());
      if (r.failed) toast('部分数据没传上去,稍后再试一次');
      else toast('同步完成');
    } catch (e) {
      // 服务端不通时按原样提示,别把「网络异常」吞成「同步成功」
      toast((e as { message?: string })?.message || '同步失败,请稍后重试');
    } finally {
      setStep('');
      setBusy(false);
    }
  };

  const toggleAuto = (v: boolean) => {
    setAuto(v);
    setAutoSync(v);
  };

  return (
    <Screen className="sy-page">
      <View className="card sy-state">
        <View className="sy-row">
          <Text className="sy-k">上次同步</Text>
          <Text className="sy-v">{last ? when(last) : '未同步'}</Text>
        </View>
        <View className="sy-row">
          <Text className="sy-k">本机数据</Text>
          <Text className="sy-v">
            {[
              counts.plan ? '计划 1 份' : null,
              counts.logs ? `训练 ${counts.logs} 次` : null,
              counts.notes ? `备注 ${counts.notes} 条` : null,
              counts.kit ? '器材清单' : null
            ].filter(Boolean).join(' · ') || '暂无训练数据'}
          </Text>
        </View>
      </View>

      <Button
        className="btn btn--primary btn--block sy-btn"
        loading={busy}
        disabled={busy}
        onClick={run}
      >
        {busy ? '正在同步…' : '立即同步'}
      </Button>
      {busy && step ? <Text className="fs-caption text-secondary sy-step">{step}</Text> : null}

      {result && (
        <View className="card sy-result">
          <Text className="sy-result-title">{result.failed ? '部分同步完成' : '同步完成'}</Text>
          <Text className="fs-mini sy-line">
            上传：新增 {result.created} · 更新 {result.updated}
          </Text>
          <Text className="fs-mini sy-line">
            下载：补回 {result.pulled}{result.adopted ? ` · 更新 ${result.adopted}` : ''}
          </Text>
          {result.failed > 0 && (
            <Text className="fs-mini sy-line sy-warn">
              {result.failed} 批暂未上传，下次同步自动补传
            </Text>
          )}
        </View>
      )}

      <View className="card sy-auto">
        <View className="sy-auto-row">
          <View className="sy-auto-text">
            <Text className="sy-auto-title">自动同步</Text>
            <Text className="fs-mini text-secondary">完课或打开计划时自动同步至云端</Text>
          </View>
          <Switch checked={auto} color={THEME.primary} onChange={(e) => toggleAuto(e.detail.value)} />
        </View>
      </View>

      <Text className="fs-mini text-secondary sy-foot">多设备数据自动合并，冲突时以最新修改为准</Text>
    </Screen>
  );
}
