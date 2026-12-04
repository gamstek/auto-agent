# SiCOPE 报告分析

`compare` 接收同一源文件和 1–12 项 `trials: [{id, calculations}]`，按请求顺序返回各候选参数、摘要、完整结果及 `trialRef`。同一来源的 `export` 可传一个 `trialRef` 替代 `calculations`，核对内容哈希、来源、分支、单位后直接渲染该次结果。选用哪个区间由分析者说明理由。

`analyze` 和 `export` 支持独立复算 `calculations.langmuir` 和 `calculations.tplot`。Langmuir 用吸附支的绝对压力 p（mmHg）拟合 p/Q 对 p；无绝对压力时须提供经确认的 `saturationMmHg`。默认相对压力窗口 0.05–0.30，允许显式指定。t-Plot 必须指定 `thickness`，支持 `harkins-jura`、`halsey`、`broekhoff-de-boer`、`carbon-black-stsa`；`minThicknessA`、`maxThicknessA` 默认 3.5–5 Å。线性回归至少需要两个不同的有效横坐标；两点即可确定直线，不能据此证明区间线性。分析者需结合点数、区间和方法资料解释选点。t-Plot 的微孔面积只在同次有合格 BET 面积时给出。原报告转排与独立复算的结果应分别解释。

`evidence` 只读取有来源的样品、点数、压力特征、原表及可计算的 BET 回归量，返回空 `artifacts`。诊断、适用性和交付范围由模型结合[分析资料库](../corax/skills/device-automation/references/gas_adsorption_kb/README.md)判断。

原表选点连续性是和实测吸附支的比对结果；参照不足时 `consecutive` 为 `null`。t-Plot 的 BET 面积差使用同次计算得到的正面积，保留 BET 自身的诊断，数值可算不代表科学上应采纳。试算没有任何完成项时只返回各项错误，不签发可用于终稿的 `trialRef`。

普通文档阅读使用 `read_pdf`（页码从 1 开始，可按返回的 next 续读）或 `read_excel`（只给路径列出工作表，指定 sheet 和 range 读取区域）。不依赖模型支持 PDF 或 Excel 附件。

`report` 支持 `source.type: "xlsx"`。本应用导出的带版本描述的点表可直接读回；其他工作簿需要在 `source.mapping` 指定工作表、数据首末行、压力列、吸附量列、分支、气体、温度及单位。例如：`{"sheet":"吸附数据","firstRow":2,"lastRow":50,"pressureColumn":"B","uptakeColumn":"C","branch":"adsorption","gas":"N2","temperatureK":77.3,"uptakeUnit":"cm3(STP)/g"}`。混合分支表使用 `branch: {column, adsorption, desorption}` 指定两种标记。数值列和精度文本冲突时需人工核对。计算默认返回摘要，完整数组保存在 `resultsPath`。

`report` 按意图选择动作：`inspect` 只读取 SAM/PDF 概要；`analyze` 必须指定 `calculations`；`export` 必须指定 `output.formats`，可附带 `calculations` 在同一次调用中完成拟合和交付。`supplement` 针对 PDF，用 `targets` 指定需要补齐的项目，也可附带输出格式。`get_points` 分页读取 PDF 点表；`list_models`、`inspect_model`、`list_ads` 查询资源。

```json
{
  "action": "export",
  "source": { "type": "sam", "path": "E:/实验/样品.SAM", "uptakeUnit": "cm3(STP)/g" },
  "calculations": { "nldft": [{ "modelId": "model001" }] },
  "output": { "formats": ["pdf", "xlsx"] }
}
```

