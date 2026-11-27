# 城市旅行手账 · travel-note

> 一个本地运行的旅行相册：在地图上整理照片、按景点归档、写日记；
> 点「发布」后，**同一 WiFi 下的任何人用手机扫码就能看到你筛选过的旅行相册**。

- 编辑端：本机浏览器，数据存在本机 IndexedDB
- 展示端：发布成静态目录，局域网内只读访问，无任何编辑入口
- 技术栈：Vue 3 + TypeScript + Leaflet + Vite + Node 服务

---

## 一、快速开始

### 环境要求

| 项 | 要求 | 本项目实测环境 |
|---|---|---|
| Node.js | ≥ 20.19（推荐 22 / 24 / 26） | v26.4.0 |
| 包管理 | npm（首次需联网装依赖） | 11.17.0 |
| 浏览器 | Chrome / Edge 等支持 IndexedDB 的现代浏览器 | — |

### 一条命令启动

```bash
cd travel-note
npm start
```

`npm start` 会自动完成下面这些事，任何一步已经完成就跳过：

| 步骤 | 判断依据 | 跳过条件 |
|---|---|---|
| 安装依赖 | `node_modules/vite/bin/vite.js` 是否存在 | 已装过 |
| 构建产物 | `dist/index.html` 的 mtime 是否晚于源码 | 源码没改过 |
| 启动服务 | 端口 8787 | —— |
| 打开浏览器 | `--no-open` 关闭 | 传了参数 |

**Windows 用户**：直接双击根目录的 `start.cmd`，效果与 `npm start` 相同（窗口已切 UTF-8，中文不乱码）。

**在工作区根目录也能直接跑**：上层 `ai大作业/` 放了一个转发用的 `package.json`，
在那一层执行 `npm start` / `npm run dev` / `npm run stop` 效果一样，不用先 `cd travel-note`。

### 常用参数

```bash
npm start                    # 生产模式：按需构建 + 8787 + 自动开浏览器
npm run dev                  # 开发模式：Vite 5173 + 热更新 + 自动开浏览器
npm start -- --rebuild       # 强制重新构建
npm start -- --no-build      # 不构建，直接用现有 dist（最快）
npm start -- --no-open       # 不自动打开浏览器（远程 / 无头环境）
npm start -- --port 9000     # 换端口
npm start -- --help          # 查看启动说明
npm run stop                 # 停掉服务（服务自己体面退出）
```

启动成功后终端会打印一块面板，含局域网地址与 ASCII 二维码，手机扫码即可打开。

---

## 二、怎么用

### 编辑端 vs 展示端：**不要用 IP 打开编辑端**

这是本项目最容易误解的一点，务必先读：

| 用途 | 用哪个地址 | 说明 |
|---|---|---|
| **编辑**（导入照片、改景点、发布） | `http://localhost:8787` | 数据保存在本机浏览器 |
| **查看**（手机 / 别的电脑） | `http://192.168.x.x:8787/p/{id}` | 只能看，不能改 |

原因：照片存在浏览器的 IndexedDB 里，而浏览器按「来源」隔离数据。
`localhost` 与 `192.168.x.x` 是两个不同来源，**它们的数据是两份，互不相通**。

> 这不是 bug，恰恰是「必须发布」的根本原因——
> 只有把内容落盘成静态文件放进 `published/{id}/`，别的设备才读得到。

所以：**在 `localhost` 里编辑 → 点发布 → 用手机访问 `/p/{id}`**。
若你直接用 IP 打开编辑端，会看到空相册，因为那是另一个来源的存储。

### 同网络环境要求

- 手机与电脑连**同一个 WiFi**，并**关掉手机流量**（否则可能走蜂窝网络）
- 路由器不能开启 **AP 隔离**（客户端隔离）。学校、酒店公共 WiFi 常默认开启
- Windows 防火墙需放行 Node.js，或手动放行 5173 / 8787 端口

### 打不开？按顺序排查

| 现象 | 判断 | 处理 |
|---|---|---|
| 手机连接**超时** | 大概率路由器 AP 隔离 | 改用手机热点：手机开热点 → 电脑连上 → 重启服务，扫新二维码 |
| 手机连接**被拒绝** | Windows 防火墙拦截 | 放行 Node.js，或放行 5173 / 8787 端口 |
| 完全无法访问 | 不在同一网段 | 对比终端打印的网卡地址与手机 IP 前三段是否一致 |
| 面板显示「未找到可用的内网网卡」 | 只连了虚拟网卡 | 确认 WiFi 已连接，关掉 VPN |
| 能打开但相册是空的 | 用 IP 打开了编辑端 | 改用 `localhost` 编辑，发布后用 `/p/{id}` 查看 |

