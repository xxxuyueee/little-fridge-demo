# 生活账本 · Plaid Transactions

本轮为个人小冰箱提供一个银行连接（可包含该银行下多个授权账户）。网页连接／同步，涧通过只读 MCP 查询缓存。没有支付、转账、账号号码、余额查询、额外模型调用，也没有自动请求 Transactions Refresh。

## 已核对的官方资料（2026-12-20）

- Trial 可连接真实 Production 银行，累计最多10个 Production Items；删除不会返还已用名额。Transactions 在 Trial 产品范围内。具体可用额度和产品以你的 Dashboard 为准。
- 升级付费计划后，现有 Transactions 订阅可能开始收费；不访问页面、不调用 MCP 或停 Render 并不等于取消银行 Item。取消要用 /item/remove 或按 Plaid Dashboard 指引确认。
- Transactions 初始请求支持 days_requested=30。Plaid 会持续保留其收到的后续交易；小冰箱每次只请求／展示最近30个 Irvine 日历日，本地成功同步时替换快照。旧快照在下一次成功写入前仍保留在加密文件里，读取时仍过滤当前30天。
- Bank of America 支持 OAuth。官方当前说明新 API 的授权有效期为12个月；需要时使用 update mode，不要反复创建新 Item。Trial 的 OAuth 注册要求和付费计划不同，银行与产品实际可用性仍由 Dashboard 决定。

来源：
https://plaid.com/docs/account/billing/#trial-plans
https://plaid.com/docs/transactions/
https://plaid.com/docs/api/products/transactions/#transactionsget
https://plaid.com/docs/api/link/#linktokencreate
https://plaid.com/docs/link/web/
https://plaid.com/docs/link/oauth/
https://plaid.com/docs/link/update-mode/
https://plaid.com/docs/api/items/#itemremove

## Render 配置

先合并部署，沿用原磁盘、MCP Secret、网页登录口令和公网地址。新增环境变量：

| 名字 | 值 |
| --- | --- |
| FRIDGE_PLAID_ENABLED | true |
| PLAID_ENV | sandbox（模拟）或 production（真实银行） |
| PLAID_CLIENT_ID | Plaid Dashboard → Developers → Keys 的 client_id |
| PLAID_SECRET | 同页与环境配套的 Sandbox 或 Production secret |
| FRIDGE_PLAID_ENCRYPTION_KEY | 自己生成的64位十六进制随机密钥，32字节 |

不要把这些值发给 Codex／涧或写进 GitHub。client_id、secret 和加密密钥只填 Render Environment。

Mac 可打开「终端」，运行下面命令生成加密密钥：

```sh
openssl rand -hex 32
```

复制输出的整行64位字符到 FRIDGE_PLAID_ENCRYPTION_KEY，自行保管副本。不要每次部署重新生成；丢失或更换后旧银行文件无法读取。它和 Plaid secret 不同，不要混用。

旧的 FRIDGE_DATA_DIR、FRIDGE_PUBLIC_ORIGIN、磁盘、登录与 MCP 配置都保留，不改 Root Directory 或启动命令。配置缺失时只停用银行模块，原 MCP 和其他功能继续。sandbox 与 production 文件不混用；已有 Sandbox 连接时先在网页断开，并在切环境前安全备份／移走旧 plaid-v1.enc.json，再用 Production 配置启动。程序不会因环境改变自动重置文件。

## Plaid Dashboard 配置

1. 确认获批的是 Trial，Transactions 有 Production 权限。
2. 在 Developers → API / Allowed redirect URIs（实际位置可能略有变化）加入：
   `https://little-fridge-demo.onrender.com/finance/oauth`
   如已换域名，用当前 FRIDGE_PUBLIC_ORIGIN 加 `/finance/oauth`，完全一致，不加末尾斜杠、查询参数或 #。
3. 完成 Dashboard 的 Link 显示信息／Launch checklist。若要求网站，填写你的小冰箱公网地址。银行 OAuth 可用状态在 Dashboard 查看。
4. 真实 Bank of America 使用 PLAID_ENV=production 和 Production secret，不能用 Sandbox secret 登录真银行。Free Trial 不是名叫 trial 的 API 环境。

## 使用

「门铃与提醒 → 生活账本」，或登录后打开 `/finance/`。

