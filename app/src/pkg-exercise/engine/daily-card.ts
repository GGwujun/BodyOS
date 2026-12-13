/**
 * 每日分享卡(今日成绩单 / 金句)的绘制引擎 —— 排版计算与绘制分离,前者可单测。
 *
 * 逻辑尺寸 750×1334(9:16,朋友圈点开全屏刚好),真机上先 ctx.scale(dpr, dpr)。
 *
 * 板式(用户可在分享页挑):同一种版面骨架,三种性格,由 CardStyle 令牌驱动 ——
 *   forest 墨绿刊:深绿渐变满底 + 米白眉题 + 琥珀徽记,最「压得住」的一版;
 *   paper  暖纸手账:暖纸底 + 绿色水洗晕染,卡片浮在上面;
 *   clean  极简白:纯白 + 细线框 + 直角卡,印刷感。
 * 背景:AI 画的框式纹理打底 + 分区色罩(文字带重罩锁对比,被白卡挡住的腰部放开,
 * 画的美感从眉题带/窄条/胶囊带这些「框」里透出来;纹理由 scripts/gen-card-bg.py
 * 生成,进 engine/assets/)。页面没传图就退化成纯代码绘制 —— 无水印兜底、单测也不用喂图。
 * clean 极简白不用图,纯白就是它的性格。
 */

import type { DailyVerdict } from '../../engine/dailyVerdict';

export const DAILY_W = 750;
export const DAILY_H = 1334;

/** 白卡与正文的安全宽度:大字标题、金句折行都用它 */
export const TEXT_W = 544;

/** 渐变对象的最小形状(真机 canvas 与预览记录器都给得起;单测假 ctx 可以不给) */
interface GradLike {
  addColorStop(off: number, color: string): void;
}

/** 只列用到的几个方法,单测好造假 ctx */
export interface Ctx2D {
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  lineCap: string;
  lineJoin: string;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetY: number;
  font: string;
  textAlign: string;
  textBaseline: string;
  createLinearGradient?(x0: number, y0: number, x1: number, y1: number): GradLike;
  save(): void;
  restore(): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  arc(x: number, y: number, r: number, a0: number, a1: number): void;
  closePath(): void;
  fill(): void;
  stroke(): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  fillText(t: string, x: number, y: number): void;
  measureText(t: string): { width: number };
  drawImage(img: unknown, dx: number, dy: number, dw: number, dh: number): void;
}

const INK = '#0f4a3a';
const INK_STRONG = '#104d3b';
const SUB = '#52705f';
const EYEBROW = '#5c6f64';
const COMMENT = '#42604f';
const PAPER = '#fffefa';
const BAR_TRACK = '#ece7d8';
const STATUS_COLOR: Record<string, string> = {
  ok: '#1d7a5e',
  warn: '#c89a3c',
  bad: '#c25b4a',
  none: '#b9c4ba'
};

/* 白卡的几何:全卡内容都挂在这几个数上 */
const CARD_X = 55;
const CARD_Y = 168;
const CARD_W = 640;
const CARD_H = 768;
const PAD_L = 134;   // 正文左界(给圆点让位)
const PAD_R = 661;   // 正文右界(数值右对齐到这里)
const BAND_Y = 1128; // 页脚条顶

export interface CardImages {
  qr?: unknown;
  /** AI 画背景,按板式传(页面预加载后随第 3 参进来);没传就纯代码画。clean 不吃图 */
  bg?: { forest?: unknown; paper?: unknown };
}

export interface ReportCardData {
  dateLabel: string;
  verdict: DailyVerdict;
  /** 注册日到今天(第几天);0 = 不画这行印记 */
  recordDays: number;
}

export interface QuoteCardData {
  dateLabel: string;
  quote: { text: string; sub: string };
  recordDays: number;
}

/* ============ 板式令牌 ============ */

