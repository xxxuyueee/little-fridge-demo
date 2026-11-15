# 小冰箱字迹字体

- 樾（A）：基于 LXGW 小赖字体 `Xiaolai-Regular.ttf`，上游 release v3.126：
  https://github.com/lxgw/kose-font/releases/tag/v3.126
- 涧（B）：基于 LXGW 悠哉字体 `Yozai-Regular.ttf`，上游 release v0.868：
  https://github.com/lxgw/yozai-font/releases/tag/v0.868

原字体按 SIL Open Font License 1.1 发布，对应完整版权与许可文本分别保存在 `OFL-xiaolai.txt`、`OFL-yozai.txt`。

本目录的 `yue-hand-v1.woff2`、`jian-hand-v1.woff2` 是为本项目生成的网页子集，保留常用简体（GB2312）、拉丁字母、数字和标点，转换为 WOFF2；字体内部家族名相应改为 Fridge Yue Hand、Fridge Jian Hand，避免使用上游保留名称指代修改版。保留原版权信息。缺少的生僻字由网页现有字体回退补齐。

字体本地随站点托管，不请求外部字体服务；只在对应作者的便签出现时加载。`font-display: swap` 不会阻塞开门或页面内容。使用带版本的文件名缓存字体；今后换字体版本应改文件名，不直接覆盖已有 immutable 字体。
