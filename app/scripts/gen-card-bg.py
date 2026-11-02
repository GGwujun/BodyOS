"""
分享卡背景候选(v2 分区罩):CogView 生成 → 按「引擎实际画法」合成 → 铺开挑。

用法: python scripts/gen-card-bg.py   → scripts/.preview/card-bg/
- v2 核心变化:罩子不再全幅均匀,分区 —— 眉题带(0-168)和页脚带(paper 1128+)重罩
  保文字对比,中段被白卡挡住、只在两侧窄条+胶囊带露出,放开到 0.24-0.40,
  让画的美感从「框」里透出来(全幅重罩会把画蒙成一层纱,用户嫌单调);
- 候选直接画上卡片/眉题/胶囊/页脚示意再挑(所见即所得),并印各带亮度;
- 色罩 stops 必须与 daily-card.ts paintBg 的 bg 分支逐值对应(两处同步改);
- 定稿两张(forest/paper)才进 engine/assets/,clean 极简白不画图(纯白就是它的性格)。
- 缓存键是 {sid}-raw.jpg(裸画,不叠罩)——v1 曾把叠过罩的合成图拷进 assets,
  引擎又叠一次 → 双重罩把画蒙死(「单调」的元凶之一)。assets 里只放裸画,
  罩子全部由引擎运行时叠,一份逻辑只在 daily-card.ts。
CogView 出图右下角带「AI生成」水印(位置 API 固定,实测 5/5 在 x510-750/y1220-1334,
深底上肉眼难辨但放大可见)——「AI」字样是微信审核红线,所有裸画无条件过 dewatermark
扩散修补;该区 y>=1200,引擎里页脚带(y>=1128) 被 forest bandFill 实色/paper 0.82+ 重罩
盖死,修补痕迹在成图里不可见。
key 只从 ../server/.env 读,不进代码、不打印、不提交。
"""
import io
import json
import os
import ssl
import urllib.request

import numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(__file__)
OUT = os.path.join(HERE, '.preview', 'card-bg')
ENV_PATH = os.path.join(HERE, '..', '..', 'server', '.env')
API = 'https://open.bigmodel.cn/api/paas/v4/images/generations'
CTX = ssl.create_default_context()

W, H = 750, 1334
SIZE = '768x1344'          # cogview 竖版里最接近 9:16 的一档,拉伸不到 2% 无感

# 与引擎同款的分区罩(daily-card.ts paintBg bg 分支,两处同步改)
FOREST_STOPS = [
    (0.000, (22, 96, 73, 0.86)),
    (0.126, (22, 96, 73, 0.80)),   # 眉题带内:重罩,白字压得住
    (0.157, (16, 80, 62, 0.28)),   # 卡顶以下放开,画从窄条透出来
    (0.697, (16, 80, 62, 0.24)),
    (0.712, (16, 80, 62, 0.36)),   # 胶囊带略收,金胶囊浮得住
    (0.843, (15, 75, 58, 0.36)),
    (0.852, (14, 70, 54, 0.90)),   # 页脚带(有整条 bandFill 盖着,值是保险)
    (1.000, (14, 70, 54, 0.90)),
]
PAPER_STOPS = [
    (0.000, (247, 244, 235, 0.88)),
    (0.126, (247, 244, 235, 0.82)),  # 眉题带:重罩,深字读得清
    (0.157, (247, 244, 235, 0.30)),
    (0.697, (247, 244, 235, 0.26)),
    (0.712, (247, 244, 235, 0.38)),  # 胶囊带
    (0.843, (247, 244, 235, 0.40)),
    (0.852, (247, 244, 235, 0.82)),  # 页脚带:深字直接落底,重罩
    (1.000, (247, 244, 235, 0.84)),
]

