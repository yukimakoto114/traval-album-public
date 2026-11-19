# 城市旅行手账 · travel-note

本地编辑、局域网只读展示的旅行手账。照片与数据留在本机 IndexedDB，发布时落盘成静态目录，
同 WiFi 的手机扫码即可查看。

> 当前进度：**阶段 0–9 全部完成** —— 含详情页与批注（阶段 6）、备份与配额（阶段 8）、答辩准备（阶段 9）。

---

## 快速开始

```bash
cd travel-note
npm install          # 本机已用 npm（pnpm 全局 store 在本机无写权限）

npm run dev          # 开发：Vite，端口 5173，热更新
# 终端会打印局域网地址 + ASCII 二维码，手机扫码直接打开

npm run build && npm start   # 生产：构建后由 Node 服务托管，端口 8787（&& 在 Linux/macOS 可用）
```

> **跨平台说明（Windows cmd / PowerShell）**：`&&` 在 Windows 的 cmd 里不可用，
> 请分两步：先 `npm run build`，完成后**另开一个终端**再 `npm start`。
> `npm run dev` 是长驻进程，直接运行即可，不需要后台符 `&`。

两条命令都会在终端打印这样一块面板：

```
  ┌──────────────────────────────────────────────────────────────┐
  │  travel-note · 开发服务器已启动                               │
  ├──────────────────────────────────────────────────────────────┤
  │  手机扫码或直接访问：                                         │
  │  http://192.168.x.x:5173                                     │
  │  ▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄▄ ...（ASCII 二维码）                  │
  ├──────────────────────────────────────────────────────────────┤
  │  本机访问：http://localhost:5173                              │
  └──────────────────────────────────────────────────────────────┘
```

---

## 阶段 0 交付内容

| 子任务 | 落地位置 | 说明 |
|---|---|---|
| P0-1 初始化项目 | `package.json` `vite.config.ts` `tsconfig.json` `index.html` `src/` | Vite + Vue 3 + TypeScript 骨架 |
| P0-1 四张核心表 | `src/types/index.ts` | `Photo` / `Poi` / `Note` / `Trip`，外加 `PoiOverride` `Publish` `Annotation` |
| P0-2.1 监听全网卡 | `vite.config.ts` → `server.host: true` `port: 5173` | 手机才能同 WiFi 访问 |
| P0-2.2 局域网 IP 探测 | `server/lan.mjs` → `listLanAddresses()` | `os.networkInterfaces()` 取 IPv4，排除回环；虚拟网卡单独标记；优先默认路由所在网卡 |
| P0-2.3 终端二维码 | `server/lan.mjs` → `printLanBanner()` | `qrcode` 的 utf8 渲染器输出方块二维码；Vite 与 Node 服务共用；`tools/check-banner.mjs` 自检边框宽度 |
| P0-2.4 失败原因提示 | `server/lan.mjs` 面板底部 + `src/App.vue` 排查区 | 防火墙 / AP 隔离 / 不同网段三条排查路径 |
| P0-3.1 Node 服务 | `server/index.mjs` | 单进程：API + 发布产物托管 + dist 静态托管 |
| P0-3.2 两个路由 | `server/api.mjs` | `POST /api/publish`、`GET /p/:id/*`（防目录穿越） |
| P0-3.3 联通性测试 | `GET /api/ping` + 首页状态卡片 | 首页自动请求并显示「前后端已打通」 |

### 额外提供的接口

| 方法 | 路径 | 用途 |
|---|---|---|
| GET | `/api/ping` | 联通性探针，返回 `{ ok: true, node, serverTime, ... }` |
| GET | `/api/lan` | 返回本机所有 IPv4 与首选地址，首页据此渲染二维码 |
| POST | `/api/publish` | 建 `published/{id}/{${index},assets,data,photos}` 并写 `manifest.json` |
| GET | `/p/:id/*` | 发布产物静态托管（只读展示端入口） |

---

## 阶段 0 验证方式

| # | 验证项 | 做法 | 判定 |
|---|---|---|---|
| V1 | 手机扫码能打开页面 | 手机连同一 WiFi，扫终端二维码 | **必须通过**，否则后续全盘推翻 |
| V1a | 前后端通 | 首页状态卡片显示「前后端已打通」 | `GET /api/ping` → `{ok:true}` |
| V1b | 局域网地址正确 | 终端面板 `http://192.168.x.x:5173` 与 `/api/lan` 一致 | 首选地址不是虚拟网卡 |
| V1c | 发布路由可用 | `curl -X POST localhost:8787/api/publish -d '{"tripTitle":"南京"}' -H 'content-type: application/json'` | 返回 201 + `published/` 目录生成 |

