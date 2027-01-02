mod data;

use data::{self as store_ops};
use data::{Board, Item, Settings, Store, DEFAULT_BOARD};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::menu::{MenuBuilder, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};

pub struct AppState {
    pub store: Mutex<Store>,
    /// 吸附运行时状态（不持久化）：当前吸附边 + 吸附前的几何，用于解除时恢复
    pub snap: Mutex<SnapRuntime>,
}

#[derive(Default)]
pub struct SnapRuntime {
    pub edge: Option<String>,
    /// 吸附前的原始尺寸，永不覆盖；退出吸附时一律恢复成它
    pub origin: Option<SnapGeom>,
    /// 吸附态下调整过的尺寸，仅用于吸附态重铺，不影响退出恢复
    pub snapped_size: Option<(u32, u32)>,
    /// 几何变更后的冷却截止时间，期间忽略 Moved 自触发事件
    pub cooldown_until: Option<Instant>,
    /// 拖拽中记录的意图，松手后一次性执行（拖拽过程中绝不改几何）
    pub pending: Option<PendingSnap>,
}

#[derive(Clone, Copy)]
pub struct SnapGeom {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
}

#[derive(Clone)]
pub enum PendingSnap {
    /// 探出边界，松手后吸附
    Snap { edge: String, origin: SnapGeom },
    /// 吸附态下明显拖离，松手后恢复原尺寸并定位到拖拽落点
    Restore { origin: SnapGeom },
    /// 吸附态下调整尺寸/轻微拖动，松手后按新尺寸重铺（不改原始基准）
    ReSnap { edge: String, size: (u32, u32) },
}

impl SnapRuntime {
    fn take(&mut self) -> (Option<String>, Option<SnapGeom>) {
        self.pending = None;
        self.snapped_size = None;
        (self.edge.take(), self.origin.take())
    }
}

#[cfg(windows)]
fn left_button_down() -> bool {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;
    unsafe { (GetAsyncKeyState(0x01) as u16 & 0x8000) != 0 }
}
#[cfg(not(windows))]
fn left_button_down() -> bool {
    false
}

#[cfg(windows)]
mod win_mem {
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, SetProcessWorkingSetSize};

    /// 丢弃进程工作集，降低空闲内存占用
    pub fn trim() {
        unsafe {
            let h = GetCurrentProcess();
            SetProcessWorkingSetSize(h, usize::MAX, usize::MAX);
        }
    }
}

/// 托盘菜单 / 隐藏恢复时都触发一次工作集回收
fn trim_async(app: &AppHandle) {
    #[cfg(windows)]
    {
        let _ = app;
        std::thread::spawn(|| {
            std::thread::sleep(std::time::Duration::from_millis(120));
            win_mem::trim();
        });
    }
    #[cfg(not(windows))]
    {
        let _ = app;
    }
}

// ---------- 命令 ----------

#[tauri::command]
fn get_state(state: State<AppState>) -> Store {
    store_ops::with_store(&state, |s| s.clone())
}

#[tauri::command]
fn add_text(board_id: String, text: String, state: State<AppState>) -> Item {
    store_ops::with_store(&state, |s| {
        let it = store_ops::add_text(&board_id, &text);
        s.items.push(it.clone());
        store_ops::save(s);
        it
    })
}

/// 原地修改一条文字待办（工作模式双击编辑）：保存新文本，失败返回 false
#[tauri::command]
fn update_item_text(id: String, text: String, state: State<AppState>) -> bool {
    let ok = store_ops::with_store(&state, |s| {
        let ok = store_ops::update_text_item(&mut s.items, &id, &text);
        if ok {
            store_ops::save(s);
        }
        ok
    });
    ok
}

/// 设置或清除一条待办的提醒时间（毫秒时间戳；传 null 取消）
#[tauri::command]
fn set_item_remind(id: String, remind_at: Option<i64>, state: State<AppState>) -> bool {
    let ok = store_ops::with_store(&state, |s| {
        let ok = store_ops::set_item_remind(&mut s.items, &id, remind_at);
        if ok {
            store_ops::save(s);
        }
        ok
    });
    ok
}

#[tauri::command]
fn add_image(board_id: String, data_url: String, state: State<AppState>) -> Result<Item, String> {
    let it = store_ops::add_image(&board_id, &data_url)?;
    store_ops::with_store(&state, |s| {
        s.items.push(it.clone());
        store_ops::save(s);
    });
    Ok(it)
}

/// 从磁盘文件路径导入图片待办（拖拽图片进窗口自动挂上）
/// 返回 { item, dataUrl }，前端可直接用 dataUrl 显示缩略图
#[tauri::command]
fn add_image_path(
    board_id: String,
    path: String,
    state: State<AppState>,
) -> Result<serde_json::Value, String> {
    let (it, data_url) = store_ops::add_image_from_path(&board_id, &path)?;
    store_ops::with_store(&state, |s| {
        s.items.push(it.clone());
        store_ops::save(s);
    });
    Ok(serde_json::json!({ "item": it, "dataUrl": data_url }))
}