一键诊断：

```bash
node tools/diagnose-lan.mjs 8787
```

---

## 三、功能一览

| 模块 | 能力 |
|---|---|
| 地图 | 30 个景点 + 12 个二级景点；8 条地铁线（1/2/3/4/5/6/7/10）共 182 站、29 个换乘站；缩放自动聚合；高德路网 / 卫星底图切换 |
| 照片导入 | 按文件头判定真实格式；解析 EXIF 拍摄时间 / GPS / 机型；动态照片判定；三元组去重；400px 缩略图 |
| 七条元数据规则 | GPS 全零判无定位、机型回退链、JPEG 不以首个 FFD9 截断、动态照片需 ftyp、GainMap 不误判、CELLID 判低精度、占位符过滤 |
| 落点与校准 | 无 GPS 照片可拖到地图落点；批量多选；低精度 ≤500m 自动吸附；固有景点位置校准写入覆盖层，不污染数据包 |
| 景点详情 | 攻略正文、照片墙、引用该景点的日记 |
| 照片浏览与批注 | 大图翻页 / 滚轮缩放 / 双指捏合 / 拖动；批注坐标归一化到 0–1，换窗口尺寸不错位；支持撤回 |
| 日记 | 按日分组，三类批注 |
| 备份 | 导出 / 恢复 zip（含原图、派生图、校准数据） |
| 发布 | 勾选照片 → 生成静态目录 → 二维码；发布记录可下线 |
| 展示端 | 封面 / 地图 / 相册三视图 + 大图浏览；**无任何编辑入口** |

### 数据规模

| 项 | 数量 |
|---|---|
| 景点 | 30（近似 WGS-84 坐标，可现场校准） |
| 二级景点 | 12 |
| 地铁线路 | 8 条（1/2/3/4/5/6/7/10） |
| 地铁站点 | 182，其中换乘站 29 |
| 攻略 | 2 篇（玄武湖、夫子庙），其余显示占位 |

---

## 四、数据存放位置

| 数据 | 存放位置 | 说明 |
|---|---|---|
| 用户照片与编辑数据 | **浏览器 IndexedDB（不在磁盘）** | 靠「备份」导出 zip，换设备需手动恢复 |
| 备份包 | 浏览器下载目录（用户自选） | zip，含原图与派生图 |
| 城市数据包 | `travel-note/cities/nanjing/` | 只读，永不被用户操作污染 |
| 发布快照 | `travel-note/published/{publishId}/` | 每次发布一个静态目录 |
| 发布记录 | `travel-note/LOG_PUBLISH.md` | 删目录不删记录 |
| 构建产物 | `travel-note/dist/` | 不入库，`npm start` 自动重建 |
| 依赖 | `travel-note/node_modules/` | 不入库，`npm install` 重建 |

> **用户照片不在任何文件夹里**，这是本项目的设计前提：
> 编辑过程完全不经过服务器，发布只是把「选中的派生图」单向写入磁盘。

### 坐标系口径

```
存储层（IndexedDB / cities/*.json / manifest）  →  WGS-84（EXIF 原始值）
渲染层（Leaflet marker / polyline / 视口）      →  GCJ-02（高德瓦片）
```

只在 `src/components/MapView.vue` 的 `toLatLng()` 一处转换，数据文件里永远不出现 GCJ-02。
两种坐标系在南京相差约 540 米，用 `tools/check-coord.mjs` 可交叉验证（与 gcoord 偏差 0.00 cm）。

---

## 五、项目结构

```
travel-note/
├─ package.json              构建脚本与依赖
├─ start.cmd                 Windows 双击启动（UTF-8）
├─ vite.config.ts            构建配置；server.host=true 让手机可访问
├─ tsconfig.json
├─ index.html                编辑端入口
├─ showcase.html             展示端入口（独立只读 SPA）
├─ src/                      编辑端源码
├─ showcase/                 展示端源码
├─ server/                   本机 Node 服务
├─ cities/nanjing/           南京城市数据包
├─ tools/                    自检脚本
└─ published/                发布快照
```

### 文件作用清单

**根与配置**

