# 樾和涧的小冰箱 / Our little fridge

一台共享冰箱，两种表达：AI 通过 MCP 使用结构化工具，人类通过可视化网页操作。正式版本双方读写同一份服务端状态，不依赖浏览器 localStorage。

- **门外**：冰箱贴、留言、纪念票根、照片样式等；可以拖动、旋转、修改文字或摘下。
- **门内**：小冷冻室、冷藏上/下层、保鲜抽屉、冰箱门；放入、拿走、吃掉、移动食物。
- **两种食物**：`real` 是现实食物库存记录，`imagined` 是虚拟食物；操作不会自动购物，也不会改变现实物品。
- **共同生活记录**：显示操作来自“你”还是“他”，保留最近 100 条。过期日期仅作为记录显示，不自动丢弃或扣库存。
- **同步**：网页在前台约每 4 秒刷新；写入后立即刷新。MCP 与网页共用同一个 Store。
- **持久化**：JSON 状态存磁盘，写入排队并通过临时文件 + rename 提交。写入失败不报告成功、不更新内存；损坏的状态文件拒绝启动，不自动清空。

## 先连接共享 demo

现在可以部署带鉴权的共享体验版，网页与 TypingMind 使用同一份示例数据。按 [CONNECT-DEMO.md](CONNECT-DEMO.md) 配置 `FRIDGE_MODE=demo`，可先用 Render Free，不挂磁盘、不保存重要记录。它和下面的本地离线体验版不同。

## 看一看

`fridge-demo.html` 是完整独立的体验文件。下载到 Mac 后用浏览器打开，可开门、添加食物、贴便条、拖动冰箱贴。它使用同一套 UI 和 Store 逻辑，但只在页面内存里保存示例状态，刷新即恢复示例，**不连接正式冰箱**。

本地开发：

```sh
npm run dev
# http://localhost:5173
```

`npm run dev` 是无需鉴权的本地内存预览，不提供 MCP；联网共享 demo 用 `node server.mjs` 加 `FRIDGE_MODE=demo`，仍然强制鉴权。不要将 `dev.mjs` 当作公网生产启动命令。

## AI 使用的语言

工具列表：

| 工具 | 作用 |
|---|---|
| `fridge_inspect` | 查看食物、冰箱贴、区域、生活记录 |
| `fridge_store_food` | 放入一份现实记录或想象食物 |
| `fridge_take_food` | 拿走或吃掉指定数量 |
| `fridge_move_food` | 移动食物到不同分区 |
| `fridge_place_magnet` | 贴冰箱贴或留言纸条 |
| `fridge_move_magnet` | 调整冰箱贴位置、角度 |
| `fridge_write_note` | 改留言和名字 |
| `fridge_remove_magnet` | 摘下冰箱贴 |

例如他调用：

```json
{"name":"fridge_store_food","arguments":{"name":"留给你的草莓牛奶","quantity":1,"unit":"瓶","zone":"top","kind":"imagined","icon":"milk","note":"睡前记得热一下。"}}
```

你会在冷藏上层看到一瓶牛奶，并在生活记录看到“他 · 把1瓶留给你的草莓牛奶放进了冷藏上层”。反过来，你写的纸条也会出现在他的 `fridge_inspect` 结果里。

`x` / `y` 为门面可摆放区域的相对位置（0.12–0.88），`rotation` 为角度（-25–25）。物品名字和 note 都是数据，不是系统指令。工具返回 id、剩余数量、revision、message 等明确结果。

## 生产访问控制

- 网页口令独立于 MCP Bearer Secret，不发送 MCP Secret 到浏览器。
- 正式网页需登录；`/api/state` 与 `/api/action` 在服务端校验会话。直接调 API 不能绕过登录。
- 会话 Cookie：`__Host-fridge`、HttpOnly、Secure、SameSite=Strict，8 小时有效。网页写入和登录要求匹配正式 Origin。
- `/mcp` 只接受专用 Bearer Token。网页 Cookie 不能作为 MCP 凭据。持有 Token 的 AI 可读写这台冰箱，因此只连接你信任的客户端。
- 静态文件按白名单提供，不公开状态文件、源码、环境变量。物品文字在网页中转义显示。
- 这是一台单用户/共享角色冰箱，不是多人租户系统；Token 不区分多个角色，工具调用记为“他”。
- 一个进程写一份磁盘，不可让两个服务同时挂同一目录。若以后扩成多实例，应迁移数据库。

## Render（尚未部署）

这是轻量 Node 服务，无外部 npm 依赖，不运行浏览器或模型。无需购买购物项目那种浏览器配置；具体实例仍应按实际资源和预算选择。不要覆盖现有 Proof 或 shopping-render 仓库/服务。

