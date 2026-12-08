# 校园日历

给大学生，尤其是班长用的「日历 + 提醒事项」网页应用。苹果液态玻璃风格，手机优先。

**在线使用：<https://renjingfenggmwz-cmd.github.io/campus-calendar/>**

手机上用 Safari 打开，再「添加到主屏幕」，就能像 App 一样使用。详细步骤见 [手机使用指南.md](手机使用指南.md)。

## 能做什么

- **一天是一个 24 小时圆环**：每个安排是一颗胶囊，一眼看出哪里有空。
- **月历**：每天有哪些安排，用颜色区分。
- **待办**：截止时间、子任务、逾期提醒。
- **手动添加**：右上角 ＋ 新建日程或待办；在日程、月历、待办列表里点任何一项都可以修改、删除（重复日程可只删一次）。
- **教学周与学期向导**：在「设置 → 学期与校历」可设置开学周一、总周数、节次时间和放假/调休，课程按教学周自动展开并支持单双周。
- **四种身份标签**：学业、截止、班务、生活。
- **导出**：.ics 日历文件（可导入苹果日历、Google 日历），以及 JSON 备份。
- **外观**：背景颜色、深浅和玻璃质感都可以调。

## 数据和隐私

- 所有数据**只存在你自己的浏览器里**（IndexedDB），不会上传到任何服务器。
- 换手机、清除 Safari 网站数据会丢失数据。
- 所有设置都在右上角的齿轮「设置」里：外观、学期与校历、教务课表与考试导入（树维 EAMS / 上财）、Canvas 同步、AI 秘书、JSON 备份与恢复、导出系统日历，以及「清空日程」（只保留 Canvas 同步的内容）。

## 目前的限制

- **Canvas 同步**：设置 → Canvas 同步，填学校网址和访问令牌即可。浏览器不能直接读取 Canvas，所以请求会经过一个只读转发服务（源码 `server/canvasProxy.ts`）。在线版用的转发服务由仓库变量 `CANVAS_PROXY_URL` 指定；自己部署见 [deploy/部署说明.md](deploy/部署说明.md)。
- **AI 秘书**：设置 → AI 秘书，填自己的 DeepSeek API Key（会先查余额验证）。请求从浏览器直接发给 DeepSeek，不经过转发服务。
- **数据导出与备份**：「设置 → JSON 备份与恢复」支持导出和合并/覆盖恢复（不含密钥与背景图）；「设置 → 导出到系统日历」支持 `.ics` 导出。

## 开发

```bash
npm install
npm run dev        # 本地预览：http://localhost:5173
npm run dev:phone  # 同一 Wi-Fi 下手机访问
npm test           # 运行测试
npm run build      # 打包
```

推送到 `main` 分支后，GitHub Actions 会自动测试、打包并发布到 GitHub Pages（见 `.github/workflows/deploy.yml`）。

技术栈：Vite + React + TypeScript + Dexie（IndexedDB）+ Zod。液态玻璃的材质和折射来自 [Glasswork](https://github.com/kubai087/glasswork)（MIT，见 `src/ui/glass/glasswork/`）。设计说明见 [DESIGN.md](DESIGN.md)。
