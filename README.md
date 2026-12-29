# Aster · 星枢

面向 Komari 的服务器监控与资产管理主题，由 shaolonger 独立维护。提供节点总览、VPS 工作台、多目标 Ping 分析、节点比较与可离线保存的全面报告。

[VPS 性能观测](docs/performance.md)直接运行 [HardwareQuality（HQ）](https://github.com/xykt/HardwareQuality)。晶透亮色和暗色卡片显示 HQ 综合分、分项分位和测量值，有 GPU 成绩时自动增加一列。节点详情提供分项趋势，天梯提供 HQ 排行和独立的 Spare Cores 单核型号参考。升级后需要在性能观测中单独创建 HQ 方案。

## 安装与迁移

- 主题仓库：<https://github.com/shaolonger/Komari-Theme-Aster>
- 在 [Releases](https://github.com/shaolonger/Komari-Theme-Aster/releases/latest) 下载 `Komari-Theme-Aster-v*.zip`，通过 Komari 后台上传并启用。
- 从旧主题迁移时，先记录原主题配置，再添加新仓库或上传 Aster 包；后端可能按主题名称分别存储配置，启用后请检查并恢复设置。
- Aster 延续仓库已有的语义化版本序列。工作台展开偏好使用 Aster 独立存储。

## 后端兼容性

主题会自动识别官方 Komari 与既有二次修改版的 RPC 能力，并将两者归一化为同一套页面数据模型。有关适配范围、迁移注意事项、指标与 Ping 的处理方式，以及完整的验证命令，请见 [兼容性说明](COMPATIBILITY.md)。

后台主题菜单可直达 Aster 工作室；Komari 官方文档注明 `redirect` 配置入口需要服务端高于 1.2.0。较旧版本仍可从首页右上角打开工作室。

## 网络观测

在 **工作室 → 探测器管理** 查看网络与性能观测共用的探测器状态、版本与工具，管理安装和自动更新。**网络观测** 保留检测方案、大陆测量点与公网地址、目标端点等配置。浏览器深度检测收在「高级设置」，默认折叠。首页 / 实例页快捷入口带上 VPS 范围，实例页专注当前节点报告与立即检测。旧工具诊断、旧单次报告、旧计划和迁移功能已删除。

网络观测提供原生 TCP 质量、泰尔公共测速适配、定时与历史趋势；另可显式启用完整 TcpQuality 检测，运行上游脚本并保存报告。线路按 ASN、登记地址段和商业声明区分，补充 CTGNet 和 CN2 证据；全部外观共用等高三网单元格，可点击查看同轮观测。见[网络观测指南](network-observatory/README.md)及[计量说明](docs/network-native-measurements.md)。

1.13.1 修复路由元数据缺失：无 ASN 时仍保留位置、WHOIS 和域名；网络与位置同时显示，支持查看独立 NextTrace 路径、来源及失败诊断。需要新采集信息的 VPS 更新探测器至 1.9.1 后重新检测，已有凭证和旧报告继续可用。

1.13.2 增加 Alpine / OpenRC 探测器支持，修复必须使用 systemctl 的安装限制。小内存或小剩余空间自动选择轻量安装，可显式传入 `--profile lite`；保留基础延迟与 MTR 路由，跳过大型可选工具，限制采样并发。详见[安装说明](network-observatory/README.md#安装与升级)。

1.14.0 统一探测器面板的字号与分区，安装 / 升级命令始终可见，重置凭证单独确认。新增保留凭证的事务升级和默认关闭的可选自动更新，等待空闲、验证新心跳、失败回滚；三网卡片区分同路径多网与不同测量组合，不按“最佳线路”隐藏实测信息。详见[维护说明](network-observatory/README.md)。

1.14.1 修复面板插件频繁解析 / 重写全部队列、空闲轮询扫描全部节点和重复维护造成的 CPU 开销。仅需覆盖更新面板插件 **1.11.1**；已有 VPS 探测器和凭证可继续使用。附[服务端 CPU 排查步骤](docs/network-observatory-cpu.md)。

1.15.0 在卡片新增「三网测速」：最近一轮大陆测速的 P1 上下行、城市切换、实际地址族及测试时间。需更新主题和插件；已有探测器无需重装。在工作室 → 网络观测 →「主页三网测速」管理显示和访客发布范围。

1.15.1 为三网测速增加 IPv4 / IPv6 独立切换和历史恢复，为三网线路增加测试时间，并精简卡片中的发布 / 管理提示。需同时更新主题和插件，探测器及凭证保持可用。

1.16.0 默认将三网线路精简为一个优选观测网络，隐藏线路确认与测速计量副文案。工作室 → 网络观测中的线路、测速面板可独立恢复完整网络组合和说明，IPv4 / IPv6 与测试时间继续保留。详见[卡片展示策略](docs/network-card-presentation.md)。

1.17.0 针对 52 节点的小时负载重构保留期巡检、计划派发和队列持久化，减少历史全量扫描及每条任务重写整份队列；探测器同步优化测速采样和结果重试。已有凭证、检测计划和报告保留，详见[CPU 原因、基准与升级核验](docs/network-observatory-cpu.md)。

1.17.1 改进小规格 LXC 的安装启动：在创建子进程前读取进程 / 线程配额，名额不足时明确报告 cgroup 及实际数值；减少早期身份和内存检查的子进程。修复安装器的诊断与开销，不会绕过宿主机配额。探测器仍为 1.11.0，已安装正常的节点无需升级，见 [LXC 排障](network-observatory/README.md#lxc-安装时出现-cant-fork)。

1.18.0 改进泰尔公共测速的超时与恢复：分阶段计时、目录短缓存、严格匹配候选与零数据失败方向补测。全局排队增加冷却；旧探测器的目录超时可有限退避，已成功方向和流量预算保留。完整改进需要插件 1.15.0 与探测器 1.12.0，使用保留凭证升级命令。详见[可靠性与诊断](docs/network-native-measurements.md#公共测速可靠性与诊断1180)。

1.19.0 将三网线路、三网测速压缩为紧凑表格，保留独立双栈、城市、方向与时间。管理员可在卡片一键执行对应方案，查看真实排队 / 检测进度；完成后刷新并高亮结果，部分与失败独立标记。合并页面进度查询，检测结束停止轮询。需要主题 1.19.0 / 插件 1.16.0，探测器仍为 1.12.0；详见[卡片快捷检测](docs/network-card-quick-check.md)。

1.20.0 为 VPS 全面报告增加全部可读取历史、网络观测趋势和过期后的逐目标摘要；修复缺口旁孤立数据点不可见及旧后端结果截断的问题。详见[全面报告指南](docs/vps-report-guide.md)。

1.20.1 修复顶部今日流量在部分 VPS 覆盖不足时只显示“部分数据”的问题：显示排行中可计算值的合计，覆盖不完整时标记近似并说明节点数。午夜整点样本正确识别为周期边界。

1.21.1 新增完整 TcpQuality 检测方案，可按间隔或每天多个时刻执行，在 VPS 详情中查看各轮报告、测量覆盖和 CSV。先升级插件，再按[完整检测说明](network-observatory/README.md#完整-tcpquality-检测)为需要的 VPS 显式启用特权执行器；请留意执行时间、挂载权限和可用空间。

1.21.2 在 VPS 详情页内直接预览完整 TcpQuality 在线报告，可使用上游报告的分类切换；预览受限时可打开原报告。

1.22.0 新增 NodeQuality 完整检测，可按间隔或每天多个时刻执行，并在 VPS 详情查看历史和上游报告。启用前请阅读 [资源、权限与隐私说明](network-observatory/README.md#nodequality-完整检测)。

1.23.1 为 NodeQuality / TcpQuality 完整检测增加组合定时规则，支持每隔 N 天、每周指定星期，以及同一模块组合多条规则；需要网络观测插件 1.20.0，探测器仍为 1.14.0。

1.24.0 统一 VPS 空格分词搜索，优化网络观测方案切换和 TCP 质量报告分类；网络观测插件仍为 1.20.0，探测器仍为 1.14.0。

1.25.0 优化 VPS 详情的关联检测方案与大陆路由报告：方案自适应紧凑排列，路由筛选、观测证据和逐跳路径分区展示；网络观测插件和探测器版本不变。

1.26.0 优化 Ping 全线路默认展示和监控任务展开入口；首页复用批量历史展示每日观测流量；若观察到疑似计数器重置，则从该位置展示，否则展示近 32 天。边界为推断，缺失与回退区间不估算。插件和探测器版本不变。

1.26.1 将每日流量趋势嵌入已有配额区域，使用平滑填充曲线，并在数据缺失时保留断点；不再增加卡片行高。

1.31.1 取消卡片配额区域的每日流量趋势，恢复按用量显示的进度条，保留已用 / 总额度、剩余量及未设限提示。[进度条截图](docs/images/current/card-traffic-progress.png)。

1.32.0 重设计全面报告，以结论、圆环、趋势和结果画廊呈现数据。TcpQuality / NodeQuality 支持逐轮选择、原报告链接、高清 PNG / ZIP、含图片 HTML / PDF；统一图表与上游原始外观可在工作室切换，默认统一图表。历史趋势按类别和测点切换，避免大量图表堆叠。需同时更新网络观测插件 **1.21.0** 以使用 TcpQuality 原始图片；探测器仍为 **1.14.0**。详见[报告指南](docs/vps-report-guide.md)。

1.32.1 修复报告 HTML 的检测历史丢失与 NodeQuality 终端控制字符导致的图片解码失败；原始图片接口未启用时明确提示更新插件 **1.21.1** 并重新启用。勾选仅决定附带图片，离线 HTML 保留完整检测历史和链接。

1.33.0 修复原始报告图片：NodeQuality 使用完整上游 ANSI 内容，保留网页样式、彩色背景块和全部章节，拒绝把截断 JSON 画成原始报告；TcpQuality 每个分区输出一张完整长图，修复国际互联切片与白底。打印单独分页，PNG / ZIP 保持整图。上游补取需插件 **1.22.0**，探测器仍为 **1.14.0**。

1.34.0 按已确认的报告方案重构「生成报告」：正文集中为结论摘要、资源与稳定性、网络体验、流量与资产、异常与行动、检测与证据附录六章；以趋势、线路对照和每日用量图解释结果，明细按需展开。TcpQuality / NodeQuality 完整图片放入独立附录，保留逐轮选择、原报告链接、统一图表版与上游原始版、高清 PNG / ZIP 和离线 HTML / PDF。报告结论区分连续观测、单次测评与生成时快照，不生成综合健康分数。主题为 **1.34.0**；插件 **1.22.1** 仅同步发布包指针，原始图片接口仍兼容插件 **1.22.0**，探测器仍为 **1.14.0**。详见[报告指南](docs/vps-report-guide.md)。

1.34.1 改进离线节点报告：Worker 加载失败或被浏览器 / 站点策略限制时，使用同一算法继续整理已读取历史；保留取消和真实计算错误。报告明确显示离线状态、最后上报时间与缓存读数，未上报的初始化零值不作为快照。插件 **1.22.2** 仅同步发布指针，已有 **1.22.0** 及以上原始图片接口可继续使用，探测器仍为 **1.14.0**。

1.35.0 新增独立的苹果风格「原生 · Cupertino」主题：珍珠白侧栏、系统蓝分段控件、四列标准卡片、五项节点指标与双栏诊断工作台。保留列表、紧凑、大卡片及完整资料、线路和测速组件；支持多条件搜索、收藏与原有报告。插件 **1.22.3** 仅同步发布指针，探测器仍为 **1.14.0**。[主题说明与实际运行截图](docs/cupertino.md)。

1.35.1 修复主题切换后的样式串扰：Cupertino 的性能统计保持图表上方横排，Ping 异常摘要按时间、标题与说明分列；节点搜索改为单层圆角焦点提示，避免输入框凸出。新增不刷新页面的主题切换与窄屏回归检查。插件 **1.22.4** 仅同步发布指针，探测器仍为 **1.14.0**。

1.36.0 新增「原生 · 暗色」：延续 Cupertino 的完整工作台布局，采用深石墨分层、灰白文字与系统蓝，提供独立的暗色负载和六线路诊断配色。保留首页四种视图、全部卡片内容、搜索与报告功能，并覆盖亮暗主题及光域未来之间不刷新切换的样式验证。插件 **1.22.5** 仅同步发布指针，探测器仍为 **1.14.0**。[主题说明与实际运行截图](docs/cupertino-dark.md)。

1.37.0 优化原生亮暗主题的资源概览、资产排序与紧凑卡片：四卡同排显示总内存、按各节点计费规则汇总的已用 / 总配额、剩余与今日用量，不限量节点单独标注；资产明细支持到期正倒序，永久及未知到期置后；紧凑卡片标签、在线时长、连接数与续费信息自动换行，长标签完整可见。插件 **1.22.6** 仅同步发布指针，探测器仍为 **1.14.0**。详见[原生资源概览说明](docs/cupertino-resources.md)。

1.37.1 补齐光域未来在线筛选回归的异步等待条件，保留完整断言；原生亮暗主题资源概览、到期排序与完整标签继续可用。插件 **1.22.7** 仅同步发布指针，探测器仍为 **1.14.0**。

1.38.0 精简外观选项，保留浅色、深色、跟随系统、光域未来、原生 · Cupertino 与原生 · 暗色。旧外观偏好自动回退到有效默认外观。网络观测插件 **1.22.8** 同步发布指针并移除旧主题说明，探测器仍为 **1.14.0**。

1.39.0 新增「极光玻璃」外观，按三张参考图分别实现紧凑双栈矩阵、标准质量 / 线路 / 测速分区与大卡片六线路监测表。淡紫玻璃、运营商标识、资源进度条、流量配额与续费信息统一呈现；支持测速地区切换、线路证据、测速详情、历史质量和双栈立即检测。含窄屏、访客、离线与缺测验证。[主题说明与运行截图](docs/aurora.md)。插件 **1.22.9** 仅同步发布指针，探测器仍为 **1.14.0**。

1.39.1 修正「极光玻璃」的页面框架：卡片外直接复用「原生 · Cupertino」的侧栏、顶部导航、四项资源与资产汇总、筛选工具、移动导航、实例详情及设置布局；玻璃渐变限于卡片区域。新增与 Cupertino 的整页布局对照检查，保留三种参考卡片。[实际运行截图](docs/aurora.md)。插件 **1.22.10** 仅同步发布指针，探测器仍为 **1.14.0**。

1.39.2 将「极光玻璃」改为多列监控卡片：紧凑约 300–380px、标准约 360–480px、大卡片约 560–840px，少量节点与单条搜索结果均保持卡片宽度；内部字号、间距与进度条随卡片密度调整。移除该外观重复的「节点总览」标题及「所有节点，一目了然。」说明，让四项汇总与节点列表上移。新增八节点布局、单结果宽度与卡片内部溢出检查。[整页截图](docs/aurora.md)。插件 **1.22.11** 仅同步发布指针，探测器仍为 **1.14.0**。

1.40.0 优化「极光玻璃」三种卡片：移除运营商 Logo，速率条范围改为 500 Mbps，流量条显示已用比例；质量、线路、测速按各自已配置的 IPv4 / IPv6 任务隐藏空列，单栈填满空间。紧凑卡片加宽至约 640–800px，清晰分开延迟与丢包；紧凑与大卡片共用统一外框和阴影。请同时更新主题及插件 **1.23.0**，完整启用访客端任务地址族识别；探测器仍为 **1.14.0**。[效果与验证](docs/aurora.md)。

1.40.1 将「极光玻璃」三种卡片统一为白色底；标准与紧凑模式的延迟、丢包各用独立历史条，中间留空。紧凑卡片缩小至约 240–280px，1672px 桌面五列、1920px 桌面六列，三家运营商纵向排列，标题与内容共用边框与圆角，IPv4 / IPv6 切换查看。本轮仅需更新主题；插件 **1.23.1** 仅同步发布指针，已有插件 1.23.0 和探测器 1.14.0 继续可用。[效果与验证](docs/aurora.md)。

1.41.0 新增「原生 · 密集」外观。首页采用无侧栏的全宽工作台，保留资源总览、告警、搜索和筛选。固定白色卡片布局，同屏展示 IPv4 / IPv6 三网质量、线路和测速；1910px 桌面可排八列。可在快捷外观菜单切换，或在 Aster 工作室设为默认外观。[桌面首页](docs/images/cupertino-dense/home.png) · [卡片细节](docs/images/cupertino-dense/card.png)。

1.42.0 为「原生 · 密集」增加标准视图。紧凑视图保持 228px 最小列宽，标准视图以 320px 为最小列宽并展示标签、最近检测和测速时间。三网质量历史格等宽，只显示真实采样。流量条随配额减少从绿色过渡到琥珀色和红色。[紧凑视图](docs/images/cupertino-dense/compact.png) · [标准视图](docs/images/cupertino-dense/standard.png)。

1.43.0 新增「晶透 · 亮色」与「晶透 · 暗色」。两套外观沿用「原生 · 密集」的紧凑／标准视图，把去回程线路、延迟、丢包与上下行测速按运营商和 IPv4／IPv6 归到同一行。可在首页快捷外观菜单切换，或在 Aster 工作室设为默认外观。[亮色实拍](docs/images/crystal/light.png) · [暗色实拍](docs/images/crystal/dark.png)。

1.43.1 修复晶透卡片的延迟任务行，按各 VPS 的主页延迟绑定显示运营商和内网任务。顶部将旗帜、节点名、在线状态、系统图标与操作菜单排在一行，底部地区、线路检测和测速控件采用统一高度。

1.43.2 晶透卡片按「网络观测 → 主页延迟」保存的任务名和顺序显示各 VPS 的延迟任务。搜索或筛选到单个结果时保留原列宽，流量与延迟区域采用统一间距。首页总览与节点卡片共用面板和阴影，资产明细的排序按钮依次为「到期、剩余、价格、权重」。

1.44.0 为晶透亮色和暗色新增流量重置、IP 质量和流媒体 / AI 解锁区块。可按 VPS 分别设置显示范围，IP 和解锁支持独立切换 IPv4 / IPv6。完整功能需要网络观测插件 1.24.0 和 VPS 探测器 1.15.0。[配置与升级说明](network-observatory/README.md#晶透卡片的流量重置ip-和解锁)

## 效果预览

以下图片由当前仓库代码在官方 Komari 兼容模拟环境中直接运行并截图，展示 Aster 当前界面；演示节点和监控数值均为模拟数据。

<p align="center">
  <img src="docs/images/theme-preview.png" alt="晶透亮色与暗色主题的节点卡片，包含流量、三网检测及 IP 能力" width="90%">
</p>

分别查看[晶透 · 亮色](docs/images/crystal/light.png)与[晶透 · 暗色](docs/images/crystal/dark.png)的完整卡片。

### 首页总览

首页聚合在线率、流量、带宽、风险、到期和资产数据，并支持搜索、组合筛选、排序、节点选择及多种卡片密度。

<p align="center">
  <img src="docs/images/current/overview-light.png" alt="Aster 首页浅色模式" width="90%">
</p>

<p align="center">
  <img src="docs/images/current/overview-dark.png" alt="Aster 首页深色模式" width="90%">
</p>

### 光域未来动态外观

v1.31.0 为首页加入多条件标签搜索：`hk mini, jp taxi` 同时匹配两组 VPS，空格要求组内条件同时满足；支持多行名称 / IP 粘贴、自动去重、标签编辑与删除，并提示被地区 / 状态等筛选隐藏的结果。详见[多台 VPS 搜索与截图](docs/luminous-search.md)。

v1.30.1 修复实例切换到 Ping 后页签消失及大片空白：四个工作区使用独立布局，保留常驻页签和时间范围；合并 VPS 搜索，运行时长纳入统一指标，完整资料与资产明细可展开。详见[实例工作区调整与截图](docs/luminous-instance-workspaces.md)。

v1.30.0 按三张高保真画面重新校准「光域未来」：首页五列 236px 摘要卡片、实例页性能与资料分栏、网络诊断的五项摘要和六线路检查器；重新制作玻璃服务器、云端城市场景，并加入真实地表、夜间灯光和云层。收藏、离线筛选、全屏网络图表可直接使用，标准卡片点省略号展开全部原始指标。保留四种视图和所有监控内容。

v1.29.0 新增「光域未来」：蓝白玻璃工作区、实时渲染的三维自转地球、环绕光轨、浮动服务器与城市装置。支持鼠标视差、暂停动效和系统减少动态效果；列表、标准、紧凑、大卡片及全部原有内容继续可用。从账户菜单的「主题与视图设置」选择「光域未来」，或在工作室保存为默认外观。详见[使用说明与验证截图](docs/luminous.md)。

<p align="center">
  <img src="docs/images/current/luminous-reference-home.png" alt="光域未来动态主题总览" width="90%">
</p>

### 实例详情

实例详情集中展示资料完整度、续费压力、流量预估、运行状态，以及可切换时间范围的负载和多任务 Ping 图表。

<p align="center">
  <img src="docs/images/current/instance-ping.png" alt="Aster 实例详情与多任务 Ping 图表" width="90%">
</p>

### VPS 全面报告

在详情页选择日期，生成六章运行与网络体验报告：先读结论，再查看资源与线路图表、每日流量、资产和处理建议。TcpQuality / NodeQuality 完整测评图片保留在独立附录。报告明确标注缺测和统计精度，可下载自包含 HTML，断网后继续阅读；另支持高清 PNG / ZIP、数据 JSON 与 PDF 打印。使用方式与数据限制见[全面报告指南](docs/vps-report-guide.md)。

<p align="center">
  <img src="docs/images/current/vps-report-online.png" alt="Aster VPS 全面报告，可下载原格式离线回顾" width="90%">
</p>

### VPS 对比工作台

可同时选择多台 VPS 和多项指标，对齐时间序列并查看趋势、排名、统计摘要与 Ping 任务范围。

<p align="center">
  <img src="docs/images/current/compare.png" alt="Aster VPS 对比工作台" width="90%">
</p>

### 资产统计

资产面板按月均价格、剩余价值和到期时间汇总节点成本，支持排序和汇率换算。

<p align="center">
  <img src="docs/images/current/asset-summary.png" alt="Aster 资产统计面板" width="90%">
</p>

### Aster 工作室

Aster 工作室按外观、巡检、节点、资产和网络组织配置，支持分区搜索、草稿撤销、节点选择和批量任务绑定。保存失败时保留草稿。

<p align="center">
  <img src="docs/images/current/theme-settings.png" alt="Aster 工作室桌面端实际界面" width="90%">
</p>

### 移动端

移动端采用紧凑卡片和折叠总览，在窄屏中保留筛选、资产、实时指标及 Ping 趋势。

<p align="center">
  <img src="docs/images/current/overview-mobile.png" alt="Aster 移动端首页" width="44%">
  <img src="docs/images/current/studio-mobile.png" alt="Aster 工作室移动端实际界面" width="40%">
</p>

## 来源与致谢

本项目最初基于 [shanyang242/Komari-Theme-LuminaPlus](https://github.com/shanyang242/Komari-Theme-LuminaPlus) 修改，现以 Aster 品牌持续开发。感谢 shark、shanyang 及原项目贡献者的工作；更名保留原有贡献历史与来源说明。

特别感谢 [stqfdyr/komari-theme-Lumina](https://github.com/stqfdyr/komari-theme-Lumina)。

也感谢 Komari 官方主题、Mochi、PurCarte 等主题项目为 Komari 生态提供的设计和实现思路。

## 参考

- [Komari](https://github.com/komari-monitor/komari)
- [komari-theme-Lumina](https://github.com/stqfdyr/komari-theme-Lumina)
- [Komari 主题开发文档](https://komari-document.pages.dev/)

## Star History

<a href="https://www.star-history.com/?repos=shaolonger%2FKomari-Theme-Aster&type=timeline&legend=bottom-right">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=shaolonger/Komari-Theme-Aster&type=timeline&theme=dark&legend=bottom-right" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=shaolonger/Komari-Theme-Aster&type=timeline&legend=bottom-right" />
   <img alt="Star History Chart" src="https://api.star-history.com/chart?repos=shaolonger/Komari-Theme-Aster&type=timeline&legend=bottom-right" />
 </picture>
</a>

Aster v1.8.0 的新版网络报告支持完整 MTR、HTTP/iperf3 单连接双向、AWS/网站/CDN/Telegram 矩阵及 BGP/RPKI。请同步升级插件至 1.9.1、runner 至 1.8.0；使用步骤见[新版指南](docs/network-report-v3-guide.md)。