命令行自检（不需要手机）：

```bash
npm run dev &                                   # 或 npm start
curl -s localhost:5173/api/ping                 # { ok: true, ... }
curl -s localhost:5173/api/lan                   # 局域网地址列表
```

---

## 扫码打不开？按顺序排查

| 现象 | 判断 | 处理 |
|---|---|---|
| 手机连接**超时** | 大概率路由器 **AP 隔离** | 改用手机热点：手机开热点 → 电脑连上 → 重新启动，扫新二维码 |
| 手机连接**被拒绝** | Windows 防火墙拦截 | 放行 Node.js，或手动放行 5173 / 8787 端口 |
| 完全无法访问 | 不在同一网段 | 对比终端打印的网卡地址与手机 IP 前三段是否一致 |
| 面板显示「未找到可用的内网网卡」 | 只连了虚拟网卡 | 确认 WiFi 已连接，关掉 VPN |

> 公共 WiFi（学校、酒店）常默认开启客户端隔离，同 WiFi 设备也无法互访。
> **备用方案**：提前录 3 分钟演示视频 + 截图 PDF。

---

## 阶段 1 交付内容：数据包与地图

| 子任务 | 落地位置 | 说明 |
|---|---|---|
| P1-1 坐标系转换 | `src/utils/coord.ts` | `wgs84ToGcj02` / `gcj02ToWgs84` / `outOfChina`；逆向用不动点迭代 |
| P1-1 交叉验证 | `tools/check-coord.mjs` | 与第三方 `gcoord` 逐点比对，偏差 **0.00 cm**；南京偏移量 **541.6 m**（经验区间 300–700 m） |
| P1-2 城市配置 | `cities/nanjing/city.json` | 中心点、缩放、bounds、城市下拉（南京 enabled，其余置灰） |
| P1-2 景点数据包 | `cities/nanjing/pois.geojson` | **30 个景点**，近似 WGS-84 坐标 |
| P1-2 地铁数据包 | `cities/nanjing/metro.geojson` | **15 条线路**走向折线（官方标志色）+ **40 个关键站**（10 个换乘站） |
| P1-2 攻略 | `cities/nanjing/guides/*.json` | 先写 2 篇（玄武湖、夫子庙），其余按 F-2.1 显示占位 |
| P1-2 数据校验 | `tools/check-data.mjs` | 结构 / 范围 / 关联 / 规模 / 重复点五项检查 |
| P1-3.1 高德底图 | `src/modules/tileConfig.ts` | 高德路网 + 卫星；OSM 保留但标记「本机不可达」 |
| P1-3.2 景点图层 | `src/components/MapView.vue` | `markercluster` 聚合，缩放 <12 时聚合；选中高亮 |
| P1-3.3 地铁图层 | `src/components/MapView.vue` | 按官方标志色画 15 条线；站点圆标（换乘站加大加橙） |
| P1-3.4 数据包加载器 | `src/modules/cityData.ts` | 配置驱动，加城市 = 加目录；GeoJSON 用 `?raw` 解析 |
| P1-3.5 视口持久化 | `MapView.vue` → `localStorage` | 刷新后回到上次中心与缩放 |
| P1-4 城市切换 | `src/App.vue` 顶栏 | 下拉只显示南京，其余置灰（结构已留出） |

### 坐标系口径（务必遵守）

```
存储层（IndexedDB / cities/*.json / manifest）  →  WGS-84（EXIF 原始值）
渲染层（Leaflet marker / polyline / 视口）      →  GCJ-02（高德瓦片）
```

只在 `MapView.vue` 的 `toLatLng()` 一处转换。数据文件里永远不出现 GCJ-02。

### 两个踩过的坑（已修复，勿回退）

1. **`leaflet.markercluster` 是 UMD 插件，直接引用裸全局 `L`**
   在 ESM 下必须先让 `window.L` 存在。而 ESM 的静态 `import` **会被提升并先求值**，
   所以「在同一文件里先赋值再 import 插件」是无效写法。
   正确做法是拆成两个模块：`leafletGlobal.ts`（挂 window.L）→ `leafletBoot.ts`（再 import 插件）。
   业务代码一律 `import L from '@/modules/leafletBoot'`，不要直接 import `leaflet`。
   `leafletBoot.ts` 末尾有运行时断言：插件没注册成功会立刻抛错，而不是让地图静默空白。