export interface CardStyle {
  key: string;
  /** 分享页上给用户看的板式名 */
  name: string;
  /** 整幅背景:有图先铺图再压板式色罩,没图纯代码画 */
  paintBg(ctx: Ctx2D, imgs?: CardImages): void;
  /** 中轴白卡:填充色 / 圆角 / 投影 / 描边,四种参数就能做出三种性格 */
  card: {
    fill: string;
    radius: number;
    shadow?: { color: string; blur: number; dy: number };
    border?: { color: string; width: number };
  };
  /** 眉题字色(画在背景上,不进卡);eyebrowRule 是两侧发丝短线的颜色,给了才画 */
  eyebrow: string;
  eyebrowRule?: string;
  /** 坚持天数徽章 */
  pill: { fill: string; text: string };
  /** 页脚:bandFill 有值就整条铺色,rule 有值画一道 hairline;padBottom 让页脚区底部留白(极简白给外框线让 26) */
  footer: {
    bandFill?: string;
    rule?: string;
    padBottom?: number;
    ink: string;
    sub: string;
    caption: string;
    /** 品牌小标:底色 + 「轻」的字色 */
    chip: { fill: string; mark: string };
  };
}

/** 竖向渐变;canvas 不给 createLinearGradient(单测假 ctx)就退回最后一档纯色 */
function vGrad(ctx: Ctx2D, y0: number, y1: number, stops: Array<[number, string]>): unknown {
  if (!ctx.createLinearGradient) return stops[stops.length - 1][1];
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  for (const [off, color] of stops) g.addColorStop(off, color);
  return g;
}

