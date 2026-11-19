# -*- coding: utf-8 -*-
"""生成调研报告图表（PIL 绘制，避免引入 matplotlib 依赖）"""
from PIL import Image, ImageDraw, ImageFont
import os

OUT = os.path.dirname(os.path.abspath(__file__))
FONT = r"C:\Windows\Fonts\msyh.ttc"
FONT_BD = r"C:\Windows\Fonts\msyhbd.ttc"

def f(size, bold=False):
    return ImageFont.truetype(FONT_BD if bold else FONT, size)

BG = (255, 255, 255)
FG = (33, 37, 41)
GRID = (222, 226, 230)
BAR1 = (55, 99, 168)
BAR2 = (211, 84, 58)
BAR3 = (58, 140, 96)


def chart_exif_consistency(path):
    """两张样张 13 项检测项的一致性对比（横向条形）"""
    items = [
        ("格式 (JPEG)", True), ("尺寸 4096×3072", True),
        ("Software 一致", True), ("内嵌 ZIP sha1", True),
        ("streamdata 段数", True), ("APP6 相机参数", True),
        ("烧录水印", True),
        ("Make / Model", False), ("GPS 有效性", False),
        ("拍摄时间一致性", False), ("livephoto 字段", False),
        ("XMP GainMap 尺寸", False),
        ("EXIF 头部完整性", False),
    ]
    W, H = 1100, 700
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    d.text((40, 26), "图 2  两张样张 13 项检测项一致性对比", font=f(24, True), fill=FG)
    d.text((40, 62), "来源：对 IMG_20261118_155426.jpg 与 IMG_20261118_160528.jpg 的二进制解析",
           font=f(15), fill=(108, 117, 125))

    left, top = 330, 120
    rowh, barw = 33, 560
    n_ok = sum(1 for _, ok in items if ok)
    for i, (name, ok) in enumerate(items):
        y = top + i * rowh
        d.text((40, y + 4), name, font=f(16), fill=FG)
        color = BAR3 if ok else BAR2
        length = barw if ok else int(barw * 0.55)
        d.rectangle([left, y, left + length, y + 20], fill=color)
        d.text((left + length + 10, y + 2), "一致" if ok else "不一致",
               font=f(14, True), fill=color)
    ty = top + len(items) * rowh + 24
    d.text((40, ty), f"一致 {n_ok} 项 / 不一致 {len(items)-n_ok} 项", font=f(18, True), fill=FG)
    d.text((40, ty + 32),
           "结论：二进制主体完全一致，差异只存在于 EXIF 头部 —— 同一份图像数据被中转环节重写了元数据",
           font=f(15), fill=(108, 117, 125))
    img.save(path)


def chart_hours(path):
    """工时预估的演进（柱状 + 折线标注）"""
    data = [("v1 攻略站", 70), ("v2 相册", 75), ("v3 双轨", 97),
            ("v4.0 局域网", 96), ("v4.3 校准", 108), ("v5 终版", 73)]
    W, H = 1100, 540
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    d.text((40, 26), "图 1  需求迭代过程中的工时预估变化（小时）", font=f(24, True), fill=FG)
    d.text((40, 62), "每次增减均对应一次明确的需求变更或实测修正", font=f(15), fill=(108, 117, 125))

    left, bottom, top = 90, 430, 120
    maxv = 120
    # 网格
    for v in range(0, maxv + 1, 20):
        y = bottom - (v / maxv) * (bottom - top)
        d.line([left, y, W - 60, y], fill=GRID)
        d.text((52, y - 9), str(v), font=f(14), fill=(108, 117, 125))

    n = len(data)
    slot = (W - 60 - left) / n
    bw = slot * 0.5
    for i, (name, v) in enumerate(data):
        cx = left + slot * i + slot / 2
        h = (v / maxv) * (bottom - top)
        color = BAR2 if name.startswith("v5") else BAR1
        d.rectangle([cx - bw / 2, bottom - h, cx + bw / 2, bottom], fill=color)
        d.text((cx - 18, bottom - h - 26), str(v), font=f(17, True), fill=color)
        d.text((cx - len(name) * 6, bottom + 12), name, font=f(14), fill=FG)
    d.line([left, bottom, W - 60, bottom], fill=FG, width=2)
    d.text((40, H - 40),
           "v5 终版通过删除路线规划、精简地铁站点、下调日记编辑器优先级，从 108h 收敛到 73h",
           font=f(15), fill=(108, 117, 125))
    img.save(path)


def chart_assumptions(path):
    """AI 初版假设被实测推翻的分布"""
    cats = [("坐标解析\n相关", 5, BAR2), ("格式判定\n相关", 3, BAR1),
            ("时间来源\n相关", 2, BAR3), ("架构理解\n相关", 2, (128, 90, 168))]
    W, H = 1000, 520
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    d.text((40, 26), "图 3  AI 初版方案中被实测推翻的 12 处假设", font=f(24, True), fill=FG)
    d.text((40, 62), "其中 6 处会导致「静默失败」：不报错、但结果错误", font=f(15), fill=(108, 117, 125))

    left, bottom, top = 100, 400, 130
    maxv = 6
    for v in range(0, maxv + 1, 2):
        y = bottom - (v / maxv) * (bottom - top)
        d.line([left, y, W - 70, y], fill=GRID)
        d.text((68, y - 9), str(v), font=f(14), fill=(108, 117, 125))
    slot = (W - 70 - left) / len(cats)
    bw = slot * 0.42
    for i, (name, v, color) in enumerate(cats):
        cx = left + slot * i + slot / 2
        h = (v / maxv) * (bottom - top)
        d.rectangle([cx - bw / 2, bottom - h, cx + bw / 2, bottom], fill=color)
        d.text((cx - 8, bottom - h - 26), str(v), font=f(18, True), fill=color)
        for j, line in enumerate(name.split("\n")):
            d.text((cx - 30, bottom + 14 + j * 20), line, font=f(14), fill=FG)
    d.line([left, bottom, W - 70, bottom], fill=FG, width=2)
    d.text((40, H - 34),
           "验证方式：不依赖文档描述，直接对文件做二进制解析（文件头、TIFF IFD、XMP、尾部私有 JSON）",
           font=f(15), fill=(108, 117, 125))
    img.save(path)


if __name__ == "__main__":
    p1 = os.path.join(OUT, "fig1_exif.png")
    p2 = os.path.join(OUT, "fig2_hours.png")
    p3 = os.path.join(OUT, "fig3_assumptions.png")
    chart_exif_consistency(p1)
    chart_hours(p2)
    chart_assumptions(p3)
    for p in (p1, p2, p3):
        print("生成:", p, os.path.getsize(p), "bytes")
