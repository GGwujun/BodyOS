import { Canvas } from '@tarojs/components';
import Taro from '@tarojs/taro';
import { useEffect, useRef } from 'react';
import { currentTheme, onThemeSwitch } from '@/utils/theme';
import './index.scss';

interface SparkProps {
  /** 按时间先后排好的读数。少于 2 个点时只画一个落点 */
  values: number[];
  canvasId: string;
  height?: number;
}

/**
 * 首页那张体重卡里的小折线 —— 只要「在往下走」这个形状,不要坐标轴。
 *
 * 为什么不复用 LineChart:那是全站带轴、带目标线、带点选读数的完整图表,
 * 塞进 50px 高的一小块里,轴和标签会先把线淹掉。这里只画线、面积和末点。
 */
export default function Spark({ values, canvasId, height = 50 }: SparkProps) {
  const drawRef = useRef<() => void>(() => {});
  const sig = values.join(',');

  useEffect(() => {
    if (!values.length) return;
    const query = Taro.createSelectorQuery();
    query
      .select(`#${canvasId}`)
      .fields({ node: true, size: true })
      .exec((res) => {
        const canvas = res?.[0]?.node;
        if (!canvas) return;
        const dpr = Taro.getSystemInfoSync().pixelRatio;
        const w = Number(res[0].width) > 0 ? Number(res[0].width) : 220;
        const h = Number(res[0].height) > 0 ? Number(res[0].height) : height;
        canvas.width = w * dpr;
        canvas.height = h * dpr;
        const ctx = canvas.getContext('2d');
        ctx.scale(dpr, dpr);
        drawRef.current = () => draw(ctx, w, h, values);
        drawRef.current();
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, canvasId, height]);

  useEffect(() => onThemeSwitch(() => drawRef.current()), []);

  return (
    <Canvas
      type="2d"
      id={canvasId}
      className="spark-canvas"
      style={{ width: '100%', height: `${height}px` }}
    />
  );
}

function draw(ctx: CanvasRenderingContext2D, w: number, h: number, values: number[]) {
  ctx.clearRect(0, 0, w, h);
  if (!values.length) return;

  const line = currentTheme() === 'dark' ? '#35e0a1' : '#0e6b52';
  const padX = 10;
  const padTop = 8;
  const padBottom = 3;
  const min = Math.min(...values);
  const max = Math.max(...values);
  // 一周体重只动了 0.2kg 的时候,直接拿 min/max 当范围会把线拉成锯齿;
  // 给一个最小跨度,线看起来才像「稳住了」而不是「大起大落」
  const span = Math.max(max - min, 0.6);
  const mid = (max + min) / 2;
  const lo = mid - span / 2;
  const hi = mid + span / 2;

  const x = (i: number) => values.length === 1
    ? w / 2
    : padX + (i / (values.length - 1)) * (w - padX * 2);
  const y = (v: number) => padTop + ((hi - v) / (hi - lo)) * (h - padTop - padBottom);

  const pts = values.map((v, i) => ({ x: x(i), y: y(v) }));

  if (pts.length > 1) {
    const grad = ctx.createLinearGradient(0, padTop, 0, h);
    grad.addColorStop(0, hexA(line, 0.18));
    grad.addColorStop(1, hexA(line, 0));
    ctx.beginPath();
    ctx.moveTo(pts[0].x, h);
    pts.forEach((p) => ctx.lineTo(p.x, p.y));
    ctx.lineTo(pts[pts.length - 1].x, h);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.beginPath();
    pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.strokeStyle = line;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  const last = pts[pts.length - 1];
  ctx.beginPath();
  ctx.arc(last.x, last.y, 7, 0, Math.PI * 2);
  ctx.fillStyle = hexA(line, 0.16);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(last.x, last.y, 3.2, 0, Math.PI * 2);
  ctx.fillStyle = line;
  ctx.fill();
}

function hexA(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}