export const CARD_STYLES: Record<'forest' | 'paper' | 'clean', CardStyle> = {
  forest: {
    key: 'forest',
    name: '墨绿刊',
    paintBg(ctx, imgs) {
      // AI 画打底 + 分区色罩:眉题带(0-168 白字)重罩锁对比,中段被白卡挡住、
      // 只在两侧窄条和胶囊带露出 —— 放开到 0.24-0.40 让画从「框」里透出来
      // (全幅重罩会把画蒙成一层纱,出不来质感);页脚带本就有整条 bandFill 盖着,
      // 深色那两档是保险。stops 与 gen-card-bg.py 的 FOREST_STOPS 逐值对应
      if (imgs?.bg?.forest) {
        ctx.drawImage(imgs.bg.forest, 0, 0, DAILY_W, DAILY_H);
        ctx.fillStyle = vGrad(ctx, 0, DAILY_H, [
          [0, 'rgba(22,96,73,0.86)'],
          [0.126, 'rgba(22,96,73,0.80)'],
          [0.157, 'rgba(16,80,62,0.28)'],
          [0.697, 'rgba(16,80,62,0.24)'],
          [0.712, 'rgba(16,80,62,0.36)'],
          [0.843, 'rgba(15,75,58,0.36)'],
          [0.852, 'rgba(14,70,54,0.90)'],
          [1, 'rgba(14,70,54,0.90)']
        ]);
        ctx.fillRect(0, 0, DAILY_W, DAILY_H);
        return;
      }
      ctx.fillStyle = vGrad(ctx, 0, DAILY_H, [[0, '#2f8c6d'], [0.5, '#1e6e54'], [1, '#0e4636']]);
      ctx.fillRect(0, 0, DAILY_W, DAILY_H);
      dot(ctx, 665, -50, 300, 'rgba(247,244,235,0.06)');
      dot(ctx, 30, 860, 260, 'rgba(247,244,235,0.05)');
      dot(ctx, 706, 1044, 84, 'rgba(247,244,235,0.05)');
    },
    card: { fill: PAPER, radius: 36, shadow: { color: 'rgba(6,32,24,0.32)', blur: 30, dy: 14 } },
    eyebrow: 'rgba(247,244,235,0.92)',
    eyebrowRule: 'rgba(247,244,235,0.45)',
    pill: { fill: '#eabf63', text: '#3d2b06' },
    footer: {
      bandFill: '#0e4636',
      ink: PAPER,
      sub: 'rgba(255,255,254,0.72)',
      caption: 'rgba(255,255,254,0.78)',
      chip: { fill: PAPER, mark: INK }
    }
  },
  paper: {
    key: 'paper',
    name: '暖纸手账',
    paintBg(ctx, imgs) {
      // 纸纹/花环打底 + 分区暖纸罩:眉题带和页脚带(深字直接落底)重罩保对比,
      // 中段被白卡挡住、只在窄条和胶囊带露出 —— 放开让纸纹呼吸。
      // stops 与 gen-card-bg.py 的 PAPER_STOPS 逐值对应
      if (imgs?.bg?.paper) {
        ctx.drawImage(imgs.bg.paper, 0, 0, DAILY_W, DAILY_H);
        ctx.fillStyle = vGrad(ctx, 0, DAILY_H, [
          [0, 'rgba(247,244,235,0.88)'],
          [0.126, 'rgba(247,244,235,0.82)'],
          [0.157, 'rgba(247,244,235,0.30)'],
          [0.697, 'rgba(247,244,235,0.26)'],
          [0.712, 'rgba(247,244,235,0.38)'],
          [0.843, 'rgba(247,244,235,0.40)'],
          [0.852, 'rgba(247,244,235,0.82)'],
          [1, 'rgba(247,244,235,0.84)']
        ]);
        ctx.fillRect(0, 0, DAILY_W, DAILY_H);
        return;
      }
      ctx.fillStyle = '#f7f4eb';
      ctx.fillRect(0, 0, DAILY_W, DAILY_H);
      dot(ctx, 745, 130, 330, 'rgba(23,107,85,0.07)');
      dot(ctx, -40, 730, 260, 'rgba(23,107,85,0.06)');
      dot(ctx, 700, 1230, 200, 'rgba(200,154,60,0.06)');
    },
    card: {
      fill: PAPER,
      radius: 36,
      shadow: { color: 'rgba(15,74,58,0.26)', blur: 32, dy: 12 },
      // 白卡 #fffefa 和暖纸底 #f7f4eb 只差几个色值,影子偏软(dy 朝下,顶边没影子帮衬),
      // 顶边全靠这圈描边扛,再淡就会「融进底里」
      border: { color: 'rgba(15,74,58,0.12)', width: 2 }
    },
    eyebrow: EYEBROW,
    eyebrowRule: 'rgba(15,74,58,0.25)',
    pill: { fill: INK_STRONG, text: PAPER },
    footer: {
      rule: 'rgba(15,74,58,0.14)',
      ink: INK,
      sub: '#5c6f64',
      caption: '#6b7d72',
      chip: { fill: INK_STRONG, mark: PAPER }
    }
  },
  clean: {
    key: 'clean',
    name: '极简白',
    paintBg(ctx) {
      ctx.fillStyle = '#fffefa';
      ctx.fillRect(0, 0, DAILY_W, DAILY_H);
      ctx.strokeStyle = 'rgba(15,74,58,0.15)';   // hairline 也要压得住朋友圈缩略图的压缩
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(26, 26);
      ctx.lineTo(DAILY_W - 26, 26);
      ctx.lineTo(DAILY_W - 26, DAILY_H - 26);
      ctx.lineTo(26, DAILY_H - 26);
      ctx.closePath();
      ctx.stroke();
    },
    // 卡色和底色同为 #fffefa,卡的轮廓全压在这圈描边上——和外框同色(0.15)还是会被读成「没有卡」
    // (外框圈的是整页,闭合感强;卡描边两侧同白,得比外框再强一档才立得住)
    card: { fill: '#fffefa', radius: 8, border: { color: 'rgba(15,74,58,0.18)', width: 2 } },
    eyebrow: '#8a958f',
    eyebrowRule: 'rgba(15,74,58,0.25)',
    pill: { fill: INK_STRONG, text: PAPER },
    footer: {
      // 极简白不画 hairline:外框已经把整幅圈住,再横一道线是重复分隔;
      // 页脚底部让 34,码卡与框线留 18px——两条近平行的细线隔太近会显得挤
      padBottom: 34,
      ink: INK,
      sub: '#5c6f64',
      caption: '#6b7d72',
      chip: { fill: INK_STRONG, mark: PAPER }
    }
  }
};

export const CARD_STYLE_KEYS = Object.keys(CARD_STYLES) as Array<keyof typeof CARD_STYLES>;

/* ============ 纯排版计算(可单测) ============ */

/** 这些符号不许落在新行开头(行首禁则):折行时把切口往上带,「——」也不会被拦腰拆开 */
const NO_LINE_START = '，。、！？：；）」』》…—';

