## Auto-Agent 2.0 Beta 11

- SiCOPE 报告转 Excel 时保留原表和可提取的原页文字；BET 选点审核可引用原页和逐点变化，在对话中给出判断。
- 支持按指定区间复算 Langmuir 和 t-Plot，批量比较候选并只导出选定结果。程序检查单位和数据来源，模型依据资料解释选择。
- 气体吸附分析规则、三份脱敏 PDF 和两份脱敏 Excel 版式样例随设备 Skill 安装，另附四份标准的查阅入口。

### 安装与升级

Windows x64 下载 `Auto-Agent_2.0.0-beta.11_x64-setup.exe`。Beta 10 可在“关于与诊断”检查 Beta 更新；曾安装旧 Beta 11–13 的用户请手动安装。安装包内置 Node.js；缺少 WebView2 时，安装器会下载其运行时。

若本页提供 macOS DMG，Apple Silicon 请选择 `_aarch64.dmg`，Intel 请选择 `_x64.dmg`。打开 DMG 后将应用拖到 Applications。macOS 更新需手动安装新版本。

同布局升级保留已有配置和数据。从早期不兼容布局升级时，Windows 安装器会对默认 `~/.auto-agent` 执行既有的一次性重置，请先备份需要保留的数据。