| 路径 | 作用 |
|---|---|
| `package.json` | 依赖与 npm 脚本（`start` / `dev` / `build` / `stop` / `typecheck`） |
| `start.cmd` | Windows 双击启动，切 UTF-8 防中文乱码 |
| `vite.config.ts` | 构建配置；`server.host: true` 让手机可访问；接入局域网面板插件 |
| `tsconfig.json` | TypeScript 配置 |
| `index.html` | 编辑端入口 |
| `showcase.html` | 展示端入口（独立打包，只读） |

**`src/` 编辑端**

| 路径 | 作用 |
|---|---|
| `src/main.ts` | 应用入口 |
| `src/App.vue` | 主界面：地图 + 侧栏标签页（导入/落点/景点管理/发布/数据）+ 分栏拖拽 |
| `src/components/MapView.vue` | Leaflet 主地图：高德瓦片、景点聚合、地铁图层、视口持久化 |
| `src/components/ImportPanel.vue` | 照片导入：拖拽 / 点选、进度条、五类结果计数 |
| `src/components/MapDropPanel.vue` | 手动落点：拖照片到地图、批量多选、汇聚提示 |
| `src/components/PoiManager.vue` | 自定义景点、二级景点、固有景点位置校准 |
| `src/components/PoiDetailPanel.vue` | 景点详情抽屉：攻略 / 照片墙 / 相关日记 |
| `src/components/PhotoLightbox.vue` | 大图浏览：翻页、缩放、批注入口 |
| `src/components/Annotator.vue` | 照片批注（坐标归一化 0–1，换窗口不错位） |
| `src/components/PublishPanel.vue` | 发布：勾选、预览、二维码、发布记录管理 |
| `src/components/BackupPanel.vue` | 备份导出 / 恢复（zip） |
| `src/components/StatsPanel.vue` | 数据统计 |
| `src/modules/exif/` | EXIF 解析：文件头嗅探、TIFF IFD、GPS 分级、动态照片判定 |
| `src/modules/import.ts` | 导入流水线：去重、自动吸附、按日分组 |
| `src/modules/publish.ts` | 发布器：派生图生成、manifest 组装 |
| `src/modules/thumbnail.ts` | 400px 缩略图 + 2048px 展示图（canvas 重编码，天然剥离 EXIF） |
| `src/modules/db.ts` | IndexedDB 封装 |
| `src/modules/backup.ts` | zip 备份与恢复 |
| `src/modules/geoOverride.ts` | 三层数据合并：数据包 ⊕ 校准覆盖 ⊕ 自建地点 |
| `src/modules/cityData.ts` | 城市数据包加载器（加城市 = 加目录） |
| `src/modules/tileConfig.ts` | 底图定义（高德路网 / 卫星；OSM 保留但本机不可达） |
| `src/modules/mapResize.ts` | ResizeObserver 自动 `invalidateSize`，修布局变化后的地图黑屏 |
| `src/modules/leafletGlobal.ts` / `leafletBoot.ts` | 先挂 `window.L` 再加载 markercluster，解决 UMD 插件的求值顺序问题 |
| `src/utils/coord.ts` | WGS-84 ↔ GCJ-02 坐标转换 |
| `src/types/` | 数据类型定义（Photo / Poi / Note / Trip / 城市配置） |
| `src/styles/main.css` | 全局样式 |

**`showcase/` 展示端**

| 路径 | 作用 |
|---|---|
| `showcase/App.vue` | 三视图：封面 / 地图 / 相册 + 大图浏览 |
| `showcase/main.ts` | 入口 |
| `showcase/data.ts` | 读取 `data/manifest.json` |
| `showcase/types.ts` | 类型定义 |
| `showcase/styles/` | 展示端样式 |

**`server/` 本机服务**

| 路径 | 作用 |
|---|---|
| `server/index.mjs` | 单进程：API + 发布产物托管 + dist 托管 |
| `server/api.mjs` | 路由：发布、列表、删除、静态托管、停机 |
| `server/lan.mjs` | 局域网 IP 探测 + ASCII 二维码 + 启动面板 |
| `server/start.mjs` | 一键启动：按需装依赖 → 按需构建 → 起服务 → 开浏览器 |
| `server/stop.mjs` | 体面停机（不走 netstat + taskkill） |
| `server/vite-plugin-lan.mjs` | 开发模式下的同款面板与 API |