#[tauri::command]
fn complete_item(id: String, state: State<AppState>) -> bool {
    store_ops::with_store(&state, |s| {
        let ok = store_ops::complete_item(&mut s.items, &id);
        if ok {
            // 完成了就不再提醒
            store_ops::clear_reminder(&mut s.items, &id);
            store_ops::save(s);
        }
        ok
    })
}

#[tauri::command]
fn restore_item(id: String, state: State<AppState>) -> bool {
    store_ops::with_store(&state, |s| {
        let ok = store_ops::restore_item(&mut s.items, &id);
        if ok {
            store_ops::save(s);
        }
        ok
    })
}

#[tauri::command]
fn delete_item(id: String, state: State<AppState>) -> bool {
    store_ops::with_store(&state, |s| {
        let ok = store_ops::delete_item(&mut s.items, &id);
        if ok {
            store_ops::save(s);
        }
        ok
    })
}

#[tauri::command]
fn undo_last_completed(state: State<AppState>) -> Option<String> {
    store_ops::with_store(&state, |s| {
        let r = store_ops::undo_last_completed(s);
        if r.is_some() {
            store_ops::save(s);
        }
        r
    })
}

#[tauri::command]
fn add_board(name: String, state: State<AppState>) -> Board {
    store_ops::with_store(&state, |s| {
        let n = if name.trim().is_empty() {
            "新画板".to_string()
        } else {
            name.trim().to_string()
        };
        let b = Board { id: store_ops::new_id("b"), name: n };
        s.boards.push(b.clone());
        store_ops::save(s);
        b
    })
}

#[tauri::command]
fn rename_board(id: String, name: String, state: State<AppState>) -> bool {
    store_ops::with_store(&state, |s| {
        if let Some(b) = s.boards.iter_mut().find(|b| b.id == id) {
            b.name = name.trim().to_string();
            store_ops::save(s);
            true
        } else {
            false
        }
    })
}

#[tauri::command]
fn delete_board(id: String, state: State<AppState>) -> bool {
    if id == DEFAULT_BOARD {
        return false;
    }
    store_ops::with_store(&state, |s| {
        let before = s.boards.len();
        s.boards.retain(|b| b.id != id);
        if s.boards.len() == before {
            return false;
        }
        s.items.retain(|i| i.board_id != id);
        if s.settings.current_board == id {
            s.settings.current_board = s
                .boards
                .first()
                .map(|b| b.id.clone())
                .unwrap_or_else(|| DEFAULT_BOARD.to_string());
        }
        store_ops::save(s);
        true
    })
}

#[tauri::command]
fn update_settings(patch: Settings, state: State<AppState>) -> Settings {
    let mut patch = patch;
    store_ops::with_store(&state, |s| {
        // 前端传来的配置先做合法性兜底：非法 theme/mode 回落默认，避免把坏值写进 store.json
        patch.sanitize();
        // 当前画板必须存在，否则保持原值（或回退到第一个画板）
        if !s.boards.iter().any(|b| b.id == patch.current_board) {
            patch.current_board = s
                .boards
                .first()
                .map(|b| b.id.clone())
                .unwrap_or_else(|| s.settings.current_board.clone());
        }
        s.settings = patch.clone();
        store_ops::save(s);
        patch
    })
}

#[tauri::command]
fn save_window_meta(
    x: Option<f64>,
    y: Option<f64>,
    w: Option<f64>,
    h: Option<f64>,
    snapped: Option<String>,
    state: State<AppState>,
) -> bool {
    store_ops::with_store(&state, |s| {
        // 吸附态下窗口几何是铺满值，不是用户正常尺寸，禁止写回记忆
        let is_snapped = s.window.snapped.is_some();
        if !is_snapped {
            if let Some(v) = x {
                s.window.x = Some(v.round() as i32);
            }
            if let Some(v) = y {
                s.window.y = Some(v.round() as i32);
            }
            if let Some(v) = w {
                s.window.w = Some(v.max(MIN_W as f64).round() as u32);
            }
            if let Some(v) = h {
                s.window.h = Some(v.max(MIN_H as f64).round() as u32);
            }
        }
        if let Some(sn) = &snapped {
            s.window.snapped = if sn.is_empty() { None } else { Some(sn.clone()) };
        }
        store_ops::save(s);
        true
    })
}

#[tauri::command]
fn get_snapped(state: State<AppState>) -> Option<String> {
    store_ops::with_store(&state, |s| s.window.snapped.clone())
}

#[tauri::command]
fn read_image(name: String) -> Option<String> {
    store_ops::read_image_data_url(&name)
}

/// 预览窗口当前要显示的图片名（前端通过 get_preview_image 读取）
static PREVIEW_NAME: Mutex<Option<String>> = Mutex::new(None);