/** 按最大宽折行;超过 maxLines 截断加省略号。返回行数组(空文本返回 ['']) */
export function wrapLines(ctx: Ctx2D, text: string, maxWidth: number, maxLines: number): string[] {
  if (!text) return [''];
  const lines: string[] = [];
  let rest = text;
  while (rest.length > 0 && lines.length < maxLines) {
    let cut = rest.length;
    while (cut > 1 && ctx.measureText(rest.slice(0, cut)).width > maxWidth) cut -= 1;
    // 行首禁则里最扎眼的一种:破折号「——」不能从中间断开。
    // 贪心 cut 停在破折号中间时,优先把整段悬挂到行末(容忍 60px),挂不下就整段推到下一行
    let runStart = cut;
    while (runStart > 0 && rest[runStart - 1] === '—') runStart -= 1;
    if (runStart < cut) {
      let runEnd = cut;
      while (runEnd < rest.length && rest[runEnd] === '—') runEnd += 1;
      if (ctx.measureText(rest.slice(0, runEnd)).width <= maxWidth + 60) cut = runEnd;
      else cut = runStart;
    }
    if (cut <= 1) cut = 1;
    // 注意 rest[cut] 在「整段都放得下」时是 undefined,includes('') 恒真,必须先判空
    while (cut > 1 && rest[cut] != null && NO_LINE_START.includes(rest[cut])) cut -= 1;
    const isLast = rest.length - cut <= 0 || lines.length === maxLines - 1;
    // 最后一行放不下整段时收个尾:再让出省略号的宽度
    if (isLast && rest.length - cut > 0) {
      while (cut > 1 && ctx.measureText(`${rest.slice(0, cut)}…`).width > maxWidth) cut -= 1;
      lines.push(`${rest.slice(0, cut)}…`);
      return lines;
    }
    lines.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  return lines.length ? lines : [''];
}

/** 大字标题的字号:56 起步,超宽就缩,44 是下限(再小「及格了」就没气势了) */
export function fitHeadlineSize(ctx: Ctx2D, text: string, maxWidth: number): number {
  for (const size of [56, 52, 48, 44]) {
    ctx.font = `700 ${size}px sans-serif`;
    if (ctx.measureText(text).width <= maxWidth) return size;
  }
  return 44;
}

/** 金句字号:52 起步;52 装不进两行(要折第三行吊尾巴)就试 48,两句能收住就用 48 */
export function fitQuoteSize(ctx: Ctx2D, text: string, maxWidth: number): number {
  for (const size of [52, 48]) {
    ctx.font = `700 ${size}px sans-serif`;
    if (wrapLines(ctx, text, maxWidth, 3).length <= 2) return size;
  }
  return 52;
}

/** 判定文案里的半角逗号是给日志看的,上卡换成全角才像个句子 */
const zh = (s: string): string => s.replace(/,/g, '，');

/** 「…✓」结尾的标题把勾剥下来,由画的那枚徽章接班 */
function splitTick(headline: string): { text: string; tick: boolean } {
  if (/\s*✓$/.test(headline)) return { text: headline.replace(/\s*✓$/, ''), tick: true };
  return { text: headline, tick: false };
}

/* ============ 绘制 ============ */

function roundRect(ctx: Ctx2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
  ctx.lineTo(x + w, y + h - r);
  ctx.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
  ctx.lineTo(x + r, y + h);
  ctx.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
  ctx.lineTo(x, y + r);
  ctx.arc(x + r, y + r, r, Math.PI, Math.PI * 1.5);
  ctx.closePath();
  ctx.fill();
}

/** 圆点、圆章这类实心圆 */
function dot(ctx: Ctx2D, x: number, y: number, r: number, color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

/** 短刻度线:标题下、金句下的那道主色 accent */
function tick(ctx: Ctx2D, cx: number, y: number, halfW: number, color: string, width = 5): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - halfW, y);
  ctx.lineTo(cx + halfW, y);
  ctx.stroke();
  ctx.restore();
}

/** 顶上那行小眉题:模板名 + 日期,两侧配发丝短线,像刊头 */
function drawEyebrow(ctx: Ctx2D, kind: string, dateLabel: string, style: CardStyle): void {
  const full = `${kind} · ${dateLabel}`;
  ctx.textAlign = 'center';
  ctx.fillStyle = style.eyebrow;
  ctx.font = '400 28px sans-serif';
  ctx.fillText(full, DAILY_W / 2, 106);
  if (!style.eyebrowRule) return;
  const gap = ctx.measureText(full).width / 2 + 22;
  ctx.strokeStyle = style.eyebrowRule;
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(DAILY_W / 2 - gap - 36, 97);
  ctx.lineTo(DAILY_W / 2 - gap, 97);
  ctx.moveTo(DAILY_W / 2 + gap, 97);
  ctx.lineTo(DAILY_W / 2 + gap + 36, 97);
  ctx.stroke();
}