**`cities/nanjing/` 城市数据包（只读）**

| 路径 | 作用 |
|---|---|
| `city.json` | 城市配置：中心点、缩放、bounds |
| `pois.geojson` | 30 个景点（WGS-84） |
| `pois-level2.geojson` | 12 个二级景点 |
| `metro.geojson` | 8 条线 + 182 站（来源 OpenStreetMap） |
| `guides/` | 攻略正文（2 篇）与封面图 |

**`tools/` 自检脚本**（26 个）

| 路径 | 作用 |
|---|---|
| `check-coord.mjs` | 坐标转换与 gcoord 交叉验证 |
| `check-data.mjs` | 数据包结构、范围、关联与规模校验 |
| `verify-exif.mjs` | EXIF 七条规则与 Python 基准比对 |
| `verify-import-logic.mjs` | 导入决策逻辑（吸附 / 待确认 / 待归档） |
| `audit-publish.mjs` | 发布产物隐私审计（不含 GPS / 机型） |
| `audit-showcase.mjs` | 展示端只读约束审计 |
| `verify-stage5.mjs` | 局域网端到端联调与首屏性能 |
| `verify-stage6.mjs` / `verify-stage7.mjs` | 详情页与批注、三层数据合并与汇聚 |
| `verify-backup.mjs` | 备份往返一致性 |
| `diagnose-lan.mjs` | 局域网连通性与 AP 隔离诊断 |
| `alias-hook.mjs` | 让 node 直接跑 TS 脚本时解析 `@/` 别名 |
| 其余 | 数据抓取与构建辅助（`fetch-metro.mjs` 等） |

**`published/` 发布快照**

| 路径 | 作用 |
|---|---|
| `{publishId}/index.html` | 展示端外壳 |
| `{publishId}/assets/` | 打包后的 JS 与 CSS（路径已改写为相对路径） |
| `{publishId}/data/manifest.json` | 相册元数据，不含 GPS、不含机型 |
| `{publishId}/data/pois.geojson` | 只含本次涉及的景点 |
| `{publishId}/photos/*.webp` | 400px 缩略图与 2048px 展示图 |

---

## 六、自检与验收

```bash
npm run typecheck                 # 类型检查
npm run build                     # 构建

node tools/check-coord.mjs        # V2 坐标转换（与 gcoord 偏差 0.00 cm）
node tools/check-data.mjs         # V3 数据包规模与关联
node tools/audit-publish.mjs      # V6 产物不含 GPS 与机型
node tools/audit-showcase.mjs     # V7 展示端无任何写能力
node tools/verify-stage5.mjs      # V8 同源隔离 + V9 首屏性能
```

> 部分脚本需要 `node --import ./tools/alias-hook.mjs tools/xxx.mjs` 的形式运行，
> 因为它们在 node 里直接加载 `.ts` 源码；具体命令见各脚本头部注释。

### 两个必须同时成立的现象

这是理解本项目架构的关键，也是验收的核心项：

- 在 `localhost` 导入照片后，用 `192.168.x.x` 打开编辑端**看不到**这些照片（同源隔离）
- 执行发布后用 `192.168.x.x:8787/p/{id}` **能看到**相册（落盘正确）

两条同时成立，才说明「发布不是同步」这条架构理解无误。

---

## 七、已知限制

| 限制 | 说明 |
|---|---|
| 只能局域网访问 | 异地分享需上云托管（涉及备案与费用） |
| 无账号体系 | 换设备、换浏览器数据不通，需靠备份 zip 迁移 |
| Safari 有清空风险 | 7 天不访问可能清空 IndexedDB，备份是唯一保险 |
| 底图依赖网络 | 高德瓦片在线加载，断网时地图为空白 |
| 样本类型有限 | 横竖屏旋转、HEIC、真 Motion Photo 未充分验证 |
| 攻略覆盖有限 | 30 个景点中仅 2 篇完整攻略，其余为占位 |
| 地铁未覆盖全网 | 仅 8 条线 182 站，S 系列及其余线路未采集 |

---

## 八、数据来源

| 数据 | 来源 | 许可 |
|---|---|---|
| 景点坐标、二级景点 | 手工整理（近似 WGS-84） | 随项目 |
| 地铁线路与站点 | OpenStreetMap Overpass API | ODbL |
| 底图瓦片 | 高德地图 | 遵循高德服务条款 |

底图署名已在页面右下角保留（`© 高德地图`）。