/// 打开独立置顶预览窗口，屏幕居中显示大图（不占用小画板窗口）
/// 注意：必须是 async 命令——同步命令跑在主线程，而 build/set_size 会向主线程派发并阻塞，导致死锁
#[tauri::command]
async fn open_image_preview(name: String, app: AppHandle) -> bool {
    // 先校验图片存在，避免打开空窗口挡住画板
    if store_ops::read_image_data_url(&name).is_none() {
        return false;
    }
    *PREVIEW_NAME.lock().unwrap() = Some(name.clone());
    if let Some(old) = app.get_webview_window("image-preview") {
        let _ = old.close();
    }
    let main_win = app.get_webview_window("main");
    let sf = main_win
        .as_ref()
        .and_then(|w| w.scale_factor().ok())
        .unwrap_or(1.0)
        .max(0.25);
    let mon = main_win
        .and_then(|w| w.current_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());
    // 窗口 = 图片显示尺寸 + 小边距（CSS 16px：每侧 8px），超大图限制在工作区 85% 内
    let pad = 16.0 * sf;
    let mut size = (800i32, 600i32);
    let mut pos = (0i32, 0i32);
    if let Some(m) = mon {
        let wa = m.work_area();
        let (ww, wh) = (wa.size.width as i32, wa.size.height as i32);
        let max_w = (ww as f64) * 0.85;
        let max_h = (wh as f64) * 0.85;
        let dims = store_ops::image_dimensions(&name);
        let (mut win_w, mut win_h) = match dims {
            Some((iw, ih)) if iw > 0 && ih > 0 => {
                let img_w = iw as f64 * sf;
                let img_h = ih as f64 * sf;
                let scale = (max_w / img_w).min(max_h / img_h).min(1.0);
                (img_w * scale + pad, img_h * scale + pad)
            }
            _ => (max_w, max_h),
        };
        win_w = win_w.clamp(48.0 * sf, max_w);
        win_h = win_h.clamp(48.0 * sf, max_h);
        size = (win_w.round() as i32, win_h.round() as i32);
        pos = (wa.position.x + (ww - size.0) / 2, wa.position.y + (wh - size.1) / 2);
    }
    // 不带 query：WebviewUrl::App 会把 ? 当作路径导致 404
    match WebviewWindowBuilder::new(&app, "image-preview", WebviewUrl::App("index.html".into()))
        .title("图片预览")
        .decorations(false)
        .always_on_top(true)
        .resizable(false)
        .skip_taskbar(true)
        .shadow(false)
        .additional_browser_args("--no-sandbox --disable-gpu --in-process-gpu --disable-gpu-sandbox --disable-features=CalculateNativeWinOcclusion --disable-backgrounding-occluded-windows --autoplay-policy=no-user-gesture-required")
        .build()
    {
        Ok(win) => {
            let _ = win.set_position(PhysicalPosition::new(pos.0, pos.1));
            let _ = win.set_size(PhysicalSize::new(size.0.max(320) as u32, size.1.max(240) as u32));
            let _ = win.set_focus();
            true
        }
        Err(_) => false,
    }
}

/// 预览窗口读取要显示的图片（data URL）
#[tauri::command]
fn get_preview_image() -> Option<String> {
    let name = PREVIEW_NAME.lock().unwrap().clone()?;
    store_ops::read_image_data_url(&name)
}

/// 当前数据目录（字符串路径）
#[tauri::command]
fn get_data_dir() -> String {
    store_ops::get_data_dir().to_string_lossy().into_owned()
}

/// 切换数据目录：目标为空 → 迁移当前数据；目标已有 store.json → 采用其数据（兼容旧数据，不覆盖）
#[tauri::command]
fn set_data_dir(path: String, state: State<'_, AppState>) -> Result<Store, String> {
    let p = std::path::PathBuf::from(path);
    let (_dir, store) = store_ops::set_data_dir(p, &state)?;
    Ok(store)
}

// ---------- 窗口 ----------

#[tauri::command]
fn set_always_on_top(app: AppHandle, on: bool) -> bool {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.set_always_on_top(on);
        return true;
    }
    false
}

