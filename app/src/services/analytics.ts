import Taro from '@tarojs/taro';
import { request } from './request';

/**
 * 埋点上报(docs/03)
 * 本地队列 + 批量上报,失败静默(不打断业务)。
 */

export type EventCategory = 'activation' | 'home' | 'record' | 'ai' | 'datasource' | 'other';

interface PendingEvent {
  name: string;
  category: EventCategory;
  props?: Record<string, unknown>;
  ts: number;
}

const QUEUE_KEY = 'bodyos_analytics_queue';
const FLUSH_THRESHOLD = 8;

/** 推入事件到本地队列,达阈值自动批量上报 */
export function track(name: string, category: EventCategory = 'other', props?: Record<string, unknown>) {
  const queue = readQueue();
  queue.push({ name, category, props, ts: Date.now() });
  Taro.setStorageSync(QUEUE_KEY, queue);
  if (queue.length >= FLUSH_THRESHOLD) {
    flush().catch(() => undefined);
  }
}

/** 立即批量上报队列 */
export async function flush(): Promise<void> {
  const queue = readQueue();
  if (queue.length === 0) return;
  try {
    await request({
      url: '/analytics/track-batch',
      method: 'POST',
      /* 带上客户端发生时间:服务端以前在入库时盖 occurredAt,一批事件全挤在同一毫秒,
         漏斗顺序和停留时长都没法看。 */
      data: queue.map((e) => ({
        name: e.name,
        category: e.category,
        props: e.props,
        ts: new Date(e.ts).toISOString()
      }))
    });
    // 成功才清队列:小程序进程可能在请求中途被杀,先清后发会把没送达的事件两头丢光
    // (切后台的 flush 尤其如此)。极端情况下响应丢失会重发产生少量重复 —— 分析场景宁可重复不可丢。
    const cur = readQueue();
    Taro.setStorageSync(QUEUE_KEY, cur.slice(queue.length));
  } catch {
    // 失败保留队列,下次再试
  }
}

/** 单条上报(关键事件,不进队列) */
export async function trackNow(name: string, category: EventCategory = 'other', props?: Record<string, unknown>) {
  try {
    await request({
      url: '/analytics/track',
      method: 'POST',
      data: { name, category, props, ts: new Date().toISOString() }
    });
  } catch {
    /* 静默 */
  }
}

function readQueue(): PendingEvent[] {
  return Taro.getStorageSync(QUEUE_KEY) || [];
}
