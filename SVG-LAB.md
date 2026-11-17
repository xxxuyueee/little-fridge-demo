# 图案试画间 · Recraft 真正 SVG 生成

入口 `/svg-lab/`，首页页脚“图案试画”。网页沿用现有口令和会话，仅登录者可调用；POST 要同源。不新增 MCP 付费绘图工具，原 `/mcp` 和冰箱／餐桌数据保持原逻辑。

## Render 配置

在现有小冰箱服务 Environment 添加（不要把值发到聊天或提交 GitHub）：

- `SVG_LAB_ENABLED=true`
- `RECRAFT_API_TOKEN=<已保存的 Recraft API token>`

沿用 `FRIDGE_DATA_DIR=/var/data/fridge`、Persistent Disk、原 MCP Secret、网页口令、Root Directory 与启动命令。Key 是 Recraft 的 API token，API units 与网页订阅积分不同。无需新建服务或购买另一份 compute。

默认关闭。只在用户点击生成后调用，不在启动、查看配置、历史、选图或下载时调用模型。未配置或体验模式不能调用付费 API。

## 第一轮怎么测

1. 先审阅合并 PR，再手动部署 Render 最新 commit，检查旧冰箱和 MCP。
2. 登录 `/svg-lab/`，确认“真实生成已启用”。“看看交互示例”始终是旧手写 SVG，不代表 Recraft 实测。
3. 选择 V4 Styles Vector，上传一张风格参考 PNG／JPEG／WebP（本页上限 2 MB；官方输入短边建议至少 256px）。填写“牛奶盒”和具体描述，默认更贴近参考。
4. 点生成两版。首次参考风格按 105 units（$0.105）预留，返回可复用 style_id 后，相同参考与匹配模型族后续按 100 units 预留。
5. 比较、点图放大、选择、下载 SVG。后台将实际 SVG 保存到磁盘，不依赖约 24 小时后失效的上游 URL。
6. 再试洋葱与生虾；先看少量真实结果再决定是否批量生成。可编辑 SVG 不保证提供语义化“包装／内容物”图层。

## 固定预算与费用

本次页面总预算固定 **5000 units = $5**，不每日重置，不提供网页清零或增加额度接口。调用前把请求编号、费用预留和 preparing 状态落盘；重复编号和原资料返回原记录，不重复请求。

固定 `n=2`、`size=1:1`、`response_format=b64_json`。模型白名单：

| 页面模型 | API model | 单张 units |
| --- | --- | --- |
| V4 Styles Vector | recraftv4_styles_vector | 50 |
| V4.1 Vector | recraftv4_1_vector | 80 |
| V4 Styles Pro Vector | recraftv4_styles_pro_vector | 120 |

首次参考风格另预留 5 units；Styles 必须有参考图。风格 ID 按参考图哈希和模型族匹配复用，页面不允许填写任意风格 ID 或远程参考 URL。参考图只在生成调用中发给 Recraft，服务器记录哈希与返回风格 ID，不持久保存参考原图。

Recraft 返回有效整数 `credits` 时按实际报告调整本页额度；未知费用、超时、HTTP 错误、重启中断保留整轮预留，不默认免费。若实际报告超过预估，停止后续生成，需先核对官方账单和价格。部分结果会保存可用图片，但不自动补画。

**这是本页账本，不是 Recraft 实时钱包或平台级账单封顶。** 其他地方使用同一个账号也会消耗余额。价格改变或未知上游扣费无法由本页保证；记录保守预留可能大于真实花费。重启不会恢复预算，回滚保留整个 svg-lab 目录，不要删除 state.json 来“重置”。等待超过 120 秒会中止等待，但上游仍可能计费。

## 数据和导出

`FRIDGE_DATA_DIR/svg-lab/state.json`：预算账本、最多 60 轮、选择结果、提示词、参考哈希和风格缓存。每张图片 `svg-lab/<UUID>-<0或1>.svg`。单图上限 2 MB，上游 JSON 上限 6.5 MB。