#[tauri::command]
fn window_action(app: AppHandle, action: String, state: State<AppState>) -> bool {
    let win = app.get_webview_window("main");
    match action.as_str() {
        "minimize" => {
            if let Some(w) = &win {
                let _ = w.minimize();
            }
            trim_async(&app);
            true
        }
        "hide" => {
            if let Some(w) = &win {
                let _ = w.hide();
            }
            trim_async(&app);
            true
        }
        "exit" => {
            app.exit(0);
            true
        }
        "show" => {
            if let Some(w) = &win {
                let _ = w.show();
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
            true
        }
        "drag-start" => {
            if let Some(w) = &win {
                let _ = w.start_dragging();
            }
            true
        }
        "close" => {
            let action = store_ops::with_store(&state, |s| s.settings.close_action.clone());
            if action == "exit" {
                app.exit(0);
            } else if let Some(w) = &win {
                let _ = w.hide();
            }
            true
        }
        _ => false,
    }
}

// ---------- 吸附铺边 ----------

/// 窗口探出屏幕边界多少像素才触发吸附（防止路过边缘误吸）
const PROBE_DEPTH: i32 = 40;
/// 吸附态下朝内拖离该边多少像素才解除
const LEAVE_THRESHOLD: i32 = 64;
/// 解除吸附后的冷却时长，防止刚拉出来又贴到相邻边
const SNAP_COOLDOWN: Duration = Duration::from_millis(500);
/// 上下吸附条高度占屏幕高度的比例
const STRIP_RATIO: i32 = 7;
const MIN_W: u32 = 180;
const MIN_H: u32 = 160;

/// 按吸附边计算几何，全部约束在工作区内：
/// 左/右为竖条（保留宽度、占满高度）；上/下为横条（占满宽度、高度为屏幕 1/7）
fn snap_geometry(edge: &str, g: SnapGeom, wx: i32, wy: i32, ww: i32, wh: i32) -> (i32, i32, u32, u32) {
    let cap_w = ww.max(MIN_W as i32) as u32;
    let cap_h = wh.max(MIN_H as i32) as u32;
    // 上下吸附高度取自传入几何的 h（初次吸附传 1/7 屏高，调整后传当前高度）
    let strip_h = g.h.max(MIN_H).min(cap_h);
    match edge {
        "left" => (wx, wy, g.w.min(cap_w), cap_h),
        "right" => (wx + ww - g.w.min(cap_w) as i32, wy, g.w.min(cap_w), cap_h),
        "top" => (wx, wy, cap_w, strip_h),
        "bottom" => (wx, wy + wh - strip_h as i32, cap_w, strip_h),
        _ => (g.x, g.y, g.w.min(cap_w), g.h.min(cap_h)),
    }
}

/// 上下吸附的默认条高（工作区 1/7）
fn default_strip_h(wh: i32) -> u32 {
    ((wh / STRIP_RATIO).max(MIN_H as i32) as u32)
        .min(wh.max(MIN_H as i32) as u32)
}

/// 目标吸附几何：把吸附图标定到工作区边缘
/// 注意别用 `win.set_position` 贴边——无边框窗口（WS_THICKFRAME 仍在）在 Windows 上
/// 实际窗口矩形会比 SetWindowPos 落点多出不可见的调整边框/阴影（实测左、上各几像素），
/// 表现为「吸左边还留一条缝」；改用 SetWindowPos(有效边界校准) 逐像素贴齐。
#[cfg(windows)]
fn position_exact(win: &tauri::WebviewWindow, x: i32, y: i32) -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowRect, SetWindowPos, SWP_NOACTIVATE, SWP_NOSIZE, SWP_NOZORDER,
    };
    let Ok(hwnd) = win.hwnd() else { return false };
    let hwnd = hwnd.0 as *mut core::ffi::c_void;
    let mut r = windows_sys::Win32::Foundation::RECT { left: 0, top: 0, right: 0, bottom: 0 };
    unsafe {
        if GetWindowRect(hwnd, &mut r) == 0 {
            return false;
        }
        // 迭代校准：SetWindowPos 的落点与实际 GetWindowRect 的差值就是未被补偿的
        // 不可见边框（无边框窗口仍带调整边框/阴影，实测左、上各有数像素），
        // 每次把误差加回目标再 Set，最多 4 次即可逐像素贴齐
        let (mut sx, mut sy) = (x, y);
        for _ in 0..4 {
            SetWindowPos(
                hwnd,
                core::ptr::null_mut(),
                sx,
                sy,
                0,
                0,
                SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
            );
            if GetWindowRect(hwnd, &mut r) == 0 {
                break;
            }
            let ex = x - r.left;
            let ey = y - r.top;
            if ex == 0 && ey == 0 {
                return true;
            }
            sx += ex;
            sy += ey;
        }
        GetWindowRect(hwnd, &mut r) != 0 && r.left == x && r.top == y
    }
}

#[cfg(not(windows))]
fn position_exact(win: &tauri::WebviewWindow, x: i32, y: i32) -> bool {
    win.set_position(PhysicalPosition::new(x, y)).is_ok()
}