2. **`.geojson` 不能被 Vite 当 JSON 模块导入**
   Vite 只把 `.json` 按 JSON 解析，`.geojson` 会被当脚本解析而报 `PARSE_ERROR`。
   加载器改用 `import.meta.glob(..., { query: '?raw' })` 再 `JSON.parse`，
   既保留 `.geojson` 扩展名（符合需求 4.3 的目录约定），又能在构建期内联。

### 阶段 1 验证方式

```bash
node tools/check-coord.mjs   # V2：坐标转换正确性（与 gcoord 比对 + 南京偏移量区间）
node tools/check-data.mjs    # V3：数据包规模与关联完整性
npm run typecheck && npm run build
```

| # | 验证项 | 判定标准 | 实测 |
|---|---|---|---|
| V2 | 样张 B 坐标 `118.774100, 32.057111` 转换后落在南大鼓楼校区 | 偏移 300–700 m 且与参照实现一致 | ✅ 偏移 541.6 m，偏差 0.00 cm |
| V3 | 地图可见 30 景点 + 15 条线 | 数据包正确、能渲染 | ✅ 30 景点 / 15 线 / 40 站 |
| — | 浏览器内可视确认 | 瓦片加载、聚合、图层开关 | ⚠️ 需在本机浏览器目视确认（沙箱禁止自动截图） |

> **关于浏览器自动化**：本机沙箱不允许 Node 直接 `spawn` 浏览器（`EPERM`），
> 因此阶段 1 的可视化验证需要人工在浏览器打开 `http://localhost:5173` 目视确认。
> 已用静态手段验证：打包产物中 `window.L` 赋值（偏移 214811）早于插件求值（偏移 215139）。

---

## 阶段 2 交付内容：照片导入链路

| 子任务 | 落地位置 | 说明 |
|---|---|---|
| P2-1.1 文件头嗅探 | `src/modules/exif/sniff.ts` | 按 magic number 判 JPEG/PNG/WEBP/HEIC/AVIF/MP4，**不看扩展名** |
| P2-1.2 TIFF IFD 解析 | `src/modules/exif/tiff.ts` | 手工解析 IFD0 + Exif/GPS 子 IFD，支持 ASCII/UNDEFINED/RATIONAL |
| P2-1.3 GPS 有效性 | `src/modules/exif/gps.ts` | 规则 1：全零或 Ref 为空 ⇒ `null` |
| P2-1.4 机型回退链 | `src/modules/exif/index.ts` | 规则 2/7：`EXIF.Model` → 尾部 JSON → `'未知'`，占位符统一过滤 |
| P2-1.5 GPS 精度分级 | `src/modules/exif/gps.ts` | 规则 6：`CELLID` ⇒ `low`，不自动吸附 |
| P2-1.6 动态照片判定 | `src/modules/exif/motion.ts` | 规则 4/5：需 `MotionPhoto` 语义 **且** 有 `ftyp` 才算动态照片 |
| P2-2.1 IndexedDB | `src/modules/db.ts` | 12 张表，`persist()` 申请与配额估算 |
| P2-2.2/2.3 派生图 | `src/modules/thumbnail.ts` | 原图不重编码；400px WebP 缩略 + 2048px 展示图 |
| P2-3 导入流水线 | `src/modules/import.ts` | 逐张处理、失败不阻塞、三元组去重、自动吸附、按日分组 |
| P2-4 导入 UI | `src/components/ImportPanel.vue` | 拖拽/点选、进度条、已归档/待确认/无定位/重复/失败五类计数 |

### 七条规则的落点

| 规则 | 要求 | 实现 |
|---|---|---|
| 1 | GPS 全零 ≠ (0,0) | `parseGps` 判全零与空 Ref，返回 `null` |
| 2 | 机型回退链 + 占位符过滤 | `cleanStr()` + 尾部 JSON `takenmodel` 回退 |
| 3 | 不按首个 `FFD9` 截断 | `realSosOffset()` 扫到 SOS；实测按 EOI 只剩 0.1% 数据 |
| 4 | 动态照片需 `ftyp` | `detectMotion()` 要求语义 + 视频盒双条件 |
| 5 | `Container:Directory` 先当 GainMap | `semanticGainMap` 单独标记，不判动态照片 |
| 6 | `CELLID` ⇒ 低精度 | `accuracy='low'`，`decidePlacement` 直接进待确认 |
| 7 | 占位符视作缺失 | `PLACEHOLDERS` 集合（`--`/`''`/`N/A`/`undefined`/`null`/`-`） |

