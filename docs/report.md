# SiCOPE 报告分析

## 推荐依据

`cite` 返回 `citations.conclusions` 和 `citations.references`，与报告导出共用同一结构。`sources[].explanation` 是模型提供的通俗解读，独立于文件中读取的 `quote`。正文只需引用对应的 `[1]` 等编号。聊天显示和复制优先使用本轮核验记录，编号发生冲突时不猜测对应关系。PDF 使用命名目标，Excel 的每个编号分别链接到工作簿内“证据来源”对应行。

模型依据实测点和资料给出推荐时，`cite` 可只读校验 `recommendations`，也可直接在导出时传 `output.recommendations`。每项含 `decision`、`basis` 和 `sources: [{file,line,section}]`。`line` 从 1 起算，工具直接读取正文。`section` 可选，填写时核对规则 ID、小节号或标题；`keyword` 可选，用唯一短语定位句子或表格单元。显式提供 `quote` 时仍逐字校验。程序按首次引用编号并去重；适用性、样品定位和解释由模型负责。资料更新后应重新取证，不能沿用旧行号。

Excel 的概要、等温线表和线性/对数图参照实验报告组织，图由实测点绘制；额外保留精度点表和来源定位。纯转表的原页文字会略去设备标识与路径。样例的工作表名称和模型组合不决定新报告计算哪些项目。

一期使用用户提供的原始 SiCOPE PDF 或明确指定的等温线 XLSX 报告。报告工具不读取 SAM，也不向模型返回 PDF 内印出的 SAM 路径。报告点的吸附量已由仪器计算，不能再次应用仪器原始剂量与自由空间校正。

`compare` 接收同一源文件和 1–12 项 `trials: [{id, calculations}]`，按请求顺序返回各候选参数、摘要、完整结果及 `trialRef`。同一来源的 `export` 可传一个 `trialRef` 替代 `calculations`，核对内容哈希、来源、分支、单位后直接渲染该次结果。选用哪个区间由分析者说明理由。

`analyze` 和 `export` 支持独立复算。BET、Langmuir 和 t-Plot 分别可传 `useReportPoints: true`，从 PDF 原表（t-Plot 只取标记行）匹配实测吸附支；匹配失败不套默认值。范围按六位小数闭区间比较，回归使用原点。两点能确定直线，但不足以证明区间线性。

- Langmuir 以绝对压力 Pc（mmHg）拟合 Pc/Q 对 Pc。默认 `minPressureMmHg: 0.001`、`maxPressureMmHg: 760`。下限为零时显式传 `0`。`report` 工具按相对压力筛选时需同时指定 `pressureUnit: "P/P0"` 和 `minPP0` 或 `maxPP0`。无绝对压力时须提供经确认的 `saturationMmHg`。
  绝对压力模式可传 `isothermRangeMmHg: [下限, 上限]`，与拟合区间取交集。`excludeAdsorptionPoints` 为按原吸附支顺序从 1 开始的排除点号，筛选后不重新编号。两者均不能与 `useReportPoints` 混用。`selection` 记录设置、交集、实际压力范围、选点及未选原因。
- t-Plot 指定 `thickness`：`type-1`、`harkins-jura`、`halsey`、`broekhoff-de-boer` 或 `carbon-black-stsa`。软件回退范围为 P/P0 0.01–0.999、厚度 0–100 Å。按实报设置 `minThicknessA`、`maxThicknessA` 和压力区间或使用原表标记。多点按软件迭代加权。`areaCorrection` 为面积校正因子，`totalArea` 可用同次 `bet`（默认）、`langmuir` 或已确认的总面积（m²/g）。

`evidence` 只读取有来源的样品、点数、压力特征、原表及可计算的 BET 回归量，返回空 `artifacts`。诊断、适用性和交付范围由模型结合[分析资料库](../corax/skills/device-automation/references/gas_adsorption_kb/README.md)判断。

原表选点连续性是和实测吸附支的比对结果；参照不足时 `consecutive` 为 `null`。t-Plot 的 BET 面积差使用同次计算得到的正面积，保留 BET 自身的诊断，数值可算不代表科学上应采纳。试算没有任何完成项时只返回各项错误，不签发可用于终稿的 `trialRef`。

普通文档阅读使用 `read_pdf`（页码从 1 开始，可按返回的 next 续读）或 `read_excel`（只给路径列出工作表，指定 sheet 和 range 读取区域）。不依赖模型支持 PDF 或 Excel 附件。

