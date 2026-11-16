# 餐桌试吃比较页（先选模型）

这是独立试吃间，入口 `/taste-lab/`，也可从冰箱页面底部“餐桌试吃”进入。和冰箱共用一个 Render 服务、同一个网页登录口令；不需要新 compute。它只向模型发送表单里的菜名、主要食材、调味和可选做法，不读取或扣减冰箱食物，不改便签、日记、备份格式或 MCP 工具。

## 先看无需部署的预览

运行 `node build-taste-preview.mjs`，用浏览器打开生成的 `taste-preview.html`。这是离线流程预览，三份文字是手写示例，没有调用模型，不代表任何模型效果，不记录真实耗时、费用，也不保存试写内容。正式页面也有相同的“先看示例”按钮。

## 准备模型 API

第一版支持下面三家；至少配置两家，才能公平对比。使用按量付费的 API Key，不是聊天会员或 Coding Plan。Key 只填到 Render 的 Environment，不要放进 GitHub、网页或聊天。

| Render 环境变量 | 用途 |
| --- | --- |
| `TASTE_LAB_ENABLED` | `true` 才允许实际调用；未设置或 `false` 时不读写试吃文件，不调用模型 |
| `TASTE_QWEN_API_KEY` | Qwen 的 Model Studio API Key；第一版模型固定 `qwen-flash` |
| `TASTE_QWEN_BASE_URL` | 可选。默认新加坡 `https://dashscope-intl.aliyuncs.com/compatible-mode/v1`。如果控制台给出新的工作空间域名，请填该工作空间、同地区的 OpenAI 兼容 base URL，末尾不要加 `/chat/completions` |
| `TASTE_DEEPSEEK_API_KEY` | DeepSeek API Key；模型固定 `deepseek-flash` |
| `TASTE_GLM_API_KEY` | 智谱 BigModel 国内平台 API Key；模型固定 `glm-4.7-flash`，不是带 X 的付费型号 |
| `TASTE_LAB_DAILY_CALLS` | 可选，默认 `12` 次上游请求／UTC 日；至少等于已配置模型数，最多 `60`。配三家时默认每天最多四桌，每桌三次请求 |

已有的 `FRIDGE_DATA_DIR=/var/data/fridge`、磁盘挂载 `/var/data`、`FRIDGE_MODE=persistent`、冰箱口令和 MCP 密钥保持原值。没有持久存储的 demo / 本地预览禁止付费请求，即使错误填入了 Key 也不放行。

Qwen 不同地区的 Key 和 URL 需要配对。可用地址限于官方 DashScope 域名和阿里云各地区工作空间域名，不接受任意代理 URL，防止把试吃页变成模型转发网关。模型固定，不接受浏览器传入模型、URL、密钥、系统提示词或生成参数。若平台已停用某个模型，需要先核对官方文档并修改后端适配器；不会偷偷切换到更贵的型号。

接入参考（应以配置时控制台及官方文档为准）：