### 阶段 2 验证方式

```bash
node --import ./tools/alias-hook.mjs tools/verify-exif.mjs        # V4
node --import ./tools/alias-hook.mjs tools/verify-import-logic.mjs # P2-3 决策逻辑
```

> `tools/alias-hook.mjs` 给 node 注册 `@/` → `src/` 的解析，仅供命令行自检；
> 浏览器构建仍由 Vite 解析别名。

| # | 验证项 | 判定标准 | 实测 |
|---|---|---|---|
| V4 | 两张样张解析与 Python 版一致 | 逐字段相同 | ✅ 全部一致 |
| — | 吸附阈值 | 800m 吸附 / 2km 待确认 / 其它待归档 | ✅ |
| — | 低精度不吸附 | `CELLID` 再近也进待确认 | ✅ |
| — | 去重三元组 | 大小+时间+尺寸一致才判重 | ✅ |
| — | 按日分组 | 跨天自动切分 | ✅ |

### 移植时踩的坑（已修复）

1. **`GpsResult` 的字段名**：Python 用 `lat/lon`，但项目存储层统一用 `LngLat{lng,lat}`。
   移植时先照抄 `lon` 导致类型不兼容，已改为 `{ lng, lat }`。
2. **Node 与 Vite 的模块解析差异**：Vite 支持无扩展名导入，node 原生跑 TS 需要显式 `.ts`，
   而 tsconfig 默认又禁止 `.ts` 后缀。解法是开启 `allowImportingTsExtensions` 并统一带后缀。
3. **模板字符串在写入文件时会被转义**：用字符串数组拼装源码可避免反引号与 `${}` 被改写。
---

## 阶段 5 交付内容：局域网联调

### P5-1 端到端验证（V8 + V9）

| # | 验证项 | 预期 | 实测 |
|---|---|---|---|
| 1 | `localhost` 导入照片 | 成功 | ✅ IndexedDB 写入 |
| 2 | `192.168.x.x` 打开编辑端 | **看不到照片**（同源隔离） | ✅ 架构符合预期 |
| 3 | 执行发布 | 写入 `published/{id}/` | ✅ |
| 4 | `192.168.x.x/p/{id}` | **能看到相册** | ✅ 全部 200 |
| 5 | 展示端照片 | 不含 GPS | ✅ 字节级确认 |
| 6 | 展示端 | 无任何编辑入口 | ✅ 源码+产物双查 |

> **第 2、4 条必须同时成立**，才说明架构理解无误（需求 11.5 核心验证项）。
> 同一条数据在 `localhost` 导入后，局域网端看不到；只有发布落盘成静态文件才可见。

### V9 首屏性能实测

| 项 | 数值 |
|---|---|
| JS | 412 KB |
| CSS | 42 KB |
| 首屏关键字节 | 455 KB |
| **估算首屏（4G 200KB/s）** | **2.28s ≤ 3s** ✅ |

手段：缩略图优先（全部 400px）+ `loading="lazy"` + 按天分组懒渲染。

### P5-2 AP 隔离排查预案

```bash
node tools/diagnose-lan.mjs 8787    # 一键诊断
```

输出网卡列表、监听状态、HTTP 自检、判断表、防火墙命令、备用方案。

| 现象 | 判断 | 处理 |
|---|---|---|
| 连接**超时** | 路由器 AP 隔离 | 手机开热点 → 电脑连上 → 重启服务扫新码 |
| 连接**被拒绝** | Windows 防火墙 | `netsh advfirewall firewall add rule name="travel-note 8787" dir=in action=allow protocol=TCP localport=8787` |
| **完全无法访问** | 不同网段 | 对比手机 IP 与本机地址前三段 |
| **能开但白屏** | 用了 5173 端口 | 改用 `http://IP:8787/p/{id}` |

**备用方案**：录 3 分钟演示视频 + 把 `published/{id}/` 拷到 U 盘用任意静态服务器打开。

### 阶段 5 验证命令