/// 拖拽中调用：只记录意图，绝不修改窗口几何。
/// 几何变更统一推迟到鼠标松开后由 apply_snap 执行，避免与系统拖拽叠加导致松手跳位。
fn plan_snap(app: &AppHandle, state: &State<AppState>) {
    // 只在用户按住左键拖动时记录意图；程序 set_position 触发的 Moved 直接忽略
    if !left_button_down() {
        return;
    }
    let Some(win) = app.get_webview_window("main") else { return };
    let Ok(pos) = win.outer_position() else { return };
    let Ok(size) = win.outer_size() else { return };
    let Ok(Some(mon)) = win.current_monitor() else { return };

    let wa = mon.work_area();
    let (wx, wy) = (wa.position.x, wa.position.y);
    let (ww, wh) = (wa.size.width as i32, wa.size.height as i32);
    let (x, y) = (pos.x, pos.y);
    let (w, h) = (size.width as i32, size.height as i32);

    let mut rt = state.snap.lock().unwrap();
    if rt.cooldown_until.map(|t| Instant::now() < t).unwrap_or(false) {
        return;
    }

    if let Some(edge) = rt.edge.clone() {
        // 吸附态：只有沿“离开吸附边”方向的位置偏移才算拖离；
        // 尺寸变化视为调整吸附条大小，保持吸附并按新尺寸重铺。
        let origin = rt.origin.unwrap_or(SnapGeom { x, y, w: w as u32, h: h as u32 });
        let off = match edge.as_str() {
            "left" => (x - wx).abs() > LEAVE_THRESHOLD,
            "right" => ((wx + ww) - (x + w)).abs() > LEAVE_THRESHOLD,
            "top" => (y - wy).abs() > LEAVE_THRESHOLD,
            "bottom" => ((wy + wh) - (y + h)).abs() > LEAVE_THRESHOLD,
            _ => true,
        };
        rt.pending = Some(if off {
            PendingSnap::Restore { origin }
        } else {
            // 只记录吸附态尺寸用于重铺，绝不覆盖 origin（退出时必须恢复吸附前尺寸）
            PendingSnap::ReSnap {
                edge,
                size: (w.max(MIN_W as i32) as u32, h.max(MIN_H as i32) as u32),
            }
        });
    } else {
        // 非吸附态：窗口边缘探出工作区边界达到深度才触发
        let near: Option<&str> = if x < wx - PROBE_DEPTH {
            Some("left")
        } else if x + w > wx + ww + PROBE_DEPTH {
            Some("right")
        } else if y < wy - PROBE_DEPTH {
            Some("top")
        } else if y + h > wy + wh + PROBE_DEPTH {
            Some("bottom")
        } else {
            None
        };
        if let Some(edge) = near {
            let origin = SnapGeom {
                x,
                y,
                w: w.max(MIN_W as i32) as u32,
                h: h.max(MIN_H as i32) as u32,
            };
            rt.pending = Some(PendingSnap::Snap {
                edge: edge.to_string(),
                origin,
            });
        } else {
            rt.pending = None;
        }
    }
}

/// 鼠标松开后调用：一次性把记录的意图落地
fn apply_snap(app: &AppHandle, state: &State<AppState>) {
    let mut rt = state.snap.lock().unwrap();
    let Some(pending) = rt.pending.take() else { return };
    let Some(win) = app.get_webview_window("main") else { return };
    let Ok(Some(mon)) = win.current_monitor() else { return };
    let wa = mon.work_area();
    let (wx, wy) = (wa.position.x, wa.position.y);
    let (ww, wh) = (wa.size.width as i32, wa.size.height as i32);

    match pending {
        PendingSnap::Snap { edge, origin } => {
            // 上下吸附初始高度为 1/7 屏高；左右保留原宽
            let geom = if edge == "top" || edge == "bottom" {
                SnapGeom { h: default_strip_h(wh), ..origin }
            } else {
                origin
            };
            let (nx, ny, nw, nh) = snap_geometry(&edge, geom, wx, wy, ww, wh);
            let _ = win.set_size(PhysicalSize::new(nw.max(MIN_W), nh.max(MIN_H)));
            // 先设尺寸再精确定位：无边框窗口的不可见边框会导致 set_position 贴不齐（吸左边留缝）
            position_exact(&win, nx, ny);
            rt.edge = Some(edge.clone());
            rt.origin = Some(origin);
            rt.snapped_size = Some((geom.w, geom.h));
            rt.cooldown_until = Some(Instant::now() + SNAP_COOLDOWN);
            drop(rt);
            store_ops::with_store(state, |s| {
                s.window.snapped = Some(edge.clone());
                store_ops::save(s);
            });
        }
        PendingSnap::ReSnap { edge, size } => {
            // 用吸附态尺寸重铺；origin 保持吸附前原始值不变
            let geom = SnapGeom { x: 0, y: 0, w: size.0, h: size.1 };
            let (nx, ny, nw, nh) = snap_geometry(&edge, geom, wx, wy, ww, wh);
            let _ = win.set_size(PhysicalSize::new(nw.max(MIN_W), nh.max(MIN_H)));
            position_exact(&win, nx, ny);
            rt.edge = Some(edge);
            rt.snapped_size = Some(size);
            rt.cooldown_until = Some(Instant::now() + SNAP_COOLDOWN);
        }
        PendingSnap::Restore { origin } => {
            // 以鼠标松手时的窗口落点为准恢复尺寸，只做工作区内 clamp，保证跟手且不出屏
            let pos = win.outer_position().map(|p| (p.x, p.y)).unwrap_or((origin.x, origin.y));
            let rw = origin.w.max(MIN_W).min(ww.max(MIN_W as i32) as u32);
            let rh = origin.h.max(MIN_H).min(wh.max(MIN_H as i32) as u32);
            let nx = pos.0.clamp(wx, (wx + ww - rw as i32).max(wx));
            let ny = pos.1.clamp(wy, (wy + wh - rh as i32).max(wy));
            let _ = win.set_size(PhysicalSize::new(rw, rh));
            let _ = win.set_position(PhysicalPosition::new(nx, ny));
            rt.take();
            rt.cooldown_until = Some(Instant::now() + SNAP_COOLDOWN);
            drop(rt);
            store_ops::with_store(state, |s| {
                s.window.snapped = None;
                store_ops::save(s);
            });
        }
    }
}