- 结构化等温线使用 `source: { type: "isotherm", data: { gas, temperatureK, uptakeUnit, branches } }`，必须指定计算项目，仅返回计算结果。分支为 `adsorption` / `desorption`，点格式为 `{ pp0, uptake }`，单位为 `cm3(STP)/g` 或 `mmol/g`。本地 Node 调用方可使用 `auto-agent/report` 的同一计算入口。
- `supplement` 以 `targets` 决定补算项目，`calculations` 可以只指定 `adsId`。模型参数和 BJH 分支必须与目标对应。实际生成的文件见 `artifacts`，失败原因按格式列在 `exportErrors` 中；单个输出失败不会丢弃其余产物。
- 普通 BET 默认按 0.045–0.31 拟合，记录实际点数、C、R²、BETSI 开关和一致性提示。两点拟合即使 R² 为 1 也不作为可靠性证据。单层容量不为有限正值时结果为 `invalid`，面积返回 `null`，仍保留诊断。用户可指定区间和吸附质分子横截面积；默认横截面积来自所选 `.ADS`。
- `bet: { "betsi": {} }` 启用 BETSI 智能选点。默认至少 5 点、R² ≥ 0.995、实测单层压力与理论值相差不超过 20%；可覆盖 `minPoints`、`minRSquared`、`maxPressureErrorPercent` 及搜索压力范围。实现沿用 BETSI 的窗口判据与排序，实测单层压力采用线性插值；算法标识为 `betsi-linear-v1`。未找到合格窗口时返回原因，不降级到普通拟合。
- `bjh: [{ "branch": "adsorption" }, { "branch": "desorption" }]` 分别计算吸附支和脱附支。默认压力范围 0.1–0.995、孔径 1.7–300 nm、Harkins–Jura 厚度及 standard 修正；可选 Halsey、KJS 或覆盖压力、孔径和已确认的 Kelvin 系数。计算使用 `.ADS` 液体体积换算及分支系数；G12 氮气约 77 K 的缺省 Kelvin 系数会明确标记。脱附支没有足够的实测点时拒绝计算；有数据时按 G12 处理共享转折点。
- `list_ads` 列出内置 G12 吸附质物性。默认只在气体和标称温度可唯一匹配时选择；候选不唯一或未标温度时须指定已确认的 `adsId`。计算结果记录物性文件标识和哈希。
- NLDFT 按 `modelId` 选择内置核，例如 `nldft: [{ "modelId": "model001" }]`。模型必须同时在 G12 的 `RepCalcModel.xml` 中注册并有内置 `.mod`，部署和加载时校验 SHA-256。根据模型头校验气体、温度和指定分支；材料和孔形由用户需求或已确认条件确定。
- 不明确的 PDF 分支需要用户确认后指定 `adsorptionPointCount`。程序保留实测行序，不从图上补点。等温线吸附量统一为 cm³(STP)/g；明确标为 mmol/g 的数据按 22.414 换算，单位缺失或不受支持时报告页码并停止复算。
- PDF 来源可在 `source` 中指定 `expectedSamName`、`expectedPort`、`adsorptionPointCount`。未请求计算时，PDF 导出整理已识别的原报告数据：保留仪器单位、耗时、原始 BET 表、t-Plot 选点及 BJH 分箱。原页号用于溯源，整理版不保证复刻所有原始图页。补算用 `supplement`。`output.language` 指定 PDF 语言，默认中文；原始表头和方程保留来源表述。`csv` 仅适用于 SAM。

## NLDFT 运算与可比性

`opt` 指按模型压力网格自动选点；它不表示已复现仪器完整的最优 λ 策略。`opt-ls` 只按残差与粗糙度的最小二乘拐点选择 λ，不包含厂家组合选择中的样条 L 曲线候选。与仪器核验时请分别核对网格、λ 和数据来源。OPT 分段孔容使用样条在各分界处的累计孔容之差。

三种经过仪器导出对照的氮气碳孔核 model001/002/003 默认 `pointSelection: "opt"`：在实测范围内按各核压力网格做修正 Akima 插值，以对数孔宽三次样条和非负约束拟合。未指定 λ 时扫描正则化参数，按残差与粗糙度曲线的最小二乘拐点选取；实际网格、λ 和选择方法随结果返回。`pointSelection: "measured"` 使用独立的离散实测点反演，其 λ 尺度不同。其他核默认保留离散方法。`converged` 为假时结果只供诊断。`SICOPE_MODEL_REFERENCE_DIR` 可指定包含三种参考 PDF 的目录来运行逐分箱及拟合曲线回归。

输出包括每个孔宽 bin 的孔容和累计孔容（cm³/g）、实测和重建吸附量（cm³(STP)/g）、残差、RMSE、λ、核文件哈希及方法标识。收敛时返回 `poreBands`，默认按 1、2、5、10、20、100 nm 分段，可传 `poreWidthEdgesNm`；左端点包含、右端点不含，最后一段包含余量。此版本采用离散 NNLS；SiCOPE 的样条反演、插值和 λ 的尺度不同，同名参数不保证逐项数值等同。SiCOPE 校验应使用同一份等温线和核，并对照重建曲线和累计孔容。

## 验证

`node --import tsx --test tests/node/report.test.ts` 运行合成回归和内置模型校验。设置 `SICOPE_REPORT_FIXTURE` 为 `1-空气_微孔_Port1_20261113174333.PDF` 的绝对路径、`SICOPE_PC_FIXTURE` 为 `江苏青昀_PC-C_快速介孔_Port4_20261106095046.PDF` 的绝对路径，可一并验证真实报告的普通 BET、BETSI、BJH、缺项补算、NLDFT 分段和 PDF 导出。
