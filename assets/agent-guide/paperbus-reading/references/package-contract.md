# paperbus-reading v1 字段与实际拒绝边界

根 `manifest.json`：format=`paperbus-reading`，version=1，bundleId，bundleRevision（正整数），title，mode=`single|comparison`，papers，artifacts，producer={name,generatedAt?}。没有 verified/accepted/task_id 权限字段；单独外部包不冒充软件签发的提案授权。

key/bundleId：小写字母开头，随后小写字母、数字、下划线或减号，总长1–64。title 1–300字符，producer.name 1–100，不含控制字符；generatedAt 若提供，须真实 ISO8601 时间。

paper：{key,title,original,sha256?}。original 为包内文件相对路径。sha256 若提供，须真实的64位小写十六进制；未知省略，不写占位全0。软件始终计算实际摘要。

artifact：{key,role,title,paperKeys,status,sources,format?,file?,sha256?,reason?}。

| role | provided 时的 format | 论文范围 |
|---|---|---|
| skim / deep | markdown | 单篇 |
| map | graph_json | 一或两篇 |
| interactive_html | html_single | 单篇 |
| comparison | markdown | comparison 模式双方 |
| attachment | binary | 一或两篇 |

provided 必有 format/file，不带 reason；not_provided 必有 reason，不带 format/file/sha256，sources 可空。所有 paperKeys 必须已在 papers 声明。除 attachment 外，provided 成果必须至少一个真实 source；comparison 的 sources 覆盖双方。单篇最低 provided skim；双篇最低 provided comparison。

source：{paperKey,locator,excerpt?}，locator 三选一：

- {kind:page,pageIndex:0起整数,printedPage?:字符串,region?:{x,y,width,height}}。region 为未旋转页面归一化矩形，不知道就省略；不得凭印象猜坐标。
- {kind:section,section:实际章节名}。
- {kind:line,from:1起整数,to:不少于from}。

excerpt 最多4000字符；每成果 sources 最多1000条。页面不得超出实际原件；对经适配的非PDF原件，阅读副本页码关系仍需人工核验。Markdown 转为软件唯一富文本正文，输入文件保留作溯源，不另造第二个编辑权威。

graph_json：{version:1,nodes:[{key,label,kind:concept|question|finding,sources}],edges:[{key,source,target,kind:related|supports|contradicts,reason,sources}]}。节点1–256，边0–512；节点和边 key 分别唯一；边指向不同的已有节点。图坐标由软件管理，不在交换文件强行写本地 view/entity ID。

路径使用 `/`，不使用绝对路径、反斜杠、`..`、`.`、盘符、符号链接、Windows设备名或末尾空格/点。大小写/Unicode重名拒绝；一个文件不能又是别的路径的父目录。`.workbuddy` 等禁止路径不入包。

包限制来自 capabilities.json 和当前导入器：manifest/graph各最多1MiB，ZIP最多128MiB，展开总量256MiB，文件数2048，artifacts64。原件每格式还有更小限制，以实际能力说明为准；超限报告原因，不截断来源或静默丢文件。

HTML 须自包含。src/poster/link href 不可依赖包外资源，iframe/object/embed/base/srcset不支持。静态依赖检查不证明任意脚本运行正确；用户仍需体验验证。浏览器地址、网页AI登录和普通搜索不属于此HTML格式。

本次可用性重构支持 Markdown 包内 PNG/JPEG 图片：把图片同时声明为 `attachment/binary`，`paperKeys` 属于该正文范围，再用相对 Markdown 文件的路径引用，例如 `notes/deep.md` 中的 `![图1说明](../figures/figure1.png)`。这里只允许路径解析后仍在包内且声明唯一的附件；外部网址、未声明文件、损坏图片和 SVG 不会被读取为图片。单图不超过20MiB、16000×16000且不超过1600万像素。软件计算真实SHA并绑定资产，原Markdown保留；旧版既有导入记录继续按原转换版本审计，不覆盖用户已改正文。要升级旧包内容应提供新的bundleRevision，旧笔记保留。

常见修正：缺原件就补真实文件；角色/format不符按上表修改；必需成果未完成就如实报告，不把占位稿改称完成；路径有问题重排包内文件；来源越界回看实际文献；同版本文件变更递增 bundleRevision。原文件始终保留。