临时写入再原子改名。损坏文件拒绝读取，不清空；重启的 preparing 改为 interrupted，不自动生成。成功 SVG 的 SHA-256 在读取下载时核对。网页“导出试画记录”只含元数据，不含图片和参考原图；图片须另行逐张下载，服务器完整备份需包含整个 svg-lab 目录。不会覆盖原 `fridge.json`、`dining-table.json` 或试吃数据。

## SVG 与访问控制

输出通过 saxes XML 解析和静态元素／属性白名单后重新序列化。禁止 DTD、脚本、事件属性、foreignObject、外部引用、嵌入位图、use 及不支持的动态内容；允许基础路径、几何、分组、内部渐变、clipPath、mask 和安全样式属性。兼容 version、xml:space 和简单 class/id/元素 CSS 规则；仍拒绝外部资源、CSS @ 规则及不支持的属性。部分有效但超出白名单的 SVG 也会被拒绝，仍可能计费，不自动重试。

预览用图片元素，不把模型 SVG 作为网页 DOM 注入；图片路由需登录，额外设置 sandbox CSP。下载的也是检查后的静态 SVG。Key 仅放在服务端请求头，不保存上游原始错误正文、临时 URL 或响应头。图片本身和描述是用户内容，不当成系统指令。

## 验证、部署和回滚

`npm ci`、`npm test`、`node build-svg-lab-preview.mjs`。本地测试用模拟上游，验证不能代表真实账号权限、模型画风、速度或扣费；需要部署后做第一轮真实测试。另已通过浏览器→真实本地 HTTP 后端→模拟 Recraft 的完整流程，生成一次后重载、选择和下载不增加上游调用。静态资源读取的异步错误也统一返回 HTTP 错误，避免缺失资源使服务退出。

先保留冰箱与已有餐桌各自备份，再手动合并和部署。Render 添加两项环境变量，保持原 Secrets 与磁盘不变。回滚可将 `SVG_LAB_ENABLED=false` 禁用新生成，或回退到之前 commit，原 svg-lab 目录保持不动；已产生的官方费用不会回滚。

## 本次核对的官方依据

- https://www.recraft.ai/docs/api-reference/models/recraft-v4-styles （模型、style_id、data URL、费用）
- https://www.recraft.ai/docs/api-reference/models/recraft-v4-1 （Vector model）
- https://www.recraft.ai/docs/api-reference/image-inputs-and-results （b64_json 原始字节）
- https://www.recraft.ai/docs/api-reference/pricing （units 与计价）
- https://www.recraft.ai/docs/api-reference/appendix （SVG aspect ratio 与临时文件期限）


## SVG 检查失败后的处理

新生成会先将解码后的原文件写入 `<UUID>-<slot>.source.svg` 隔离保存，再检查和保存显示文件。原文件不提供网页读取、预览或下载路由；只有检查后的 SVG 可以显示。完整服务器备份应包含原文件。原文件的大小、SHA-256、来源记录在原账本中；不改变既有费用记录。

失败提示区分连接、返回格式、解码、检查和磁盘保存阶段；只显示安全的错误代码和元素／属性名称，不显示上游错误正文或属性值。正常 SVG 仍可能包含白名单外元素；不要为了绕过检查直接将它嵌入网页。

“重新检查已保存文件”仅运行本地解析与保存，绝不调用 Recraft，不产生模型费用。重启后也可继续。旧版失败轮次可能没有保留原文件；如果能从 Recraft 获得原 SVG，可在该轮导入最多两份、每份 2 MB。手动导入会标记来源，无法验证为当时的上游返回。没有原文件时无法自动找回旧输出；不要用再次生成代替恢复。恢复入口同样要求网页登录和同源 POST。

此修复无需新增环境变量、迁移或重置数据。手动合并并部署后，先打开旧失败轮次检查恢复选项，保留原 105 units 记录。回滚前备份整个 svg-lab 目录；回退代码仍保留已有文件与费用。
