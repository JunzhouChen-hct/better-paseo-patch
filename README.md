# Better Paseo Patch

[English](README-en.md)

Better Paseo Patch 为官方 Better Paseo 提供一个整包，包含三项改动。

- **LaTeX 公式渲染**在已完成的回复中显示行内、块级和表格公式。
- **回复底栏间距**在底栏和下一条用户消息之间留出间距。
- **增强提问气泡**在桌面端和网页端让操作栏常驻，有本轮记录时可展开 Token 明细，并保留原生图片和附件预览。

保留最近五个版本的补丁包。插件会根据本机 Better Paseo 的版本自动选择对应的包。

## 安装与使用

需要 Paseo 0.18 或以上、Node.js 22 或以上，以及官方 Better Paseo。在 Paseo 守护进程所在机器运行以下命令。

```bash
paseo plugin install github:JunzhouChen-hct/better-paseo-patch:better-paseo-patch
```

打开「设置 → 插件 → Better Paseo Patch」。点击「应用补丁包」一次应用三项改动，点击「回退补丁包」还原同一次安装的官方文件。两种操作都会重载 Better Paseo。官方安装被更新后，可在这里检查并应用新版对应的包。

保持 Better Paseo 的「回复使用插件 Markdown」开启，以使用公式渲染和回复底栏间距。行内公式可用 `$…$` 或 `\(…\)` 标记。块公式可使用 `$$…$$`、`\[…\]`、`math` 代码块或独立的 `\begin{align}…\end{align}` 等环境。

回复完成后，`s_z = 1.001-1.006`、`x² + y² = z²` 和 `\frac{1}{2} + 1` 等常见写法可直接识别。公式支持 `\ce{…}` 化学反应、`\SI{…}{…}` 常用单位，以及同一回复里用 `\tag` 编号和 `\label` 标记的公式引用。需要保留字面文本时，可放进行内代码。