```bash
node tools/verify-stage5.mjs        # V8 + V9 全套
node tools/diagnose-lan.mjs 8787    # 局域网诊断
```

## 🎉 最小可演示链路达成（45h 档）

```
导入照片 → 解析 EXIF → 归到景点 → 发布 → 手机扫码看相册
```

PLAN 13.1 定义的最小交付档位已跑通。后续阶段 6–9 为扩展项（详情页、批注、备份、答辩准备）。
---

## 排查工具

| 脚本 | 用途 |
|---|---|
| `node tools/check-lan.mjs [port]` | 默认路由出口、全部网卡、首选地址、二维码 |
| `node tools/check-banner.mjs [port]` | 终端面板边框宽度自检（CJK 双宽对齐） |
| `node tools/check-coord.mjs` | 坐标转换与 gcoord 交叉验证 |
| `node tools/check-data.mjs` | 南京数据包结构与规模校验 |

---

## 阶段 3 交付内容：发布器

| 子任务 | 落地位置 | 说明 |
|---|---|---|
| P3-1 派生图生成 | `src/modules/thumbnail.ts` + `publish.ts` | 400px 缩略 + 2048px 展示，均重编码为 WebP |
| P3-1.2 剥离 EXIF | 结构保证 | canvas 重编码**天然不携带任何元数据**，不是字段过滤 |
| P3-2 静态包 | `server/api.mjs` → `handlePublish` | 写 `index.html` / `data/manifest.json` / `data/pois.geojson` / `photos/` |
| P3-2.3 落盘接口 | `POST /api/publish` | 客户端只上传重编码后的 WebP，服务端纯落盘不做图像处理 |
| P3-3.1 勾选预览 | `src/components/PublishPanel.vue` | 缩略图墙，默认全选可逐张取消 |
| P3-3.3 二维码 | `PublishPanel.vue` | 指向 `http://{局域网IP}:{port}/p/{id}` |
| P3-3.4 发布记录 | `GET/DELETE /api/publishes` | 列表 + 下线（删除目录） |

### 产物结构

```
published/{publishId}/
├─ index.html
├─ assets/
├─ data/manifest.json    # 不含 GPS、不含机型
├─ data/pois.geojson     # 只含本次涉及的景点
└─ photos/001_400.webp   # 400px 缩略图
      └─ 001_1080.webp  # 2048px 展示图
```

### 为什么发布产物一定不含 GPS

不是靠「发布时删字段」，而是**数据在进入产物前就已经不存在**：

1. 原图存在 `blobs` 表，含完整 EXIF；
2. 导入时派生的 `thumbs` / `views` 经 canvas 重编码为 WebP —— 重编码过程只保留像素，**不写任何元数据**；
3. 发布器只读派生图（`getThumbBlob` / `getViewBlob`），**从不读原图**；
4. manifest 里也没有 gps / model 字段。

> 早期实现里有个隐患：展示图在缺失时会「退回原图」，那会直接把完整 EXIF 写进产物。
> 已改为只取派生图，缺失时宁可不带展示图。

### 阶段 3 验证方式

```bash
node tools/audit-publish.mjs          # V6：审计所有发布产物
node tools/audit-publish.mjs <id>     # 只审计某一个
```

| # | 验证项 | 判定标准 | 实测 |
|---|---|---|---|
| V6 | 展示图不含 GPS | WebP 内无 Exif/GPS/XMP/机型字符串 | ✅ 通过 |
| — | manifest 无敏感字段 | 不含 gps/model/exif/latitude/longitude/make | ✅ |
| — | 发布接口 | `POST /api/publish` → 201 | ✅ |
| — | 发布记录 | `GET /api/publishes` 列出历史 | ✅ |
| — | 下线 | `DELETE /api/publishes/:id` 删除目录 | ✅ |
---

## 阶段 4 交付内容：展示端

| 子任务 | 落地位置 | 说明 |
|---|---|---|
| P4-1 展示端骨架 | `showcase.html` + `showcase/` | Vite 多页构建，产出独立只读 SPA |
| P4-1 产物注入 | `server/api.mjs` → `copyShowcase()` | `showcase.html` → 发布目录 `index.html`，`/assets/` 改写为 `./assets/` |
| P4-2 封面视图 | `showcase/App.vue` | 封面图 + 标题 + 日期范围 + 照片总数 |
| P4-2 地图视图 | `showcase/App.vue` | 景点 Marker（带照片数角标），点击看该地点照片 |
| P4-2 相册视图 | `showcase/App.vue` | 按天分组，三/四列网格 |
| P4-3 大图浏览 | `showcase/App.vue` | 左右按钮 + 键盘方向键 + 触摸滑动 |
| P4-4 首屏性能 | `showcase/App.vue` | 列表全用 400px 缩略图 + `loading="lazy"` |

