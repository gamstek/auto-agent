# 气体吸附分析经验卡片标准模板（v2.0）

**目录说明：** 本目录（`./experience_cards/`）与 `../MASTER_KB.md` 同为 RAG **第一优先必查知识源**（同等最高权重）。  
**命名规范：** 正式沉淀卡片采用 `EXP-{三位序号}_{材料大类}_{等温线类型}_{核心特征}.md`（例如：`EXP-001_多孔碳_I型_无脱附支微孔表征.md`）。  
**字段与职责红线：** 卡片专职沉淀经验证的**物理吸附模型选型与计算内核精确入参方案**（1:1 对齐 `../instrument_specs/计算引擎参数接口与物性常数表.md`），不记录任何仪器品牌型号或下游输出文档排版样式。

```yaml
card_id: "EXP-XXX"
version: "2.0"
status: "active"                 # active（生效参与必查）/ deprecated（已被人工裁定替代，仅留溯源）
created_at: "YYYY-MM-DD"
source_reference: "脱敏案例来源标识"

# 结构化元数据（用于检索前置过滤、气体能力门禁与量纲换算）
metadata:
  adsorptive: "N2 / Ar / CO2 / Kr"
  temperature_K: 77.35
  saturation_pressure_mmHg: 760.0    # 用于独立 Langmuir 绝对压力 (mmHg) 换算
  material_class: "porous_carbon / oxide / silica / zeolite / alpo / mof / unknown"
  isotherm_type: "Type I(a) / I(b) / II / III / IV(a) / IV(b) / V / VI / I+IV"
  hysteresis_type: "None / H1 / H2(a) / H2(b) / H3 / H4 / H5"
  has_desorption: true
  min_relative_pressure: 0.0001
  max_relative_pressure: 0.995
  data_quality_flags: []             # 可选标签：oversaturation_trimmed / low_pressure_hysteresis / missing_ultralow_pressure / high_pressure_truncated / helium_entrapment_suspected

# 场景与等温线定量特征摘要（语义召回核心依据）
case_profile: >
  简述实测等温线关键定量特征、信息残缺情况、实测伪影干扰（如原始程序标签冲突、空化 vs 渗流骤降、过饱和飙升点剔除、超低压盲区）及核心表征目标。

# 经验证有效的分析模型与计算引擎精确入参方案（按物理适用性启停）
recommended_analysis:
  # --- 第一层：基础容量与比表面积模型 ---
  Single_Point:
    gurvich_valid: true              # 仅高压存在明确水平饱和平台时为 true；Type II / H3 无限陡升或高压截断时置 false
    ads_p_p0_threshold: 0.95         # adsCalThresholdValue (0.95 ~ 0.99，避开 >= 0.998 过饱和点)
    des_p_p0_threshold: 0.95         # desCalThresholdValue
    surface_area_p_p0_threshold: 0.30 # surfaceAreaCalThresholdValue（微孔或 Type IV(b) 须下移至 Rouquerol 拐点处）
    rationale: "高压平台有效性判定及单点阈值取值依据"

  BET:
    enabled: true
    range_p_p0: [0.05, 0.30]         # [startPP0, endPP0]
    points: 5                        # 强制 >= 4（优选 >= 5）
    sigma_m_nm2: 0.162               # molecular_cross_sectional_area
    exclude_points: []               # 异常离群点屏蔽列表（常规为空）
    rationale: "选区物理依据与四项 Rouquerol 准则 + 极大值拐点核验摘要"

  # --- 第二层：微孔-外表面分离与单层参考模型（按物理适用性启停） ---
  t_Plot:
    enabled: true
    formula_type: 5                  # 0: Reference / 1: KJS / 2: Halsey / 3: Harkins-Jura / 4: Broekhoff-de Boer / 5: Carbon Black STSA
    formula_name: "Carbon Black STSA"
    thickness_range_A: [4.3, 6.4]    # [startthickness, endthickness]（单位：Å）
    pp0_range: [0.05, 0.70]          # [startPP0, endPP0]（必须同步覆盖 thickness_range_A 对应的相对压力区间，保证交集点数 >= 4）
    surface_area_type: 0             # 固定 0 (BET 总表面积基准)
    correction_factor: 1.0
    rationale: "厚度方程匹配、双区间交集线性段选取及微孔体积/外表面积解读说明"

  Langmuir:
    enabled: false                   # 仅限 Type I 强微孔参考时置 true；Type II / IV 多层吸附体系保持 false
    range_p_p0: [0.02, 0.20]         # 物理选区相对压力参考
    range_mmHg: [15.2, 152.0]        # 【内核实际入参】绝对压力区间 P_mmHg = range_p_p0 * saturation_pressure_mmHg
    points: 5                        # 强制 >= 4
    rationale: "Type I 微孔平台单层近似适用性及绝对压力 mmHg 换算说明"

  # --- 第三层：高权重主力孔径分布模型 ---
  DFT:
    enabled: true
    selected_kernel: "modelQ004"     # 严格限定 MASTER_KB.md 15 个实体 .mod 核白名单
    geometry_enum: 3                 # 【必传强绑定枚举】0: Slit / 1: Cylinder / 3: Complex（严禁传 2；modelQ102 必须传 1）
    pp0_range: [0.0001, 0.995]       # [StartPP0, EndPP0]，EndPP0 <= 0.995 过滤过饱和点
    all_lambda: true                 # true: L-curve 自动寻优正则化参数；false: 使用下方固定 lambda
    lambda: null
    trial_candidates:
      - { kernel: "modelQ004", geometry_enum: 3 }
      - { kernel: "modelQ002", geometry_enum: 0 }
      - { kernel: "model003",  geometry_enum: 0 }
    rationale: "五维选核约束、geometry 绑定核验及多核试算残差（RMS Error）择优依据"

  BJH:
    ads_enabled: false               # adsordes = 0（吸附支）
    des_enabled: false               # adsordes = 1（脱附支；无脱附支或空化控制时强制置 false）
    primary_branch: "adsorption / desorption / none"
    formula_type: 3                  # 0..5（有序介孔氧化硅推荐 1: KJS）
    formula_name: "Harkins and Jura"
    correction_type: 0               # 0: Standard / 1: KJS (+0.3 nm 曲率修正) / 2: Faas
    open_pore_fraction: 0.0          # Fraction [0.0, 1.0]，仅吸附支生效，常规保持 0.0
    pore_range_A: [20.0, 500.0]      # [startWidth, endWidth]（单位：Å；下限严守 >= 20.0 Å）
    pp0_range: [0.10, 0.995]         # [startPP0, endPP0]
    rationale: "支线选择、空化 vs 渗流判据、厚度与修正算法匹配及孔宽边界结论"

  HK:
    enabled: false                   # 仅限 N2 / Ar / CO2 微孔体系；严禁用于 Kr / O2 / CH4
    pore_geometry: 0                 # 0: Slit (原始 HK) / 1: Cylinder (Saito-Foley) / 2: Sphere
    adsorbent_preset: 2              # 0: Aluminophosphere / 1: Aluminosilicate / 2: Carbon-Grahite(Ross/Olivier) / 3: Carbon-Graphite(HK) / 4: Zeolite
    isotherm_range_p_p0: [0.0001, 0.18]
    cheng_yang_correction: false     # 仅当 HKLangmuir 区间点数 >= 4、R > 0.98 且 Qm > Q_max 时方可置 true
    hk_langmuir_range_p_p0: [0.02, 0.20] # ReCalcHKLangmuir 入参（单位为相对压力 p/p0）
    rationale: "孔形与 5 类吸附剂预设匹配、Cheng-Yang 三项门禁预检及低压充分性依据"

  # --- 第四层：微孔势能扩展验证模型 ---
  DR:
    enabled: false                   # 仅限 N2 / Ar / CO2
    range_p_p0: [0.0001, 0.05]
    beta: 0.33                       # N2: 0.330 / Ar: 0.267 / CO2 碳基标准: 0.35 (内核预设 0.461)
    rationale: "微孔填充线性区拟合与微孔极限体积 V0 / 特征吸附能 E0 补充依据"

  DA:
    enabled: false                   # 仅限 N2 / Ar / CO2
    range_p_p0: [0.0001, 0.05]
    beta: 0.33
    optimize_exponent: true          # enable: true(1 自动寻优) / false(0 固定指数)
    exponent_n: 2.0                  # 物理边界硬护栏 [1.0, 4.0]；若自动寻优越界或报 60044 则置 optimize_exponent: false 并指定合理固定 n
    rationale: "非均一微孔指数校验（[1.0, 4.0] 护栏）及碳基 Medek 当量孔径适用边界说明"

# 关键决策避坑点与边界说明
decision_notes:
  - "记录该类场景下的关键物理边界、内核参数避坑点或人工冲突裁定结论"
```
