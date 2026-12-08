#!/usr/bin/env python3
"""오후 2시 공유 썸네일 생성 — og-image.jpg(1200×630) + share-default-800.jpg(800×800)

왜 두 장인가
  · 카카오톡 공유(link 4.0 피드)는 카드 이미지를 '정사각(400×400)' 틀로 그린다.
    가로형 og-image.jpg(1200×630)를 그대로 넣으면 양옆이 잘려 로고 글자가 날아갔다.
    → 사진 없는 매장은 처음부터 정사각 800×800 한 장(share-default-800.jpg)을 쓰고,
      이미지 크기(imageWidth/imageHeight)도 같이 보내 카드가 비율대로 그려지게 한다.
  · og-image.jpg 는 링크 붙여넣기 미리보기(스크랩)·검색·SNS 용. 카카오가 가운데
    630×630 으로 잘라도 로고·카피가 살아 있도록 모든 글자를 중앙 세이프존에 둔다.

배경 사진: assets/stores/terrace-1200.jpg (낮술 테라스 실사)
폰트: NanumGothic Bold (없으면 Noto Sans CJK)
"""
import os
from PIL import Image, ImageDraw, ImageFont, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FONT_CANDIDATES = [
    '/workspace/fonts/NanumGothic-Bold.ttf',
    '/workspace/fonts/NanumGothic-Regular.ttf',
    '/usr/share/fonts/pickle-hwp/NotoSansCJKkr-Regular.otf',
]
FONT = next(p for p in FONT_CANDIDATES if os.path.exists(p))

CREAM = (252, 249, 242)
ORANGE = (246, 83, 2)
INK = (43, 36, 30)
MUTED = (122, 106, 88)
MUTED2 = (96, 84, 70)


def font(size):
    return ImageFont.truetype(FONT, size)


def text_spaced(draw, xy, text, f, fill, spacing=0, anchor='mt'):
    """자간을 준 텍스트 (anchor: 'mt' 중앙상단, 'mm' 중앙중앙)"""
    widths = [draw.textlength(ch, font=f) for ch in text]
    total = sum(widths) + spacing * (len(text) - 1)
    x = xy[0] - total / 2
    y = xy[1]
    if anchor == 'mm':
        box = f.getbbox(text)
        y = xy[1] - (box[3] - box[1]) / 2 - box[1]
    for ch, w in zip(text, widths):
        draw.text((x, y), ch, font=f, fill=fill)
        x += w + spacing
    return total


def photo_band(width, height, src_box=None, blur=0):
    """terrace 사진을 잘라 배경 밴드로"""
    src = Image.open(os.path.join(ROOT, 'assets/stores/terrace-1200.jpg')).convert('RGB')
    sw, sh = src.size
    if src_box:
        src = src.crop(src_box)
        sw, sh = src.size
    scale = max(width / sw, height / sh)
    resized = src.resize((int(sw * scale) + 1, int(sh * scale) + 1), Image.LANCZOS)
    left = (resized.width - width) // 2
    top = (resized.height - height) // 2
    band = resized.crop((left, top, left + width, top + height))
    if blur:
        band = band.filter(ImageFilter.GaussianBlur(blur))
    return band


def logo_tile(size):
    logo = Image.open(os.path.join(ROOT, 'icons/logo-192.png')).convert('RGBA')
    return logo.resize((size, size), Image.LANCZOS)


def divider(draw, cx, y, half=120, color=(214, 198, 176)):
    """가운데 핀 아이콘이 있는 얇은 구분선"""
    gap = 18
    draw.line([(cx - half, y), (cx - gap, y)], fill=color, width=3)
    draw.line([(cx + gap, y), (cx + half, y)], fill=color, width=3)
    r = 7
    draw.ellipse([cx - r, y - r, cx + r, y + r], outline=color, width=3)
    draw.ellipse([cx - 2, y - 2, cx + 2, y + 2], fill=color)


# ───────────────────────── 정사각 기본 썸네일 800×800 ─────────────────────────
def build_square(path='assets/share-default-800.jpg'):
    W = H = 800
    img = Image.new('RGB', (W, H), CREAM)
    draw = ImageDraw.Draw(img)

    # 아래쪽 낮술 사진 밴드 — 경계는 칼같이(그라데이션 없이) 인쇄물처럼
    band_h = 252
    band = photo_band(W, band_h, src_box=(0, 150, 1200, 800))
    img.paste(band, (0, H - band_h))

    # 로고
    tile = logo_tile(132)
    img.paste(tile, (W // 2 - 66, 64), tile)

    # 오후 2시
    f_main = font(112)
    draw.text((W // 2, 214), '오후 2시', font=f_main, fill=ORANGE, anchor='mt')

    # OWHOO 2 (영문, 자간)
    text_spaced(draw, (W // 2, 362), 'OWHOO 2', font(26), INK, spacing=12)

    # 구분선 + 핀
    divider(draw, W // 2, 412)

    # 영문 캡션
    text_spaced(draw, (W // 2, 436), 'DAYTIME DRINKING MAP', font(19), MUTED, spacing=6)

    # 태그라인
    draw.text((W // 2, 492), '여유 · 한가 · 자유, 최고의 기준은 낮술', font=font(25), fill=MUTED2, anchor='mt')

    img.save(os.path.join(ROOT, path), quality=92, optimize=True, progressive=True)
    return path


# ───────────────────────── 가로형 OG 이미지 1200×630 ─────────────────────────
def build_og(path='og-image.jpg'):
    W, H = 1200, 630
    bg = photo_band(W, H).filter(ImageFilter.GaussianBlur(2))
    # 살짝 어둡고 따뜻하게
    warm = Image.new('RGB', (W, H), (46, 30, 18))
    bg = Image.blend(bg, warm, 0.32)
    img = bg

    # 가운데 크림 카드 (가운데 630×630 세이프존 안에 글자만 들어가면 양옆은 잘려도 무방)
    card_w, card_h = 760, 500
    card = Image.new('RGBA', (card_w, card_h), (0, 0, 0, 0))
    cd = ImageDraw.Draw(card)
    cd.rounded_rectangle([0, 0, card_w - 1, card_h - 1], radius=28, fill=CREAM + (255,))
    shadow = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.rounded_rectangle([(W - card_w) // 2, (H - card_h) // 2 + 8, (W + card_w) // 2, (H + card_h) // 2 + 8],
                         radius=28, fill=(0, 0, 0, 90))
    shadow = shadow.filter(ImageFilter.GaussianBlur(14))
    img = Image.alpha_composite(img.convert('RGBA'), shadow)
    img.paste(card, ((W - card_w) // 2, (H - card_h) // 2), card)
    draw = ImageDraw.Draw(img)

    cx = W // 2
    top = (H - card_h) // 2

    tile = logo_tile(112)
    img.paste(tile, (cx - 56, top + 30), tile)

    draw.text((cx, top + 162), '오후 2시', font=font(86), fill=ORANGE, anchor='mt')
    text_spaced(draw, (cx, top + 278), 'OWHOO 2', font(22), INK, spacing=10)
    divider(draw, cx, top + 320, half=108)
    text_spaced(draw, (cx, top + 340), 'DAYTIME DRINKING MAP', font(17), MUTED, spacing=5)
    draw.text((cx, top + 386), '여유 · 한가 · 자유, 최고의 기준은 낮술', font=font(23), fill=MUTED2, anchor='mt')

    img.convert('RGB').save(os.path.join(ROOT, path), quality=90, optimize=True, progressive=True)
    return path


if __name__ == '__main__':
    print(build_square())
    print(build_og())
