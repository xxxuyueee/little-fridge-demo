# 共享清单

网页入口 `/todo/`，买菜／其他分类、关键词搜索、添加／编辑／完成／恢复／移除、每页 20 条。网页与 MCP 使用同一份数据；页面文案采用涧在 `copy/future-copy.json` 的 TD 系列定稿。

## 部署与回滚

无需新增环境变量或 Key。沿用现有 `FRIDGE_DATA_DIR=/var/data/fridge`、挂载 `/var/data` 的 Persistent Disk、网页登录口令和 MCP Bearer Secret。合并本 PR 后手动 Deploy latest commit；不要创建新磁盘或改挂载路径。

部署后进入清单，加一条并请涧用 `todo_list` 查看；再完成它、刷新确认。原有 MCP URL 与 Bearer 配置保持不变。部分 MCP 客户端会缓存工具列表，若看不到新工具，刷新工具列表或重连一次即可。

回滚到上个部署即可，保留磁盘及全部环境变量。旧版本忽略新增的 `todo-list.json`；再次部署新版本会继续读取它。无数据迁移，无重置，也不改冰箱／餐桌／日记文件。

## 存储与备份

独立文件 `$FRIDGE_DATA_DIR/todo-list.json`，串行修改、临时文件原子替换。移除是软删除，导出仍保留历史条目与请求记录。写入失败不会更新内存状态；读到损坏文件返回错误并保留原件，不自动新建空清单。

清单页的「导出清单」或登录后的 `GET /api/todo/backup` 导出完整清单数据。旧的冰箱导出仍只覆盖冰箱；多模块统一备份／恢复另列待办。当前没有清单导入或清理界面。上限 5000 条记录（含移除项）、20000 次写操作记录、16 MiB；达到上限拒绝新增写入，保留已有数据与导出入口。

网页使用原有 owner session。所有 `/api/todo/*` 均需登录，POST 还需同源；MCP 沿用原 Bearer 鉴权，体验版禁用正式清单。无公开清单读取／写入入口。内容均按文本渲染。

## MCP 与 token

- `todo_list`：默认未完成前 10 条；分类 `shopping/other/all`，状态 `open/done/all`，关键词 `query`，`offset`／`limit`（最多 30）。返回 ID、标题、版本和必要的数量／日期，不默认带备注。相同查询的 `sinceRevision` 未变化时仅返回 revision 和 unchanged；更换筛选时不要沿用它。
- `todo_get`：按 ID 取完整记录和备注，按需读取。
- `todo_add`：一次 1–20 条，减少往返；不自动合并同名事项。
- `todo_update`：ID + expectedVersion + changes。`done:true` 完成、`false` 恢复。
- `todo_remove`：ID + expectedVersion，移除。

写操作需 UUID `requestId`；同一操作重试使用同一个编号与资料，返回原结果。资料变更或版本冲突返回 409，先重新读取再决定修改。网页在发送前保存待发操作到当前标签页的 sessionStorage，断网或响应丢失后手动重试；刷新也保留这笔请求，不自动重放。已成功写入但响应丢失的操作不会重复添加。

清单模块不调用模型，不自动购买、不改库存，也不发送新提醒。涧在聊天中读写工具所用的 token 仍计入所在客户端正常对话。

## 验证

`npm test` 包括持久化重启、精简返回／搜索／分页、完成恢复、软删除、UUID 重试、并发版本冲突、非法输入、磁盘故障／损坏文件、网页登录／同源限制和原 MCP 鉴权。

`node verify-todo.cjs` 使用本地真实后端和 Playwright，覆盖添加／编辑／分类／搜索／完成恢复／移除、响应丢失后刷新重试、MCP 并发修改、分页，以及 1200／390／320 px 布局。未访问生产数据或调用付费模型。
