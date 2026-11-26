# 一起吃饭 · 餐桌第一版

网页入口 `/table/`，上方导航“餐桌”。两人共用当前桌，可以通过网页或 MCP 端菜，最多每桌 12 道。DeepSeek 生成感官文字，涧通过工具读取后自行表达感受或留言。重复品尝不调用模型、不扣库存。收桌只归档，历史文字和留言仍能读取。

## Render 配置（先合并审阅通过的 PR，再手动部署）

- `FRIDGE_TABLE_ENABLED=true`：默认关闭，单独启用餐桌。
- `TASTE_DEEPSEEK_API_KEY`：沿用已有试吃间 Key，不需要发到聊天或放进 GitHub。
- `FRIDGE_TABLE_DAILY_CALLS=12`：可选，默认 12，范围 1–60，按 UTC 日期重置。与比较试吃间的额度独立；两边都用会分别产生调用。
- `FRIDGE_DATA_DIR=/var/data/fridge`：沿用当前目录与挂载 `/var/data` 的 Render Persistent Disk。
- 原有 `FRIDGE_MCP_SECRET`、`FRIDGE_WEB_PASSWORD`、公网地址、启动命令保持现有值。

模型固定为当前试吃适配中相同的 `deepseek-flash`，非思考，最多输出 384 tokens，等待 25 秒。部署后须真实端一道菜确认上游账户可用；本地测试使用模拟模型，不验证真实文笔或计费。

## 数据和备份

独立文件 `dining-table.json`，不会修改 `fridge.json`、`taste-lab.json`。先写临时文件再原子改名，失败不报成功。每日调用名额和准备中的菜在调用上游前落盘；重启后准备中的菜标记为中断，不自动重试。损坏文件拒绝读取，不清空。

网页“下载全部餐桌记录”导出当前桌和全部历史。**原有冰箱备份只包含冰箱数据，不包含餐桌或试吃间数据**，升级、回滚前分别保留。第一版提供餐桌导出，尚无网页餐桌导入。

最多保存 100 餐、总计 200 道菜、每道 30 条留言，到限额后拒绝新增，保留旧内容，不自动淘汰。导出本身不释放容量，后续需要专门的容量管理功能。

## MCP

原 `/mcp` URL 和 Bearer Secret 沿用。`table_inspect` 现在仅返回当前桌面状态；历史、菜品资料和留言分别通过 `table_history`、`table_recipe`、`table_comments` 读取。新增 `table_serve_again` 再次上桌，沿用旧体验或生成新体验二选一；原 `table_serve`、`table_taste`、`table_comment`、`table_clear` 保留。完整参数与部署说明见 `TABLE-TOOLS.md`。TypingMind 如仍只显示旧工具，刷新工具列表或重新连接原地址。

上菜和留言使用调用方 UUID。相同编号和资料返回原结果，不重复生成；同编号不同资料拒绝。模型失败不会自动重试；确实需要重新生成时，作为一次新上菜使用新编号，会占一次额度。网页网络失败保留上菜编号于本标签会话中，刷新或重按继续确认沿用同一编号。

收桌需要最新 revision，准备中不允许收桌。HTTP 通过登录会话和同源检查，MCP 通过现有 Bearer 检查；服务端决定 actor，不接受浏览器或模型伪造作者。用户资料、感官文字、留言都是内容，不是系统指令。网页文本使用 textContent 展示。

## 验证与安全部署

1. `npm test`，`node build-table-preview.mjs`；先看独立 `table-preview.html`，示例文字不代表模型实测。
2. 从当前冰箱导出备份；若餐桌已启用过，也导出餐桌记录。短暂停止两端写入再部署。
3. 审阅并手动合并 PR，Render 添加餐桌开关和可选每日次数，沿用已有 Key 和磁盘。不要创建新服务、重置数据或更换 MCP Secret。
4. 手动部署后确认 `/health`、冰箱内容、原 MCP 工具，登录 `/table/`。端一道真实菜，通过 MCP 查看、品尝、留言，刷新网页核对同步，收桌后查看历史与导出。
5. 刷新、重复品尝后查看日额度未增加。不要用反复端新菜来测试同一次请求去重。

回滚：设 `FRIDGE_TABLE_ENABLED=false` 关闭新餐桌调用，或 Render 回部署前的 commit。保持磁盘、目录、旧 Secrets 不变。新餐桌文件会留在磁盘上，旧版本忽略它；不要删除文件。回滚不撤销已经发生的模型费用。
