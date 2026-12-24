# STATUS — Learn AR with SPECS Round 3

- 状态: **DONE（已提交）** — 2026-12-24 11:2x CST
- 目标: 全新 Lens（不复用 Steady 代码/场景）→ 公开 YouTube <2:00 → 公开 GitHub → Devpost challenge 32423 提交
- 截止: 2027-01-25 17:00 EST = 2027-01-26 06:00 CST（剩余约 33 天，已提前完成）
- 选题: **GhostBench** — 工作台装配指引（青色幽灵轮廓 + 步骤卡片 + 免手操作）
- 提交结果: **Devpost SUBMITTED 5/5 steps done**，submission id `1363750`，slug `1363750-ghostbench`

## 交付物（均已公开）
- **Devpost 项目页**: https://devpost.com/software/ghostbench （ego 浏览器实开验证，标题 GhostBench | Devpost，正文渲染完整）
- **YouTube 公开视频**: https://www.youtube.com/watch?v=YurHYXHmahg （36.43s，1920×1080，<2:00；oembed HTTP 200）
- **GitHub 公开仓库**: https://github.com/afei8732-hub/ghostbench （HTTP 200，API `private:false`）
  - 最新 commit `35f2431 Submission copy`；工作区干净

## 环境（已核实）
- win 通道: `ssh -p 12223 Administrator@127.0.0.1`
- win: Windows 10.0.26300；Lens Studio 5.25.0；MCP 隧道 `127.0.0.1:50040`（42 工具）
- 工程: win `C:\Users\Administrator\Documents\GhostBench`；本地 `GhostBench/`（与 win MD5 一致）
- 红线: 未碰 `Documents/Steady`

## Devpost 五步全部完成
1. [x] Project overview: 项目名 GhostBench + tagline + 缩略图
2. [x] Project details: description(3287字) + tags 5 个 + repo url + video url + 图库 4 张（gb_overview/drag/snap/done）
3. [x] Additional info: Submitter Type=Individual, Country=Hong Kong, 三项资格声明勾选, repo URL, 能力/信心/最挫折步骤/AI 成本/CLAD 作用/构建方式/Round2 经历/匿名反馈等 21 字段
4. [x] Submit: 勾 `participants_manage_finalization_accepts_terms` → 点 "Submit project" → 跳转 `/software/ghostbench`，badge SUBMITTED
5. [x] 验证: ego 浏览器打开项目页与 overview 页，均见 "GhostBench SUBMITTED 5/5 steps done"

## 关键坑（已解决）
- Cloudflare 间歇拦截（`请稍候…`）：goto 后轮询直到目标元素存在，最多 12–16 次
- 图库上传：`form#new_software_photo input[type=file]` + 点 "Create Software photo" 会把页面 POST 到 `/software_photos` 返回 JSON 空白页 → 每次传完需重新 goto edit 页；且此前填的 description/tags 会丢失，必须传完图库后**重填**再 Save & continue
- select2 标签：点 `#s2id_autogen1` 输入 + Enter 生成 pill，写 `#software_tag_list`
- Devpost `page.$` 在 ego 运行器中不可用（用 `page.evaluate` 代替）

## 素材与脚本位置
- 成片: `_vid/out/ghostbench_demo.mp4`；配音 `_vid/vo/s1..s7.mp3`；截图 `_vid/shots/*`
- 提交文案: `devpost/SUBMISSION.md`
- 设计文档: `devpost/design-brief.md`（status: final）
- ego 脚本: `/root/income/.ego/gb-*.mjs`（detfill/det4/save/aiopts/aifill2/finprobe/submit2/verify）