/** 中轴白卡:按板式上投影/描边 */
function drawCard(ctx: Ctx2D, style: CardStyle): void {
  const { fill, radius, shadow, border } = style.card;
  if (shadow) {
    ctx.save();
    ctx.shadowColor = shadow.color;
    ctx.shadowBlur = shadow.blur;
    ctx.shadowOffsetY = shadow.dy;
  }
  ctx.fillStyle = fill;
  roundRect(ctx, CARD_X, CARD_Y, CARD_W, CARD_H, radius);
  if (shadow) ctx.restore();
  if (border) {
    ctx.save();
    ctx.strokeStyle = border.color;
    ctx.lineWidth = border.width;
    ctx.beginPath();
    ctx.moveTo(CARD_X + radius, CARD_Y);
    ctx.lineTo(CARD_X + CARD_W - radius, CARD_Y);
    ctx.arc(CARD_X + CARD_W - radius, CARD_Y + radius, radius, -Math.PI / 2, 0);
    ctx.lineTo(CARD_X + CARD_W, CARD_Y + CARD_H - radius);
    ctx.arc(CARD_X + CARD_W - radius, CARD_Y + CARD_H - radius, radius, 0, Math.PI / 2);
    ctx.lineTo(CARD_X + radius, CARD_Y + CARD_H);
    ctx.arc(CARD_X + radius, CARD_Y + CARD_H - radius, radius, Math.PI / 2, Math.PI);
    ctx.lineTo(CARD_X, CARD_Y + radius);
    ctx.arc(CARD_X + radius, CARD_Y + radius, radius, Math.PI, Math.PI * 1.5);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }
}

/** 坚持天数徽章(0 = 接口都没成,别硬画「第 0 天」) */
function drawStreak(ctx: Ctx2D, recordDays: number, style: CardStyle): void {
  if (recordDays <= 0) return;
  const text = `已坚持记录 ${recordDays} 天`;
  ctx.font = '600 28px sans-serif';
  const w = ctx.measureText(text).width + 112;
  const x = (DAILY_W - w) / 2;
  const y = 996; // 卡底 936 与页脚之间 60/88 分这段留白,别让胶囊吊在半空
  ctx.save();
  ctx.shadowColor = 'rgba(15,74,58,0.26)';
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 6;
  ctx.fillStyle = style.pill.fill;
  roundRect(ctx, x, y, w, 62, 31);
  ctx.restore();
  ctx.fillStyle = style.pill.text;
  ctx.textAlign = 'center';
  ctx.fillText(text, DAILY_W / 2, y + 41);
}

/**
 * 底部品牌条:墨绿刊整条铺色(和渐变底无缝);另两版走 hairline 分隔。
 * 左边品牌(小标方块 + 字),右边小程序码白卡(没码画绿圆章,别让角落空着)。
 * 整块以页脚区中轴竖直居中:极简白有外框(padBottom 26),区矮一点,
 * 码卡再按 1156 摆就会贴死框线,所以所有纵向坐标都从中轴推。
 */
function drawFooter(ctx: Ctx2D, imgs: CardImages, style: CardStyle): void {
  const f = style.footer;
  const midY = BAND_Y + (DAILY_H - (f.padBottom ?? 0) - BAND_Y) / 2;
  if (f.bandFill) {
    ctx.fillStyle = f.bandFill;
    ctx.fillRect(0, BAND_Y, DAILY_W, DAILY_H - BAND_Y);
  } else if (f.rule) {
    ctx.fillStyle = f.rule;
    ctx.fillRect(56, BAND_Y + 18, DAILY_W - 112, 2);
  }

  const chipY = Math.round(midY - 42); // 品牌小标:方块 + 「轻」
  const qrY = Math.round(midY - 75);   // 小程序码白卡 150,码 124
  ctx.fillStyle = f.chip.fill;
  roundRect(ctx, 56, chipY, 84, 84, 22);
  ctx.fillStyle = f.chip.mark;
  ctx.textAlign = 'center';
  ctx.font = '700 48px sans-serif';
  ctx.fillText('轻', 98, chipY + 58);
  ctx.textAlign = 'left';
  ctx.fillStyle = f.ink;
  ctx.font = '700 40px sans-serif';
  ctx.fillText('轻身记', 162, chipY + 29);
  ctx.fillStyle = f.sub;
  ctx.font = '400 22px sans-serif';
  ctx.fillText('记录，是改变的开始', 163, chipY + 73);

  // 没码画绿圆章兜底
  ctx.textAlign = 'right';
  ctx.fillStyle = f.caption;
  ctx.font = '400 20px sans-serif';
  ctx.fillText('扫码进小程序', 518, Math.round(midY) + 9);
  ctx.fillStyle = PAPER;
  roundRect(ctx, 542, qrY, 150, 150, 24);
  if (imgs.qr) {
    ctx.drawImage(imgs.qr, 555, qrY + 13, 124, 124);
  } else {
    dot(ctx, 617, qrY + 75, 46, '#176b55');
    ctx.fillStyle = PAPER;
    ctx.textAlign = 'center';
    ctx.font = '700 42px sans-serif';
    ctx.fillText('轻', 617, qrY + 90);
  }
}

