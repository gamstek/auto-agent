/// Open Windows voice typing. Windows owns microphone permission and inserts
/// recognized text at the caret through the normal text-input path.
#[tauri::command]
pub fn start_dictation(window: tauri::WebviewWindow) -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
            GetAsyncKeyState, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP,
            VK_H, VK_LWIN, VK_RWIN, VK_CONTROL, VK_MENU, VK_SHIFT,
        };
        use windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
        let hwnd = window.hwnd().map_err(|_| "无法获取聊天窗口")?;
        if unsafe { GetForegroundWindow() } != hwnd.0 {
            return Err("请先点击聊天输入框".into());
        }
        if [VK_CONTROL, VK_MENU, VK_SHIFT, VK_LWIN, VK_RWIN, VK_H]
            .iter()
            .any(|&vk| unsafe { GetAsyncKeyState(i32::from(vk)) } < 0)
        {
            return Err("请松开 Ctrl、Alt、Shift、Win 和 H 键后重试。".into());
        }
        let key = |vk, flags| INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT { wVk: vk, dwFlags: flags, ..Default::default() },
            },
        };
        let keys = [key(VK_LWIN, 0), key(VK_H, 0), key(VK_H, KEYEVENTF_KEYUP), key(VK_LWIN, KEYEVENTF_KEYUP)];
        let sent = unsafe { SendInput(keys.len() as u32, keys.as_ptr(), size_of::<INPUT>() as i32) };
        if sent != keys.len() as u32 {
            if sent > 0 {
                let releases = if sent == 2 { &keys[2..] } else { &keys[3..] };
                unsafe { SendInput(releases.len() as u32, releases.as_ptr(), size_of::<INPUT>() as i32) };
            }
            return Err("请在输入框中按 Win + H 打开系统语音输入".into());
        }
        Ok(())
    }
    #[cfg(not(windows))]
    { let _ = window; Err("请使用系统听写快捷键".into()) }
}
