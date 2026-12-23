# STATUS — Learn AR with SPECS Round 3

- 状态: RUNNING（第 2 轮，2026-12-23 23:05 CST）
- 目标: 全新 Lens（不复用 Steady 代码/场景）→ 公开 YouTube <2:00 → 公开 GitHub → Devpost challenge 32423 提交
- 截止: 2027-01-25 17:00 EST = 2027-01-26 06:00 CST
- 选题: **GhostBench** — 工作台装配指引（青色幽灵轮廓 + 步骤卡片 + 免手操作）

## 环境（已核实）
- win 通道: `ssh -p 12223 Administrator@127.0.0.1`；包装脚本 `tools/winrun.sh <local.ps1> [timeout]`。
- win: Windows 10.0.26300；Lens Studio 5.25.0 正在运行；MCP 隧道 `127.0.0.1:50040` LISTEN（42 个 MCP 工具）。
- win: node v22.23.4、npm 10.9.9、git 2.56、python、ffmpeg 均在。
- 工程: win `C:\Users\Administrator\Documents\GhostBench`；本地 `GhostBench/`（脚本 MD5 `71bd78c3…` 与 win 一致）。
- 红线: 不碰 `Documents/Steady`。

## 已完成
- [x] 读 brief / RULES / Round2 文档（finish、submit、SUBMISSION、BUILD_PROMPT、AGENTS、design-brief）
- [x] 打通 win 通道、核实工具链、起 Lens Studio MCP(50040)
- [x] 选题 GhostBench + `devpost/design-brief.md` 定稿（status: final）
- [x] CLAD 构建 `GhostBenchMain.ts`(26217B) + preview 验证
  - 预览日志: `GB awake parts=5 ghosts=5` / `GB onStart wired` / `GB scr card/ghostA/partA…` 坐标输出正常
  - 场景世界坐标已抓取（BenchTop/Tray/Part_A–E/Ghost_A–E/StepCard）
- [x] 录制素材: `_cap/rec/gb_rec1.mp4`(10s)、`_cap/win/t_desk.mp4`/`t_hwnd.mp4`(各 6s)
- [x] Git: 1 commit `0a7168d`；`.gitignore` 确认（忽略 `.mcp.json`/Cache，Envmap Cache 保留）
- [x] 错误扫描: `_cap/logs_now.json` 无 TS 编译异常/运行时报错

## 进行中
- [ ] **完整演示交互**: Part A/B/C 拖拽已落位（`PART_AFTER` = ghost 坐标），**Part D/E 未落位**；且预览在 MCP 调用间会重启（`GB awake` 反复出现），拖拽状态被重置 → 需固定 previewName 到 Preview 1 面板或改用 `InjectPreviewGesture` 触摸序列
- [ ] `_cap/pi_schema.txt` 解析需修正（输出起始非 JSON）
- [ ] 录完整演示（连续会话内完成 A→E 吸附，出 `GB snap A..E` + `ALL DONE`）

## 下一步
1. 修 `_cap/pi_schema.txt` 解析；选定固定预览（Preview 1 / panel）完成 A→E 吸附验证
2. 录干净 preview 画面（hwnd 模式），导出成片素材
3. `/root/income/_learnar/vid/build.sh` 管线：标题卡 + 录屏裁剪 + 字幕 + 英文 TTS + 无版权音乐，≤ 2:00，1920×1080
4. YouTube 公开上传（`/root/income/shortvideo/publish/youtube.py` + `ego.py`，频道 Feidan）
5. 公开 GitHub 仓库（推前 `git grep` 密钥/token 为空）
6. Devpost 32423 表单提交（`la-submit` 系列需改 challenge id / 新项目 slug；Turnstile 复选框自行点）
7. 同步 review / PROGRESS.md

## Devpost 素材清单（Round 3）
| 项 | 状态 |
|---|---|
| 名称 GhostBench | ✅ 定 |
| Tagline ≤120 | ⬜ 待写 |
| 缩略图 1200×800 | ⬜ 待生成（候选 `_cap/gb_state.png` 1590×1590） |
| 图库 ≥3 张 | ⬜ 待裁剪（候选 `card_zoom*.png`/`bench_done.png`/`gb_drag1.png`） |
| YouTube 链接(<2:00) | ⬜ 待成片上传 |
| GitHub 仓库链接 | ⬜ 待建公开仓库 |
| Built with 标签 | ⬜ 待定（lens-studio/typescript/snap-specs/augmented-reality） |
| Story（Inspiration…What's next） | ⬜ 待写 |
| Additional info | ⬜ 待写 |

## 决策
- GhostBench 独立工程，仅复用 Round2 方法（ffmpeg 管线、YouTube/Devpost 流程），代码不进 Lens。
- 交互路径改用 panel 预览 + 显式 `previewName`（或 `InjectPreviewGesture` touch 序列），避免 Headless Preview 重启丢状态。
- 暂停录制，先补齐 Devpost 素材清单再继续。