`report` 支持 `source.type: "xlsx"`。本应用导出的带版本描述的点表可直接读回；其他工作簿需要在 `source.mapping` 指定工作表、数据首末行、压力列、吸附量列、分支、气体、温度及单位。例如：`{"sheet":"吸附数据","firstRow":2,"lastRow":50,"pressureColumn":"B","uptakeColumn":"C","branch":"adsorption","gas":"N2","temperatureK":77.3,"uptakeUnit":"cm3(STP)/g"}`。混合分支表使用 `branch: {column, adsorption, desorption}` 指定两种标记。数值列和精度文本冲突时需人工核对。计算默认返回摘要，完整数组保存在 `resultsPath`。

`report` 按意图选择动作：`inspect` 只读取 PDF/XLSX 概要；`analyze` 必须指定 `calculations`；`export` 必须指定 `output.formats`，可附带 `calculations` 在同一次调用中完成拟合和交付。`supplement` 针对 PDF，用 `targets` 指定需要补齐的项目，也可附带输出格式。`get_points` 分页读取 PDF 点表；`list_models`、`inspect_model`、`list_ads` 查询资源。

```json
{
  "action": "export",
  "source": { "type": "pdf", "path": "E:/实验/样品报告.pdf" },
  "calculations": { "bet": { "useReportPoints": true }, "langmuir": { "useReportPoints": true } },
  "output": { "formats": ["pdf", "xlsx"] }
}
```

- 结构化等温线使用 `source: { type: "isotherm", data: { gas, temperatureK, uptakeUnit, branches } }`，必须指定计算项目，仅返回计算结果。分支为 `adsorption` / `desorption`，点格式为 `{ pp0, uptake }`，单位为 `cm3(STP)/g` 或 `mmol/g`。本地 Node 调用方可使用 `auto-agent/report` 的同一计算入口。
- `supplement` 以 `targets` 决定补算项目，`calculations` 可以只指定 `adsId`。模型参数和 BJH 分支必须与目标对应。实际生成的文件见 `artifacts`，失败原因按格式列在 `exportErrors` 中；单个输出失败不会丢弃其余产物。
- 普通 BET 默认按 0.045–0.31 拟合，记录实际点数、C、R²、BETSI 开关和一致性提示。两点拟合即使 R² 为 1 也不作为可靠性证据。单层容量不为有限正值时结果为 `invalid`，面积返回 `null`，仍保留诊断。用户可指定区间和吸附质分子横截面积；默认横截面积来自所选 `.ADS`。
- `bet: { "betsi": {} }` 启用 BETSI 智能选点。默认至少 5 点、R² ≥ 0.995、实测单层压力与理论值相差不超过 20%；可覆盖 `minPoints`、`minRSquared`、`maxPressureErrorPercent` 及搜索压力范围。实现沿用 BETSI 的窗口判据与排序，实测单层压力采用线性插值；算法标识为 `betsi-linear-v1`。未找到合格窗口时返回原因，不降级到普通拟合。
- BJH `branch` 分吸附和脱附。`rangeMode: "query"` 按开发说明同时筛选压力和孔宽，默认 0.1–0.995、1.7–300 nm；`adjacent` 对应桌面版本的跨界分箱，按孔宽保留邻点，按平均孔宽输出；`all` 为全范围。未指定模式时，显式压力使用 query，否则使用本地参考报告验证过的 adjacent。累计默认从大到小，可传 `cumulative: "ascending"`。只对 P/P0 < 0.9998 的点建表，脱附共享最后一个合格吸附点。支持标准及 KJS 修正。
- `list_ads` 列出内置 G12 吸附质物性。默认只在气体和标称温度可唯一匹配时选择；候选不唯一或未标温度时须指定已确认的 `adsId`。计算结果记录物性文件标识和哈希。
- NLDFT 按 `modelId` 选择内置核，例如 `nldft: [{ "modelId": "model001" }]`。`list_models` 列出 58 个核，`inspect_model` 返回对应几何、压力和孔宽范围。独立 DFT 使用核及实测 STP 吸附量；其他计算或显式选择 ADS 时仍校验物性文件。
- `corax/assets/nldft/` 包含 15 个基准核和 43 个扩展核，扩展核哈希见 `extensions.json`。`RepCalcModel.xml` 中另有三项暂未启用：`model016` 跃迁行多一列，`model019` 压力网格倒序，`model112` 的 XML 标注 MWNT 而核头标注 SWNT。`model201` 保留原始 118 列，包括逐行一致的两列 4.976 Å。混合孔核面积遵循 SiCOPE 的切换规则：从狭缝系数起步，仅识别狭缝转圆柱、狭缝或圆柱转球形。`modelQ005/Q008/Q103/Q104` 因而与核文件标注存在差异。
- `list_models` 支持 `gas`、`temperatureK`（±1 K）和 `geometry`，异常资源返回 `available: false`。构建和实际求解仍校验原文件。默认物性匹配失败时，组合请求分别报告依赖物性的项目错误，独立核反演可继续。明确指定的 `adsId` 必须有效。
- 不明确的 PDF 分支需要用户确认后指定 `adsorptionPointCount`。程序保留实测行序，不从图上补点。等温线吸附量统一为 cm³(STP)/g；明确标为 mmol/g 的数据按 22.414 换算，单位缺失或不受支持时报告页码并停止复算。
- PDF 来源可在 `source` 中指定 `expectedSamName`、`expectedPort`、`adsorptionPointCount`。未请求计算时，PDF 导出整理已识别的原报告数据：保留仪器单位、耗时、原始 BET 表、t-Plot 选点及 BJH 分箱。原页号用于溯源，整理版不保证复刻所有原始图页。指定复算时不附带原报告旧表；补算用 `supplement`。`output.language` 指定 PDF 语言，默认中文；原始表头和方程保留来源表述。

