# 餐桌工具：当前桌面、历史和再次上桌

本轮只调整餐桌的工具返回、历史查询和再次上桌。冰箱、菜单、清单、日记等其他模块的返回优化列入后续，不在本轮改变。

## 工具契约

| 工具 | 参数与返回 |
| --- | --- |
| `table_inspect` | 无参数。返回 revision、hasFood、canClear、当前 dishes（id、name、status、tastedBy）。不查历史、不返回体验／留言／做法。旧的 mealId 参数改用独立查询。 |
| `table_history` | 默认 Irvine 当地最近 30 个日历日（含今天），每页 10 条。query 按菜名关键词搜索，from/to 为含首尾日的 YYYY-MM-DD，offset/limit 分页，limit 最多 30。items 每项严格只有 id 和 name；另有 total、offset、hasMore。列出已生成好体验的菜，也包含当前桌面上已保存的菜。 |
| `table_recipe` | id 或 name 二选一。按 ID 或唯一的完整菜名读取菜名、食材、调味、做法，必要时有 sourceDishId；不带体验或留言。明确选择可读取早于 30 天的菜。 |
| `table_comments` | 单独按 id、query（留言关键词）、from/to 搜索，offset/limit 分页。无 ID 时默认最近 30 天；指定 ID 且不填日期时查该菜全部日期。只返回选中的留言及定位字段。 |
| `table_serve` | 原参数；每道新菜以新 UUID requestId 生成一次体验。现在返回简短 id、status、actor，失败时有 error；需要味道时调用 table_taste。 |
| `table_serve_again` | requestId + id 或 name + experience。reuse 沿用原文、禁传 changes，不调用模型、不占每日生成次数；new 可以传 changes（name/ingredients/seasoning/method）生成新体验。返回简短结果和 sourceDishId。 |
| `table_taste` | id。返回 id、name、text，仍标记调用方尝过，不调用模型。不附带留言和完整菜品对象。 |
| `table_comment` | 原参数，返回 id、commentId、saved。重试同 UUID 不重复留言，不再回显整道菜。 |
| `table_clear` | 原 expectedRevision，收桌只归档；准备中不能收桌。 |

同名菜不自动猜测：recipe / serve_again 返回 `status:"choose"`、最多 10 个仅含 id/name 的候选，以及 hasMore；未写入上菜记录、未预留额度、未调用模型。候选过多时用 history 搜索和分页取得 ID，再按 ID 操作。

所有历史时间限制只影响默认返回范围，不删除或过期原记录；明确日期或 ID 可以访问更早的内容。当前桌面不受 30 天限制。历史列表首次不附日期、食材、体验或留言。

## 再次上桌的数据与重试

每次再次上桌建立一个新菜品 ID 和本次时间、作者，保存 sourceDishId 和 experience。沿用旧体验时原样复制文字；旧的 tastedBy 和留言不带入新菜，原菜及原留言保持不变。新体验保存新的食材／做法和新文字；失败也不覆盖原菜。

请求编号先持久保存再生成。重复请求先查已存编号，再解析菜名，所以即使再次上桌后出现了新的同名菜，重试也仍返回原结果。同编号改变 source / experience / changes 拒绝。模型失败、中断或未知结果不自动再生成。

网页有两个入口：「沿用旧体验，再上桌」直接复用；「改一改，生成新体验」先填入原资料，可编辑后主动提交。网络结果不明保留请求；刷新仍使用同一 UUID，免费复用在没有模型 Key 的情况下也能继续确认。浏览器无法保存请求编号时不发送上菜请求。

每日生成额度仍按 UTC 日期重置；历史日期筛选按 Irvine 日期，两者用途不同。没有模型 Key 时仍可查看已有餐桌和复用旧文字，生成按钮关闭。FRIDGE_TABLE_ENABLED 关闭时餐桌整体关闭。

## 网页、访问控制与部署

网页当前状态 `/api/table/state` 仅返回当前这一桌的完整展示资料，不夹带整个历史；按 dishId 或兼容的 mealId 明确读取所选记录。历史 `/api/table/history` 与留言 `/api/table/comments` 为独立登录后 GET；写入沿用同源 POST。MCP 保留原 Bearer 鉴权，服务端决定 actor。新上桌自动通知沿用旧的 dishes 分类和请求 ID 去重。

无需新增环境变量、依赖或 Key，原 MCP URL／Token 和 Persistent Disk 不变。合并后手动部署，刷新 MCP 工具列表。先打开餐桌，确认 inspect 只有当前桌面；查历史并按 ID 复用一次，对比生成次数不变；如需真实验证新体验，再主动提交一次生成。

存储继续使用 dining-table.json version 1，只为新再次上桌记录增加可选来源字段和重试指纹，旧文件无需重置。旧版本读取器可忽略这些字段，回滚上一部署时保留磁盘与环境变量。备份入口仍导出完整记录，不受查询日期影响。

本轮不提高或清理容量：仍是 100 餐／200 道、每桌 12 道、每道 30 条留言、文件 3 MiB；复用也会占一个新菜品记录。满时拒绝新写入，不删旧菜；导出不自动腾空间。长期归档／容量管理另做。

## 验证与返回量

`npm test` 包含已有功能回归及 `tests/table-history.test.mjs`：精简返回、独立历史和留言、Irvine 日期边界、分页、唯一／同名选择、复用零模型调用／不占额度、新体验保留源记录、UUID 重放、并发、写入失败、鉴权和同源限制。

`node verify-table-history.cjs` 使用真实本地后端与模拟生成器，覆盖网页搜索／日期、两种再次上桌、改做法、来源链接、留言不复制、免费复用、断线后刷新及无 Key 重试同一 UUID、留言，1200／390／320 px 无溢出或脚本错误。没有读取生产记录或调用付费模型。

相同的模拟场景（20 顿历史、当前 3 道菜、每道 120 字体验和 2 条留言），旧完整返回 9851 个 JSON 字符，新 table_inspect 346 个字符；taste 从 709 减至 192、comment 从 820 减至 109。这是返回字符测量，不是某个模型的精确 token 数。新增 4 个工具也会增加工具定义长度，不能把返回减少比例当成整段对话费用减少比例。