/** 模板一:今日成绩单 */
export function drawReport(ctx: Ctx2D, data: ReportCardData, imgs: CardImages, style: CardStyle = CARD_STYLES.forest): void {
  ctx.save();
  style.paintBg(ctx, imgs);
  drawEyebrow(ctx, '今日成绩单', data.dateLabel, style);
  drawCard(ctx, style);

  // 大字标题(✓ 换成画的徽章)
  const { text: head, tick: hasTick } = splitTick(data.verdict.headline);
  const hs = fitHeadlineSize(ctx, head, TEXT_W);
  const text = zh(head);
  ctx.font = `700 ${hs}px sans-serif`;
  ctx.fillStyle = INK;
  ctx.textAlign = 'center';
  ctx.fillText(text, DAILY_W / 2, 258);
  if (hasTick) {
    const w = ctx.measureText(text).width;
    const bx = DAILY_W / 2 + w / 2 + 30;
    const by = 239;
    dot(ctx, bx, by, 19, STATUS_COLOR.ok);
    ctx.save();
    ctx.strokeStyle = PAPER;
    ctx.lineWidth = 6.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(bx - 8.5, by + 0.5);
    ctx.lineTo(bx - 2, by + 7.5);
    ctx.lineTo(bx + 9.5, by - 7.5);
    ctx.stroke();
    ctx.restore();
  }
  // 标题下的主色短刻度:颜色跟着「最大的那个问题」走
  const worst = data.verdict.rows.find((r) => r.status === 'bad' || r.status === 'warn')?.status;
  const accent = worst ? STATUS_COLOR[worst] : data.verdict.empty ? '#9db3a6' : STATUS_COLOR.ok;
  tick(ctx, DAILY_W / 2, 292, 30, accent);

  // 四行证据:状态圆点 + 标签左 / 数值右 + 进度条(没数据的行画刻意留白细线)
  const rows = data.verdict.rows;
  rows.slice(0, 4).forEach((row, i) => {
    const y = 360 + i * 104;
    dot(ctx, 114, y - 9, 6.5, STATUS_COLOR[row.status] ?? STATUS_COLOR.none);
    ctx.textAlign = 'left';
    ctx.fillStyle = SUB;
    ctx.font = '400 26px sans-serif';
    ctx.fillText(row.label, PAD_L, y);
    ctx.textAlign = 'right';
    ctx.fillStyle = INK_STRONG;
    ctx.font = '600 32px sans-serif';
    ctx.fillText(row.main, PAD_R, y + 2);
    if (row.pct != null) {
      ctx.fillStyle = BAR_TRACK;
      roundRect(ctx, PAD_L, y + 16, PAD_R - PAD_L, 10, 5);
      ctx.fillStyle = STATUS_COLOR[row.status] ?? STATUS_COLOR.ok;
      roundRect(ctx, PAD_L, y + 16, Math.max(16, ((PAD_R - PAD_L) * row.pct) / 100), 10, 5);
    } else {
      // 没数据的行走同形 ghost 轨道:同一把「空尺子」,同形同色、只缺填充,
      // 四行节奏不被打断,又一眼看出「这行没得比」
      // (试过更深一档的底色,视觉上会被误读成实心数据条,不行)
      ctx.fillStyle = BAR_TRACK;
      roundRect(ctx, PAD_L, y + 16, PAD_R - PAD_L, 10, 5);
    }
  });

  // 人话点评:衬底和左侧竖条跟着判定走(刻度线同色),别让「红数据配绿点评」打架
  const TINT: Record<string, string> = {
    ok: 'rgba(29,122,94,0.07)',
    warn: 'rgba(200,154,60,0.10)',
    bad: 'rgba(194,91,74,0.07)',
    none: 'rgba(157,179,166,0.12)'
  };
  const commentLines = wrapLines(ctx, zh(data.verdict.comment), 484, 2);
  const bandH = 40 + commentLines.length * 42;
  const bandY = 698 + Math.round((194 - bandH) / 2);
  ctx.fillStyle = TINT[worst ?? (data.verdict.empty ? 'none' : 'ok')];
  roundRect(ctx, 99, bandY, 552, bandH, 18);
  ctx.fillStyle = accent;
  roundRect(ctx, 99, bandY + 18, 6, bandH - 36, 3);
  ctx.fillStyle = COMMENT;
  ctx.textAlign = 'left';
  ctx.font = '400 26px sans-serif';
  const cy = bandY + bandH / 2 + 9 - (commentLines.length - 1) * 21;
  commentLines.forEach((l, i) => ctx.fillText(l, 143, cy + i * 42));

  drawStreak(ctx, data.recordDays, style);
  drawFooter(ctx, imgs, style);
  ctx.restore();
}

