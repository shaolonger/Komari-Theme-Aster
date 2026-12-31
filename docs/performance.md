# VPS 性能观测

主题 **1.56.0**、网络观测插件 **1.36.0**、探测器 **1.26.0** 直接调用 [xykt/HardwareQuality](https://github.com/xykt/HardwareQuality)（HQ）。方案、队列和成绩独立于网络观测。探测器沿用已有节点凭证。

## 升级与首次运行

1. 升级前检查已启用的 HQ 定时方案。新执行方式会以 root 身份自动安装依赖、按需创建临时 Swap 并向第三方上传报告。如果某台机器不允许这些操作，请先从方案中移除或暂停对应方案。原先的「仅手动」和「自动补齐 HQ 依赖」选项不再生效。
2. 更新插件、主题和探测器。检查「主题管理 → 探测器管理」的性能观测一栏。已有完整执行器的节点升级后可直接使用。未启用的节点请使用安装器的 `--upgrade --enable-tcpquality-full` 选项。需要 Bash 和 curl，节点还需要能访问 GitHub、发行版软件源、Geekbench 和 Check.Place。避免与网络观测中已有的完整跑分任务重叠。
3. 打开「主题管理 → 性能观测」（`/?view=theme-manage&section=performance`），勾选「启用性能观测」，点击「新建方案」。按 VPS 或分组选择范围，分组会跟随成员变化。建议先选一台非生产节点，取消「定时检测」，保存后点击该节点的「运行 HQ」。
4. 检查「最近一次 HQ 检测」的时间和诊断。确认负载与结果符合预期后再开启定时或扩大范围。默认标准模式、每 30 天一次、上海时间 04:00、超时 120 分钟。深度模式使用上游 `-V`，包括更多磁盘测试和日志细节。超时可设为 30 至 180 分钟。
5. 勾选「在首页卡片显示性能」可在晶透亮色和暗色卡片上显示入口。「默认展开性能摘要」控制初始状态。首页折叠时不请求跑分数据，多个展开的卡片共用一次摘要请求。

## 原生执行与资源使用

- 普通探测器继续以服务账户运行。独立的完整执行器通过 HTTPS 下载[固定版本的 HQ 脚本](https://github.com/xykt/HardwareQuality/blob/55af322f1f2c0b4f2aac15b7c473748f4a036d80/hardware.sh)，校验 SHA-256 后在专用目录执行。只接受预设模式和超时，不接受面板传入的脚本、命令、下载地址或路径。
- 标准模式执行 `bash hardware.sh -y -d <任务目录> -o <报告.json>`。HQ 自行检查并按需安装跑分工具，安装的软件会保留。无需开启探测器自动更新，也不再等待每小时维护任务。Aster 不再根据内存门槛跳过 Geekbench 5、Sysbench 或 fio。
- 内存紧张时，HQ 会根据虚拟化类型、现有 Swap 和磁盘空间判断能否创建临时 Swap，并负责清理。容器不支持 Swap、磁盘空间不足或外部服务不可达时仍可能只有部分结果。请避开高峰期，尤其是小内存和共享磁盘节点。
- 同一节点同时只领取一份 HQ 任务。重叠触发会合并，手动队列有效期 10 分钟。禁用方案会停止派发，探测器收到取消通知后终止任务。
- HQ 会向 Geekbench 提交跑分，并通过 HTTP 向 `upload.check.place` 上传硬件报告。报告可能包含设备和网络信息。关闭 Aster 访客展示无法关闭上游上传。

## 查看和保存报告

管理员可从首页卡片「完整报告」、节点详情「性能 → HQ 原始报告」或管理页「最近一次 HQ 检测 → 查看报告」进入。支持选择轮次、点击图片缩放、打开上游原报告、浏览及下载终端文本和 JSON。旧版已存成绩保留，从新版首次运行开始保存原始报告。

每台节点单独保存最近 32 份报告，最多展示 90 天，写入新报告时清理过期文件。终端文本保留最后 32,000 个字符，原始 JSON 和 SVG 快照分别限制在 128 KiB 和 192 KiB。上游图片不可用时仍可查看本地文本和 JSON。报告入口和原文仅对管理员开放，首页不加载原始文件。

## 成绩和访问范围

- 每台节点最多保留 256 份有效成绩，首页和详情读取近 90 天的数据。没有有效成绩时明确显示暂无评分。检测失败会更新管理页诊断，仍可查看上次有效成绩和时间。
- 综合分、CPU、GPU、内存、磁盘的分数及分位直接读取 HQ 的 `Benchmark` 字段。详情展示 Geekbench 5 单核与多核、内存读写与延迟、fio 吞吐与 IOPS 等。趋势按脚本版本和模式隔离，综合分还按参与评分的分项区分。缺少 CPU、内存或磁盘的报告标记为部分实测，不进入综合榜，保留已有分项成绩。
- 访客展示默认关闭。公开后仅可读取方案范围内、在 Komari 中公开的节点摘要和趋势。插件不会通过这些公开接口返回原始日志、设备序列号、IP 或单台设备的 Geekbench 链接。
- `/performance` 提供节点 HQ 天梯。Spare Cores 独立提供 CPU 型号单核参考，使用匹配型号的 Gzip 1 中位数，不参与 HQ 评分，也不会触发 VPS 执行其他测试。

## 参考库更新与署名

插件随包提供本地快照。启用观测且打开自动更新后，面板每 24 小时检查一次。插件核对 GitHub Actions 发布提交的验证状态、内容摘要、结构和覆盖范围，再替换缓存。检查失败时保留可用版本，约一小时后重试。面板需要能访问 `api.github.com` 和 `raw.githubusercontent.com`。各 VPS 无需下载参考库。

数据来自 [Spare Cores Inspector Data](https://github.com/SpareCores/sc-inspector-data)，由 Aster 筛选、去重、归一化和汇总。原始数据与本项目派生的参考库均依 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) 许可分发，见 [Spare Cores 数据说明](https://docs.sparecores.com/data/)。快照记录源提交和日期，天梯显示参考库日期。每个提供商、实例规格和已识别型号的组合在每项基准中计一次，重复记录取中位数。缺少可信型号的云实例可贡献有效跑分，不计入型号榜。

[自动构建任务](https://github.com/shaolonger/Komari-Theme-Aster/actions/workflows/performance-data.yml)每天 UTC 04:37 检查上游。构建器只读取 Git 数据，按成功状态、任务定义和基准版本筛选。上游更换工作负载时须先审核新定义，避免把新旧数据混排。维护者可以用下面的命令重建快照。

```sh
git clone --depth=1 --no-checkout https://github.com/SpareCores/sc-inspector-data.git .cache/inspector
python3 scripts/build-spare-cores.py .cache/inspector network-observatory/plugin/src/spare-cores.json
```
