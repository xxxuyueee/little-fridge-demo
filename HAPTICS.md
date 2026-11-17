# 触感测试页

入口 `/haptics/`，沿用网页登录。仅新增 HTML/CSS/JS 静态资产和受保护页面路由，不修改库存、MCP、通知权限、持久文件或环境变量。

## 手机实测

手动合并并部署后，登录现有小冰箱，再用 Safari 打开同一域名下 `/haptics/`。

1. iPhone：试真正可见的原生 checkbox switch，直接拨动或点其文字。WebKit 官方说明 iOS 18 起为该控件加入触感。这是控件自己的系统反馈，不是可任意编排的网页触感 API。不用隐藏控件或脚本模拟点击。
2. 支持 Vibration API 的手机：试 15ms、30ms、两下与停止。点击时直接调用 API；切出页面会停止。没有 API 时禁用按钮并明确说明。
3. 告诉我们哪一项有触感，以及手机与系统版本。API 返回 true 或开关触发 change 都不能证明硬件产生了可感知的触感。不要把自动化浏览器测试视为真机验证。

不用安装新 PWA 就能先试 Safari 的开关；之后可以在主屏幕 PWA 里再次比较。桌面、平板或没有相关硬件／系统设置的设备可能无触感。

## 验证与部署

原回归套件，以及本地 HTTP 后端连接浏览器的登录门禁、原生开关、API 缺失／存在、震动参数与停止、390px 手机布局检查；模型与通知均不调用。真实 iPhone/Android 硬件需要用户确认。

无需新增环境变量，MCP 地址、Secrets、Persistent Disk 不变。不自动合并或部署。回滚到之前 commit 即可，测试页无数据迁移。

## 官方资料

- https://webkit.org/blog/15865/webkit-features-in-safari-18-0/
- https://developer.apple.com/documentation/safari-release-notes/safari-18-release-notes
- https://developer.mozilla.org/en-US/docs/Web/API/Navigator/vibrate