/// 后台轮询鼠标左键：检测到松手瞬间即执行待落地意图
/// 提醒告警循环（持续告警模式）：
/// - 每秒轮询：到点未清除的待办（status=todo && remind_at <= now）都算“告警中”；
/// - 每次告警 = 前端卡片循环抖动 + 播放闹铃声 10 秒，两者同步（前端收到 `remind-alarm` 开始，收到 `remind-alarm-stop` 停）；
/// - 首次到点立即响一轮，之后每 3 分钟再响一轮，一直循环；
/// - 直到用户清除提醒 / 完成条目 / 删除条目 / 退出软件才停止；
/// - 同时向前端 emit `remind-active` 让卡片进入“告警中”视觉状态（方便点击铃铛解除）。
fn spawn_reminder_loop(app: AppHandle) {
    use tauri_plugin_notification::NotificationExt;
    std::thread::spawn(move || {
        let mut next_alarm_at: Option<Instant> = None;
        let mut alarm_until: Option<Instant> = None;
        let mut announced: std::collections::HashSet<String> = std::collections::HashSet::new();

        loop {
            std::thread::sleep(Duration::from_millis(500));
            let now_ms = store_ops::now_ms();
            let state = app.state::<AppState>();

            // 收集当前告警中的 id 列表（到点未清除） + 读设置里的周期/时长
            let (active_ids, alarm_ms, interval_ms): (Vec<String>, u64, u64) =
                store_ops::with_store(&state, |s| {
                    (
                        store_ops::active_reminder_ids(s, now_ms),
                        s.settings.alarm_duration_sec.max(1) as u64 * 1000,
                        s.settings.alarm_interval_sec.max(1) as u64 * 1000,
                    )
                });

            // 1) 首次到点：补发一次系统通知（只发一次），同时把告警定时器拉起来
            let fresh = store_ops::with_store(&state, |s| {
                let f = store_ops::take_new_alarms(s, now_ms);
                if !f.is_empty() {
                    store_ops::save(s);
                }
                f
            });
            for (id, board_id, text, image) in &fresh {
                if announced.insert(id.clone()) {
                    let body = if text.trim().is_empty() && !image.is_empty() {
                        "有一条图片待办到时间了，点击画板查看".to_string()
                    } else {
                        text.clone()
                    };
                    let _ = app
                        .notification()
                        .builder()
                        .title("DeskNote · 提醒")
                        .body(&body)
                        .show();
                    let _ = app.emit(
                        "remind-due",
                        serde_json::json!({ "id": id, "boardId": board_id, "text": text }),
                    );
                }
            }

            // 已不再告警的条目从 notified 集合移除（这样用户清除后又重新设置能再通知）
            announced.retain(|id| active_ids.iter().any(|a| a == id));

            // 2) 没有告警中的条目 → 停铃、清定时器
            if active_ids.is_empty() {
                if alarm_until.is_some() {
                    let _ = app.emit("remind-alarm-stop", serde_json::json!({}));
                    alarm_until = None;
                }
                next_alarm_at = None;
                // 通知前端清掉“告警中”标记
                let _ = app.emit("remind-active", serde_json::json!({ "ids": Vec::<String>::new() }));
                continue;
            }

            // 3) 告警中：首次立即开一轮，之后每 INTERVAL 再开一轮；每轮 ALARM_MS 后停铃
            let now = Instant::now();
            if next_alarm_at.is_none() {
                next_alarm_at = Some(now);
            }
            let should_start = match (next_alarm_at, alarm_until) {
                (Some(t), None) => now >= t,
                (_, Some(_)) => false,
                (None, None) => false,
            };
            if should_start {
                alarm_until = Some(now + Duration::from_millis(alarm_ms));
                next_alarm_at = Some(now + Duration::from_millis(interval_ms));
                let _ = app.emit(
                    "remind-alarm",
                    serde_json::json!({ "ids": active_ids, "durationMs": alarm_ms }),
                );
            }
            if let Some(until) = alarm_until {
                if now >= until {
                    alarm_until = None;
                    let _ = app.emit("remind-alarm-stop", serde_json::json!({}));
                }
            }
            // 告警中的可视状态（卡片抖动/高亮由前端用 remind-alarm 驱动；这里给“静默期”也留标识）
            let _ = app.emit("remind-active", serde_json::json!({ "ids": active_ids }));
        }
    });
}

fn watch_drag_end(app: AppHandle) {
    std::thread::spawn(move || {
        let mut was_down = false;
        loop {
            let down = left_button_down();
            if was_down && !down {
                if let Some(st) = app.try_state::<AppState>() {
                    apply_snap(&app, &st);
                }
            }
            was_down = down;
            std::thread::sleep(std::time::Duration::from_millis(16));
        }
    });
}

