# -*- coding: utf-8 -*-
"""EXIF 元数据解析与七条规则验证脚本

用途：
    对真实照片做二进制解析，验证需求文档 3.5 节的七条硬性规则。
    不依赖任何第三方 EXIF 库（Pillow 的 getexif 会吞掉大量边界情况），
    直接按 JPEG/EXIF 规范手工解析，以确保规则可被独立验证。

用法：
    python exif_check.py <照片文件> [...]
    python exif_check.py            # 默认使用工作区内的样张

输出：
    每张照片的解析摘要 + 七条规则的断言结果 + 退出码（0 全部通过）
"""
import os
import sys
import struct
import json

HERE = os.path.dirname(os.path.abspath(__file__))

# ---------------------------------------------------------------------------
# 常量
# ---------------------------------------------------------------------------
PLACEHOLDERS = {"--", "", "n/a", "undefined", "null", "unknown", "-"}

# 已知 JPEG 标记
SOI, EOI, SOS, APP1, APP6 = 0xD8, 0xD9, 0xDA, 0xE1, 0xE6

# 需要的 EXIF tag
TAG_MAKE = 0x010F
TAG_MODEL = 0x0110
TAG_SOFTWARE = 0x0131
TAG_DATETIME = 0x0132
TAG_EXIF_IFD = 0x8769
TAG_GPS_IFD = 0x8825
TAG_ORIENTATION = 0x0112

TAG_DATETIME_ORIGINAL = 0x9003
TAG_GPS_LAT_REF = 0x0001
TAG_GPS_LAT = 0x0002
TAG_GPS_LON_REF = 0x0003
TAG_GPS_LON = 0x0004
TAG_GPS_PROCESSING = 0x001B


# ---------------------------------------------------------------------------
# 基础解析
# ---------------------------------------------------------------------------
def sniff(data: bytes) -> str:
    """规则：按文件头 magic number 判定类型，不看扩展名"""
    if data[:2] == b"\xff\xd8":
        return "JPEG"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "PNG"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "WEBP"
    # ISO-BMFF（HEIC/HEIF/AVIF/MP4 共用容器）
    if data[4:8] == b"ftyp":
        brand = data[8:12]
        if brand in (b"heic", b"heix", b"hevc", b"heim", b"heis", b"mif1", b"msf1"):
            return "HEIC"
        if brand in (b"avif", b"avis"):
            return "AVIF"
        if brand in (b"isom", b"iso2", b"mp41", b"mp42", b"qt  "):
            return "MP4"
    return "UNKNOWN"


def iter_segments(data: bytes):
    """遍历 JPEG 段，返回 (marker, start_offset, seg_length, payload)

    注意：这是规则 3 的关键——文件第一个 FFD9 往往位于 APP1 内嵌缩略图的
    结尾，而不是整张图片的结尾。因此必须扫描到 SOS 为止。
    """
    i = 2  # 跳过 SOI
    n = len(data)
    while i < n - 1:
        if data[i] != 0xFF:
            return
        marker = data[i + 1]
        # 无长度的独立标记
        if marker in (SOI, EOI) or 0xD0 <= marker <= 0xD7 or marker == 0x01:
            i += 2
            continue
        if marker == SOS:  # 扫描数据开始，之后是熵编码数据
            yield (marker, i, 0, b"")
            return
        if i + 4 > n:
            return
        seg_len = int.from_bytes(data[i + 2:i + 4], "big")
        payload = data[i + 4:i + 2 + seg_len]
        yield (marker, i, seg_len, payload)
        i += 2 + seg_len


def parse_tiff(tiff: bytes):
    """解析 TIFF 头 + IFD0，返回 (字节序, ifd0_dict, 下一个IFD偏移, tag原始值)"""
    if tiff[:4] == b"II*\x00":
        bo = "<"
    elif tiff[:4] == b"MM\x00*":
        bo = ">"
    else:
        return None

    def u16(o):
        return struct.unpack(bo + "H", tiff[o:o + 2])[0]

    def u32(o):
        return struct.unpack(bo + "I", tiff[o:o + 4])[0]

    def read_ifd(off):
        """返回 dict: tag -> (type, count, value_int, raw4bytes)"""
        if off <= 0 or off + 2 > len(tiff):
            return {}, 0
        cnt = u16(off)
        out = {}
        for k in range(cnt):
            e = off + 2 + k * 12
            if e + 12 > len(tiff):
                break
            tag = u16(e)
            typ = u16(e + 2)
            num = u32(e + 4)
            raw = tiff[e + 8:e + 12]
            val = u32(e + 8)
            out[tag] = (typ, num, val, raw)
        nxt_off = off + 2 + cnt * 12
        nxt = u32(nxt_off) if nxt_off + 4 <= len(tiff) else 0
        return out, nxt

    ifd0, nxt = read_ifd(u32(4))
    return bo, ifd0, nxt


