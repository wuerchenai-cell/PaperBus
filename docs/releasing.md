# 从源码构建 PaperBus 0.2.7

在安装了 64 位 Node.js 24 和 npm 的 Windows x64 上，进入仓库根目录。可以用 `node --version` 和 `node -p "process.arch"` 确认环境。首次构建需要从 npm 下载锁文件指定的依赖，并从 GitHub 下载对应版本的 Electron。

| 命令 | 结果 |
| --- | --- |
| `npm ci` | 按 package-lock.json 安装依赖 |
| `npm run typecheck` | 分别检查主进程和界面代码的类型 |
| `npm test` | 运行仓库中提供的测试。快照耗时测量是单独启用的用例 |
| `npm run build` | 将主进程、预加载脚本、工作线程和阅读界面编译到 dist |
| `npm start` | 从上一步的编译结果启动开发版 |
| `npm run desktop:windows` | 编译并打包，生成可直接运行的 out/PaperBus-win32-x64/PaperBus.exe |

自编译软件使用完整程序目录运行。再次打包前先移走已存在的输出目录，以保留可能放在其中的研究数据。开发模式的更新检查默认关闭，打包模式按程序内的正式仓库设置检查更新。维护自己的分支时，可把 `package.json` 中的 `paperbusReleaseRepository` 改为自己的发行仓库，或移除此字段以停用该分支的更新检查。

`src` 提供应用程序源码，`assets/agent-guide` 保存内置阅读加工指南，`assets/vendor` 与 `src/renderer/vendor` 包含带原许可的布局组件。离线公式识别适配器在 `src/main/formulas`，随 0.2.7 发布的标准版不含独立的模型权重和 Python 运行库。公开源码的编译、阅读、笔记、公式录入和导出都无需下载这些权重。

项目自有代码使用 [Apache License 2.0](../LICENSE)。构建出的桌面目录中会附带项目许可、第三方声明和中文阅读说明。官方 Windows 下载包及 SHA-256 见[发布页](https://github.com/wuerchenai-cell/PaperBus/releases/tag/v0.2.7)。如需按正式版本发布，见[发布约定](../RELEASING.md)。已有候选文件清单的维护者也可按 `npm run package:windows -- <候选目录> <candidate.json> <candidate.inventory.json> <新输出目录>` 生成带完整性核验的 ZIP。
