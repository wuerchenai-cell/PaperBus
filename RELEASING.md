# 发布后续 Windows 版本

桌面端读取 `wuerchenai-cell/PaperBus` 的 GitHub Releases。以下约定让已安装的 0.2.7 及后续兼容版本能发现更新。

1. 为新版选择更高的三段版本号。程序实际读取的 `package.json` 中，`version` 须与发布版本相同，`paperbusReleaseRepository` 须为 `wuerchenai-cell/PaperBus`。
2. 在新建研究项目和旧项目副本上核对打包结果。制作完整的 Windows ZIP 并生成 SHA-256。保持项目数据、账号、本机配置和未获再分发授权的组件在公开包以外。
3. 创建 Release 草稿。以 0.2.8 为例，标签须为 `v0.2.8`，x64 文件名须为 `PaperBus-0.2.8-windows-x64.zip`。不要覆盖旧版同名标签或附件。
4. 上传 ZIP 和 `SHA256SUMS.txt`。核对 GitHub 返回的文件大小、SHA-256 和上传状态，再将它发布为最新正式版。更新检查读取 `/repos/wuerchenai-cell/PaperBus/releases/latest`；预发布、草稿或缺少适用架构文件的版本不会作为可下载更新提示。
5. 用上一版检查更新，确认提示含正确版本和 Windows 文件名，点「去 GitHub 下载」应打开该版本发布页。下载、比对摘要，用新版打开旧项目副本，再确认同一新版手动检查时显示已是最新。

在 PowerShell 中可执行 `Get-FileHash -Algorithm SHA256 .\PaperBus-0.2.8-windows-x64.zip`，将结果与该次发行附带的校验文件对照。版本号和文件名请按实际发行填写。

桌面程序之外，每次正式发布应提供对应的完整源码。源码提交包含锁文件和许可证；从该提交运行一遍 README 的编译步骤，再为同一提交附上源码 ZIP 和 SHA-256。0.2.7 的不可变源码标签为 [source-v0.2.7](https://github.com/wuerchenai-cell/PaperBus/tree/source-v0.2.7)，首次发布的程序标签 v0.2.7 继续保留。
