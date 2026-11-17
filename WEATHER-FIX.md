# 天气连接与备用来源

原版把所有故障归成同一个 unavailable，且缓存只在内存里。本次保留页面已确认文案，仅更新来源署名、昼夜未知时的处理和后端：

- 继续使用 Open-Meteo 主来源；失败时尝试 NWS 的 KSNA（John Wayne Airport）附近气象站观测。不等同于房间温度。
- 固定公开 API 地址，无需新 Key。NWS 请求附应用 User-Agent，不请求浏览器定位，不发送用户数据。
- 每个来源最多等待 8 秒，15 分钟缓存、并发合并、全部失败后至少 1 分钟退避，不用高频重试。
- 有效天气可选保存到原 FRIDGE_DATA_DIR 下 weather-cache.json，重启可读取；只保存公开天气，不改任何冰箱、日记或推送文件。过久天气不当作当前数据展示。
- 登录后的 /api/corner/weather 增加安全 diagnostic 代码，如 HTTP_429、TIMEOUT、NETWORK、FORMAT、STALE，不回传原始错误正文。前台不增加警告文案。
- 使用 NWS 时署名显示 NWS · KSNA；原有更新时间和涧的“还没更新，这是上次的”保留。

验证：93 项测试通过，包括备用来源、格式／时间、缺失温度不能变为零、缓存重启、故障分类与原功能回归。手机浏览器渲染和来源链接通过。经当前执行环境的可用 HTTP 客户端取得的主备真实数据均解析成功；Node 直连在此环境报 ECONNREFUSED，无法据此确定 Render 的原因。未读取生产登录会话或私有 API。

用户手动合并并部署，无需新环境变量或 Key。打开角落确认天气；如仍不可用，可在同一已登录浏览器打开 /api/corner/weather，把 diagnostic 内容交给维护者即可。此文件无私人数据或密钥。回滚到前一 commit 即可，持久天气缓存可保留，不影响原数据。

来源：
- https://open-meteo.com/en/docs
- https://open-meteo.com/en/terms
- https://www.weather.gov/documentation/services-web-api
