# 先连接共享 demo

这次不是下载到电脑的独立 HTML。网页和 TypingMind 会连接同一个服务器上的体验冰箱，能互相看到修改。它保持网页口令和 MCP Bearer Token 鉴权。

## 免费试用配置

Render 新建独立 **Node Web Service**，连接这个冰箱仓库：

- Name：`fridge-demo`（如已占用可自行加后缀）。
- Branch：`main`。
- Root Directory：留空。
- Runtime：**Node**，不是购物项目的 Docker 浏览器。
- Build Command：`npm ci --omit=dev`。
- Start Command：`node server.mjs`。
- Compute：**Free**。
- Auto-Deploy：Off。
- Health Check Path：`/health`。
- **不添加 Persistent Disk**。

设置环境变量：

| Key | Value |
|---|---|
| `FRIDGE_MODE` | `demo` |
| `FRIDGE_WEB_PASSWORD` | 至少20字符的独立随机网页口令 |
| `FRIDGE_MCP_SECRET` | 至少32字符的独立随机MCP密钥，不同于网页口令 |

不用填公网 URL，Render 自动提供 `RENDER_EXTERNAL_URL`。使用自定义域名时，额外设置 `FRIDGE_PUBLIC_ORIGIN=https://你的域名`。

仓库里的 `render-demo.yaml` 也是同样的免费 demo 配置，不含磁盘。它只供选择 Blueprint 方式时参考；本次没有代你创建服务。

## 网页和 TypingMind

1. 部署 Live 后打开 `https://<新服务>.onrender.com/health`，应显示 `{"ok":true,"mode":"demo"}`。
2. 浏览器打开根地址，输入 `FRIDGE_WEB_PASSWORD`。看到共享体验版提示与示例食物。
3. 在 TypingMind **新增**一个 MCP，不覆盖 Proof：
   - Name：`小冰箱 demo`
   - URL：`https://<新服务>.onrender.com/mcp`
   - 使用与已有 Proof 相同的 HTTP MCP 连接方式。
   - Header 名：`Authorization`
   - Header 值：`Bearer <你设置的FRIDGE_MCP_SECRET>`（Bearer 后有一个空格）。
4. 列出工具，应有 `fridge_inspect`、`fridge_store_food` 等8个工具。
5. 对他说：“先看看我们的小冰箱，再贴一张纸条，写‘我来过啦’。”
6. 网页保持打开，约4秒内能看到纸条。你再改一句话，请他重新查看门外，确认双向同步。

不要在聊天里发送密钥。需要协助排错时，只发域名、错误文字和去除凭据后的截图。

## demo 的边界

- 单台服务、单个进程、一份共享体验状态；不使用正式磁盘。
- 免费服务闲置约15分钟会休眠，唤醒会有等待；内存数据可能随休眠/重启丢失并恢复示例。
- 模型工具调用也可能遇到冷启动超时，网页先打开等待恢复后再试。免费 demo 不承诺长期稳定在线。
- 体验数据不写到磁盘，不能拿它保存重要食物记录或私密信息。
- 后续正式使用可换持久化模式并配置独立磁盘。示例数据不会自动迁入正式冰箱；需明确选择保留什么。

Render 免费服务说明：https://render.com/docs/free
