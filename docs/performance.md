# VPS 性能观测

从主题 **1.54.0**、网络观测插件 **1.34.0**、探测器 **1.24.0** 起，性能观测只运行 [xykt/HardwareQuality](https://github.com/xykt/HardwareQuality)（HQ）。方案、队列和成绩独立于网络观测。探测器沿用已有节点凭证。

## 升级与首次运行

1. 更新插件和主题，在「主题管理 → 探测器管理」确认目标节点已更新，查看所需工具。旧版性能开关、节点范围、队列和成绩不再参与调度或展示。升级不会删除历史文件，也不会将原先的低负载任务转为完整跑分。
2. 检查「网络观测」中已有的完整检测方案。如果其中也包含硬件跑分，请按需停用或错开时间。性能页的操作只影响独立 HQ 方案。
3. 打开「主题管理 → 性能观测」（`/?view=theme-manage&section=performance`），勾选「启用性能观测」，点击「新建方案」。按 VPS 或分组选择范围，分组会跟随成员变化。建议先选一台非生产节点，取消「定时检测」，保存后点击该节点的「运行 HQ」。
4. 检查「最近一次 HQ 检测」的时间和诊断。确认负载与结果符合预期后再开启定时或扩大范围。默认标准模式、每 30 天一次、上海时间 04:00、超时 120 分钟。深度模式使用上游 `-V`，包括更多磁盘测试和日志细节。超时可设为 30 至 180 分钟。
5. 勾选「在首页卡片显示性能」可在晶透亮色和暗色卡片上显示入口。「默认展开性能摘要」控制初始状态。首页折叠时不请求跑分数据，多个展开的卡片共用一次摘要请求。

## 资源、权限与数据流向

- **仅在允许第三方上传的 VPS 启用。** 上游会向 Geekbench 提交跑分，并通过 HTTP 向 `upload.check.place` 上传硬件报告。上游报告使用默认掩码，仍可能包含系统、网络和设备信息。关闭 Aster 访客展示无法关闭上游上传。
- 探测器以服务账户运行[固定版本的原始脚本](https://github.com/xykt/HardwareQuality/blob/55af322f1f2c0b4f2aac15b7c473748f4a036d80/hardware.sh)。通过 HTTPS 下载，SHA-256 校验通过后调用。使用 `-n` 跳过自动安装，`-d` 和 `-o` 指向本次独立工作目录与 JSON 文件。插件不接收自定义脚本或命令。上游控制台输出保留在探测器服务日志中。
- 需要 Bash 4+、curl、jq、bc、sysbench、fio 和 Geekbench 5，命令名为 `geekbench5`。请确认服务账户能执行这些工具且可访问 GitHub 和上游服务。精简系统建议补齐 GNU coreutils、util-linux、pciutils、dmidecode、smartmontools 和 lm-sensors。硬件访问受限或供方未给出分数时，部分字段可能缺失。
- 完整测试会占用 CPU、内存和磁盘读写。探测器检查宿主和容器限制，总内存低于 768 MiB、可用内存不足 512 MiB、工作目录可用空间不足 1.5 GiB 或负载过高时跳过。建议避开高峰，给业务预留更多余量。
- 同一节点同时只领取一份 HQ 任务，时间重叠的触发会合并。手动队列有效期 10 分钟。禁用方案将停止派发，探测器在收到取消通知后结束运行。

## 成绩和访问范围

- 每台节点最多保留 256 份有效成绩，首页和详情读取近 90 天的数据。没有有效成绩时明确显示暂无评分。检测失败会更新管理页诊断，仍可查看上次有效成绩和时间。
- 综合分、CPU、GPU、内存、磁盘的分数及分位直接读取 HQ 的 `Benchmark` 字段。详情展示 Geekbench 5 单核与多核、内存读写与延迟、fio 吞吐与 IOPS 等。趋势按脚本版本和模式隔离，综合分还按参与评分的分项区分。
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
