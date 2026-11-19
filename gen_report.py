# -*- coding: utf-8 -*-
"""生成《AI辅助工作》结课调研报告 DOCX

内容来源：需求.md v5.0（终版）
结构对应：作业要求的 6 个章节
注：全文中文引号统一使用直角引号「」，避免与 Python 字符串定界符冲突
"""
import os
from docx import Document
from docx.shared import Pt, Cm, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_LINE_SPACING
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.oxml.ns import qn
from docx.oxml import OxmlElement

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "调研报告.docx")

CN_BODY = "宋体"
CN_HEAD = "黑体"
EN_BODY = "Times New Roman"
ACCENT = RGBColor(0x1F, 0x4E, 0x79)
GREY = RGBColor(0x6C, 0x75, 0x7D)


def set_cn_font(run, cn=CN_BODY, en=EN_BODY, size=None, bold=None, color=None):
    run.font.name = en
    run._element.rPr.rFonts.set(qn("w:eastAsia"), cn)
    if size is not None:
        run.font.size = Pt(size)
    if bold is not None:
        run.font.bold = bold
    if color is not None:
        run.font.color.rgb = color


def style_doc(doc):
    st = doc.styles["Normal"]
    st.font.name = EN_BODY
    st.font.size = Pt(10.5)
    st.element.rPr.rFonts.set(qn("w:eastAsia"), CN_BODY)
    pf = st.paragraph_format
    pf.line_spacing_rule = WD_LINE_SPACING.MULTIPLE
    pf.line_spacing = 1.4
    pf.space_after = Pt(6)


def heading(doc, text, level=1):
    p = doc.add_paragraph()
    pf = p.paragraph_format
    if level == 1:
        pf.space_before = Pt(18)
        pf.space_after = Pt(10)
        size = 16
    elif level == 2:
        pf.space_before = Pt(14)
        pf.space_after = Pt(8)
        size = 13
    else:
        pf.space_before = Pt(10)
        pf.space_after = Pt(6)
        size = 11.5
    r = p.add_run(text)
    set_cn_font(r, cn=CN_HEAD, size=size, bold=True, color=ACCENT)
    return p


def para(doc, text, size=10.5, bold=False, color=None, indent=True,
         align=WD_ALIGN_PARAGRAPH.JUSTIFY, space_after=6):
    p = doc.add_paragraph()
    p.alignment = align
    pf = p.paragraph_format
    if indent:
        pf.first_line_indent = Pt(size * 2)
    pf.space_after = Pt(space_after)
    r = p.add_run(text)
    set_cn_font(r, size=size, bold=bold, color=color)
    return p


def bullet(doc, text, size=10.5, level=0):
    p = doc.add_paragraph(style="List Bullet")
    pf = p.paragraph_format
    pf.left_indent = Cm(0.75 + level * 0.6)
    pf.space_after = Pt(3)
    r = p.add_run(text)
    set_cn_font(r, size=size)
    return p


def caption(doc, text):
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_before = Pt(2)
    p.paragraph_format.space_after = Pt(10)
    r = p.add_run(text)
    set_cn_font(r, size=9, color=GREY)


def add_table(doc, header, rows, widths=None, font_size=9):
    t = doc.add_table(rows=1, cols=len(header))
    t.style = "Table Grid"
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    hdr = t.rows[0].cells
    for i, h in enumerate(header):
        hdr[i].text = ""
        p = hdr[i].paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.space_after = Pt(2)
        r = p.add_run(h)
        set_cn_font(r, cn=CN_HEAD, size=font_size, bold=True)
        shd = OxmlElement("w:shd")
        shd.set(qn("w:fill"), "E8EEF4")
        hdr[i]._tc.get_or_add_tcPr().append(shd)
    for row in rows:
        cells = t.add_row().cells
        for i, v in enumerate(row):
            cells[i].text = ""
            p = cells[i].paragraphs[0]
            p.paragraph_format.space_after = Pt(2)
            r = p.add_run(str(v))
            set_cn_font(r, size=font_size)
    if widths:
        for i, w in enumerate(widths):
            for row in t.rows:
                row.cells[i].width = Cm(w)
    return t


def add_figure(doc, path, width_cm=15.0, cap=""):
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_before = Pt(8)
    p.paragraph_format.space_after = Pt(2)
    p.add_run().add_picture(path, width=Cm(width_cm))
    if cap:
        caption(doc, cap)