## NLDFT 运算与可比性

`opt` 指按模型压力网格选点。复算时传入报告印出的正则化参数 `lambda`（物理值，不是事件里的对数）。未固定时在 log10 λ = −3 到 3 间隔 0.5 扫描，追加配置值 `scanLambda`（缺省 0.2）后去重。按 λ 降序求解，再按升序计算最小二乘与平滑 L 曲线的曲率峰。`scan` 记录两个候选和最终对数值。重新扫描不能证明与原参数相同。

内置核的单线反演默认 `pointSelection: "opt"`：在实测范围内按各核压力网格做修正 Akima 插值，以对数孔宽三次样条和非负约束拟合。`gridStart: "gas"`（默认）取气体孔宽下界（氮气 3、氩气 2.95、二氧化碳 3.23、氧气和氢气 2 Å），`"kernel"` 取开发说明中的核首列。两者会产生不同的矩阵，复现时要注明。`pointSelection: "measured"` 使用独立的离散实测点反演，其 λ 尺度不同。`converged` 为假时结果只供诊断。

输出包括累计孔容（cm³/g）、实验与重建吸附量（cm³(STP)/g）、残差、RMSE、λ、核文件哈希及方法标识。OPT 的实验量是插值到核网格的 Q，累计量保留样条结果，另算的分箱增量以非负且总量守恒为约束。`poreBands` 默认按 0.7、1、2、5、10、50 nm 分段，可传 `poreWidthEdgesNm`。

## 验证

`node --import tsx --test tests/node/g12-consistency.test.ts tests/node/linear-models.test.ts` 无需安装厂家软件。独立参考使用本机 G12 `NLDFT.cpp`、`MathUtils.cpp`、`ReCalc.cpp` 的 M1 插值、Climber SVD / NNLS DLL 及 `BaseCalc.cpp`。58 核在同一合成等温线上分别以气体和核网格起点运行单线 OPT，自动 λ 和固定 λ=100 组合共 232 组。回归测试保留原 15 核的自动扫描基准、43 核的自动扫描数值及四组面积参考。该对照不覆盖独立离散模式，也不表明具体样品适合该核。

`SICOPE_MODEL_REFERENCE_DIR` 指向含 Halsey、Harkins 和 Broekhoff 三份 SiCOPE 导出报告的目录，可对照氮气碳孔核 model001/002/003 的固定和自动 λ、分布和拟合数据。`SICOPE_REGRESSION_PDF` 指定含 10 个 BET 点和 34 个 Langmuir 点的参考报告，检查复算与导出。

`node --import tsx --test tests/node/report.test.ts` 运行合成回归和内置模型校验。设置 `SICOPE_REPORT_FIXTURE` 为 `1-空气_微孔_Port1_20261113174333.PDF` 的绝对路径、`SICOPE_PC_FIXTURE` 为 `江苏青昀_PC-C_快速介孔_Port4_20261106095046.PDF` 的绝对路径，可一并验证真实报告的普通 BET、BETSI、BJH、缺项补算、NLDFT 分段和 PDF 导出。
