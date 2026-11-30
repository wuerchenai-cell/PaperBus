# PaperBus

PaperBus 是一款在 Windows 上阅读论文、整理证据和记笔记的桌面软件。可以把同一篇论文打开两次，在画布上将方法和结果并排比较，也可以从笔记里的摘录回到 PDF 原页。论文、笔记和研究项目存放在本机。

## 下载并开始阅读

1. 打开[最新正式版](https://github.com/wuerchenai-cell/PaperBus/releases/latest)，在页面底部的 **Assets** 中选择文件名以 **windows-x64.zip** 结尾的下载包。适用于 Windows x64。
2. 把 ZIP 完整解压到一个可写的新文件夹，双击 **PaperBus.exe**。请保留同目录的 resources 等文件。
3. 第一次使用可以新建研究项目，将 PDF 拖入画布。已有项目可从「文件 → 打开研究项目…」打开原项目目录。程序旁的《PaperBus使用说明.md》介绍了阅读、摘录和保存。

## 更新现有软件

从 0.2.7 开始，打开软件时会检查此仓库的最新正式版。发现适用的更新时，点击「去 GitHub 下载」进入该版本的发布页，也可以选「稍后」。手动检查入口在「帮助 → 检查更新…」。

更新前先备份研究项目，关闭旧版，把新包完整解压到另一个文件夹，再在新版中打开原项目。保留原有项目目录、便携数据和旧程序，直到确认阅读位置与笔记都能找回。使用 0.2.6 的读者请通过上方链接手动完成第一次升级。

0.2.7 的公开下载包支持输入或粘贴公式。截图转公式所需的离线识别模型未随包分发。

## 下载源码并自行编译

使用 Windows x64、64 位 Node.js 24 LTS 和 npm。首次安装依赖和打包需要联网访问 npm 与 GitHub。可下载[0.2.7 完整源码 ZIP](https://github.com/wuerchenai-cell/PaperBus/releases/download/v0.2.7/PaperBus-0.2.7-source.zip) 并解压，或检出与发布包对应的源码标签。

```powershell
git clone --branch source-v0.2.7 --depth 1 https://github.com/wuerchenai-cell/PaperBus.git
cd PaperBus
npm ci
npm run typecheck
npm test
npm run desktop:windows
```

双击 `out/PaperBus-win32-x64/PaperBus.exe`。移动软件时请保留整个文件夹。日常开发也可执行 `npm run build`、`npm start`。从 ZIP 解压的读者直接在含有 `package.json` 的目录运行上述 npm 命令。

[中文阅读教程](docs/reading.md) · [构建和发行细节](docs/releasing.md)

## 开源许可证

PaperBus 自有代码和文档采用 [Apache License 2.0](LICENSE)。第三方代码、字体和其他依赖沿用各自的许可证，详见 [NOTICE](NOTICE)、[第三方声明](THIRD_PARTY_NOTICES.txt) 和 [Dagre 来源](src/renderer/vendor/dagre/provenance.json)。源码含离线公式识别适配器，自行编译桌面软件无需模型权重。