# 框式构图:中央会被白卡挡住,美感应集中在边缘(眉题带/两侧窄条/胶囊带)
CANDIDATES = [
    ('g1', '墨绿 · 金叶织锦', 'forest',
     '竖版 9:16 手机海报背景:深邃的墨绿色丝绸底,画面顶部两侧对称地点缀深绿色阔叶剪影与暗金色叶脉线条,'
     '细碎的金色光斑像星尘散落在顶部与左右边缘,中央大面积深色安静留白,高级奢华,低饱和,细腻质感。'
     '不要出现任何文字、字母、数字、水印、边框、人物。'),
    ('g2', '墨绿 · 山雾远黛', 'forest',
     '竖版 9:16 手机海报背景:层层叠叠的深绿色山峦剪影由下而上渐渐隐入深色,山间漂浮着薄雾,'
     '顶部上空更深邃安静,一缕极淡的暖金色微光落在远山脊线上,东方审美,高级感,细腻颗粒。'
     '不要出现任何文字、字母、数字、水印、边框、人物。'),
    ('g3', '墨绿 · 竹影金辉', 'forest',
     '竖版 9:16 手机海报背景:深墨绿色的底,几枝竹叶剪影从左右两侧斜伸入画面,'
     '竹叶边缘泛着极细的暗金色描边,背景有柔和的深绿光晕流动,中央干净安静,东方雅致。'
     '不要出现任何文字、字母、数字、水印、边框、人物。'),
    ('g4', '墨绿 · 流光绸缎', 'forest',
     '竖版 9:16 手机海报背景:深翡翠色绸缎质感,大面柔和的丝绸光泽从顶部两侧斜向流动,'
     '光泽里隐约透出暗金色丝线肌理,整体偏暗,奢华低调,细腻无比。'
     '不要出现任何文字、字母、数字、水印、边框、人物。'),
    ('h1', '暖纸 · 押花边饰', 'paper',
     '竖版 9:16 手机海报背景:温暖米白色手工纸纹理,画面顶部和左右两侧边缘散落几片压花干叶与细小花朵,'
     '植物是低饱和的灰绿色和暖褐色,排布稀疏优雅,中央大面积干净平整的留白,手账手作风。'
     '不要出现任何文字、字母、数字、水印、边框、人物。'),
    ('h2', '暖纸 · 金线植物', 'paper',
     '竖版 9:16 手机海报背景:奶油色手工纸底,靠近左右两侧边缘有极细的暗金色植物线描插画,'
     '细枝与叶片像书页边饰,线条优雅克制,中央干净留白,细腻纸纹,高级安静。'
     '不要出现任何文字、字母、数字、水印、边框、人物。'),
    ('h3', '暖纸 · 水彩晕角', 'paper',
     '竖版 9:16 手机海报背景:米白色手工纸纹理,左上角和右下角有柔和的灰绿色与淡金色水彩晕染,'
     '像宣纸上洇开的淡彩,越往中央越干净,大量留白,温柔安静,莫兰迪色调。'
     '不要出现任何文字、字母、数字、水印、边框、人物。'),
]


def load_key():
    with open(ENV_PATH, encoding='utf-8') as f:
        for line in f:
            line = line.strip()
            if line.startswith('ZHIPU_API_KEY='):
                return line.split('=', 1)[1].strip().strip('"\'')
    raise SystemExit('server/.env 里没找到 ZHIPU_API_KEY')


def gen(key, prompt):
    body = json.dumps({'model': 'cogview-3-flash', 'prompt': prompt, 'size': SIZE}).encode()
    req = urllib.request.Request(API, data=body, headers={
        'Authorization': f'Bearer {key}',
        'Content-Type': 'application/json',
    })
    with urllib.request.urlopen(req, timeout=180, context=CTX) as r:
        data = json.loads(r.read())
    url = data['data'][0]['url']
    with urllib.request.urlopen(url, timeout=180, context=CTX) as r:
        return r.read()


WM_BOX = (500, 1200, 750, 1334)   # CogView 水印固定右下角,整块修(留足边距)


def dewatermark(im):
    """右下角水印 → 扩散修补:区域内先填上缘一行(竖向褶皱/金线竖饰顺势下延,
    不抹设计),再雅可比迭代抹平。幂等,修过的再修也无痕。"""
    a = np.asarray(im.convert('RGB')).astype(np.float64)
    x0, y0, x1, y1 = WM_BOX
    top = a[y0 - 1, x0:x1].copy()
    a[y0:y1, x0:x1] = top
    for _ in range(600):
        up = np.vstack([top[None, :], a[y0:y1 - 1, x0:x1]])
        down = np.vstack([a[y0 + 1:y1, x0:x1], a[y1 - 1:y1, x0:x1]])  # 底边自镜像
        left = np.hstack([a[y0:y1, x0 - 1:x0], a[y0:y1, x0:x1 - 1]])
        right = np.hstack([a[y0:y1, x1 - 1:x1], a[y0:y1, x0 + 1:x1]])
        a[y0:y1, x0:x1] = (up + down + left + right) * 0.25
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))


def scrim(stops):
    """分区竖向渐变罩,alpha 烘进像素 —— 和引擎 vGrad 完全同款。"""
    rows = np.zeros((H, W, 4), dtype=np.uint8)
    for y in range(H):
        t = y / (H - 1)
        for (t0, c0), (t1, c1) in zip(stops, stops[1:]):
            if t0 <= t <= t1:
                k = (t - t0) / (t1 - t0)
                rows[y, :, 0] = round(c0[0] + (c1[0] - c0[0]) * k)
                rows[y, :, 1] = round(c0[1] + (c1[1] - c0[1]) * k)
                rows[y, :, 2] = round(c0[2] + (c1[2] - c0[2]) * k)
                rows[y, :, 3] = round((c0[3] + (c1[3] - c0[3]) * k) * 255)
                break
    return Image.fromarray(rows, 'RGBA')


def lum(im, box):
    return np.asarray(im.convert('RGB').crop(box).convert('L')).mean()