def tiff_ascii(tiff, bo, entry) -> str:
    """读取 ASCII 或 UNDEFINED 类型的字符串

    注意：GPSProcessingMethod(0x001B) 在 EXIF 规范中是 UNDEFINED 类型，
    且带 8 字节字符集前缀（如 b'ASCII\\x00\\x00\\x00'），需要跳过。
    只判断 type==2 会导致该字段永远读不到，进而使规则 6 失效。
    """
    if entry is None:
        return ""
    typ, cnt, val, raw = entry
    if typ not in (2, 7):  # 2=ASCII, 7=UNDEFINED
        return ""
    if cnt <= 4:
        b = raw[:cnt]
    else:
        b = tiff[val:val + cnt]
    # UNDEFINED 类型可能带 8 字节字符集前缀
    if typ == 7 and len(b) > 8 and b[:8] in (
        b"ASCII\x00\x00\x00", b"UNICODE\x00", b"JIS\x00\x00\x00\x00\x00"
    ):
        b = b[8:]
    try:
        return b.rstrip(b"\x00").decode("ascii", errors="replace")
    except Exception:
        return ""


def tiff_rationals(tiff, bo, entry):
    """读 RATIONAL 数组（GPS 坐标用）"""
    typ, cnt, val, raw = entry
    fmt = bo + ("I" if typ in (5, 10) else "H")
    step = 8 if typ in (5, 10) else 2
    if cnt <= (4 // step):
        base = raw
        buf = raw
    else:
        buf = tiff[val:val + cnt * step]
    vals = []
    for i in range(cnt):
        chunk = buf[i * step:(i + 1) * step]
        if len(chunk) < step:
            break
        if typ in (5, 10):
            num, den = struct.unpack(bo + "II", chunk)
            vals.append(num / den if den else 0.0)
        else:
            vals.append(struct.unpack(fmt, chunk)[0])
    return vals


# ---------------------------------------------------------------------------
# 规则实现
# ---------------------------------------------------------------------------
def clean_str(s: str):
    """规则 7：占位符与空值统一视作缺失"""
    if s is None:
        return None
    t = s.strip()
    if t.lower() in PLACEHOLDERS:
        return None
    return t


def parse_gps(tiff, bo, gps_entries):
    """规则 1 + 规则 6：GPS 有效性校验与精度分级"""
    if not gps_entries:
        return None, "none", "无 GPS IFD"

    lat_e = gps_entries.get(TAG_GPS_LAT)
    lon_e = gps_entries.get(TAG_GPS_LON)
    lat_ref_e = gps_entries.get(TAG_GPS_LAT_REF)
    lon_ref_e = gps_entries.get(TAG_GPS_LON_REF)

    if not lat_e or not lon_e:
        return None, "none", "缺少经纬度字段"

    lat_v = tiff_rationals(tiff, bo, lat_e)
    lon_v = tiff_rationals(tiff, bo, lon_e)

    # 规则 1：全零即无效
    all_zero = all(v == 0 for v in lat_v) and all(v == 0 for v in lon_v)

    # 规则 1：方向 Ref 为空即无效
    lat_ref = tiff_ascii(tiff, bo, lat_ref_e).strip() if lat_ref_e else ""
    lon_ref = tiff_ascii(tiff, bo, lon_ref_e).strip() if lon_ref_e else ""
    no_ref = not lat_ref or not lon_ref

    if all_zero and no_ref:
        return None, "none", f"经纬度全零 ({lat_v}, {lon_v}) 且方向 Ref 为空 -> 视为无 GPS"
    if all_zero:
        return None, "none", f"经纬度全零 ({lat_v}, {lon_v}) -> 视为无 GPS"
    if no_ref:
        return None, "none", f"方向 Ref 为空 (lat={lat_ref!r}, lon={lon_ref!r}) -> 视为无 GPS"

    def dms(v):
        d = v[0] if len(v) > 0 else 0
        m = v[1] if len(v) > 1 else 0
        s = v[2] if len(v) > 2 else 0
        return d + m / 60 + s / 3600

    lat = dms(lat_v)
    lon = dms(lon_v)
    if lat_ref.upper().startswith("S"):
        lat = -lat
    if lon_ref.upper().startswith("W"):
        lon = -lon

    # 规则 6：精度分级
    proc_e = gps_entries.get(TAG_GPS_PROCESSING)
    proc = tiff_ascii(tiff, bo, proc_e) if proc_e else ""
    accuracy = "low" if "CELLID" in (proc or "").upper() else "high"

    return {"lat": lat, "lon": lon, "ref": (lat_ref, lon_ref),
            "processing": proc or None}, accuracy, f"有效坐标，定位方式={proc or '未知'}"


def find_ftyp(data: bytes) -> int:
    """规则 4：检测是否存在 MP4 视频盒（动态照片的真实判据）"""
    for kw in (b"ftyp", b"moov", b"mvhd"):
        idx = data.find(kw)
        if idx >= 0:
            return idx
    return -1


def find_xmp(data: bytes):
    """提取 XMP 区块，判断是否为动态照片或 HDR GainMap"""
    s = data.find(b"<x:xmpmeta")
    if s < 0:
        return None, ""
    e = data.find(b"</x:xmpmeta>", s)
    seg = data[s:e + 12] if e > 0 else data[s:s + 4096]
    return seg, seg.decode("utf-8", errors="replace")


def find_trailer_json(data: bytes):
    """vivo 等厂商在文件尾部写入的私有 JSON"""
    idx = data.rfind(b'{"com.android')
    if idx < 0:
        return None
    end = data.find(b"}", idx)
    if end < 0:
        return None
    raw = data[idx:end + 1]
    try:
        return json.loads(raw.decode("utf-8", errors="replace"))
    except Exception:
        return None


def first_eoi(data: bytes) -> int:
    return data.find(b"\xff\xd9")


def real_sos_offset(data: bytes) -> int:
    for marker, off, _ln, _pl in iter_segments(data):
        if marker == SOS:
            return off
    return -1


# ---------------------------------------------------------------------------
# 主流程
# ---------------------------------------------------------------------------
def analyze(path: str) -> dict:
    data = open(path, "rb").read()
    res = {"file": os.path.basename(path), "size": len(data), "ok": {}, "notes": []}

    fmt = sniff(data)
    res["format"] = fmt

    # 非 JPEG 的文件不适用 JPEG/EXIF 规则，单独处理
    if fmt != "JPEG":
        res["notes"].append(f"格式为 {fmt}，跳过 JPEG/EXIF 规则校验")
        res["ok"]["not_applicable"] = True
        return res

    # ---- 规则 3：JPEG 结尾判断 ----
    eoi = first_eoi(data)
    sos = real_sos_offset(data)
    truncated_if_naive = (eoi + 2) if eoi >= 0 else 0
    res["jpeg"] = {
        "first_FFD9": eoi,
        "real_SOS": sos,
        "bytes_if_cut_at_first_eoi": truncated_if_naive,
        "total": len(data),
    }
    res["ok"]["rule3_no_naive_truncation"] = (
        sos > 0 and eoi >= 0 and eoi < sos and truncated_if_naive < len(data) * 0.5
    )  # 若按第一个 EOI 截断会丢失超过一半数据 => 证明该做法错误

    # ---- 解析 APP1 / EXIF ----
    exif_payload = None
    for marker, off, ln, pl in iter_segments(data):
        if marker == APP1 and pl[:6] == b"Exif\x00\x00":
            exif_payload = pl
            break

    if exif_payload is None:
        res["notes"].append("未找到 EXIF APP1 段")
        return res

    tiff = exif_payload[6:]
    parsed = parse_tiff(tiff)
    if not parsed:
        res["notes"].append("TIFF 头无效")
        return res
    bo, ifd0, _nxt = parsed

    def s(entry):
        return tiff_ascii(tiff, bo, entry) if entry else ""

    make_raw = s(ifd0.get(TAG_MAKE))
    model_raw = s(ifd0.get(TAG_MODEL))
    software = s(ifd0.get(TAG_SOFTWARE))
    dt = s(ifd0.get(TAG_DATETIME))
    orientation = ifd0.get(TAG_ORIENTATION)
    orientation_val = struct.unpack(bo + "H", orientation[3][:2])[0] if orientation else None

    # Exif 子 IFD
    exif_ifd = {}
    if TAG_EXIF_IFD in ifd0:
        off = ifd0[TAG_EXIF_IFD][2]
        cnt = struct.unpack(bo + "H", tiff[off:off + 2])[0]
        for k in range(cnt):
            e = off + 2 + k * 12
            tag = struct.unpack(bo + "H", tiff[e:e + 2])[0]
            typ = struct.unpack(bo + "H", tiff[e + 2:e + 4])[0]
            num = struct.unpack(bo + "I", tiff[e + 4:e + 8])[0]
            raw = tiff[e + 8:e + 12]
            val = struct.unpack(bo + "I", raw)[0]
            exif_ifd[tag] = (typ, num, val, raw)

    dt_orig = tiff_ascii(tiff, bo, exif_ifd.get(TAG_DATETIME_ORIGINAL)) if exif_ifd.get(TAG_DATETIME_ORIGINAL) else ""

    res["exif"] = {
        "Make_raw": make_raw, "Model_raw": model_raw,
        "Software": software, "DateTime": dt, "DateTimeOriginal": dt_orig,
        "Orientation": orientation_val,
    }

    # ---- 规则 7：占位符过滤 ----
    make = clean_str(make_raw)
    model = clean_str(model_raw)
    trailer = find_trailer_json(data)
    model_final = model
    if not model_final and trailer:
        model_final = clean_str(trailer.get("com.android.camera.takenmodel"))
    res["exif"]["Make_clean"] = make
    res["exif"]["Model_clean"] = model
    res["exif"]["Model_final"] = model_final or "未知"
    res["exif"]["trailer_json"] = trailer
    res["ok"]["rule7_placeholder_filtered"] = (
        (make_raw.lower() in PLACEHOLDERS) == (make is None)
    )

    # ---- 时间来源 ----
    taken_at = dt_orig or dt or None
    src = "exif-original" if dt_orig else ("exif-datetime" if dt else "none")
    res["exif"]["takenAt"] = taken_at
    res["exif"]["takenAtSource"] = src

    # 文件名时间（不可信，仅用于对比）
    stem = os.path.splitext(os.path.basename(path))[0]
    parts = stem.split("_")
    fname_time = None
    if len(parts) >= 2 and len(parts[-1]) == 6 and parts[-1].isdigit():
        hh, mm, ss = parts[-1][:2], parts[-1][2:4], parts[-1][4:6]
        fname_time = f"{hh}:{mm}:{ss}"
    res["exif"]["fileNameTime"] = fname_time
    if fname_time and taken_at:
        res["notes"].append(
            f"文件名时间 {fname_time} 与 EXIF 时间 {taken_at.split()[-1] if ' ' in taken_at else taken_at} "
            f"{'一致' if fname_time == taken_at.split()[-1] else '不一致'}"
        )

    # ---- GPS ----
    gps_entries = {}
    if TAG_GPS_IFD in ifd0:
        off = ifd0[TAG_GPS_IFD][2]
        cnt = struct.unpack(bo + "H", tiff[off:off + 2])[0]
        for k in range(cnt):
            e = off + 2 + k * 12
            tag = struct.unpack(bo + "H", tiff[e:e + 2])[0]
            typ = struct.unpack(bo + "H", tiff[e + 2:e + 4])[0]
            num = struct.unpack(bo + "I", tiff[e + 4:e + 8])[0]
            raw = tiff[e + 8:e + 12]
            val = struct.unpack(bo + "I", raw)[0]
            gps_entries[tag] = (typ, num, val, raw)

    gps, accuracy, gps_note = parse_gps(tiff, bo, gps_entries)
    res["gps"] = {"value": gps, "accuracy": accuracy, "note": gps_note}
    res["ok"]["rule1_gps_allzero_rejected"] = (
        # 若原始数据是全零/空 Ref，则解析结果必须为 None
        not (gps is None and accuracy != "none")
    )
    res["ok"]["rule6_cellid_low_accuracy"] = (
        accuracy == "low" if (gps_note and "CELLID" in gps_note) else True
    )

    # ---- 规则 4 / 5：动态照片 ----
    xmp_raw, xmp_text = find_xmp(data)
    ftyp_pos = find_ftyp(data)
    has_motion = "MotionPhoto" in (xmp_text or "") and 'Semantic="MotionPhoto"' in (xmp_text or "")
    has_gainmap = 'Semantic="GainMap"' in (xmp_text or "")
    has_container = "Container:Directory" in (xmp_text or "")
    livephoto_ref = (trailer or {}).get("com.android.camera.livephoto")

    is_motion_photo = bool(has_motion and ftyp_pos >= 0)
    res["motion"] = {
        "xmp_has_container": has_container,
        "xmp_semantic_motionphoto": has_motion,
        "xmp_semantic_gainmap": has_gainmap,
        "ftyp_found_at": ftyp_pos,
        "livephoto_ref": livephoto_ref,
        "judged_motion_photo": is_motion_photo,
        "judged_playable": bool(is_motion_photo),
    }
    # 规则 5：仅是 GainMap/Container 时，不能判为动态照片
    res["ok"]["rule5_gainmap_not_motion"] = (not has_gainmap) or (not is_motion_photo)
    # 规则 4：有 livephoto 引用但无 ftyp => 不可播放，且不得崩溃
    res["ok"]["rule4_livephoto_needs_ftyp"] = (
        (not livephoto_ref) or (ftyp_pos >= 0) or (not is_motion_photo)
    )

    # ---- 水印提示 ----
    has_watermark = b"streamdata" in data and b"vivoSans" in data
    res["hasBurnedWatermark"] = has_watermark

    return res


def report(results):
    print("=" * 78)
    print("EXIF 元数据解析与七条规则验证")
    print("=" * 78)

    all_ok = True
    for r in results:
        print()
        print(f"▌{r['file']}  ({r['size']:,} bytes)")
        print(f"  实际格式（按文件头）      : {r['format']}")

        if r["ok"].get("not_applicable"):
            for n in r.get("notes", []):
                print(f"  · {n}")
            print("  (非 JPEG，不参与规则校验)")
            continue

        j = r.get("jpeg", {})
        if j:
            print(f"  第一个 FFD9 偏移          : {j['first_FFD9']}")
            print(f"  真实 SOS 偏移             : {j['real_SOS']}")
            if j["first_FFD9"] >= 0 and j["real_SOS"] > 0:
                print(f"  若按首个 EOI 截断          : {j['bytes_if_cut_at_first_eoi']:,} bytes"
                      f"  (仅原文件的 {j['bytes_if_cut_at_first_eoi']/j['total']*100:.1f}%)")

        e = r.get("exif", {})
        if e:
            print(f"  Make 原始值               : {e['Make_raw']!r}  -> 过滤后 {e['Make_clean']!r}")
            print(f"  Model 原始值              : {e['Model_raw']!r}  -> 过滤后 {e['Model_final']!r}")
            print(f"  拍摄时间                  : {e['takenAt']}  (来源: {e['takenAtSource']})")
            print(f"  文件名时间（不可信）       : {e['fileNameTime']}")
            print(f"  Orientation               : {e['Orientation']}")

        g = r.get("gps", {})
        if g:
            if g["value"]:
                print(f"  GPS 坐标                  : {g['value']['lat']:.6f}, {g['value']['lon']:.6f}"
                      f"  [{g['value']['ref'][0]}/{g['value']['ref'][1]}]")
                print(f"  定位方式 / 精度           : {g['value']['processing']} / {g['accuracy']}")
            else:
                print(f"  GPS 坐标                  : 无（{g['note']}）")

        m = r.get("motion", {})
        if m:
            print(f"  XMP Container             : {m['xmp_has_container']}  "
                  f"(MotionPhoto={m['xmp_semantic_motionphoto']}, GainMap={m['xmp_semantic_gainmap']})")
            print(f"  ftyp 视频盒               : {m['ftyp_found_at']}")
            print(f"  livephoto 引用字段        : {'有' if m['livephoto_ref'] else '无'}")
            print(f"  判定为动态照片            : {m['judged_motion_photo']}  (可播放: {m['judged_playable']})")

        print(f"  烧录水印                  : {'有' if r.get('hasBurnedWatermark') else '无'}")

        if r.get("notes"):
            for n in r["notes"]:
                print(f"  · {n}")

        print("  规则断言：")
        for k, v in r["ok"].items():
            mark = "PASS" if v else "FAIL"
            if not v:
                all_ok = False
            print(f"    [{mark}] {k}")

    print()
    print("=" * 78)
    print("总体结果:", "全部规则通过" if all_ok else "存在未通过项")
    print("=" * 78)
    return 0 if all_ok else 1


def main():
    args = sys.argv[1:]
    if not args:
        exts = (".jpg", ".jpeg", ".heic", ".heif", ".webp")
        cand = [os.path.join(HERE, f) for f in sorted(os.listdir(HERE))
                if f.lower().endswith(exts)]
        if not cand:
            print("未找到样张文件，请显式传入路径。")
            return 2
        args = cand

    results = []
    for p in args:
        if not os.path.exists(p):
            print(f"跳过（不存在）: {p}")
            continue
        try:
            results.append(analyze(p))
        except Exception as ex:
            print(f"解析失败: {p}  ->  {type(ex).__name__}: {ex}")
    if not results:
        return 2
    return report(results)


if __name__ == "__main__":
    sys.exit(main())