#[tauri::command]
fn unsnap(state: State<AppState>) -> bool {
    let mut rt = state.snap.lock().unwrap();
    rt.take();
    rt.cooldown_until = Some(Instant::now() + SNAP_COOLDOWN);
    drop(rt);
    store_ops::with_store(&state, |s| {
        s.window.snapped = None;
        store_ops::save(s);
    });
    true
}

// ---------- 托盘 ----------

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let show_item = MenuItemBuilder::with_id("tray-show", "显示主窗口").build(app)?;
    let work_item = MenuItemBuilder::with_id("tray-work", "切换工作 / 正常模式").build(app)?;
    let quit_item = MenuItemBuilder::with_id("tray-quit", "退出").build(app)?;
    let menu = MenuBuilder::new(app)
        .item(&show_item)
        .item(&work_item)
        .separator()
        .item(&quit_item)
        .build()?;

    let Some(icon) = app.default_window_icon().cloned() else {
        return Ok(());
    };

    TrayIconBuilder::with_id("main-tray")
        .icon(icon)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip("DeskNote")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "tray-show" => {
                show_main(app);
                trim_async(app);
            }
            "tray-work" => {
                show_main(app);
                let _ = app.emit("tray-toggle-mode", ());
                trim_async(app);
            }
            "tray-quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                if let Some(w) = tray.app_handle().get_webview_window("main") {
                    if w.is_visible().unwrap_or(false) {
                        let _ = w.hide();
                        trim_async(tray.app_handle());
                    } else {
                        show_main(tray.app_handle());
                        trim_async(tray.app_handle());
                    }
                }
            }
        })
        .build(app)?;
    Ok(())
}


#[cfg(target_os = "windows")]
mod win32_show {
    use core::ffi::c_void;
    #[link(name = "user32")]
    extern "system" {
        pub fn ShowWindow(hwnd: *mut c_void, ncmdshow: i32) -> i32;
        pub fn SetForegroundWindow(hwnd: *mut c_void) -> i32;
        pub fn BringWindowToTop(hwnd: *mut c_void) -> i32;
    }
    pub const SW_SHOW: i32 = 5;
    pub const SW_RESTORE: i32 = 9;
}

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        #[cfg(target_os = "windows")]
        if let Ok(h) = w.hwnd() {
            let raw = h.0 as *mut core::ffi::c_void;
            unsafe {
                win32_show::ShowWindow(raw, win32_show::SW_SHOW);
                win32_show::ShowWindow(raw, win32_show::SW_RESTORE);
                win32_show::BringWindowToTop(raw);
            }
        }
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        #[cfg(target_os = "windows")]
        if let Ok(h) = w.hwnd() {
            let raw = h.0 as *mut core::ffi::c_void;
            unsafe { win32_show::SetForegroundWindow(raw); }
        }
    }
}

// ---------- 入口 ----------

