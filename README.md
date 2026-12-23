# H3 Studio · MiniMax-H3 本地视频工作台

**H3 Studio** 是面向 [nihui/h3-ncnn-vulkan](https://github.com/nihui/h3-ncnn-vulkan)（MiniMax-H3 的 ncnn / Vulkan 命令行推理程序）的桌面 GUI，用 **Rust + Tauri 2** 编写，把 T2VA 文生视频、FL2VA 首尾帧与 Ref2VA 多模态参考等能力装进一个暗色电影感的本地创作台里。

![创作台](docs/screenshots/studio-idle.png)

## 特性

- **三大工作流**：T2VA（文生视频）、FL2VA（首尾帧 / 多关键帧分段）、Ref2VA（最多 9 图 + 3 视频 + 3 音频的多模态参考）。
- **电影感放映厅**：空闲态极光光球 → 运行态 SVG 圆环进度 + 帧步进 ticker → 完成态内嵌 `.webm` 视频预览 / `.mkv` 下载；失败与取消态有清晰提示。
- **实时日志控制台**：增量拉取（`log_append`）+ 自动着色高亮，按 `canvas / packed rows / DiT i/N / DiT total` 解析阶段与进度。
- **参数面板**：宽高（32 倍数）、VAE 对齐帧数（17n+5，22→345 共 20 档）、调度步数、种子、分辨率预设、LoRA 列表与缩放、rough-mode、KV 缓存、RAM / VRAM 预算、参考图 / 参考视频短边、bake 调制缓存、分段提示词。
- **显存估算**：一键调用 `h3-ncnn-vulkan --estimate-memory` 实时给出预算参考，无需真正出片。
- **作品库**：历史记录（海报 / 视频 / 失败态）、详情弹窗、复用参数、打开目录、定位文件、单删 / 清空（可选一并删除文件）。
- **模型库（按硬件推荐 + 应用内直接下载）**：根据显卡显存、系统内存与模型盘剩余空间，从 4 个原版 BF16 档位（T2VA 128 GB / +FL2VA 131 GB / +Ref2VA 201 GB / 完整 206 GB）里挑出匹配当前硬件的推荐项，点击「直接下载」即可在应用内拉取——支持 ModelScope / hf-mirror / HuggingFace 三个下载源、整体进度与速度、当前文件、取消/续传（`.part` + HTTP Range 断点续传）、已完成文件自动跳过、下载前磁盘空间检查，完成后自动重新检测模型；命令行命令默认折叠，可一键复制作为备选。h3-ncnn-vulkan 只能加载原版 BF16 ncnn 权重，社区的 INT8 / W4A8 量化版本是 ComfyUI 的 safetensors 格式、本程序无法使用，因此模型库只推荐与下载原版 BF16；当显存 < 11 GB、内存 < 16 GB 或磁盘装不下 T2VA 时，会明确提示「低于官方建议配置」，并给出降分辨率/帧数或升级硬件的建议。能力矩阵、子目录用途说明与体检一并呈现。
- **硬件与系统信息**：RAM、独立显卡（`nvidia-smi` + 注册表 + WMI 回退）、模型盘 / 输出盘剩余空间。
- **四套主题强调色**：星云紫（默认）、余烬橙、薄荷青、流金——支持"减少动效"。
- **运行中心**：自动探测 `h3-ncnn-vulkan.exe`；一键从 GitHub Release 下载并解压运行时（带进度条）；展示 GPU / 内存 / 磁盘状态与显存预算参考。
- **可折叠左侧菜单**：创作台 / 作品 / 模型库 / 运行中心 / 设置，玻璃拟态侧栏 + 发光高亮条；顶部按钮或 `Ctrl+B` 一键收起为 64 px 图标栏（悬停有提示），折叠状态自动记忆；窄窗口（< 1180 px）首次打开默认收起。侧栏底部「关于 H3 Studio」以独立弹窗展示版本、说明与相关仓库链接，不占用设置页。
- **无边框窗口**：自定义标题栏（拖拽、最小化 / 最大化 / 关闭）+ 拖拽素材入窗、原生文件 / 文件夹选择对话框。
- **专注本地**：无任何遥测或联网，除了你主动触发的运行时下载。

## 界面速览

| 创作台运行态 | 侧栏折叠态 |
| --- | --- |
| ![运行态](docs/screenshots/studio-running.png) | ![侧栏折叠](docs/screenshots/sidebar-collapsed.png) |

| 作品库 | 模型库 |
| --- | --- |
| ![作品库](docs/screenshots/works.png) | ![模型库](docs/screenshots/models.png) |

| 运行中心 | 设置 |
| --- | --- |
| ![运行中心](docs/screenshots/runtime.png) | ![设置](docs/screenshots/settings.png) |

| FL2VA 首尾帧 | Ref2VA 多模态参考 |
| --- | --- |
| ![FL2VA](docs/screenshots/fl2va.png) | ![Ref2VA](docs/screenshots/ref2va.png) |

![余烬橙主题](docs/screenshots/accent-ember.png)

## 快速开始

### 1. 获取运行时与模型

界面里的 **运行中心** 与 **模型库** 两页可以直接完成大部分步骤：

1. 点击 **下载运行时**：从 [Releases](https://github.com/nihui/h3-ncnn-vulkan/releases) 拉取 `h3-ncnn-vulkan-<日期>-windows.zip` 并解压到程序目录的 `runtime/`，自动写入 `settings.exePath`。
2. 在 **模型库** 选择推荐档位，点击 **直接下载**：应用内按你选的下载源（ModelScope 默认 / hf-mirror / HuggingFace）逐个拉取权重文件到模型目录，支持进度显示、取消与断点续传；已下载的文件会按大小跳过。也可以继续复制页面给出的 `hf download` / `modelscope download` 命令到终端手动下载。

也可以手动放置：把 `h3-ncnn-vulkan.exe` 放在 `H3Studio.exe` 同级目录或 `runtime/` 下，把模型放在 `models/h3/`（或任意位置，在设置里指定）。

> 提示：`h3-ncnn-vulkan` 使用 ANSI 文件 API，**exe 与模型目录请放在纯 ASCII 路径**下。中文路径的素材 / 输出 / 模型目录，后端会自动尝试用 Windows 8.3 短名（`GetShortPathNameW`）转换；无法转换时会给出明确的中文报错。

### 2. 构建

环境要求：Rust ≥ 1.77（stable MSVC 工具链）、Node 不需要（前端无打包器，纯静态文件）、WebView2 Runtime（Windows 10/11 一般已内置）。

```powershell
git clone <本仓库>
cd H3NcnnVulkanStudio\src-tauri
cargo build --release
# 产物：src-tauri\target\release\h3-studio.exe（可重命名为 H3Studio.exe）
```

无需安装 Tauri CLI：前端通过 `frontendDist: "../src"` 直接内嵌进二进制。

运行单元测试：

```powershell
cd src-tauri
cargo test
```

### 3. 浏览器里预览界面（无需编译）

`src/` 是纯静态前端，`mock-tauri.js` 会在检测不到 `window.__TAURI__` 时自动接管为假桥接，直接用浏览器打开即可：

```
src/index.html?page=studio&mode=t2va&mock=idle
```

支持的 query 参数：

| 参数 | 取值 | 说明 |
| --- | --- | --- |
| `page` | `studio` / `works` / `models` / `runtime` / `settings` | 初始页面 |
| `mode` | `t2va` / `fl2va` / `ref2va` | 初始工作流 |
| `mock` | `idle` / `running` / `noRuntime` / `noModel` | 模拟状态（运行中会播放假日志与进度） |
| `accent` | `nebula` / `ember` / `mint` / `gold` | 主题强调色 |
| `side` | `expanded` / `collapsed` | 左侧菜单初始状态（并禁用过渡，便于截图） |
| `about` | `1` | 打开「关于 H3 Studio」弹窗 |
| `vram` / `ram` / `disk` / `gpu` | 数字（GB）/ 字符串 | 覆盖 mock 的显卡显存、内存、模型盘可用空间与显卡名，用于验证模型库的硬件推荐（如 `?page=models&mock=noModel&vram=12&ram=32&disk=260`） |
| `mdl` / `mdlTier` | `1` / 档位名 | 模拟一次原版模型直接下载（如 `?page=models&side=expanded&mdl=1&mdlTier=t2va_fl2va`），用于预览下载进度卡 |

## 架构

```
H3NcnnVulkanStudio/
├─ src/                      前端（无打包器，Tauri 直接内嵌）
│  ├─ index.html             五页面结构：创作台 / 作品库 / 模型库 / 运行中心 / 设置
│  ├─ styles.css             暗色电影感视觉系统（极光背景、玻璃拟态、四主题）
│  ├─ icons.js               内联 SVG 图标集
│  ├─ app.js                 全部交互逻辑（状态、渲染、轮询、命令调用）
│  └─ mock-tauri.js          浏览器预览的假 Tauri 桥接与 mock 数据
├─ src-tauri/
│  ├─ tauri.conf.json        窗口（无边框 1380×880）、CSP、asset 协议、bundle 配置
│  ├─ capabilities/          窗口控制权限白名单
│  └─ src/
│     ├─ main.rs / lib.rs    入口、setup、asset scope、退出时清理子进程
│     ├─ types.rs            全部 serde 数据结构（camelCase 输出给前端）
│     ├─ commands.rs         暴露给前端的 Tauri 命令
│     ├─ cli.rs              CLI 参数构建、校验、Windows 引号规则 + 单元测试
│     ├─ runner.rs           任务生命周期：准备输出、启动、等进程、日志解析、进度、取消
│     ├─ winutil.rs          Win32 封装：CreateProcessW(宽字符命令行)、Job Object、短路径、内存/磁盘
│     ├─ settings.rs         设置读写、exe 自动探测、模型子目录体检与能力矩阵、ASCII 路径
│     ├─ gpu.rs              Vulkan 设备枚举（-g 序号）/ nvidia-smi / 注册表显卡与显存查询
│     ├─ history.rs          history.json 原子写入
│     ├─ installer.rs        运行时 zip 流式下载、安全解压、自动定位 exe
│     └─ model_dl.rs         原版 BF16 模型应用内直接下载（多源清单、Range 续传、取消、磁盘检查）
├─ docs/screenshots/         界面截图
└─ README.md
```

### 关键实现细节

- **宽字符命令行**：`h3-ncnn-vulkan` 的 `main()` 直接把 argv 当 UTF-8 读，而中文 Windows 的 ANSI 代码页是 GBK。后端用 `CreateProcessW` 传入宽字符命令行（路径统一转短路径 ASCII 以兼容引擎），中文提示词与含空格路径都不会乱码或错位。
- **日志文件重定向**：子进程 stdout/stderr 写入 `logs/<时间戳>.log`，前端按字节偏移增量拉取，兼顾大日志与实时性；stdin 绑定 `NUL`。
- **Job Object**：子进程加入带 `KILL_ON_JOB_CLOSE` 的作业对象，取消任务、关闭窗口或应用异常退出时不会残留 GPU 进程。
- **分页工作集裁剪**：磁盘分页模式下引擎会把数十 GiB 的权重临时文件整块 `mmap` 进内存，脏页写完前一直计入进程工作集，会把物理内存吃满。运行期间 waiter 线程每 2 秒调用 `SetProcessWorkingSetSize(-1, -1)` 裁剪子进程工作集，把已读/已写页转入系统文件缓存（standby，可随时回收），实测工作集稳定在 1 GiB 内、不再把内存撑爆。
- **运行期间阻止自动睡眠**：waiter 线程用 `SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED)` 防止系统自动睡眠（分页模式下生成可能十余小时，睡眠唤醒后 Vulkan 上下文丢失会导致 `vkQueueSubmit/vkWaitForFences failed -4`）；合盖/手动睡眠仍由系统电源设置决定。
- **小显存慢任务确认**：当选中显卡总显存 ≤ 8 GiB 且估算耗时超过 2 小时，开始前弹窗给出估算时长与建议参数（如 640×352 / 56 帧 / 6–12 步），避免挂机一整夜。
- **进度解析**：按 `canvas / packed rows / DiT i/N / DiT total` 权重映射到 0–100%，并驱动圆环进度与阶段文案。
- **输出防覆盖**：同名输出自动追加 `-2`、`-3` 后缀；用户自己写的 `.webm` / `.mkv` 扩展名会被规范化，不会出现双扩展名。
- **命令预览**：正式运行前可用 `preview_command` 查看将执行的具体命令行，便于与官方 README 对照。

## 数据目录

| 内容 | 位置 |
| --- | --- |
| 设置 | `%APPDATA%\com.h3studio.desktop\settings.json`（Tauri `app_config_dir`） |
| 历史记录 / 日志 / 下载缓存 | `%APPDATA%\com.h3studio.desktop\` 下的 `history.json`、`logs/`、`downloads/`（Tauri `app_data_dir`） |
| 模型 | `<程序目录>\models\h3\`（含 processor / text_encoder / vae / audio_vae / transformer 五个子目录；项目根 `models` 是唯一骨架源，打包直接引用并分发到程序目录，启动时也会自动预建） |
| 运行时 | `<程序目录>\runtime\`（「下载运行时」的默认解压位置，与 exe 自动探测顺序一致；安装包自带骨架目录） |
| 输出 | `<程序目录>\outputs\`（安装包自带骨架目录） |
| 权重分页临时目录 | `<程序目录>\tmp\`（`H3_WEIGHT_TMPDIR` 默认值，安装包自带骨架目录；分页时可能写入数十 GiB，生成结束自动清理，可在设置里改） |

以上路径都可以在 **设置** 页里覆盖（输出目录、运行时路径、模型目录）。设置页还提供"打开输出目录""定位日志"等快捷入口。

> 如果默认的 `app_data_dir` 含中文用户名（例如 `C:\Users\张三\AppData\...`），模型目录请另行指定到纯 ASCII 路径；输出与日志走宽字符 API，不受影响。
> 若通过安装包装到 `C:\Program Files`，程序目录可能没有写权限（无法写入模型、运行时与输出）；此时建议用便携方式运行，或在「设置」页把模型/输出目录指定到有写权限的位置。

## CLI 映射

界面参数 → `h3-ncnn-vulkan` 参数：

| 界面项 | 参数 | 说明 |
| --- | --- | --- |
| 工作流 | `-t t2va\|fl2va\|ref2va` | 三种任务类型 |
| 提示词 | `-p TEXT`（可重复） | FL2VA 多段时可给每段单独提示词 |
| 分辨率 | `-s W,H` | 宽高须为 32 倍数，32–4096 |
| 帧数 | `-f N`（可重复） | VAE 对齐 17n+5，单段最大 345；FL2VA 每段一个 |
| 步数 | `-l N` | 默认 50；LoRA 预设见下 |
| 种子 | `-r N` | |
| 显卡 | `-g N` | 留空 / 自动时不传 |
| 模型目录 | `-m DIR` | |
| 关键帧 | `-i PATH`（可重复） | FL2VA / Ref2VA 参考图 |
| 参考视频 | `--reference-video PATH` | 最多 3 个 |
| 参考音频 | `--reference-audio PATH` | Ref2VA 最多 3 个；FL2VA 最多 1 个 |
| 参考图短边 | `--reference-short-edge N` | 默认 2048（16 GB 卡建议 512） |
| 参考视频短边 | `--reference-video-short-edge N` | 32–768，默认 768 |
| LoRA | `--lora PATH`（可重复）+ `--lora-scale S` | |
| 文档 / 画质模式 | `--rough-mode 0..3` | 0 关闭；越高越省显存 |
| KV 缓存上限 | `--kv-cache-mib N` | 默认 6144 |
| 预算 | `--ram-budget N` / `--vram-budget N` | 0 = 自动；总显存 ≤ 8 GB 时界面会按官方 README「磁盘权重流式」预算表自动填入（如 640×352/124 帧 → RAM 1408 / VRAM 2304 MiB） |
| 调制缓存 | `--bake-modulations none\|video\|audio\|both` | |
| 估算 | `--estimate-memory` | 只报告预算不推理 |

输出 `.webm` 为 VP9 4:2:0 + Opus 48 kHz；`.mkv` 为无损 VP9 RGB 4:4:4 + FP32 PCM 32 kHz。

**LoRA 预设步数**（来自官方 README）：pi-H3 2 / 4 步，Pika Flex 2 / 4 / 8 步，Orbit 29 步，Turbo 系列见模型卡。

## 已知限制

- 只在 Windows 上验证过（Win32 API 依赖：`CreateProcessW`、Job Object、8.3 短名，以及动态加载 `vulkan-1.dll` 枚举设备；缺少 Vulkan 时报错回退到 nvidia-smi/注册表顺序）。`winutil.rs` 有非 Windows 桩，但未测试。
- 打包只到 `cargo build --release`，尚未生成 NSIS / MSI 安装包（可自行 `cargo install tauri-cli` 后 `cargo tauri build`）。
- 运行时下载只拉取 Windows x64 包；其他平台请手动配置 `exePath`。
- 界面验收使用 Edge headless 在 mock 模式下截图完成；尚未连接真实模型跑通出片（体积约 128–206 GB）。

## 参考与致谢

- [nihui/h3-ncnn-vulkan](https://github.com/nihui/h3-ncnn-vulkan)：推理核心与 CLI 规范
- [Tauri](https://tauri.app/)：Rust 桌面应用框架