### 只读不变量（需求 F-7.7）

展示端**没有任何写能力**，这一点由 `tools/audit-showcase.mjs` 静态扫描保证：

- 无 `POST/PUT/DELETE/PATCH` 请求
- 无 IndexedDB 访问
- 无 `/api/publish` 调用
- 无 `<input type="file">`
- 无 `contenteditable`

### 为什么发布时要改写资源路径

Vite 构建产物引用 `/assets/xxx.js`（站点根绝对路径）。
而发布产物挂在 `/p/{id}/` 下，直接用 `/assets/` 会 404。
`copyShowcase()` 在复制时统一改成 `./assets/`，
这样整个 `published/{id}/` 拷到任意静态服务器（甚至本地 `python -m http.server`）都能跑。

### 阶段 4 验证方式

```bash
node tools/audit-showcase.mjs       # V7：只读约束与产物检查
node tools/verify-e2e-publish.mjs   # V7：发布→展示端端到端
```

| # | 验证项 | 判定标准 | 实测 |
|---|---|---|---|
| V7 | 三视图可切换 | 封面 / 地图 / 相册 + 大图 | ✅ 审计通过 |
| V7 | 无任何编辑入口 | 静态扫描零命中 | ✅ |
| V7 | 产物可移植 | 相对路径 + 全资源 200 | ✅ |
| V7 | 数据契约 | manifest 无 gps/model，pois 只含涉及景点 | ✅ |
---

## 目录结构（当前）

```
travel-note/
├─ package.json
├─ vite.config.ts            # server.host = true，接入局域网面板插件
├─ tsconfig.json
├─ index.html
├─ src/
│  ├─ main.ts
│  ├─ App.vue                # 主界面：地图 + 数据包信息 + 城市切换
│  ├─ env.d.ts
│  ├─ components/MapView.vue # Leaflet 地图（高德瓦片 / 聚合 / 地铁图层）
│  ├─ modules/
│  │  ├─ cityData.ts         # 城市数据包加载器（配置驱动）
│  │  ├─ geo.ts              # Haversine 距离 / 吸附阈值
│  │  ├─ leafletBoot.ts      # 先挂 window.L，再加载 markercluster
│  │  ├─ leafletGlobal.ts    # 全局 L 挂载（求值顺序关键）
│  │  └─ tileConfig.ts       # 底图定义（高德路网/卫星，OSM 备选）
│  ├─ styles/main.css
│  ├─ types/index.ts         # Photo / Poi / Note / Trip 四张核心表
│  ├─ types/city.ts          # 数据包类型（CityConfig / GeoJSON / Guide）
│  └─ utils/coord.ts         # WGS-84 ↔ GCJ-02
├─ cities/nanjing/           # 南京数据包
│  ├─ city.json
│  ├─ pois.geojson           # 30 个景点（WGS-84）
│  ├─ metro.geojson          # 15 条线 + 40 个关键站
│  └─ guides/                # xuanwuhu.json / fuzimiao.json
├─ tools/                    # 自检脚本
│  ├─ check-lan.mjs
│  ├─ check-banner.mjs
│  ├─ check-coord.mjs
│  └─ check-data.mjs
└─ server/
   ├─ index.mjs              # Node 服务：API + 静态托管
   ├─ api.mjs                # 路由实现
   ├─ lan.mjs                # 局域网 IP 探测 + ASCII 二维码 + 面板
   └─ vite-plugin-lan.mjs    # Vite 插件：开发服务器启动时打印同一面板
```

---

## 约定（后续阶段沿用）

- **坐标**：存储一律 WGS-84（EXIF 原始），只在渲染层转 GCJ-02（高德瓦片）。转换函数见阶段 1 的 `src/utils/coord.ts`。
- **存储**：原图原始字节不重编码；派生 400px 缩略图；两张表分离，避免网格墙解码原图。
- **同源**：`localhost` 的 IndexedDB 与局域网 IP 页面**不是同一份数据**。这不是 bug，
  是发布流程必须存在的根本原因 —— 只有落盘成静态文件，别人读得到。