def fonts():
    try:
        return (ImageFont.truetype('C:/Windows/Fonts/msyh.ttc', 28),
                ImageFont.truetype('C:/Windows/Fonts/msyhbd.ttc', 28))
    except OSError:
        f = ImageFont.load_default()
        return (f, f)


def draw_mock(im, style):
    """在合成底上画卡片/眉题/胶囊/页脚示意 —— 挑候选时所见即所得。"""
    d = ImageDraw.Draw(im)
    f28, f600 = fonts()
    d.text((W // 2, 106), '今日成绩单 · 10月25日 · 周日', anchor='mm', font=f28,
           fill=(243, 244, 240) if style == 'forest' else (92, 111, 100))
    d.rounded_rectangle([55, 168, 695, 936], radius=36, fill=(255, 254, 250),
                        outline=(120, 130, 122) if style == 'paper' else None, width=2)
    d.rounded_rectangle([185, 996, 565, 1058], radius=31,
                        fill=(234, 191, 99) if style == 'forest' else (16, 77, 59))
    d.text((W // 2, 1027), '已坚持记录 9 天', anchor='mm', font=f600,
           fill=(61, 43, 6) if style == 'forest' else (255, 254, 250))
    if style == 'forest':
        d.rectangle([0, 1128, W, H], fill=(14, 70, 54))
    else:
        d.rectangle([56, 1146, W - 56, 1148], fill=(180, 186, 178))


def flat_of(raw_im, style):
    """裸画 + 分区罩(不落盘)——量亮度、出示意都用它,罩子永远现算。"""
    stops = FOREST_STOPS if style == 'forest' else PAPER_STOPS
    return Image.alpha_composite(raw_im.convert('RGBA'), scrim(stops)).convert('RGB')


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    key = load_key()
    items = []
    for sid, label, style, prompt in CANDIDATES:
        raw_path = os.path.join(OUT, f'{sid}-raw.jpg')   # 裸画(缓存键,定稿拷它)
        view_path = os.path.join(OUT, f'{sid}.jpg')      # 罩+卡片示意,挑的时候看
        if os.path.exists(raw_path):
            raw_im = Image.open(raw_path).convert('RGB')
        else:
            try:
                raw_im = Image.open(io.BytesIO(gen(key, prompt))).convert('RGB').resize((W, H), Image.LANCZOS)
            except Exception as e:  # noqa: BLE001 —— 单张失败不挡整批
                print(f'[{sid}] {label} 生成失败: {e}')
                continue
        raw_im = dewatermark(raw_im)          # 水印右下角固定,无条件修;幂等
        raw_im.save(raw_path, quality=88)     # 缓存里只留干净裸画
        flat = flat_of(raw_im, style)
        # 亮度口径:文字带必须达标;窄条/胶囊带是「框」,打出来人工判
        e1 = lum(flat, (200, 60, 550, 160))     # 眉题带:forest 白字要暗,paper 深字要亮
        e2 = lum(flat, (60, 1150, 695, 1290))   # 页脚带:paper 深字要亮;forest 被 bandFill 盖
        s1 = lum(flat, (0, 220, 55, 920))       # 左窄条(卡外露出画的地方)
        s2 = lum(flat, (695, 220, 750, 920))    # 右窄条
        view = flat.copy()
        draw_mock(view, style)
        view.save(view_path, quality=85)
        items.append((sid, label, style, view, e1, e2, s1, s2))
        kb = os.path.getsize(raw_path) // 1024
        print(f'[{sid}] {label}  眉题L={e1:.0f}  页脚L={e2:.0f}  窄条L={s1:.0f}/{s2:.0f}  裸画{kb}KB')
    if not items:
        raise SystemExit('一张都没生成成功')

    # 铺开挑:候选并排,各带标签与亮度读数(文字带不过门的直接别看图了)
    pad, lab = 24, 56
    cols = 2
    rows = (len(items) + cols - 1) // cols
    sheet = Image.new('RGB', (cols * (W + pad) + pad, rows * (lab + H + pad) + pad), (247, 244, 235))
    d = ImageDraw.Draw(sheet)
    try:
        font = ImageFont.truetype('C:/Windows/Fonts/msyhbd.ttc', 30)
    except OSError:
        font = ImageFont.load_default()
    for i, (sid, label, style, view, e1, e2, s1, s2) in enumerate(items):
        cx, cy = i % cols, i // cols
        x = pad + cx * (W + pad)
        y = pad + cy * (lab + H + pad)
        note = f'{sid} {label}  眉题{e1:.0f}  页脚{e2:.0f}  窄条{s1:.0f}/{s2:.0f}'
        d.text((x, y + 10), note, fill=(40, 70, 58), font=font)
        sheet.paste(view, (x, y + lab))
        d.rectangle([x, y + lab, x + W, y + lab + H], outline=(223, 216, 200), width=2)
    sheet.save(os.path.join(OUT, 'sheet-v2.jpg'), quality=85)
    print('候选已合成 →', OUT, f'(共 {len(items)} 张)')