/** 模板二:金句 */
export function drawQuote(ctx: Ctx2D, data: QuoteCardData, imgs: CardImages, style: CardStyle = CARD_STYLES.forest): void {
  ctx.save();
  style.paintBg(ctx, imgs);
  drawEyebrow(ctx, '今日一句', data.dateLabel, style);
  drawCard(ctx, style);

  // 一对大引号当装饰:左上「右下」,把金句的对角撑住,卡不至于两头空
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(23,107,85,0.20)';
  ctx.font = '700 130px sans-serif';
  ctx.fillText('「', 88, 300);
  ctx.textAlign = 'right';
  ctx.fillText('」', 662, 892);

  // 金句本体:最多三行,和副句、刻度线作为一整块在卡内光学居中(大字是视觉重心,区段略下移才不显头重)
  const qs = fitQuoteSize(ctx, zh(data.quote.text), TEXT_W);
  ctx.font = `700 ${qs}px sans-serif`;
  const lines = wrapLines(ctx, zh(data.quote.text), TEXT_W, 3);
  const blockH = lines.length * 84 + 52;
  const top = 260 + Math.round((640 - blockH) / 2);
  const firstY = top + 40;
  ctx.fillStyle = INK;
  ctx.textAlign = 'center';
  lines.forEach((l, i) => ctx.fillText(l, DAILY_W / 2, firstY + i * 84));

  const tickY = firstY + (lines.length - 1) * 84 + 40;
  tick(ctx, DAILY_W / 2, tickY, 26, '#176b55', 4);
  ctx.fillStyle = SUB;
  ctx.font = '400 28px sans-serif';
  ctx.fillText(zh(data.quote.sub), DAILY_W / 2, tickY + 42);

  drawStreak(ctx, data.recordDays, style);
  drawFooter(ctx, imgs, style);
  ctx.restore();
}

export interface Stage30CardData {
  dateLabel: string;
  headline: string;
  /** 2x2 客观指标格(只显示变化量与频次,不暴露绝对体重隐私) */
  cells: Array<{ label: string; value: string; unit?: string; tone?: 'ok' | 'sky' | 'neutral' }>;
  /** 近 30 天体重序列(仅用于绘制脱敏变化折线,不打印任何绝对体重数字) */
  weightSeries?: number[];
  summaryLine: string;
  recordDays: number;
}

