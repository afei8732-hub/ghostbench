# STATUS — Learn AR with SPECS Round 3

- 状态: RUNNING（第 1 轮，2026-12-23 09:30 CST 起）
- 目标: 全新 Lens（不复用 Steady 代码/场景）→ 公开 YouTube <2:00 → 公开 GitHub → Devpost challenge 32423 提交
- 截止: 2027-01-25 17:00 EST = 2027-01-26 06:00 CST

## 环境（已核实）
- win 通道: `ssh -p 12223 Administrator@127.0.0.1`；包装脚本 `tools/winrun.sh <local.ps1> [timeout]`（UTF-16LE base64 → EncodedCommand）。
- win: Windows 10.0.26300；Lens Studio 5.25.0（`C:\Program Files\Snap Inc\Lens Studio\Lens Studio.exe`）；当前未运行，50040 未监听。
- win: node v22.23.4、npm 10.9.9、git 2.56、python、ffmpeg 均在。
- CLAD 插件: `C:\Users\Administrator\.claude\plugins\marketplaces\ls-extensions\plugins\ls-clad` v1.1.0（另有 .codex/.junie 副本），含 specs-* skills。
- 工作区: `/root/hackathons/learn-specs-r3`（git init，无 commit）；skill pack 已装 `.agents/skills/plan-lens/`。
- 红线: 不碰 `Documents/Steady`；新工程建 `Documents/<新名>`。

## 进度
- [x] 读 brief / RULES / Round2 文档
- [x] 打通 win 通道、核实工具链
- [ ] 选点 + 写 devpost/design-brief.md
- [ ] win 上建新 Lens Studio 工程并起 MCP(50040)
- [ ] CLAD 构建 + preview 验证 + 截图回读
- [ ] <2:00 1080p 视频（preview 录屏+旁白+字幕）→ YouTube 公开
- [ ] GitHub 公开仓库
- [ ] Devpost 提交（ego 过 Turnstile）
- [ ] 写 review /root/income/ops/review/20261223-learnar-r3.md

## 决策
- Lens 方向候选: 免手操作的「装配/维修指引」（工作台+零件幽灵轮廓+步骤卡片）——与 CPR/Steady 及 Round2 获奖作品不撞题，符合看你所看/画在世界里/双手自由。待最终确认后写入 design-brief。
