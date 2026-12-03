## Auto-Agent 2.0 Beta 10（重新发布）

- 支持从 SiCOPE SAM 的原始等温线生成 PDF 和 Excel 报告，保留低压点精度；仪器 PDF 可按原表的单位、耗时、选点和公式重新排版。
- 修正 BJH 孔宽分箱和累计孔容方向；三种经过参考报告验证的氮气碳孔核支持自动网格选点，并在图表中区分实测点、插值点和拟合曲线。
- Climber 后台跟踪到期后不再轮询；单会话累计输入 token 审批阈值由 4000 万提高到 1 亿。
- 新增本地 PDF、Excel 读取和工作簿数据映射，区分工作簿来源和所选数据来源。仅图片作为模型附件传送，旧文档附件不会阻断文字续聊。

### 安装与升级

Windows x64 下载 `Auto-Agent_2.0.0-beta.10_x64-setup.exe`。已安装旧 Beta 10 或 Beta 11–13 的用户请手动安装此版本；Beta 9 可在“关于与诊断”检查 Beta 更新。安装包内置 Node.js；缺少 WebView2 时，安装器会下载其运行时。

若本页提供 macOS DMG，Apple Silicon 请选择 `_aarch64.dmg`，Intel 请选择 `_x64.dmg`。打开 DMG 后将应用拖到 Applications。macOS 更新需手动安装新版本。

同布局升级保留已有配置和数据。从早期不兼容布局升级时，Windows 安装器会对默认 `~/.auto-agent` 执行既有的一次性重置，请先备份需要保留的数据。