- [Qwen 的 OpenAI 兼容调用](https://www.alibabacloud.com/help/en/model-studio/compatibility-of-openai-with-dashscope)
- [DeepSeek 的思考模式开关](https://api-docs.deepseek.com/guides/thinking_mode/)
- [GLM-4.7-Flash](https://docs.bigmodel.cn/cn/guide/models/free/glm-4.7-flash)

## 试吃怎么比较

1. 填同一道菜的资料，点击“端上来尝尝”。所有已配置模型各请求一次，使用相同系统提示词和菜品资料，关闭思考，最多输出 384 tokens。
2. 后端并行请求，随机打乱结果，网页先只得到 A/B/C、正文和随机 ID。模型身份、耗时、用量和估算费用在选择前都不返回。模型有时可能自报身份，这属于生成结果，提示词会要求避免，不能保证绝对盲测。
3. 可以先“复制给涧”，让他读相同的匿名文字。选中一份后揭晓；也可“都不选，直接揭晓”。首次选择会保存，揭晓后不能改票，避免看见模型名字后改变盲选记录。
4. 揭晓后显示实际请求的模型 ID、从后端发出请求到收到完整响应的时间、上游返回的 token 用量和估算费用。这里不是首字延迟，也不包括浏览器到 Render 的时间。
5. 下载 JSON 留存比较记录。对番茄炒蛋、麻辣火锅、椰子冰淇淋各做一轮，按具体感官、食材忠实程度、套话多少来选。不要把离线示例当成实测。

费用估算按非缓存参考单价计算：Qwen 新加坡输入／输出 $0.05/$0.40、DeepSeek 峰时 $0.30/$1.20、GLM Flash $0/$0，每百万 tokens。缓存、峰谷、地区、平台调价和税费会导致实际账单不同。返回了用量的截断结果仍记录该用量；未取得用量的失败请求显示“费用未知”，不当成零费用。平台实际账单才是准数。这些参考价不是美元支出的硬上限。

## 计费与保存边界

- 默认关闭；网页登录后才可调用，POST 还检查同源。MCP Bearer 不能代替网页登录调用试吃 API。现有 `/mcp` 和 `/health` 保持原行为。
- 整个服务同一时间只处理一桌。每家最多等待 25 秒，最多读取 100 KB 响应；默认关闭思考，无自动重试，不提供模型自动降级或自动扩展输出。
- 开始前先把当日调用次数和这一桌编号写到独立磁盘文件，再向上游发送请求。超时和失败都计入次数，因此该限制控制请求次数，不能当成精确账单额度。还可在供应商控制台设置余额提醒或消费限制。
- 同一份资料的网络重试使用同一个编号，返回原记录，不重复发请求。在页面内不要为了重试修改输入。刷新后从历史打开这一桌即可；重新点击生成新的一桌是一次新的主动调用。
- 重启时，未完成的记录标记为中断，不自动再发付费请求。若网络断开但服务仍在运行，后端会继续保存本次结果，稍后可从历史查看。
- 单独保存在 `FRIDGE_DATA_DIR/taste-lab.json`，原子的临时文件＋改名写入，最多保留最近 30 桌；更早的记录应提前下载导出。不会保存 API Key，也不会写入 `fridge.json`。
- 原冰箱备份按钮仅备份冰箱数据，不包含试吃文件；试吃记录使用本页下载按钮逐桌导出。盲测未揭晓时导出也保持匿名，揭晓后可再下载含模型信息的版本。
- 文件损坏时停止试吃并保留原文件，不自动清空，不影响 MCP 和冰箱功能。此实现沿用单个 Render 实例＋单块持久磁盘，不支持多实例同时写同一份文件。

## 部署与回滚

先审查 PR 并导出冰箱完整备份，再合并，在**原 Render 服务**中设置至少两家 Key 和 `TASTE_LAB_ENABLED=true`，保存后部署最新提交。需要先看页面再接模型时，先保持开关为 `false`；无 Key 时页面和手写示例仍可访问。不要新建服务、删除磁盘、改变原密钥或导入旧冰箱备份。

部署后确认原 `/health` 仍是 `persistent` / `disk`，原网页和 MCP 能正常查看原内容，再进入 `/taste-lab/`。先做一桌，选择后核对模型、耗时和 token 用量，并在上游平台看是否只有每家一次请求。刷新记录、重启后重新打开记录，确认没有自动生成或重复消费。

快速停用：把 `TASTE_LAB_ENABLED` 改成 `false`。代码回滚：在同一 Render 服务部署上一个提交，保留磁盘和所有原配置；不要覆盖 `fridge.json`。停用或回滚不会删除 `taste-lab.json`。已经发给上游的请求可能仍计费，停用不会撤销已发生的请求。

## 验证范围

`npm test` 包含原有 MCP／会话／备份测试，以及带模拟上游的试吃测试：匿名与揭晓、持久保存、限次与并发、失败及超时、请求去重、同源和登录边界、Key 不泄露、损坏文件保留、原冰箱数据不变。

未配置真实 API Key 时，这些验证不代表已经完成真实模型调用、延迟测速或文笔比较。模型表现须在部署后用真实上游验证。

## 模型失败的排查（含 Qwen）

揭晓前仍只显示匿名通用失败提示，不通过状态码或错误类别暗示模型。揭晓后，新记录会显示安全分类、HTTP 状态和白名单内的标准错误码：鉴权、付款状态、配额、限流、模型/路径、权限、请求参数、服务故障、超时、连接、输出截断、过滤及返回格式异常。不会保存或回传上游原始错误正文、任意错误码、响应头、请求 URL 或 API Key。

旧失败记录没有保存 HTTP 错误码，不能从旧记录反查，也不会自动重试它；升级只改善后续新试吃。原有记录、投票和每日次数保留。

Qwen 的 Key、地区和 Base URL 必须配套。默认是新加坡；在阿里云控制台核对地区后，按需在 Render 设置 `TASTE_QWEN_BASE_URL`：

| Key 地区 | OpenAI 兼容 Base URL |
| --- | --- |
| 新加坡 | `https://dashscope-intl.aliyuncs.com/compatible-mode/v1` |
| 美国（Virginia） | `https://dashscope-us.aliyuncs.com/compatible-mode/v1` |
| 北京 | `https://dashscope.aliyuncs.com/compatible-mode/v1` |

如果控制台给出工作空间专属域名，使用同地区控制台的完整 Base URL，末尾不要再加 `/chat/completions`。不要凭账户所在国家猜 Key 地区，也不要改 Render 的 `FRIDGE_PUBLIC_ORIGIN` 来解决模型地区问题。地区匹配后仍需核对 qwen-flash 在该地区的可用性和账号权限，不自动换模型。

官方参考：[Base URL 与地区](https://www.alibabacloud.com/help/en/model-studio/base-url)、[错误码说明](https://www.alibabacloud.com/help/en/model-studio/error-code)。401 不一定表示 Key 拼错，也可能是 Key/地区/套餐接口不匹配；403 Arrearage 指向付款状态，429 需要区分配额和限流。不要根据当前的通用失败提示盲目充值。