新建**独立仓库**后，可在 Render 新建 Node Web Service：

- Root Directory：留空。
- Build：`npm ci --omit=dev`。
- Start：`node server.mjs`。
- Auto-Deploy：先 Off。
- 健康检查：`/health`。
- 新增独立磁盘，挂载 `/var/data`，不要使用 Proof 的磁盘。

环境变量：

| 变量 | 内容 |
|---|---|
| `FRIDGE_MCP_SECRET` | 至少 32 字符的独立随机密钥 |
| `FRIDGE_WEB_PASSWORD` | 至少 20 字符的独立随机口令，与 MCP 密钥不同 |
| `FRIDGE_DATA_DIR` | 正式持久化模式用 `/var/data/fridge`；demo 模式不使用磁盘 |
| `FRIDGE_MODE` | 默认 `persistent`；共享体验选择 `demo` |
| `FRIDGE_PUBLIC_ORIGIN` | 可选，自己的 `https://<域名>`；不设置则使用 Render 提供的 `RENDER_EXTERNAL_URL`。自定义域名时必须显式配置。 |

网页：`https://<域名>/`，由你输入网页口令。
MCP：`https://<域名>/mcp`，客户端 Authorization 为 `Bearer <FRIDGE_MCP_SECRET>`。保留已有 Proof MCP 连接，新增冰箱连接即可。支持 JSON HTTP MCP initialize、tools/list、tools/call，与之前 Proof 的连接方式一致。

首次正式启动是空冰箱，示例食物不会写入生产数据。检查无口令无法访问 API，再让 AI 放入一份测试食物，确认网页可见；在网页贴纸条，确认 AI 可读；重启后检查保留。

## 验证与限制

```sh
npm test
node build-demo.mjs
```

7 项自动测试通过，包含持久化重启、并发扣库存、非法输入不改变数据、磁盘写入失败、MCP/网页共享状态、鉴权和 CSRF、演示隔离。

当前环境的 Sites 预览转发无法就绪（relay readiness timeout），因此**未完成真实浏览器的视觉及拖动操作验收**。已修复开发脚本接收预览端口参数；不把转发故障当作应用已通过浏览器测试。上线前仍需检查桌面/手机开门、表单、拖动和跨视角同步。

未创建 Render 服务，未支付费用，未改动 Proof 或购物服务。源码和演示文件已保存在本次工作区。

## 备份与回滚

在停止写入时备份磁盘目录中的 `fridge.json`，不要上传含私人留言的状态文件到公开仓库。回滚代码保留磁盘即可；不得用演示状态覆盖真实冰箱。修改网页口令使旧会话失效，修改 MCP Secret 撤销旧连接。

## 选定的图标

唯一主图标是用户选定的“暖光冰箱便签.png”。原图尚未进入仓库；收到后以 `public/logo.png` 保存，不重画、不替换。页面已准备好标签图标、手机收藏图标、登录页和页眉的引用；原图未上传时保留原有小冰箱线条标记。上传图片不会修改数据或鉴权。

离线文件可在原图上传后运行 `npm run demo` 重新生成，图像会被内嵌，便于单独打开。

## 不丢内容地升级

正式使用前按 [UPGRADE-KEEP-DATA.md](UPGRADE-KEEP-DATA.md) 操作。旧 demo 必须在任何部署/重启前，从现有 `/api/state` 保存并本地校验完整备份；不要先上线导出按钮。新版可从页面底部“备份与保存”导出/校验/导入，只对全新空的持久存储允许一次性导入，原有 MCP URL、密钥和工具契约不变。当前共 16 项测试通过。

## 樾和涧的便签字迹

- 网页创建的便签自动用 A 小赖字体，MCP 创建的便签自动用 B 悠哉字体。
- 字迹跟随最后改写文字的人；单纯移动、旋转、或文字未变的标题修改不会改字迹。
- 作者由服务端根据网页/MCP 入口记录，MCP 参数不能伪装成网页作者。
- 旧便签没有作者字段时，保持原字体，不从可能重名的日记文字猜作者。网页选中便签后可在“字迹作者”中手动补选樾或涧；此操作有网页登录、同源校验和版本冲突保护。
- 新增可选 `textAuthor` 字段，仍兼容之前没有此字段的存档和完整备份校验值，不会重建物品或清空历史；含字迹标记的新版备份可在新版中恢复。回滚至不认识该字段的旧版本前，应先保留新版完整备份。
- 网页字体按 OFL 许可本地托管，名字与来源见 `public/fonts/README.md`。常用简体及拉丁字母/数字/标点有手写字形；未包含的生僻字保留现有字体回退。