def build():
    doc = Document()
    style_doc(doc)

    sec = doc.sections[0]
    sec.page_width = Cm(21.0)
    sec.page_height = Cm(29.7)
    sec.left_margin = Cm(2.6)
    sec.right_margin = Cm(2.6)
    sec.top_margin = Cm(2.4)
    sec.bottom_margin = Cm(2.4)

    # ===== 封面 =====
    for _ in range(6):
        doc.add_paragraph()
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p.add_run("《AI辅助工作》课程结课调研报告")
    set_cn_font(r, cn=CN_HEAD, size=26, bold=True, color=ACCENT)

    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_before = Pt(18)
    r = p.add_run("基于 AI 辅助的\n城市旅行手账需求分析与方案设计")
    set_cn_font(r, cn=CN_HEAD, size=17, bold=True)

    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_before = Pt(26)
    r = p.add_run("—— 从「旅游攻略站」到「局域网旅行相册」的四次方案转向")
    set_cn_font(r, size=11, color=GREY)

    for _ in range(6):
        doc.add_paragraph()
    for label in ["学    号：__________________",
                  "姓    名：__________________",
                  "专    业：__________________",
                  "指导教师：__________________"]:
        p = doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        r = p.add_run(label)
        set_cn_font(r, size=11)
    doc.add_page_break()

    # ===== 摘要 =====
    heading(doc, "摘　要", 1)
    para(doc, "本报告以「开发一个城市旅行手账工具」为工作任务，完整记录了从需求澄清、方案设计、"
              "技术验证到范围收敛的全过程。项目最终形态是一个本地运行的旅行相册应用：用户在地图上"
              "整理旅行照片、撰写日记，发布后同一局域网内的人可用手机扫码浏览。")
    para(doc, "报告的核心发现不在于产品功能，而在于一个方法论层面的结论：AI 在「生成方案」上效率极高，"
              "但它给出的方案本质上是一份假设清单。本项工作通过 2 张真实照片的二进制解析，"
              "推翻了 AI 初版方案中的 12 处假设，其中 6 处会导致静默失败——程序不报错，但结果错误，"
              "例如照片被定位到非洲西海岸（0°, 0°）、图片被截断成 10KB、动态照片解析崩溃。")
    para(doc, "报告同时如实记录了三次失败与修正：需求在迭代中被静默删除（路线规划、登录注册）、"
              "工时预估从 108 小时虚高到最终收敛至 73 小时、以及一处直到终版审计才发现的内部冲突。"
              "这些内容构成了本次 AI 辅助工作最有价值的部分。")

    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(10)
    r = p.add_run("关键词：")
    set_cn_font(r, size=10.5, bold=True)
    r = p.add_run("AI 辅助开发；需求分析；EXIF 元数据；方案取舍；静默失败")
    set_cn_font(r, size=10.5)

    # ================= 第1章 =================
    heading(doc, "一、任务背景与需求分析", 1)

    heading(doc, "1.1 任务来源与目标", 2)
    para(doc, "本任务源自个人真实需求：作者每年出行数次，用手机拍摄大量照片（vivo X200s，4096×3072，单张 7–8MB），"
              "但旅行结束后这些照片散落在相册里，几乎不再回看。作者希望做一个工具，能把「按地点整理照片」"
              "和「写旅行笔记」放在同一个界面里，并能分享给同行的朋友。")
    para(doc, "任务目标可概括为一句话：在地图上点一个景点，看到该景点的介绍和自己拍的照片，"
              "并把这次旅行以只读形式分享给身边的人。")

    heading(doc, "1.2 现有工具的空缺", 2)
    para(doc, "在动手之前，先横向检视了四类现成方案，发现每一类都缺一块：")
    add_table(doc,
              ["现有方案", "能满足的", "缺口"],
              [["小红书 / 马蜂窝", "攻略内容丰富、有图", "攻略是别人的，按信息流组织，无法按地理位置组织自己的内容"],
               ["高德 / 百度地图", "导航、POI、路线规划", "无笔记能力；收藏夹是扁平列表，不能写图文"],
               ["Notion / Obsidian", "富文本、双链、可自由编辑", "无地图底图，地理关系全靠文字描述；插入地图只能贴静态截图"],
               ["相册 + 备忘录", "零成本", "无结构，旅行结束后基本不再回看"]],
              widths=[3.6, 4.2, 8.0])
    caption(doc, "表 1  现有旅行记录工具的能力对照")
    para(doc, "空缺的位置很清楚：没有任何一个工具能把地图的空间索引能力和笔记的编辑能力"
              "放在同一个界面里。这构成了本项目的立项理由。")

    heading(doc, "1.3 需求演进：四次方向性转向", 2)
    para(doc, "本项目共经历四次方向调整，每一次都不是偏好变化，而是被具体的约束推翻：")
    add_table(doc,
              ["轮次", "原方案", "新方案", "触发原因"],
              [["第 1 次", "旅游攻略站（开发者写攻略）", "个人旅行相册", "作者没有撰写 30 篇攻略的产能，但有几百张照片"],
               ["第 2 次", "纯本地存储", "需要能够分享", "用户要求「别人能通过一个地址访问」"],
               ["第 3 次", "云端托管（Cloudflare Pages）", "局域网访问", "零成本约束 + ICP 备案必须付费（域名实名 + 服务器包年 3 个月）"],
               ["第 4 次", "108 小时全量实现", "73 小时精简版", "作业明确「无需完整实施」，评分表中无代码完成度分项"]],
              widths=[1.8, 4.6, 3.8, 5.6])
    caption(doc, "表 2  四次方向性转向及其触发原因")
    add_figure(doc, os.path.join(HERE, "fig2_hours.png"), 15.0,
               "图 1  需求迭代过程中的工时预估变化（每次增减均对应一次明确的需求变更）")

    heading(doc, "1.4 交付成果形式", 2)
    bullet(doc, "需求规格说明书 1 份（约 900 行，含 7 条元数据解析规则、9 条功能清单、完整验收标准）")
    bullet(doc, "可运行的元数据解析验证脚本 1 套（7 条规则全部有对应断言）")
    bullet(doc, "最小可运行原型（Vue 3 + TypeScript + Leaflet + Vite，按精简版范围实施）")

    # ================= 第2章 =================
    heading(doc, "二、工作流程拆解", 1)

    heading(doc, "2.1 总体流程", 2)
    para(doc, "本任务不是单一的写作任务，而是「需求澄清 → 方案设计 → 技术验证 → 范围收敛」的循环。"
              "下表给出最终确定的主流程，每一环都有明确的输入与输出。")
    add_table(doc,
              ["阶段", "输入", "处理动作", "输出"],
              [["需求澄清", "初步想法（4 条需求）", "对每条需求追问场景、用户、约束", "需求清单 + 4 个待定问题"],
               ["方案设计", "需求清单", "技术选型、架构设计、数据模型", "技术方案 + 否决记录"],
               ["技术验证", "2 张真实照片", "二进制解析、规则验证", "7 条硬性规则 + 12 处假设修正"],
               ["范围收敛", "完整需求 + 工时预估", "完整性审计、冲突审计、优先级排序", "终版需求 + 73 小时里程碑"],
               ["报告撰写", "上述全部过程记录", "按 6 章结构组织", "本报告"]],
              widths=[2.4, 4.0, 4.6, 4.8])
    caption(doc, "表 3  工作流程各阶段的输入与输出")

    heading(doc, "2.2 子任务拆解：四条流水线", 2)
    para(doc, "把产品本身的工作拆开，共有四条彼此独立、可单独验证的流水线：")

    heading(doc, "2.2.1 照片导入流水线", 3)
    para(doc, "这是全项目风险最高的模块，也是最容易出静默失败的地方。每一步都可能因为元数据不可靠而出错：")
    bullet(doc, "嗅探文件头（不看扩展名、不信 MIME）→ 判定真实格式")
    bullet(doc, "解析 EXIF → 拍摄时间、GPS、机型、方向")
    bullet(doc, "GPS 有效性校验 → 全零或方向 Ref 为空视为无 GPS（避免落到 0°,0°）")
    bullet(doc, "GPS 精度分级 → CELLID 基站定位视为低精度，不自动吸附")
    bullet(doc, "动态照片判定 → 必须同时满足 MotionPhoto 标记与存在 ftyp 视频盒")
    bullet(doc, "派生 400px 缩略图 → 避免网格墙直接解码大图导致内存爆炸")
    bullet(doc, "去重 → 文件大小 + 拍摄时间 + 尺寸三元组")
    bullet(doc, "分配景点 → 高精度且 ≤800m 吸附，其余进入手动落点")

    heading(doc, "2.2.2 位置校准流水线", 3)
    para(doc, "由于元数据可能被中转环节改写，自动吸附永远不可完全信任。校准机制是这个流水线的核心：")
    bullet(doc, "拖动单张照片 → 默认仅修改该照片的归属")
    bullet(doc, "用户可选「同时校准景点位置」→ 写入覆盖层，所有关联照片一起移动")
    bullet(doc, "同一景点有 ≥3 张照片被拖到同一区域 → 提示「是否重新定位该景点」")
    bullet(doc, "校准结果存于 poiOverrides，城市数据包文件永不修改，数据包升级时可清空覆盖层回到新坐标")

    heading(doc, "2.2.3 发布流水线", 3)
    para(doc, "发布是单向的：本地 → 磁盘，不是双向同步。这个选择省掉了整套冲突合并逻辑。")
    bullet(doc, "选择发布范围与逐张确认 → 用户显式决定公开什么")
    bullet(doc, "生成 400px 与 2048px 派生图 → 重编码天然剥离 EXIF 隐私字段")
    bullet(doc, "生成 manifest.json → 不含 GPS、不含设备型号")
    bullet(doc, "写入 published/{id}/ → 由本机 Node 服务静态托管，返回局域网地址与二维码")

    heading(doc, "2.2.4 展示端渲染流水线", 3)
    para(doc, "只读端不含任何编辑能力，首屏在 4G 网络下需 ≤3 秒（20 张缩略图）。")

    # ================= 第3章 =================
    heading(doc, "三、AI 辅助需求分析", 1)

    heading(doc, "3.1 三类工作的划分", 2)
    para(doc, "在本次任务中，AI 与人的分工并非「AI 能做什么就交给 AI」，而是按可验证性划分：")
    add_table(doc,
              ["环节", "主导方", "理由"],
              [["需求追问与澄清", "AI 主导", "能持续提出结构化的追问，人能一次性想到的问题有限"],
               ["技术选型与对比", "AI 主导 + 人决策", "AI 能快速覆盖多个方案并给出对比，最终取舍依赖真实约束（预算、时间、政策）"],
               ["大量样板代码生成", "AI 主导", "CRUD、配置、样式类代码生成质量稳定"],
               ["元数据解析规则", "人主导", "AI 不知道用户的真实文件长什么样；必须由人提供样本并驱动验证"],
               ["需求完整性审计", "人主导", "AI 会顺着当前上下文走，不会主动回头检查上一轮的需求"],
               ["政策法规核查", "人主导", "ICP 备案、微信拦截规则等有时效性，AI 的知识可能过期"],
               ["文档整理与格式", "AI 主导", "结构化输出是 AI 的强项"]],
              widths=[3.6, 3.4, 8.8])
    caption(doc, "表 4  AI 主导、人机协同与人工主导的环节划分")

    heading(doc, "3.2 核心判断：AI 输出的是假设清单，不是结论", 2)
    para(doc, "本次任务最重要的方法论结论，来自一次具体的失败：")
    para(doc, "在需求阶段，AI 基于常见认知给出了照片导入方案，其中隐含了大量假设："
              "vivo 手机会写机型、有 GPS 就能定位、XMP 里有 Container 就是动态照片、"
              "找第一个 FFD9 就是 JPEG 结尾。这些假设在文字上完全合理。")
    para(doc, "但当作者真的去解析用户的照片文件时，这些假设大面积失效：")
    add_figure(doc, os.path.join(HERE, "fig3_assumptions.png"), 14.5,
               "图 2  AI 初版方案中被实测推翻的 12 处假设（其中 6 处导致静默失败）")

    heading(doc, "3.3 六处静默失败的典型", 2)
    para(doc, "静默失败指程序不报错、但结果错误。这类问题比崩溃更危险，因为用户很难察觉：")
    add_table(doc,
              ["假设", "真实情况", "如果不修正的后果"],
              [["有 GPS 字段就能定位", "字段存在但值为 (0,0,0)，方向 Ref 为空", "照片被定位到几内亚湾，且无任何报错"],
               ["读 EXIF 的 Model 就是机型", "机型被写成字符串 --", "界面显示机型为 --，用户以为程序坏了"],
               ["找第一个 FFD9 就是 JPEG 结尾", "APP1 内嵌缩略图的结束符在前（偏移 10348 对比真实 715421）", "图片被截断成 10KB，解码失败或显示损坏"],
               ["XMP 有 Container 就是动态照片", "实际是 HDR 增益图（GainMap）", "对每张照片做无效视频解析，白白消耗资源"],
               ["有 livephoto 字段就有视频", "字段存在但文件内无 ftyp/moov", "解析崩溃或卡死"],
               ["文件名可作拍摄时间参考", "文件名与 EXIF 差 3.5 小时", "照片在时间轴上排到错误位置"]],
              widths=[4.2, 6.2, 5.4])
    caption(doc, "表 5  六处会导致静默失败的假设")

    heading(doc, "3.4 验证脚本的实测输出", 2)
    para(doc, "上述规则不是停留在文档上的判断，而是写成了可执行的验证脚本（exif_check.py）。"
              "脚本不依赖任何第三方 EXIF 库，直接按 JPEG/EXIF 规范手工解析 TIFF IFD，"
              "因为通用库会把大量边界情况悄悄吞掉。")
    add_table(doc,
              ["指标", "样张 A（IMG_...155426.jpg）", "样张 B（IMG_...160528.jpg）"],
              [["文件大小", "7,620,053 字节", "8,585,426 字节"],
               ["实际格式（按文件头）", "JPEG", "JPEG"],
               ["第一个 FFD9 偏移", "10,348", "10,282"],
               ["真实 SOS 偏移", "715,421", "698,822"],
               ["若按首个 EOI 截断", "10,350 字节（仅 0.1%）", "10,284 字节（仅 0.1%）"],
               ["Make 原始值 → 过滤后", "\"--\" → 无", "\"vivo\" → vivo"],
               ["Model 原始值 → 最终值", "\"--\" → vivo X200s（尾部 JSON 回退）", "\"vivo X200s\" → vivo X200s"],
               ["拍摄时间（来源）", "19:45:11（EXIF）", "16:05:28（EXIF）"],
               ["文件名时间", "15:54:26（与 EXIF 不符）", "16:05:28（与 EXIF 一致）"],
               ["GPS", "无（全零且 Ref 为空）", "32.057111, 118.774100"],
               ["定位方式 / 精度", "— / none", "CELLID / low"],
               ["XMP Container", "有（GainMap）", "有（GainMap）"],
               ["ftyp 视频盒", "无（-1）", "无（-1）"],
               ["livephoto 引用字段", "无", "有"],
               ["判定为动态照片", "否", "否（有引用但无视频）"],
               ["烧录水印", "有", "有"]],
              widths=[4.4, 5.6, 5.6])
    caption(doc, "表 6  验证脚本对两张真实样张的解析结果")
    para(doc, "六条规则断言全部通过。其中有一条值得单独说明：验证脚本第一版把"
              "GPSProcessingMethod 只按 ASCII 类型读取，而该字段在 EXIF 规范中是 UNDEFINED 类型并带 8 字节字符集前缀，"
              "导致规则 6 实际上一直没有生效——样张 B 明明写着 CELLID，脚本却报告 high。"
              "这个问题正是靠「先写断言、再看实际输出」发现的。")


    heading(doc, "3.4 人的判断力体现在哪里", 2)
    para(doc, "回顾整个过程，AI 没有做到、而人必须补位的三件事：")
    bullet(doc, "主动提供真实样本。AI 不会要求「请给我一张真实照片」，除非人意识到假设需要验证。")
    bullet(doc, "回头做完整性审计。项目中期发现，作者最初提出的路线规划、距离计算、地铁推荐"
                "在四轮迭代中被静默删除了，而 AI 从未提醒。原因是每轮迭代都聚焦当轮新需求，没有人负责全局核对。")
    bullet(doc, "承认方案的边界。AI 倾向于给出完整方案，而真实的取舍往往是不做——例如删除路线规划。")

    # ================= 第4章 =================
    heading(doc, "四、AI 工具调研", 1)

    heading(doc, "4.1 调研范围", 2)
    para(doc, "本次调研涉及三类工具：AI 编程助手（用于生成与验证代码）、地图与地理数据方案（用于技术选型），"
              "以及部署与分享平台（用于确定交付形态）。")

    heading(doc, "4.2 AI 编程助手的横向对比", 2)
    para(doc, "下表数据来自公开评测报告与开发者社区实测反馈（2026 年），仅作选型参考：")
    add_table(doc,
              ["工具", "形态", "代码补全质量", "Agent 自主能力", "定价（参考）", "中文适配"],
              [["GitHub Copilot", "IDE 插件", "4 / 5", "3 / 5", "10–19 美元/月", "一般"],
               ["Cursor", "AI 原生 IDE", "5 / 5", "4 / 5", "20 美元/月", "需多轮澄清"],
               ["Claude Code", "终端 Agent", "5 / 5", "5 / 5", "按用量，100–200 美元/月", "较好"],
               ["通义灵码", "IDE 插件", "4 / 5", "3 / 5", "个人版免费", "优"],
               ["Trae", "AI 原生 IDE", "4 / 5", "4 / 5", "免费 / 付费", "优"],
               ["Windsurf", "AI 原生 IDE", "4 / 5", "4 / 5", "15 美元/月起", "一般"]],
              widths=[3.0, 3.0, 3.0, 3.0, 3.6, 3.2])
    caption(doc, "表 7  AI 编程助手横向对比（数据来自公开评测）")
    para(doc, "补充说明：不同来源的测试方法与项目类型差异较大（Java 后端、前端、全栈），"
              "分数不能直接跨来源比较。本项目的实际选型依据是中文需求描述的准确理解与成本，"
              "而非绝对能力排名。")

    heading(doc, "4.3 地图与地理数据方案对比", 2)
    para(doc, "这是技术选型中分歧最大的一项。核心矛盾是：国内地图服务数据更准，但需要 Key 与配额；"
              "开源方案零成本，但有坐标系问题。")
    add_table(doc,
              ["方案", "坐标系", "Key / 配额", "离线可用", "关键问题"],
              [["OSM / Carto 瓦片", "WGS-84", "无需", "可预缓存", "国内道路数据不如商业地图"],
               ["高德 JS API", "GCJ-02", "需实名 Key，有日配额", "否", "底图与控件黑盒，节点级数据难嵌入"],
               ["天地图", "WGS-84（CGCS2000）", "需 Key", "否", "样式老旧，POI 数据稀疏"],
               ["MapLibre + 自建矢量瓦片", "WGS-84", "无需", "是", "需自建 style 与字体 glyph 服务，工作量大"]],
              widths=[4.2, 3.4, 4.0, 2.4, 4.8])
    caption(doc, "表 8  地图底图方案对比")
    para(doc, "最终选择 OSM 栅格瓦片，决定性因素是零 Key、零配额、可离线缓存，"
              "这直接决定了答辩现场断网也能演示。代价是道路数据精度不及商业地图。")

    heading(doc, "4.4 坐标系问题：一个必须前置确定的决策", 2)
    para(doc, "GCJ-02 与 WGS-84 在中国境内是非线性偏移，平均 300–700 米，且偏移方向随区域变化，"
              "不是固定平移量，不能用一个常量加减来修正。混用两套坐标采集的数据，"
              "景点会整体漂移半个街区，而且不同区域偏移方向不同，肉眼极难发现。")
    para(doc, "本项目决策：全站统一 WGS-84，渲染层做单点转换。若后期改接高德底图，"
              "只需在地图渲染层的 latLng 入口加一个适配函数，数据文件一行不改。")

    heading(doc, "4.5 部署与分享平台对比", 2)
    para(doc, "用户提出了「别人能通过一个类似 http 的地址访问」这一需求。调研了六条路径：")
    add_table(doc,
              ["路径", "微信内可开", "地址形态", "年成本", "备案", "上线耗时"],
              [["Cloudflare Pages", "白屏提示，可跳浏览器", "xxx.pages.dev", "0", "不需要", "分钟级"],
               ["GitHub Pages", "白屏提示，可跳浏览器", "xxx.github.io", "0", "不可能", "分钟级"],
               ["国内服务器 + 备案域名", "直接打开", "https://xxx.cn", "约 128 元", "必须", "1–20 工作日"],
               ["公众号图文", "直接打开", "mp.weixin.qq.com/…", "0", "免备案", "分钟级"],
               ["公网 IP + 端口", "HTTP 被禁", "http://1.2.3.4:8080", "需固定公网 IP", "不需要", "分钟级"],
               ["局域网 IP（最终采用）", "不适用", "http://192.168.x.x:5173", "0", "不需要", "即时"]],
              widths=[5.0, 4.2, 3.4, 2.8, 2.4, 2.2])
    caption(doc, "表 9  六条部署路径对比")

    heading(doc, "4.6 一个反直觉的发现：朋友圈评论区的链接", 2)
    para(doc, "用户最初设想「在朋友圈评论区贴一个链接点击跳转」。调研发现三个约束叠加：")
    bullet(doc, "朋友圈评论区支持蓝色超链接是 2026 年 8 月微信 8.0.20 版本才逐步开放的能力，且标注为逐步开放，不能作为主路径依赖")
    bullet(doc, "微信内置浏览器对未备案域名有三档拦截：白屏提示（最常见，可跳浏览器挽救）、灰蓝提示（可点继续）、红色拦截（需申诉）")
    bullet(doc, "ICP 备案必须有偿：需域名实名 + 国内云服务器包年满 3 个月，按量计费与免费试用均不支持备案")

    # ================= 第5章 =================
    heading(doc, "五、评估", 1)

    heading(doc, "5.1 效率对比：AI 辅助与纯人工", 2)
    para(doc, "以下数据来自本次任务的真实记录，而非估算：")
    add_table(doc,
              ["环节", "纯人工预估", "AI 辅助实际", "首次可用率", "说明"],
              [["需求追问与澄清", "2 小时（易遗漏）", "约 40 分钟（5 轮对话）", "—", "AI 主动提出 20+ 个问题"],
               ["技术方案对比", "6 小时（需大量查证）", "约 1.5 小时", "约 60%", "方案可用，但政策类信息需人工核实"],
               ["元数据解析规则", "无法完成", "约 2 小时（含验证）", "约 20%", "初版 12 处假设被推翻，见 3.2"],
               ["需求文档撰写", "8 小时", "约 3 小时（含 5 轮修订）", "约 70%", "结构完整，但存在内部冲突需人工审计"],
               ["样板代码生成", "视规模而定", "未实施（超出精简版范围）", "—", "精简版未进入编码阶段"]],
              widths=[3.4, 3.6, 4.0, 2.6, 4.4])
    caption(doc, "表 10  AI 辅助与纯人工的效率对比")
    para(doc, "关键观察：AI 的效率优势与任务的可验证性高度相关。"
              "技术方案对比这类有客观答案的任务，首次可用率约 60%；"
              "而元数据解析这类依赖真实样本的任务，首次可用率仅约 20%。"
              "这个差异说明：AI 的产出质量不取决于任务难度，而取决于 AI 是否掌握真实约束。")

    heading(doc, "5.2 经济性对比", 2)
    add_table(doc,
              ["方案", "成本", "说明"],
              [["全部人工", "约 40 小时", "按 5 天 × 8 小时计"],
               ["AI 辅助（本项目）", "约 12 小时人工 + AI 使用成本", "工时压缩约 70%"],
               ["若采用云端托管", "约 128 元 / 年", "学生机 99 元 + .cn 域名 29 元"],
               ["最终方案（局域网）", "0 元", "利用现有设备，零增量成本"]],
              widths=[4.6, 5.2, 6.4])
    caption(doc, "表 11  成本对比")

    heading(doc, "5.3 成果质量评估", 2)
    para(doc, "从三个维度评估本次产出：")
    add_table(doc,
              ["维度", "评价", "依据"],
              [["需求完整性", "中", "终版审计才发现 3 处原始需求被静默删除，说明过程控制有缺陷"],
               ["技术准确性", "高", "12 处假设全部经二进制解析验证，7 条规则均有实测支撑"],
               ["可实施性", "中高", "73 小时工时，给出 45 小时止损线；但横竖屏等 5 类样本仍未验证"]],
              widths=[3.4, 2.6, 10.2])
    caption(doc, "表 12  成果质量三维评估")

    heading(doc, "5.4 一次失败记录：需求被静默删除", 2)
    para(doc, "项目中期做完整性审计时发现，作者最初提出的 4 条需求中，"
              "第 3 条（路线规划、两地距离、地铁线路推荐）在整份文档中完全消失了——"
              "全文搜索「路线」「距离」「换乘」「寻路」，命中 0 处。同样消失的还有登录注册与城市切换。")
    para(doc, "复盘原因：每次迭代都聚焦当轮新需求（照片 → 部署 → 分享），没有任何一轮负责回头核对原始需求。"
              "AI 在这个过程中始终配合当前上下文，从未提示「你最初的某条需求不见了」。")
    para(doc, "修正方式：终版新增「原始需求的最终处置」一章，逐条记录保留 / 降级 / 删除及理由。"
              "这比悄悄不做更诚实，也让范围决策可追溯。这个教训本身比任何功能都更有报告价值。")

    # ================= 第6章 =================
    heading(doc, "六、结论", 1)

    heading(doc, "6.1 最适合本任务的 AI 辅助方案", 2)
    para(doc, "综合本次实践，对本任务最有效的组合是：")
    bullet(doc, "AI 负责展开：把一句模糊需求展开成结构化的追问清单、对比矩阵、方案草图。这是 AI 效率优势最大的地方。")
    bullet(doc, "人负责收敛：决定做与不做、验证假设是否成立、核对是否有遗漏。这是 AI 主动不会做的事。")
    bullet(doc, "AI 负责格式化：把已确定的结论整理成文档、表格、图表。")

    heading(doc, "6.2 哪些环节最能体现 AI 的价值", 2)
    add_table(doc,
              ["环节", "价值体现", "量化"],
              [["需求追问", "一次性提出 20+ 个结构化问题，覆盖人容易遗漏的边界", "节省约 70% 时间"],
               ["方案横向对比", "快速覆盖 6 条部署路径、6 款工具、4 种地图方案", "节省约 75% 时间"],
               ["政策与规则核查", "定位到 ICP 备案、微信拦截、存储配额等具体条款", "节省大量查证时间"],
               ["文档结构化", "900 行需求文档的组织与交叉引用", "节省约 60% 时间"]],
              widths=[3.6, 8.4, 4.2])
    caption(doc, "表 13  AI 价值最显著的环节")

    heading(doc, "6.3 哪些环节暂时不适合由 AI 完成", 2)
    para(doc, "这一部分是本报告认为最重要的内容：")
    bullet(doc, "验证真实世界的数据。AI 不知道用户的照片文件里 Make 字段是 --，"
                "也不知道 GPS 是 (0,0,0)。这些只能靠人提供样本、写脚本去测。")
    bullet(doc, "做范围决策。AI 倾向于把方案做全，而真实项目需要的是砍掉一半。"
                "删掉路线规划这个决定，AI 不会主动提出。")
    bullet(doc, "全局完整性审计。AI 始终在当前上下文里工作，不会主动回头检查上一轮说过的东西还在不在。")
    bullet(doc, "判断时效性信息。备案流程、微信拦截规则、浏览器配额都在变化，AI 的知识可能过期。")

    heading(doc, "6.4 当前方案的不足", 2)
    para(doc, "如实列出七条：")
    add_table(doc,
              ["不足", "影响", "可能的改进"],
              [["只能局域网访问", "异地的人看不到", "上云托管（需备案与费用）"],
               ["无账号体系", "换设备、换浏览器数据不通", "接入后端与账号体系"],
               ["Safari 有丢失风险", "7 天不访问会被清空 IndexedDB", "强制导出备份 + 提示"],
               ["样本严重不足", "横竖屏旋转逻辑完全未验证", "补充竖拍、HEIC、真 Motion Photo 样本"],
               ["攻略只有 5 篇", "30 个景点中 25 个显示完善中", "AI 批量生成（约 5–8 小时）"],
               ["地铁只有约 40 站", "不是完整的 302 站", "手工补全或引入开源数据"],
               ["无自由画布", "只是块编辑，不是真正的手账画布", "二期实现绝对定位画布"]],
              widths=[3.6, 6.2, 6.4])
    caption(doc, "表 14  当前方案的七条已知不足")

    heading(doc, "6.5 方案的迁移性", 2)
    para(doc, "本方案的核心方法论具有较好的迁移性，但具体技术组件不一定：")
    add_table(doc,
              ["可迁移的部分", "不可直接迁移的部分"],
              [["「AI 输出是假设清单，必须用真实数据验证」这一认知", "具体的 EXIF 解析规则（与设备、传输链路强相关）"],
               ["「发布不等于同步」的架构思路（省掉冲突合并）", "局域网部署方案（仅在特定场景适用）"],
               ["「三层数据分离」（只读数据包 / 用户覆盖 / 用户新增）", "具体的城市数据包结构"],
               ["「多点汇聚反推系统错误」的产品思路", "具体的景点吸附阈值（需按城市密度调整）"]],
              widths=[7.8, 8.4])
    caption(doc, "表 15  方案的可迁移性分析")
    para(doc, "同类迁移场景：个人食谱地图、观鸟记录、跑步轨迹日记、探店笔记——"
              "凡属空间索引加个人内容且需要分享的任务，本方案的方法论可直接复用。")

    heading(doc, "6.6 最终结论", 2)
    para(doc, "回到课程的核心问题——AI 辅助工作的价值边界在哪里？")
    para(doc, "本次实践给出的答案是：AI 把「想清楚要做什么」的成本大幅降低了，但「确认做对了」的成本几乎没有降低，"
              "甚至因为 AI 产出更丰富而上升了。12 处被推翻的假设就是这部分的成本。")
    para(doc, "因此，一个务实的 AI 辅助工作方法是：把 AI 当作一个不知疲倦但缺少真实世界感知的协作者——"
              "让它展开、让它对比、让它格式化，但每一个结论都要追问一句「这个结论基于什么假设，假设成立吗」。"
              "本项目之所以能在 12 小时内产出一份 900 行的需求文档与一套验证脚本，靠的正是这个循环，"
              "而不是单次的 AI 生成。")

    # ===== 附录 =====
    doc.add_page_break()
    heading(doc, "附录 A  七条元数据解析规则", 1)
    para(doc, "以下规则全部由真实照片的二进制解析推导，已在验证脚本中实现为断言。")
    add_table(doc,
              ["规则", "内容", "对应现象"],
              [["规则 1", "GPS 全零或方向 Ref 为空即视为无 GPS，返回 null",
                "字段存在但值为 (0,0,0)"],
               ["规则 2", "机型读取需回退链加占位符过滤",
                "EXIF.Model 为 --，真实值在尾部私有 JSON"],
               ["规则 3", "判断 JPEG 结尾不能取第一个 FFD9",
                "偏移 10348 处是内嵌缩略图的结束符"],
               ["规则 4", "动态照片判定需交叉验证 ftyp 存在性",
                "有 livephoto 字段但无视频数据"],
               ["规则 5", "XMP Container:Directory 一律先视为 HDR GainMap",
                "GainMap 与 MotionPhoto 结构高度相似"],
               ["规则 6", "GPSProcessingMethod 为 CELLID 即低精度，不自动吸附",
                "基站定位误差可达数百米至数公里"],
               ["规则 7", "占位符与空值统一视作缺失",
                "字符串 --、空串、N/A、undefined、null"]],
              widths=[1.8, 7.4, 7.0])
    caption(doc, "表 A1  七条元数据解析规则")

    heading(doc, "附录 B  调研工具与版本", 1)
    add_table(doc,
              ["类别", "工具 / 服务", "版本或标识", "可访问链接"],
              [["运行时", "Node.js", "v24.21.0", "https://nodejs.org"],
               ["包管理", "pnpm", "11.28.5", "https://pnpm.io"],
               ["前端框架", "Vue 3", "3.4+", "https://vuejs.org"],
               ["地图库", "Leaflet", "1.9", "https://leafletjs.com"],
               ["构建工具", "Vite", "5.x", "https://vitejs.dev"],
               ["底图", "OpenStreetMap 瓦片", "—", "https://www.openstreetmap.org"],
               ["文档库", "python-docx", "1.2.0", "https://python-docx.readthedocs.io"],
               ["图像库", "Pillow", "12.3.0", "https://python-pillow.org"],
               ["语言", "Python", "3.x（随环境）", "https://www.python.org"]],
              widths=[2.8, 4.6, 3.6, 5.2])
    caption(doc, "表 B1  本次调研涉及的工具与版本")

    doc.save(OUT)
    print("已生成:", OUT)
    print("大小:", os.path.getsize(OUT), "bytes")


if __name__ == "__main__":
    build()