1. 首次建议在 iPhone 的 **Safari 同一标签页**完成连接，不从 PWA 跳去另一个浏览器。Bank of America 登录与账号选择在 Plaid／银行页面，账号密码不交给小冰箱。
2. 点「连接银行」，选择 Bank of America 并授权你想分享的账户。程序只请求 Transactions，初始历史30天。
3. 银行回调 `/finance/oauth` 是一个不包含账户数据的公开过渡页，只把这次回调地址留在会话存储，再带回登录保护的账本。点「继续授权」恢复同一 Link token，不新建银行 Item。如果途中要求网页重新登录，登录后回到「生活账本」再点继续。
4. 成功后点「同步最近30天」。首次 PRODUCT_NOT_READY 表示银行数据还在准备；等几分钟再同步，不重新连接。同步读取 Plaid 已缓存的数据，不强制银行实时更新；每分钟最多一次，不自动后台轮询。
5. 涧刷新 MCP 工具列表，新增 finance_summary 和 finance_transactions。两个工具只读缓存，调用不会请求 Plaid。网页同步后才有新数据。
6. ITEM_LOGIN_REQUIRED 时点「重新授权」。已有账户不再新建。授权完成再同步。
7. 不再使用时点「断开并清除本地交易」，明确确认后调用 /item/remove，成功后清除本地凭证和快照。断开不会返还 Trial 名额。

金额按 Plaid 规则：正数为流出，负数为流入。摘要分币种、区分已入账和 pending；转账、信用卡还款也可能在内，不能将所有流出直接叫作消费。无数据就是无数据，不等于这个月花了0元。交易日期可能受银行记账规则影响。

## MCP 契约

- finance_summary `{}`：window(start/end)、connected、syncedAt、lastError，及每币种 postedOutflow / postedInflow / pendingOutflow / postedCount / pendingCount。不带整份交易。
- finance_transactions：query（商户／交易名，最多80字符）、offset（默认0）、limit（默认10，最多30）、pending（all/posted/pending）。返回简短交易和 hasMore。只看当前最近30个日历日，不提供更早日期或任意交易 ID 后门。
- 两个工具沿用原 MCP Bearer。iPhone 连接码不能查询银行。

## 保存、失败与回滚

`$FRIDGE_DATA_DIR/plaid-v1.enc.json` 是独立加密文件，AES-256-GCM，使用随机 nonce 和固定用途 AAD；长期 access token、Link flow 和交易都在加密内容中。原始 Plaid secret 不写文件。账户仅保存 Plaid account_id、名称、mask 和类型，丢弃余额和其他字段。

数据库要和加密密钥分别安全备份。旧冰箱 JSON 导出不包含此文件；不能只导出冰箱就删磁盘。错误密钥、损坏或环境不一致时保留原文件，不会自动重置。网页／MCP 不返回长期 access token、item_id、Plaid secret 或加密密钥；网页仅拿短期 link_token 发起授权，public_token 只提交给后端交换。

初始 public token 交换在联网前落盘预留，同一次成功回调重试只返回已连接。如果请求超时、响应未知或交换成功但落盘失败，状态会停在「未确认」，不自动重试交换或新建 Item。**先去 Plaid Dashboard → Logs / Items 核对；不要为消掉提示连续重连。** 保留磁盘和密钥，必要时让维护者根据日志恢复。此版本没有管理页面强制重置未知连接的入口。

断开超时会保留凭证并标记 removing，屏蔽交易读取；可由你再次明确点击断开重试。若 Plaid 返回无效 token、或无法确认远端 Item 是否已移除，先在 Dashboard 核对，不擅自声称已取消。

交易同步整批完成才替换快照。分页数量变化、重复 ID、异常数据、超时都保留上次成功快照和 syncedAt；下一次手动同步再读。不调用 /transactions/refresh，也没有 webhook 入口。最多5000条窗口交易、100个账户，超限报错而不是悄悄截取交易。

回滚可部署前一提交，并保留加密文件、密钥和全部磁盘数据；旧版不读取新文件。回滚／关闭 FRIDGE_PLAID_ENABLED 仅停用本地功能，不会自动撤销 Plaid 连接或停止未来付费订阅；要取消请在新版明确断开并确认远端结果后再回滚。

## 测试与验收

自动化使用模拟 Plaid API 和 Link SDK，不使用真实密钥、不连接银行、不占 Trial 名额。测试覆盖授权与更新模式、交换去重／未知结果、加密读写／错密钥、分页原子替换、币种和 pending、鉴权、CSP、原 MCP 回归及手机布局。

真实 Sandbox / Bank of America OAuth 和账户授权需要你部署后验收。先确认 Render 环境变量和 Dashboard 回调地址，再连接一次，不用把密钥发到聊天。