/** 模板三:近 30 天阶段成果对比海报(纯客观数据,零鸡汤) */
export function drawStage30(ctx: Ctx2D, data: Stage30CardData, imgs: CardImages, style: CardStyle = CARD_STYLES.forest): void {
  ctx.save();
  style.paintBg(ctx, imgs);
  drawEyebrow(ctx, '近 30 天成果', data.dateLabel, style);
  drawCard(ctx, style);

  // 顶部客观标题
  ctx.textAlign = 'center';
  ctx.fillStyle = INK;
  ctx.font = '700 48px sans-serif';
  ctx.fillText(zh(data.headline), DAILY_W / 2, 248);
  tick(ctx, DAILY_W / 2, 286, 30, STATUS_COLOR.ok);

  // 2x2 阶段指标格(若有 >=3 个体重采样点,格高略收紧,下方留出脱敏走势折线区)
  const hasCurve = (data.weightSeries?.length ?? 0) >= 3;
  const gx0 = 99;
  const gy0 = 324;
  const cellW = 266;
  const cellH = hasCurve ? 136 : 176;
  const gap = 20;
  data.cells.slice(0, 4).forEach((c, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const x = gx0 + col * (cellW + gap);
    const y = gy0 + row * (cellH + gap);

    ctx.fillStyle = c.tone === 'sky'
      ? 'rgba(23,105,170,0.07)'
      : c.tone === 'ok'
        ? 'rgba(29,122,94,0.07)'
        : 'rgba(157,179,166,0.11)';
    roundRect(ctx, x, y, cellW, cellH, 18);

    ctx.textAlign = 'left';
    ctx.fillStyle = SUB;
    ctx.font = '400 24px sans-serif';
    ctx.fillText(c.label, x + 24, y + (hasCurve ? 40 : 48));

    ctx.fillStyle = c.tone === 'sky' ? '#175987' : c.tone === 'ok' ? INK_STRONG : COMMENT;
    ctx.font = hasCurve ? '700 40px sans-serif' : '700 46px sans-serif';
    ctx.fillText(c.value, x + 24, y + (hasCurve ? 92 : 114));

    if (c.unit && !hasCurve) {
      ctx.fillStyle = EYEBROW;
      ctx.font = '400 22px sans-serif';
      ctx.fillText(c.unit, x + 24, y + 150);
    }
  });

  // 脱敏变化折线:纵轴只画趋势走向,绝对体重完全隐藏
  if (hasCurve && data.weightSeries) {
    const ws = data.weightSeries;
    const minW = Math.min(...ws);
    const maxW = Math.max(...ws);
    const span = Math.max(0.4, maxW - minW);
    const boxX = 99;
    const boxY = 636;
    const boxW = 552;
    const boxH = 104;
    ctx.fillStyle = 'rgba(29,122,94,0.05)';
    roundRect(ctx, boxX, boxY, boxW, boxH, 16);

    ctx.textAlign = 'left';
    ctx.fillStyle = SUB;
    ctx.font = '400 20px sans-serif';
    ctx.fillText('近 30 天变化走势（数值已脱敏）', boxX + 20, boxY + 30);

    const padX = boxX + 24;
    const plotW = boxW - 48;
    const plotTop = boxY + 44;
    const plotH = 44;

    ctx.save();
    ctx.strokeStyle = STATUS_COLOR.ok;
    ctx.lineWidth = 4.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ws.forEach((v, i) => {
      const px = padX + (ws.length === 1 ? plotW / 2 : (i / (ws.length - 1)) * plotW);
      const norm = (v - minW) / span;
      const py = plotTop + (1 - norm) * plotH;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
    // 末点高亮圆点
    const lastV = ws[ws.length - 1];
    const lx = padX + plotW;
    const ly = plotTop + (1 - (lastV - minW) / span) * plotH;
    dot(ctx, lx, ly, 6.5, STATUS_COLOR.ok);
    ctx.restore();
  }

  // 底部客观摘要条
  const lines = wrapLines(ctx, zh(data.summaryLine), 484, 2);
  const bandH = 40 + lines.length * 42;
  const bandY = (hasCurve ? 756 : 724) + Math.round(((hasCurve ? 136 : 168) - bandH) / 2);
  ctx.fillStyle = 'rgba(29,122,94,0.07)';
  roundRect(ctx, 99, bandY, 552, bandH, 18);
  ctx.fillStyle = STATUS_COLOR.ok;
  roundRect(ctx, 99, bandY + 18, 6, bandH - 36, 3);
  ctx.fillStyle = COMMENT;
  ctx.textAlign = 'left';
  ctx.font = '400 26px sans-serif';
  const cy = bandY + bandH / 2 + 9 - (lines.length - 1) * 21;
  lines.forEach((l, i) => ctx.fillText(l, 143, cy + i * 42));

  drawStreak(ctx, data.recordDays, style);
  drawFooter(ctx, imgs, style);
  ctx.restore();
}
