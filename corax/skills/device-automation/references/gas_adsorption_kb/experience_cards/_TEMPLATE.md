# 气体吸附分析经验卡片标准模板（v1.0）

**目录说明：** 本目录（`./experience_cards/`）与 `../MASTER_KB.md` 同为 RAG **第一优先必查知识源**（同等最高权重）。  
**命名规范：** 正式沉淀卡片采用 `EXP-{三位序号}_{材料大类}_{等温线类型}_{核心特征}.md`（例如：`EXP-001_多孔碳_I型_无脱附支微孔表征.md`）。  
**字段红线：** 卡片彻底剥离任何仪器品牌、设备型号与软件版本字段，仅围绕物理化学体系、等温线实测特征、经验证的全候选模型参数及决策避坑要点建模。

```yaml
card_id: "EXP-XXX"
version: "1.0"
status: "active"                 # active（生效参与必查）/ deprecated（已被人工裁定替代，仅留溯源）
created_at: "YYYY-MM-DD"
source_reference: "脱敏案例来源标识"

# 结构化元数据（用于检索前置过滤与同条件冲突巡检）
metadata:
  adsorptive: "N2 / Ar / CO2"
  temperature_K: 77.3
  material_class: "porous_carbon / oxide / silica / zeolite / mof / unknown"
  isotherm_type: "Type I(a) / I(b) / II / III / IV(a) / IV(b) / V / VI / I+IV"
  hysteresis_type: "None / H1 / H2(a) / H2(b) / H3 / H4 / H5"
  has_desorption: true
  min_relative_pressure: 0.0001
  max_relative_pressure: 0.995

# 场景与等温线定量特征摘要（语义召回核心依据）
case_profile: >
  简述实测等温线关键定量特征、信息残缺情况、潜在干扰（如文件名冲突、空化假峰、超低压缺失）及分析目标。

# 经验证有效的分析模型与参数方案（含标配基础项、高权重主力模型及灵活扩展模型）
recommended_analysis:
  # --- 报告标配基础模型 ---
  BET:
    enabled: true
    range_p_p0: [0.05, 0.30]
    points: 5
    rationale: "选区物理依据与四项 Rouquerol 准则核验摘要"
  Langmuir:
    enabled: true
    range_p_p0: [0.05, 0.30]
    rationale: "标配输出选区设置及对单层假设适用性/偏离度的边界说明"
  t_Plot:
    enabled: true
    thickness_curve: "Harkins and Jura / Broekhoff-de Boer / Carbon Black STSA"
    thickness_range_A: [3.5, 5.0]
    rationale: "厚度曲线与线性段选取依据，外表面积与微孔体积解读说明"

  # --- 高权重主力孔结构模型 ---
  BJH:
    enabled: false
    branch: "adsorption / desorption / none"
    pore_range_A: [20.0, 500.0]
    thickness_curve: "Harkins and Jura / Broekhoff-de Boer / Carbon Black STSA"
    rationale: "支线选择、介孔孔宽边界与空化假峰排查结论"
  HK:
    enabled: false
    pore_geometry: "slit / cylinder / sphere / none"
    cheng_yang_correction: true
    rationale: "孔形匹配、Cheng-Yang 校验与微孔低压充分性依据"
  DFT:
    enabled: true
    selected_kernel: "modelQ004"             # 严格限定来自 MASTER_KB.md 的 15 核白名单
    trial_candidates: ["modelQ004", "modelQ002", "model003"]
    rationale: "五维选核依据及后台试算拟合残差择优说明"

  # --- 灵活可选扩展模型 ---
  DR:
    enabled: false
    range_p_p0: [0.0001, 0.05]
    beta: 0.33
    rationale: "均一微孔体系微孔体积与特征能量补充依据"
  DA:
    enabled: false
    range_p_p0: [0.0001, 0.05]
    beta: 0.33
    optimize_exponent: true
    rationale: "非均一微孔体系指数优化、特征能量与 Medek 当量孔径补充依据"

# 关键决策避坑点与边界说明
decision_notes:
  - "记录该类场景下的关键决策边界、常见误判点或人工冲突裁定结论"
```