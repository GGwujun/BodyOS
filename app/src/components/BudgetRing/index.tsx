import { Canvas } from '@tarojs/components';
import Taro from '@tarojs/taro';
import { useEffect, useRef } from 'react';
import { currentTheme, onThemeSwitch } from '@/utils/theme';
import './index.scss';

interface BudgetRingProps {
  /** 0-100 的填充百分比 */
  pct: number;
  /** 是否超出每日预算（超标切换琥珀警示色） */
  over?: boolean;
  /** 无目标或未开记空态 */
  empty?: boolean;
  canvasId: string;
}

const DAY = { green: '#0e7a5d', warn: '#c47618', track: '#e4ebe6' };
const NIGHT = { green: '#35e0a1', warn: '#f2aa4c', track: '#21302a' };

/**
 * 首页 V1.0 热量预算环（2D Canvas 按 dpr 绘制，自动响应深浅双轨主题）。
 */
export default function BudgetRing({ pct, over = false, empty = false, canvasId }: BudgetRingProps) {
  const drawRef = useRef<() => void>(() => {});

  useEffect(() => {
    const query = Taro.createSelectorQuery();
    query
      .select(`#${canvasId}`)
      .fields({ node: true, size: true })
      .exec((res) => {
        const canvas = res?.[0]?.node;
        if (!canvas) return;
        const dpr = Taro.getSystemInfoSync().pixelRatio || 1;
        const size = Number(res?.[0]?.width) > 0 ? Number(res[0].width) : 96;
        canvas.width = size * dpr;
        canvas.height = size * dpr;
        const ctx = canvas.getContext('2d');
        ctx.scale(dpr, dpr);
        drawRef.current = () => draw(ctx, size, pct, over, empty);
        drawRef.current();
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pct, over, empty, canvasId]);

  useEffect(() => onThemeSwitch(() => drawRef.current()), []);

  return (
    <Canvas
      type="2d"
      id={canvasId}
      className="budget-ring-canvas"
      style={{ width: '100%', height: '100%' }}
    />
  );
}

function draw(ctx: CanvasRenderingContext2D, size: number, pct: number, over: boolean, empty: boolean) {
  const pal = currentTheme() === 'dark' ? NIGHT : DAY;
  ctx.clearRect(0, 0, size, size);

  const k = size / 96;
  const c = size / 2;
  const r = 41 * k;
  const lw = 8 * k;

  // 底层整圈浅灰轨道
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.strokeStyle = pal.track;
  ctx.arc(c, c, r, 0, Math.PI * 2);
  ctx.stroke();

  if (empty || pct <= 0) return;

  const clamped = Math.min(100, Math.max(2, pct));
  const start = -Math.PI / 2;
  const end = start + (clamped / 100) * Math.PI * 2;
  ctx.beginPath();
  ctx.strokeStyle = over ? pal.warn : pal.green;
  ctx.arc(c, c, r, start, end);
  ctx.stroke();
}
