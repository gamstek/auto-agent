const englishDiagnostics = new Map<string, string>([
  [
    '缺少完整绝对压力，校正单层容量按相对压力拟合。',
    'Absolute pressures incomplete. The correction uses a relative-pressure regression.',
  ],
  [
    '低压端无有效孔宽的行按仪器表格记零，不参与中值孔径插值。',
    'Zero-width low-pressure rows are placeholders and are excluded from median interpolation.',
  ],
  ['HK 平滑要求吸附量严格递增。', 'HK smoothing requires strictly increasing uptake.'],
  ['HK 平滑后相对压力超出有效范围。', 'Invalid relative pressure after HK smoothing.'],
  [
    '球形孔只支持按物性计算相互作用参数。',
    'Spherical pores require interactions calculated from physical properties.',
  ],
  ['HK 平滑后孔宽无效。', 'Invalid pore widths after HK smoothing.'],
  [
    '半孔容位置不唯一，无法确定中值孔径。',
    'Multiple half-volume crossings; median width indeterminate.',
  ],
  [
    '首点累计孔容超过半孔容，仅能给出中值孔径上限。',
    'The first point exceeds half volume. Only an upper bound is available.',
  ],
  [
    '累计孔容存在下降段，请核对吸附支。',
    'Cumulative volume decreases. Check the adsorption branch.',
  ],
  [
    '该气体或温度缺少 HK 吸附质势能参数。',
    'HK parameters are unavailable for this gas or temperature.',
  ],
  ['SF 圆柱孔级数未收敛。', 'The SF cylinder series did not converge.'],
  [
    '孔宽超出 HK 求解范围，请缩小压力上限。',
    'Width outside the HK solver range. Lower the pressure limit.',
  ],
  ['请核对 HK 相对压力区间。', 'Check the HK relative pressure range.'],
  ['HK 孔宽重复，请检查压力点。', 'Duplicate HK widths. Check pressure points.'],
  ['HK 微分孔容超出有效范围。', 'Invalid differential HK volume.'],
  ['HK 区间内可反解孔宽的点不足两个。', 'Fewer than two solvable points in the HK range.'],
  ['请核对微孔拟合相对压力区间。', 'Check the relative pressure range for micropore fitting.'],
  ['微孔拟合结果超出有效范围。', 'Micropore results outside the valid range.'],
  [
    '原选点与指定压力区间或排除点不能同时使用。',
    'Original point selection conflicts with pressure limits or exclusions.',
  ],
  [
    'Langmuir 只能指定一种压力区间。',
    'Choose either absolute or relative pressure limits for Langmuir.',
  ],
  [
    '请核对 Langmuir 压力范围与分子横截面积。',
    'Check Langmuir pressure limits and molecular cross section.',
  ],
  [
    'Langmuir 等温线范围与拟合范围没有有效交集。',
    'Langmuir fit and isotherm windows do not overlap.',
  ],
  [
    'Langmuir 需要绝对压力（mmHg）或已确认的饱和压力。',
    'Langmuir requires absolute pressure (mmHg) or confirmed saturation pressure.',
  ],
  ['Langmuir 选点的压力和吸附量不能为零。', 'Langmuir requires nonzero pressure and uptake.'],
  [
    'Langmuir 斜率或截距非正，不能报告物理有效的单层容量。',
    'Non-positive slope or intercept: no valid Langmuir monolayer capacity.',
  ],
  [
    't-Plot 选点不足 4 个，无法充分检验线性区间。',
    'Fewer than four t-Plot points; linearity is not established.',
  ],
  ['t-Plot 相关系数低于 0.995，请核对线性区间。', 't-Plot R below 0.995. Check the fit window.'],
  [
    '未找到明确的 Rouquerol 局部极大值，未计算单点面积。',
    'No distinct Rouquerol peak. Single-point area unavailable.',
  ],
  [
    'Rouquerol 首个极大值点不在多点 BET 选点中。',
    'First Rouquerol peak outside the selected BET points.',
  ],
  [
    'modelQ002 的相对压力上限不得超过 0.989。',
    'modelQ002 requires an upper relative pressure limit of 0.989 or less.',
  ],
  ['等温线吸附量单位未得到验证。', 'The isotherm uptake unit has not been verified.'],
  ['报告缺少实验气体或温度。', 'The report is missing the experimental gas or temperature.'],
  [
    '等温线分支不明确，请先确认分界。',
    'The isotherm branch boundary is unclear. Confirm it before calculation.',
  ],
  ['所需分支没有足够的等温线点。', 'The requested branch does not have enough isotherm points.'],
  [
    '请按已确认的材料、孔形及分支选择模型核。',
    'Choose a model kernel using the confirmed material, pore geometry and isotherm branch.',
  ],
  [
    '没有匹配气体、温度和可用压力范围的内置核。',
    'No built-in kernel matches the gas, temperature and available pressure range.',
  ],
  [
    '起始相对压力必须小于结束相对压力。',
    'The minimum relative pressure must be below the maximum.',
  ],
  ['吸附量换算后超出可计算范围。', 'The converted uptake is outside the numerical range.'],
  [
    '该 .ADS 未提供有效的 BET 分子横截面积。',
    'The selected ADS file does not provide a valid BET molecular cross-sectional area.',
  ],
  [
    '所选 .ADS 缺少有效的本分支 BJH 系数，请提供已确认的 kelvinFactorNm。',
    'The selected ADS file lacks a valid BJH coefficient for this branch. Provide a confirmed Kelvin factor (kelvinFactorNm).',
  ],
  [
    '实验气体或温度与模型核不匹配。',
    'The experimental gas or temperature does not match the model kernel.',
  ],
  [
    '选定的分支与模型文件标明的分支不一致。',
    'The selected branch does not match the branch recorded in the model file.',
  ],
  [
    'BET 拟合区间内至少需要两个不同压力点。',
    'The BET fit range requires at least two distinct pressure points.',
  ],
  [
    '只有两个拟合点，R² 不能用于判断拟合可靠性。',
    'Only two points were fitted; R² cannot establish fit reliability.',
  ],
  ['BET 常数 C 不为有限正值。', 'The BET constant C is not finite and positive.'],
  ['单层吸附量不为有限正值。', 'The monolayer uptake is not finite and positive.'],
  ['BET 比表面积超出可计算范围。', 'The BET surface area is outside the numerical range.'],
  ['q(1−p/p₀) 在拟合区间内并非单调不减。', 'q(1−p/p₀) is not nondecreasing in the fit range.'],
  [
    '模型给出的单层压力在实际选点范围之外。',
    'The model monolayer pressure is outside the selected pressure range.',
  ],
  [
    'BETSI 搜索范围超过 2000 点，请缩小压力范围。',
    'The BETSI search range has more than 2,000 points. Narrow the pressure range.',
  ],
  [
    'BETSI 搜索范围含重复相对压力点，请先确认选点。',
    'The BETSI search range contains duplicate relative pressures. Confirm the selected points.',
  ],
  ['BETSI 所选窗口复核未通过。', 'The selected BETSI fit window did not pass validation.'],
  ['BJH 相对压力或孔径范围无效。', 'The BJH relative pressure or pore diameter range is invalid.'],
  [
    'BJH 需要正的液体体积换算系数及 Kelvin 系数。',
    'BJH requires positive liquid-volume conversion and Kelvin factors.',
  ],
  [
    'BJH 分数修正仅用于吸附支。',
    'The BJH fraction correction applies only to the adsorption branch.',
  ],
  [
    'BJH 需要所选范围内至少三个有效点（含合格的共享转折点）。',
    'BJH requires at least three points in range, including any eligible shared turning point.',
  ],
  [
    'BJH 压力范围内有重复相对压力点，请确认选点。',
    'The BJH range contains duplicate relative pressures. Confirm the selected points.',
  ],
  ['BJH 孔径或体积计算无效。', 'The BJH pore diameter or volume calculation is invalid.'],
  [
    '所选 BJH 孔径范围未得到有效的正孔容分布。',
    'The selected BJH diameter range yielded no valid positive pore-volume distribution.',
  ],
  [
    'BJH 使用圆柱孔 Kelvin 模型，不用于定量解释微孔。',
    'BJH uses a cylindrical-pore Kelvin model and is not suitable for quantitative micropore interpretation.',
  ],
  ['孔宽分段边界必须严格递增。', 'Pore-width band boundaries must be strictly increasing.'],
  ['模型核在选定区间内没有有效响应。', 'The kernel has no valid response in the selected range.'],
  [
    '模型核与实测数据的重叠区间须有至少三个不同压力点和正吸附量。',
    'The overlap between the kernel and measurements requires at least three distinct pressure points and positive uptake.',
  ],
  [
    '拟合数据超过 2000 点，请缩小压力范围。',
    'The fit contains more than 2,000 points. Narrow the pressure range.',
  ],
  ['模型核没有可用的有限吸附响应。', 'The kernel has no usable finite adsorption response.'],
  ['相对压力超出模型核范围。', 'The relative pressure is outside the model kernel range.'],
  [
    'G12 模型配置 RepCalcModel.xml 校验失败。',
    'The G12 RepCalcModel.xml configuration failed verification.',
  ],
  ['文件为空、过大或不是普通文件。', 'The file is empty, too large, or not a regular file.'],
  [
    '读取时文件发生变化，请重新选择报告或模型。',
    'The file changed while being read. Select the report or model again.',
  ],
]);

