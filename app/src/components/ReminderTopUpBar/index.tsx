import { useState } from 'react';
import { Text, View } from '@tarojs/components';
import Taro from '@tarojs/taro';
import { trainingApi } from '@/services';
import { track } from '@/services/analytics';
import { todayStr } from '@/utils/date';
import {
  loadReminderServer,
  markSoftTopUpSeen,
  saveReminderServer,
  shouldShowSoftTopUp
} from '@/utils/reminder';
import { toast } from '@/utils/ui';
import './index.scss';

type SubResult = Record<string, string>;

interface Props {
  source: 'workout' | 'dinner';
}

/**
 * 订阅消息额度轻续航提示条(不阻塞主操作):
 * 仅在用户开启了提醒且剩余额度 <= 1、且 7 天内未打扰过时展示一行轻提示。
 */
export default function ReminderTopUpBar({ source }: Props) {
  const today = todayStr();
  const [visible, setVisible] = useState(() => shouldShowSoftTopUp(today));
  const [busy, setBusy] = useState(false);

  if (!visible) return null;

  const server = loadReminderServer();

  const dismiss = () => {
    markSoftTopUpSeen(today);
    setVisible(false);
  };

  const handleTopUp = async () => {
    if (busy || !server.tmplId) return;
    const fn = (Taro as unknown as {
      requestSubscribeMessage?: (o: { tmplIds: string[] }) => Promise<SubResult>;
    }).requestSubscribeMessage;
    if (!fn) {
      dismiss();
      return;
    }
    setBusy(true);
    try {
      const res = await fn.call(Taro, { tmplIds: [server.tmplId] });
      const accepted = res?.[server.tmplId] === 'accept' ? 1 : 0;
      markSoftTopUpSeen(today);
      if (accepted > 0) {
        const dto = await trainingApi.grantReminder(accepted).catch(() => null);
        saveReminderServer({ grants: dto ? dto.grants : server.grants + accepted });
        track('reminder_soft_topup_accept', 'other', { source });
        toast('已续领 1 次提醒额度');
      } else {
        track('reminder_soft_topup_dismiss', 'other', { source });
      }
      setVisible(false);
    } catch {
      dismiss();
    } finally {
      setBusy(false);
    }
  };

  return (
    <View className="rtb-bar">
      <View className="rtb-copy" onClick={handleTopUp}>
        <Text className="rtb-text">
          {server.grants <= 0 ? '提醒额度已用完' : `提醒额度仅剩 ${server.grants} 次`} · 点一下续领 1 次 ›
        </Text>
      </View>
      <Text className="rtb-close" onClick={dismiss}>✕</Text>
    </View>
  );
}