pub fn run() {
    let initial = store_ops::load();

    tauri::Builder::default()
        // 单实例插件最先注册：第二实例在打开数据存储前退出，回调复用托盘显示主窗逻辑（含 Win32 双保险）
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .manage(AppState {
            store: Mutex::new(initial),
            snap: Mutex::new(SnapRuntime::default()),
        })
        .invoke_handler(tauri::generate_handler![
            get_state,
            add_text,
            update_item_text,
            set_item_remind,
            add_image,
            add_image_path,
            complete_item,
            restore_item,
            delete_item,
            undo_last_completed,
            add_board,
            rename_board,
            delete_board,
            update_settings,
            save_window_meta,
            get_snapped,
            read_image,
            open_image_preview,
            get_preview_image,
            get_data_dir,
            set_data_dir,
            set_always_on_top,
            window_action,
            unsnap,
        ])
        .on_window_event(|window, event| {
            // 仅主窗口参与关闭策略与吸附；预览窗自行关闭
            if window.label() != "main" {
                return;
            }
            let app = window.app_handle().clone();
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    let action = app
                        .state::<AppState>()
                        .store
                        .lock()
                        .map(|s| s.settings.close_action.clone())
                        .unwrap_or_else(|_| "tray".into());
                    if action == "exit" {
                        app.exit(0);
                    } else {
                        let _ = window.hide();
                    }
                }
                WindowEvent::Moved(_) => {
                    let st = app.state::<AppState>();
                    plan_snap(&app, &st);
                }
                WindowEvent::Resized(_) => {
                    let st = app.state::<AppState>();
                    plan_snap(&app, &st);
                }
                _ => {}
            }
        })
        .setup(|app| {
            let handle = app.handle().clone();
            let _ = build_tray(&handle);

            if let Some(w) = app.get_webview_window("main") {
                // 禁用系统原生最大化：拖到顶部时不再被 Aero Snap 抢走变成全屏，
                // 顶部改由我们自己的吸附逻辑处理（1/7 横条）
                let _ = w.set_maximizable(false);
                // 关闭系统阴影：无边框透明窗口的 DWM 阴影会让窗口矩形比可见区域外扩数像素，
                // 吸附贴边时看起来留一条缝；阴影本身在透明窗口上也只是发灰的边
                let _ = w.set_shadow(false);
                // 启动松手检测：几何变更只在鼠标松开后执行
                watch_drag_end(handle.clone());
                spawn_reminder_loop(handle.clone());
                // 首次启动：若 store 尚未落盘，写一次默认数据，确保数据目录与文件初始化
                {
                    let st = app.state::<AppState>();
                    let need = !store_ops::store_path().exists();
                    if need {
                        let g = st.store.lock().unwrap();
                        store_ops::save(&g);
                    }
                }
                let (top, win_state) = {
                    let st = app.state::<AppState>();
                    let g = st.store.lock().unwrap();
                    (g.settings.work_always_on_top, g.window.clone())
                };
                let sf = w.scale_factor().unwrap_or(1.0).max(0.01);
                if let (Some(x), Some(y), Some(wd), Some(ht)) =
                    (win_state.x, win_state.y, win_state.w, win_state.h)
                {
                    // 记忆为逻辑像素，启动时换算为物理像素
                    let p = |v: f64| (v * sf).round() as i32;
                    let _ = w.set_size(PhysicalSize::new(
                        p(wd as f64).max(MIN_W as i32) as u32,
                        p(ht as f64).max(MIN_H as i32) as u32,
                    ));
                    let _ = w.set_position(PhysicalPosition::new(p(x as f64), p(y as f64)));
                }
                // 若上次处于吸附态且仍在工作模式，恢复贴边铺满
                let mode_is_work = {
                    let st = app.state::<AppState>();
                    let g = st.store.lock().unwrap();
                    g.settings.mode == "work"
                };
                if let Some(s) = &win_state.snapped {
                    if mode_is_work {
                        if let Ok(Some(mon)) = w.current_monitor() {
                            let wa = mon.work_area();
                            let wx = wa.position.x;
                            let wy = wa.position.y;
                            let ww = wa.size.width as i32;
                            let wh = wa.size.height as i32;
                            if let Ok(sz) = w.outer_size() {
                                let sw = sz.width as i32;
                                let sh = sz.height as i32;
                                // 吸附前几何取存档中的正常尺寸（吸附期间不写回），供解除时恢复
                                // 兼容旧版本污染：存档尺寸接近整个工作区时视为铺满值，回退到默认尺寸
                                let to_phys = |v: u32| (v as f64 * sf).round() as i32;
                                let sane = |v: i32, full: i32| {
                                    v >= MIN_W as i32 && v * 10 < full * 9
                                };
                                let sw_sane = sane(sw, ww).then_some(sw as u32);
                                let sh_sane = sane(sh, wh).then_some(sh as u32);
                                let stored_w = win_state.w
                                    .map(|v| to_phys(v))
                                    .filter(|v| sane(*v, ww))
                                    .map(|v| v as u32)
                                    .or(sw_sane)
                                    .unwrap_or((400.0 * sf).round().max(MIN_W as f64) as u32);
                                let stored_h = win_state.h
                                    .map(|v| to_phys(v))
                                    .filter(|v| sane(*v, wh))
                                    .map(|v| v as u32)
                                    .or(sh_sane)
                                    .unwrap_or((680.0 * sf).round().max(MIN_H as f64) as u32);
                                let origin = SnapGeom {
                                    x: win_state.x.map(|v| (v as f64 * sf).round() as i32).unwrap_or(wx),
                                    y: win_state.y.map(|v| (v as f64 * sf).round() as i32).unwrap_or(wy),
                                    w: stored_w.max(MIN_W),
                                    h: stored_h.max(MIN_H),
                                };
                                // 吸附态尺寸：上下用 1/7 默认，左右用存档正常宽度
                                let snap_size = (stored_w, default_strip_h(wh));
                                let snap_geom = SnapGeom {
                                    x: origin.x,
                                    y: origin.y,
                                    w: snap_size.0,
                                    h: snap_size.1,
                                };
                                {
                                    let st = app.state::<AppState>();
                                    let mut rt = st.snap.lock().unwrap();
                                    rt.edge = Some(s.clone());
                                    rt.origin = Some(origin);
                                    rt.snapped_size = Some(snap_size);
                                    rt.cooldown_until = Some(Instant::now() + SNAP_COOLDOWN);
                                }
                                let (nx, ny, nw, nh) = snap_geometry(s, snap_geom, wx, wy, ww, wh);
                                let _ = w.set_size(PhysicalSize::new(nw, nh));
                                position_exact(&w, nx, ny);
                            }
                        }
                    }
                }
                let top = top && mode_is_work;
                let _ = w.set_always_on_top(top);
            }

            // 延迟做一次工作集回收，降低空闲内存
            let h2 = handle.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(1500));
                let _ = h2.emit("after-launch", ());
                #[cfg(windows)]
                win_mem::trim();
            });

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|_app, _event| {});
}