const branchNames = { 吸附: 'adsorption', 脱附: 'desorption' } as const;

/** Translate calculation-layer diagnostics only; original report text retains its provenance. */
export function reportDiagnostic(message: string, language: 'zh-CN' | 'en'): string {
  if (language === 'zh-CN' || !/\p{Script=Han}/u.test(message)) return message;
  const fixed = englishDiagnostics.get(message);
  if (message.startsWith('对微孔材料，Langmuir'))
    return 'For microporous materials this apparent monolayer estimate cannot replace BET area.';
  if (fixed) return fixed;
  const codes: Record<string, string> = {
    '60046': 'Missing affinity coefficient.',
    '60051': 'Cheng-Yang requires four distinct pressures.',
    '60052': 'Cheng-Yang requires positive Qm and Langmuir R above 0.98.',
    '60053': 'Qm must exceed the maximum uptake.',
    '60054':
      'Corrected widths reverse. Cumulative volumes are retained; negative smoothed derivatives are omitted from the table.',
  };
  const code = message.split('：')[0];
  if (Object.hasOwn(codes, code)) return `${code}: ${codes[code]}`;
  const fallback = /^60044：自动指数 (\S+)，改用固定指数 (\S+)。/.exec(message);
  if (fallback)
    return `60044: Automatic exponent ${fallback[1] === '无解' ? 'unavailable' : fallback[1]}; using fixed n = ${fallback[2]}.`;
  if (message.startsWith('排除点必须'))
    return 'Use unique, valid adsorption point numbers starting at 1.';
  if (message.includes('低压点低于势能'))
    return `${message.split(' ')[0]} low-pressure points outside the potential range.`;
  if (message.includes('个不同压力的正吸附量点'))
    return `${message.slice(0, 2)} requires at least ${message.match(/\d+/)?.[0]} distinct pressures with positive uptake.`;
  if (message.includes('拟合斜率非负'))
    return `${message.slice(0, 2)} slope must be negative to calculate energy.`;
  if (message.includes('的孔形编号应为'))
    return `${message.split(' ')[0]} requires geometry ${message.split(' ').at(-1)?.replace('。', '')}.`;
  const branch = /^(?:没有可计算的|BJH )(吸附|脱附)支/.exec(message)?.[1] as
    keyof typeof branchNames | undefined;
  if (branch) {
    const name = branchNames[branch];
    if (message.startsWith('没有可计算的'))
      return `No usable ${name} data points. Confirm the isotherm branch.`;
  }
  const steps = /^(\d+) 个压力间隔/.exec(message)?.[1];
  if (steps) {
    const subject = `${steps} pressure ${steps === '1' ? 'interval' : 'intervals'}`;
    if (message.includes('未产生可分配的正孔容'))
      return `${subject} yielded no allocatable positive pore volume.`;
    const uptake = /累计反向吸附量为 (\S+) cm³\(STP\)\/g/.exec(message)?.[1];
    if (uptake)
      return `${subject} showed a reversal. Cumulative reverse uptake: ${uptake} cm³(STP)/g.`;
  }
  const betsi =
    /^BETSI 未找到满足条件的窗口（(\d+) 个可用点；至少 (\d+) 点、R² ≥ (\S+)、单层压力偏差 ≤ (\S+)%）。$/.exec(
      message,
    );
  if (betsi)
    return `BETSI found no eligible fit window (${betsi[1]} available points; at least ${betsi[2]} points, R² ≥ ${betsi[3]}, monolayer pressure error ≤ ${betsi[4]}%).`;
  const model =
    /^(未知的内置 NLDFT 模型|RepCalcModel\.xml 未配置模型|内置 NLDFT 模型校验失败|模型配置与模型核的气体不一致)：(.+)$/.exec(
      message,
    );
  if (model) {
    const reason =
      model[1] === '未知的内置 NLDFT 模型'
        ? 'Unknown built-in NLDFT model'
        : model[1] === 'RepCalcModel.xml 未配置模型'
          ? 'Model missing from RepCalcModel.xml'
          : model[1] === '内置 NLDFT 模型校验失败'
            ? 'Built-in NLDFT model failed verification'
            : 'Model gas differs from the kernel gas';
    return `${reason}: ${model[2]}.`;
  }
  return 'See the calculation output for the original diagnostic details.';
}
