import { Canvas } from '@tarojs/components';
import Taro from '@tarojs/taro';
import { useEffect, useRef } from 'react';
import { currentTheme, onThemeSwitch } from '@/utils/theme';
import './index.scss';

interface Ring5Props {
  /** 已完成的件数,0–5 */
  done: number;
  /** 新用户空态:整圈虚线点,不画实心段 */
  empty?: boolean;
  canvasId: string;
}

/**
 * 首页概览卡的五段完成环。
 *
 * 原来是 12 张 86px 的预渲染 PNG(index 现在删了):五段弧的位置是对的,
 * 但 86px 位图在 2x/3x 屏上被放大后边缘发糊,圆头也读成「笔刷点」——
 * 设计稿是干净的 SVG 圆头弧。Canvas 按 dpr 画,形状和设计稿的
 * `stroke-dasharray:33 205.76 / stroke-width:7.5 / linecap:round` 完全一致,
 * 换主题也只要重画一次,还省掉十二张位图。
 */
export default function Ring5({ done, empty = false, canvasId }: Ring5Props) {
  const drawRef = useRef<() => void>(() => {});

  useEffect(() => {
    const query = Taro.createSelectorQuery();
    query
      .select(`#${canvasId}`)
      .fields({ node: true, size: true })
      .exec((res) => {
        const canvas = res?.[0]?.node;
        if (!canvas) return;
        /* 尺寸从布局量,不从常量推:外层 86 是设计稿 px,在小程序里会按屏宽换成 rpx,
           在 H5 里会换成 rem —— 写死的 86 只对 375 屏成立,别的屏上环会戳出格子。 */
        const dpr = Taro.getSystemInfoSync().pixelRatio || 1;
        const size = Number(res?.[0]?.width) > 0 ? Number(res[0].width) : 86;
        canvas.width = size * dpr;
        canvas.height = size * dpr;
        const ctx = canvas.getContext('2d');
        ctx.scale(dpr, dpr);
        drawRef.current = () => draw(ctx, size, done, empty);
        drawRef.current();
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done, empty, canvasId]);

  useEffect(() => onThemeSwitch(() => drawRef.current()), []);

  return (
    <Canvas
      type="2d"
      id={canvasId}
      className="ring5-canvas"
      style={{ width: '100%', height: '100%' }}
    />
  );
}

const DAY = { green: '#0e6b52', track: '#e4ebe6' };
const NIGHT = { green: '#35e0a1', track: '#232e27' };

/* 环的外径 86、圆心 43、半径 38、线宽 7.5 —— 设计稿 svg viewBox="0 0 86 86"
   的同一组数。段长 33 是沿圆周的弧长,换算成弧度就是 33 / 38。 */
function draw(ctx: CanvasRenderingContext2D, size: number, done: number, empty: boolean) {
  const { green, track } = currentTheme() === 'dark' ? NIGHT : DAY;
  ctx.clearRect(0, 0, size, size);

  const k = size / 86;
  const c = size / 2;
  const r = 38 * k;
  const lw = 7.5 * k;
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';

  if (empty) {
    /* 设计稿空环写的是 2.5/6.6 的圆头短划,但圆头会把缺口吃掉(算下来负值),
       渲染出来是一整圈灰 —— 这里按「虚线点」的意图等距排圆点。 */
    const step = 9.1 * k;
    const n = Math.max(1, Math.round((2 * Math.PI * r) / step));
    ctx.fillStyle = track;
    for (let i = 0; i < n; i += 1) {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
      ctx.beginPath();
      ctx.arc(c + Math.cos(a) * r, c + Math.sin(a) * r, lw / 2, 0, Math.PI * 2);
      ctx.fill();
    }
    return;
  }

  const seg = 33 / 38;
  for (let i = 0; i < 5; i += 1) {
    const start = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
    ctx.beginPath();
    ctx.strokeStyle = i < done ? green : track;
    ctx.arc(c, c, r, start, start + seg);
    ctx.stroke();
  }
}
