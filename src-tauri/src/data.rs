// 数据模型与本地持久化（纯本地，不联网）
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};

use crate::AppState;

pub const DEFAULT_BOARD: &str = "inbox";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Board {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub id: String,
    /// "text" | "image"
    #[serde(rename = "type")]
    pub kind: String,
    pub board_id: String,
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub image: String,
    pub created_at: i64,
    #[serde(default)]
    pub done_at: Option<i64>,
    pub status: String,
    /// 提醒时间（本地时间毫秒时间戳，None = 未设置）。到点后弹系统通知
    #[serde(default)]
    pub remind_at: Option<i64>,
    /// 本次提醒是否已触发过（避免同一时间重复弹；改提醒时间会清零）
    #[serde(default)]
    pub remind_fired: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    /// 关窗行为: "tray" | "exit"（缺字段或非法值回落默认 tray）
    #[serde(default = "default_close_action", deserialize_with = "de_close_action")]
    pub close_action: String,
    /// 工作模式置顶开关（缺字段时回落默认 true）
    #[serde(default = "default_true")]
    pub work_always_on_top: bool,
    /// 工作模式主题: "glass" | "paper" | "solid"（缺字段或非法值回落 glass）
    #[serde(default = "default_theme", deserialize_with = "de_theme")]
    pub theme: String,
    /// 上次所在模式: "normal" | "work"（缺字段或非法值回落 normal）
    #[serde(default = "default_mode", deserialize_with = "de_mode")]
    pub mode: String,
    /// 当前画板（标签页）（缺字段回落默认画板）
    #[serde(default = "default_board", deserialize_with = "de_board")]
    pub current_board: String,
    /// 提醒周期（秒）：到点后每隔多久再响一轮，默认 60 秒
    #[serde(default = "default_alarm_interval", deserialize_with = "de_alarm_interval")]
    pub alarm_interval_sec: u32,
    /// 提醒时长（秒）：每轮抖动+响铃持续多久，默认 15 秒
    #[serde(default = "default_alarm_duration", deserialize_with = "de_alarm_duration")]
    pub alarm_duration_sec: u32,
}

fn default_alarm_interval() -> u32 {
    60
}
fn default_alarm_duration() -> u32 {
    15
}

/// 容错反序列化：缺字段/非法/越界都回落默认，不因手改 store.json 崩掉
fn de_alarm_interval<'de, D: serde::Deserializer<'de>>(d: D) -> Result<u32, D::Error> {
    let v = u32::deserialize(d).unwrap_or(0);
    Ok(clamp_alarm_interval(v))
}
fn de_alarm_duration<'de, D: serde::Deserializer<'de>>(d: D) -> Result<u32, D::Error> {
    let v = u32::deserialize(d).unwrap_or(0);
    Ok(clamp_alarm_duration(v))
}
fn clamp_alarm_interval(v: u32) -> u32 {
    if v == 0 || v > 24 * 3600 {
        default_alarm_interval()
    } else {
        v
    }
}
fn clamp_alarm_duration(v: u32) -> u32 {
    if v == 0 || v > 600 {
        default_alarm_duration()
    } else {
        v
    }
}

fn default_close_action() -> String {
    "tray".into()
}
fn default_true() -> bool {
    true
}
fn default_theme() -> String {
    "glass".into()
}
fn default_mode() -> String {
    "normal".into()
}
fn default_board() -> String {
    DEFAULT_BOARD.into()
}

/// 容错反序列化：手改 store.json / 旧版本 / 拼写错误时不至于整库解析失败被重置
fn de_close_action<'de, D: serde::Deserializer<'de>>(d: D) -> Result<String, D::Error> {
    let s = String::deserialize(d).unwrap_or_default();
    Ok(match s.as_str() {
        "tray" | "exit" => s,
        _ => default_close_action(),
    })
}
fn de_theme<'de, D: serde::Deserializer<'de>>(d: D) -> Result<String, D::Error> {
    let s = String::deserialize(d).unwrap_or_default();
    Ok(match s.as_str() {
        "glass" | "paper" | "solid" => s,
        _ => default_theme(),
    })
}
fn de_mode<'de, D: serde::Deserializer<'de>>(d: D) -> Result<String, D::Error> {
    let s = String::deserialize(d).unwrap_or_default();
    Ok(match s.as_str() {
        "normal" | "work" => s,
        _ => default_mode(),
    })
}
fn de_board<'de, D: serde::Deserializer<'de>>(d: D) -> Result<String, D::Error> {
    let s = String::deserialize(d).unwrap_or_default();
    Ok(if s.trim().is_empty() { default_board() } else { s })
}

impl Settings {
    /// 修正非法值，避免脏配置被继续写盘或导致画面异常
    pub fn sanitize(&mut self) {
        if !matches!(self.close_action.as_str(), "tray" | "exit") {
            self.close_action = "tray".into();
        }
        if !matches!(self.theme.as_str(), "glass" | "paper" | "solid") {
            self.theme = "glass".into();
        }
        if !matches!(self.mode.as_str(), "normal" | "work") {
            self.mode = "normal".into();
        }
        if self.current_board.trim().is_empty() {
            self.current_board = DEFAULT_BOARD.into();
        }
        self.alarm_interval_sec = clamp_alarm_interval(self.alarm_interval_sec);
        self.alarm_duration_sec = clamp_alarm_duration(self.alarm_duration_sec);
    }
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            close_action: "tray".into(),
            work_always_on_top: true,
            theme: "glass".into(),
            mode: "normal".into(),
            current_board: DEFAULT_BOARD.into(),
            alarm_interval_sec: default_alarm_interval(),
            alarm_duration_sec: default_alarm_duration(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct WindowState {
    pub x: Option<i32>,
    pub y: Option<i32>,
    pub w: Option<u32>,
    pub h: Option<u32>,
    pub snapped: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Store {
    #[serde(default = "default_version")]
    pub version: u32,
    #[serde(default)]
    pub boards: Vec<Board>,
    #[serde(default)]
    pub items: Vec<Item>,
    #[serde(default)]
    pub settings: Settings,
    #[serde(default)]
    pub window: WindowState,
    /// 内置示例画板是否已灌入过：已灌过则用户删掉后不再复活（老库没有该字段 → false，升级时补灌一次）
    #[serde(default)]
    pub sample_seeded: bool,
}

fn default_version() -> u32 {
    1
}

impl Default for Store {
    fn default() -> Self {
        Store {
            version: 1,
            boards: vec![Board {
                id: DEFAULT_BOARD.into(),
                name: "默认画板".into(),
            }],
            items: vec![],
            settings: Settings::default(),
            window: WindowState::default(),
            sample_seeded: false,
        }
    }
}

// ---------- 内置示例画板 ----------

/// 示例画板 id。与普通画板无异：用户可改名、增删条目、删除整个画板。
pub const SAMPLE_BOARD: &str = "sample-features";
pub const SAMPLE_BOARD_NAME: &str = "示例·功能清单";

/// 「GitHub发版清单」同款风格的条目：一条一组、顺序编号、可勾选可删改
const SAMPLE_ITEMS: [&str; 13] = [
    "① 双模式 顶部右数第二个按钮切换：正常模式（设置 / 已完成历史 / 画板管理）与工作模式（只显示待办 + 输入栏）。工作模式可置顶悬浮在其他软件之上（顶栏图钉一键开关）。",
    "② 画板与标签页 顶栏画板名点开下拉：切换画板、就地新建（当场命名，Enter 创建并自动切过去）、铅笔重命名、垃圾桶删除（默认画板不可删；删画板会连条目一起删）。每条待办右上角复制、右下角删除。",
    "③ 多种记录方式 输入栏直接打字，Enter 换行、Ctrl+Enter 或 ↑ 按钮挂上画板。支持一次性粘贴多张图片（Ctrl+V 或输入栏「剪贴板」按钮）、手写板（笔/荧光笔/橡皮、4 色、3 档粗细、Ctrl+Z 撤销，确认后导出透明 PNG 成为图片待办）、以及直接把图片文件拖进窗口松手即挂上（PNG / JPG / GIF / WEBP 可多张）。",
    "④ 图片待办 卡片内显示缩略图，点击弹出独立置顶预览窗放大查看（按图片实际尺寸、屏幕居中）；输入栏下方缩略图条可逐张移除后再统一挂上。",
    "⑤ 完成与撤销 点左侧圆勾完成，条目移出当前画板进入「已完成」历史，按画板分组、按完成时间倒序，可随时恢复；输入栏左下角「撤销」按钮一键把最近一条完成的退回当前画板。",
    "⑥ 贴近屏幕吸附 拖到屏幕边缘探出 40px 松手即吸附：左/右为竖条（保留原宽、占满高），上/下为横条（占满宽、高约 1/7 屏高）。往内拖 64px 即解除并恢复吸附前尺寸和位置，松手那一刻才落位，不跳位、不进系统全屏。",
    "⑦ 横条紧凑模式 吸上/下边变扁时，待办自动变成单行横向小条、按窗口宽度自动换行、超出高度纵向滚动；吸左/右边是竖排长条，不触发紧凑。每个小条文字用省略号截断，鼠标悬停显示完整内容。",
    "⑧ 三套工作模式主题 透明玻璃 / 纸质暖白 / 哑光深蓝，在正常模式「工作模式主题」里切换，只影响工作模式外观。",
    "⑨ 窗口与托盘 无边框窗口可任意拖动缩放（最小 180×160），关闭按钮行为可设为「最小化托盘」或「直接退出」；托盘图标左键显示/隐藏主窗口，右键菜单：显示主窗口 / 切换工作·正常模式 / 退出。窗口位置与尺寸自动记忆，下次启动还原。",
    "⑩ 本地数据 所有数据纯本地保存（默认 %APPDATA%\\com.wunian.memoboard\\store.json + images\\），不联网、不同步。正常模式「缓存地址」可切换/迁移数据目录；写入带备份与容错，旧版数据可自动识别读取。",
    "⑪ 键盘与细节 输入框聚焦提示「Enter 换行，Ctrl+Enter 挂上画板」；粘贴文本时若焦点在画板重命名框等输入控件则交给它自己处理，不抢焦点。卡片内容可选中复制（复制按钮带「已复制」打勾反馈）。",
    "⑫ 关于本清单 这是一块内置示例画板：和普通画板完全一样，可以点圆勾完成、点复制、点删除、增改条目，甚至整个删掉或重命名，怎么折腾都行——它只是演示，不是锁死的教程。",
    "⑬ 一句话顺序：切模式 → 开画板 → 打字/粘贴/手写/拖图 → Ctrl+Enter 挂上 → 点勾完成或撤销 → 拖到屏幕边吸附成条 → 正常模式里调主题、关窗行为、缓存目录。",
];

/// 把示例画板与条目灌进 Store；若已存在则跳过（用户删掉了也不会被复活）。
pub fn seed_sample(store: &mut Store) {
    if store.boards.iter().any(|b| b.id == SAMPLE_BOARD) {
        return;
    }
    store.boards.push(Board {
        id: SAMPLE_BOARD.into(),
        name: SAMPLE_BOARD_NAME.into(),
    });
    let base = now_ms();
    // 已有同 id（极端情况：只删了画板没删条目）时先清掉，避免重复
    store.items.retain(|i| i.board_id != SAMPLE_BOARD);
    for (idx, text) in SAMPLE_ITEMS.iter().enumerate() {
        store.items.push(Item {
            id: format!("t-sample-{idx}"),
            kind: "text".into(),
            board_id: SAMPLE_BOARD.into(),
            text: (*text).into(),
            image: String::new(),
            created_at: base + idx as i64,
            done_at: None,
            status: "todo".into(),
            remind_at: None,
            remind_fired: false,
        });
    }
}

// ---------- 路径 ----------

/// 当前数据目录（可运行时切换）。默认 %APPDATA%\com.wunian.memoboard
static DATA_DIR: std::sync::OnceLock<std::sync::Mutex<PathBuf>> = std::sync::OnceLock::new();

fn data_dir_cell() -> &'static std::sync::Mutex<PathBuf> {
    DATA_DIR.get_or_init(|| std::sync::Mutex::new(resolve_data_dir()))
}

/// 当前数据目录（确保 images 子目录存在）
pub fn data_dir() -> PathBuf {
    let dir = data_dir_cell().lock().unwrap().clone();
    let _ = fs::create_dir_all(&dir);
    let _ = fs::create_dir_all(dir.join("images"));
    dir
}

/// 读取当前数据目录（不创建目录）
pub fn get_data_dir() -> PathBuf {
    data_dir_cell().lock().unwrap().clone()
}

/// 默认数据目录：%APPDATA%\com.wunian.desknote
/// 兼容旧名：「备忘画板」时期用的是 %APPDATA%\com.wunian.memoboard；若新目录还没有数据、
/// 旧目录有 store.json，则继续沿用旧目录（不清空用户数据）。
pub fn default_dir() -> PathBuf {
    let base = dirs::data_dir().unwrap_or_else(|| PathBuf::from("."));
    let next = base.join("com.wunian.desknote");
    let old = base.join("com.wunian.memoboard");
    if !next.join("store.json").exists() && old.join("store.json").exists() {
        return old;
    }
    next
}

/// 历史/外部已有数据目录（按优先级探测）：
/// 1) 默认目录里的 store.json（切换目录前的老数据）
/// 2) Windows「文档」下常见目录名（旧版目录选择器可能选过的位置）
/// 3) 旧版遗留的缓存目录（如 %USERPROFILE%\Videos\画板缓存、%USERPROFILE%\Documents\画板缓存）
#[cfg(not(test))]
pub fn legacy_data_dir() -> Option<PathBuf> {
    let store = |p: &PathBuf| p.join("store.json").exists();
    let default = default_dir();
    // 1. 默认目录本身有数据
    if store(&default) {
        return Some(default);
    }
    let mut cands: Vec<PathBuf> = Vec::new();
    // 2. 用户文档 / 桌面下常见命名
    if let Some(doc) = dirs::document_dir() {
        for name in ["画板缓存", "memoboard", "memo-board", "备忘画板", "备忘画板数据"] {
            cands.push(doc.join(name));
        }
    }
    // 3. 用户主目录下常见位置（旧版可能把数据放在 Videos / Documents 下）
    if let Some(home) = dirs::home_dir() {
        for rel in [
            "Videos/画板缓存",
            "Videos/memoboard",
            "Documents/画板缓存",
            "Documents/memoboard",
            "画板缓存",
            "memoboard",
        ] {
            cands.push(home.join(rel));
        }
    }
    // 4. 当前指针文件的父目录（防止指针被删但数据还在）
    for c in cands {
        if store(&c) {
            return Some(c);
        }
    }
    None
}

/// 启动时决定数据目录：指针文件有效 → 用它；否则默认目录有数据 → 默认；
/// 否则探测到的历史数据目录 → 用它并回写指针；都没有 → 默认（空库）。
pub fn resolve_data_dir() -> PathBuf {
    // 测试隔离：单元测试不读真实 %APPDATA% 指针与用户旧目录（怕把真实指针改写）
    #[cfg(test)]
    {
        return std::env::temp_dir().join("memo-board-test-default");
    }
    #[cfg(not(test))]
    {
        resolve_data_dir_real()
    }
}

#[cfg(not(test))]
fn resolve_data_dir_real() -> PathBuf {
    let default = default_dir();
    // 指针文件记录用户切换过的目录，重启后继续用
    let chosen = fs::read_to_string(default.join("data_dir.txt"))
        .ok()
        .map(|s| PathBuf::from(s.trim()))
        .filter(|p| !p.as_os_str().is_empty() && p.join("store.json").exists());
    if let Some(p) = chosen {
        return p;
    }
    if let Some(p) = legacy_data_dir() {
        // 回写指针，后续启动直接命中
        let _ = fs::create_dir_all(&default);
        let _ = fs::write(default.join("data_dir.txt"), p.to_string_lossy().as_bytes());
        return p;
    }
    default
}

/// 把数据目录指向 dir 并写指针文件（重启后沿用）；切换内存中的 store 由调用方负责
fn point_data_dir(dir: &PathBuf) {
    fs::create_dir_all(dir).ok();
    fs::create_dir_all(dir.join("images")).ok();
    let default = default_dir();
    let _ = fs::create_dir_all(&default);
    let _ = fs::write(default.join("data_dir.txt"), dir.to_string_lossy().as_bytes());
}

/// 切换数据目录并迁移数据；返回新目录。
/// 目标已有 store.json 时（例如用户选回旧数据目录）：不覆盖，直接把内存中的 store
/// 换成目标目录里已解析好的数据（兼容旧版本 store.json），由调用方写回前端。
pub fn set_data_dir(path: PathBuf, state: &AppState) -> Result<(PathBuf, Store), String> {
    let new_dir = if path.is_absolute() {
        path
    } else {
        dirs::data_dir().unwrap_or_else(|| PathBuf::from(".")).join(path)
    };
    let old_dir = data_dir();

    if new_dir == old_dir {
        let g = state.store.lock().unwrap().clone();
        return Ok((new_dir, g));
    }

    // 情况 A：目标已有 store.json —— 切换到已有数据（不覆盖），解析并采用它的数据
    if new_dir.join("store.json").exists() {
        let parsed = {
            let sp = new_dir.join("store.json");
            match fs::read(&sp).ok().and_then(|b| parse_store_bytes(&b).ok()) {
                Some(s) => s,
                None => return Err("目标目录的 store.json 无法解析（可能已损坏）".into()),
            }
        };
        *data_dir_cell().lock().unwrap() = new_dir.clone();
        point_data_dir(&new_dir);
        {
            let mut g = state.store.lock().unwrap();
            *g = parsed.clone();
        }
        // 目标目录已有数据，不需要迁移；老目录保持原样
        return Ok((new_dir, parsed));
    }

    // 情况 B：目标为空目录 —— 迁移图片文件 + 落盘当前内存 store
    fs::create_dir_all(new_dir.join("images")).map_err(|e| e.to_string())?;
    let old_img = old_dir.join("images");
    if old_img.exists() {
        for entry in fs::read_dir(&old_img).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            if entry.path().is_file() {
                fs::copy(entry.path(), new_dir.join("images").join(entry.file_name()))
                    .map_err(|e| e.to_string())?;
            }
        }
    }
    *data_dir_cell().lock().unwrap() = new_dir.clone();
    let snap = {
        let g = state.store.lock().unwrap();
        save(&g);
        g.clone()
    };
    point_data_dir(&new_dir);
    Ok((new_dir, snap))
}

pub fn store_path() -> PathBuf {
    data_dir().join("store.json")
}

pub fn images_dir() -> PathBuf {
    data_dir().join("images")
}

// ---------- 读写 ----------

/// 解析并修正任意 store.json 字节（旧版本缺字段 / 非法值 / 当前画板悬空都在此兜底）
pub fn parse_store_bytes(bytes: &[u8]) -> Result<Store, serde_json::Error> {
    let mut s: Store = serde_json::from_slice(bytes)?;
    if s.boards.is_empty() {
        s.boards.push(Board {
            id: DEFAULT_BOARD.into(),
            name: "默认画板".into(),
        });
    }
    s.settings.sanitize();
    // 首次/升级：灌入内置示例画板（用户删除后 sample_seeded 为 true，不再复活）
    if !s.sample_seeded && !s.boards.iter().any(|b| b.id == SAMPLE_BOARD) {
        seed_sample(&mut s);
    }
    // 无论如何都置 true：用户若删掉示例画板，下次启动不再复活
    s.sample_seeded = true;
    // 当前画板指向已删除/不存在的 id 时回退到第一个画板，避免空列表假象
    if !s.boards.iter().any(|b| b.id == s.settings.current_board) {
        s.settings.current_board = s
            .boards
            .first()
            .map(|b| b.id.clone())
            .unwrap_or_else(default_board);
    }
    Ok(s)
}

pub fn load() -> Store {
    let path = store_path();
    match fs::read(&path) {
        Ok(bytes) => match parse_store_bytes(&bytes) {
            Ok(s) => s,
            Err(e) => {
                eprintln!("[memo-board] store.json 解析失败: {e}, 已备份并重置");
                let _ = fs::copy(&path, data_dir().join("store.corrupt.json"));
                let mut s = Store::default();
                seed_sample(&mut s);
                s.sample_seeded = true;
                s
            }
        },
        Err(_) => {
            // 全新数据目录：默认 store 直接带示例画板，避免首帧空闪
            let mut s = Store::default();
            seed_sample(&mut s);
            s.sample_seeded = true;
            s
        }
    }
}

/// 原子写盘：先写临时文件、fsync，再替换目标文件（Windows 下 rename 不覆盖已存在文件，先删旧文件）
pub fn save(store: &Store) {
    let path = store_path();
    let dir = data_dir();
    let tmp = dir.join("store.tmp");
    let Ok(json) = serde_json::to_vec_pretty(store) else { return };
    let ok = (|| -> std::io::Result<()> {
        {
            let mut f = fs::File::create(&tmp)?;
            use std::io::Write;
            f.write_all(&json)?;
            f.sync_all()?;
        }
        // rename 在部分平台不能覆盖：先尝试 rename，失败再 remove+rename（store.tmp 已完整落盘）
        if fs::rename(&tmp, &path).is_err() {
            let _ = fs::remove_file(&path);
            fs::rename(&tmp, &path)?;
        }
        // 备份最近一次成功版本，store.json 损坏时可回溯
        let _ = fs::copy(&path, dir.join("store.json.bak"));
        // 目录 fsync（尽力而为；Windows 上可能返回错误，忽略）
        #[cfg(unix)]
        if let Ok(d) = fs::File::open(&dir) {
            let _ = d.sync_all();
        }
        Ok(())
    })();
    if let Err(e) = ok {
        eprintln!("[memo-board] 保存 store.json 失败: {e}");
    }
}

// ---------- 工具 ----------

static SEQ: AtomicU64 = AtomicU64::new(1);

pub fn new_id(prefix: &str) -> String {
    let t = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let seq = SEQ.fetch_add(1, Ordering::Relaxed);
    format!("{}-{:x}-{}", prefix, t, seq)
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

// ---------- 业务操作 ----------

pub fn add_text(board_id: &str, text: &str) -> Item {
    Item {
        id: new_id("t"),
        kind: "text".into(),
        board_id: board_id.into(),
        text: text.to_string(),
        image: String::new(),
        created_at: now_ms(),
        done_at: None,
        status: "todo".into(),
        remind_at: None,
        remind_fired: false,
    }
}

/// 校验图片字节魔数（PNG / JPG / GIF / WEBP），返回建议扩展名
fn image_ext(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0x89, 0x50, 0x4E, 0x47]) {
        Some("png")
    } else if bytes.starts_with(&[0xFF, 0xD8]) {
        Some("jpg")
    } else if bytes.starts_with(&[0x47, 0x49, 0x46]) {
        Some("gif")
    } else if bytes.len() > 12 && &bytes[8..12] == b"WEBP" {
        Some("webp")
    } else {
        None
    }
}

/// 从本地文件路径直接导入图片待办（拖拽文件进窗口用）：
/// 读文件 → 校验魔数 → 写入 images/ → 返回带 dataUrl 的 Item（Item.image 为文件名，与 add_image 一致）
pub fn add_image_from_path(board_id: &str, path: &str) -> Result<(Item, String), String> {
    let p = std::path::Path::new(path);
    if !p.is_file() {
        return Err(format!("文件不存在：{path}"));
    }
    let bytes = fs::read(p).map_err(|e| format!("读取失败：{e}"))?;
    let ext = image_ext(&bytes).ok_or("仅支持 PNG / JPG / GIF / WEBP 图片")?;
    let id = new_id("i");
    let name = format!("{id}.{ext}");
    fs::write(images_dir().join(&name), &bytes).map_err(|e| e.to_string())?;
    let mime = match ext {
        "jpg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        _ => "image/png",
    };
    let data_url = format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(&bytes)
    );
    Ok((
        Item {
            id: new_id("t"),
            kind: "image".into(),
            board_id: board_id.into(),
            text: String::new(),
            image: name,
            created_at: now_ms(),
            done_at: None,
            status: "todo".into(),
            remind_at: None,
            remind_fired: false,
        },
        data_url,
    ))
}

pub fn add_image(board_id: &str, data_url: &str) -> Result<Item, String> {
    let b64 = data_url.split(',').nth(1).ok_or("invalid data url")?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(b64)
        .map_err(|e| e.to_string())?;
    // 校验魔数并取实际扩展名（统一走 image_ext；粘贴的 JPG 也存成 .jpg，读取时 MIME 才对）
    let ext = image_ext(&bytes).ok_or("仅支持 PNG / JPG / GIF / WEBP 图片")?;
    let id = new_id("i");
    let name = format!("{id}.{ext}");
    fs::write(images_dir().join(&name), &bytes).map_err(|e| e.to_string())?;
    Ok(Item {
        id: new_id("t"),
        kind: "image".into(),
        board_id: board_id.into(),
        text: String::new(),
        image: name.clone(),
        created_at: now_ms(),
        done_at: None,
        status: "todo".into(),
        remind_at: None,
        remind_fired: false,
    })
}

pub fn complete_item(items: &mut [Item], id: &str) -> bool {
    if let Some(it) = items.iter_mut().find(|i| i.id == id) {
        if it.status == "todo" {
            it.status = "done".into();
            it.done_at = Some(now_ms());
            return true;
        }
    }
    false
}

pub fn restore_item(items: &mut [Item], id: &str) -> bool {
    if let Some(it) = items.iter_mut().find(|i| i.id == id) {
        if it.status == "done" {
            it.status = "todo".into();
            it.done_at = None;
            return true;
        }
    }
    false
}

/// 原地改一条文字待办的内容（双击编辑用）：只允许 text 类型，空内容视为无效
pub fn update_text_item(items: &mut [Item], id: &str, text: &str) -> bool {
    let t = text.trim();
    if t.is_empty() {
        return false;
    }
    if let Some(it) = items.iter_mut().find(|i| i.id == id) {
        if it.kind == "text" {
            it.text = text.to_string();
            return true;
        }
    }
    false
}

/// 设置/清除一条待办的提醒时间（本地时间戳毫秒；None 表示取消提醒）。
/// 只允许对 text/image 的 todo 条目设置？—— done 的条目设置也无害，但一般只在 todo 上设置。
pub fn set_item_remind(items: &mut [Item], id: &str, remind_at: Option<i64>) -> bool {
    if let Some(it) = items.iter_mut().find(|i| i.id == id) {
        it.remind_at = remind_at;
        it.remind_fired = false;
        return true;
    }
    false
}

/// 当前仍在「到点未清除」状态的待办 id（未完成 + 设了提醒时间 + 已到点）。
/// 提醒是“持续告警”模式：到点后不会自动消失，要靠用户手动清除提醒 / 完成 / 删除 / 退出才停。
pub fn active_reminder_ids(store: &Store, now: i64) -> Vec<String> {
    store
        .items
        .iter()
        .filter(|it| {
            it.status == "todo"
                && it.remind_at.map(|t| t <= now).unwrap_or(false)
        })
        .map(|it| it.id.clone())
        .collect()
}

/// 首次到点的提醒（还没标记 fired 的）：返回 (id, board_id, text, img) 并置 fired。
/// fired 只表示“已经响过第一轮”，不阻止后续每 3 分钟一轮的重复告警。
pub fn take_new_alarms(store: &mut Store, now: i64) -> Vec<(String, String, String, String)> {
    let mut out = Vec::new();
    for it in store.items.iter_mut() {
        if it.status != "todo" || it.remind_fired {
            continue;
        }
        let Some(t) = it.remind_at else { continue };
        if t <= now {
            it.remind_fired = true;
            out.push((it.id.clone(), it.board_id.clone(), it.text.clone(), it.image.clone()));
        }
    }
    out
}

/// 完成/删除条目时清掉提醒
pub fn clear_reminder(items: &mut [Item], id: &str) {
    if let Some(it) = items.iter_mut().find(|i| i.id == id) {
        it.remind_at = None;
        it.remind_fired = false;
    }
}

pub fn delete_item(items: &mut Vec<Item>, id: &str) -> bool {
    if let Some(pos) = items.iter().position(|i| i.id == id) {
        let it = items.remove(pos);
        if it.kind == "image" && !it.image.is_empty() {
            let _ = fs::remove_file(images_dir().join(&it.image));
        }
        return true;
    }
    false
}

pub fn undo_last_completed(store: &mut Store) -> Option<String> {
    let mut target: Option<(usize, i64)> = None;
    for (i, it) in store.items.iter().enumerate() {
        if it.status == "done" {
            let t = it.done_at.unwrap_or(0);
            if target.is_none() || t > target.unwrap().1 {
                target = Some((i, t));
            }
        }
    }
    if let Some((i, _)) = target {
        store.items[i].status = "todo".into();
        store.items[i].done_at = None;
        return Some(store.items[i].id.clone());
    }
    None
}

/// 读取图片原始字节（带路径安全校验）
pub fn read_image_bytes(name: &str) -> Option<Vec<u8>> {
    if name.contains('/') || name.contains('\\') || name.contains("..") {
        return None;
    }
    fs::read(images_dir().join(name)).ok()
}

/// 读取图片宽高（PNG/JPEG，失败返回 None）
pub fn image_dimensions(name: &str) -> Option<(u32, u32)> {
    let bytes = read_image_bytes(name)?;
    // PNG: 签名 + IHDR
    if bytes.len() > 24 && bytes[..8] == [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A] {
        let w = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
        let h = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
        if w > 0 && h > 0 {
            return Some((w, h));
        }
    }
    // JPEG: 扫描 SOF0/SOF2 段
    if bytes.len() > 4 && bytes[0] == 0xFF && bytes[1] == 0xD8 {
        let mut i = 2usize;
        while i + 9 < bytes.len() {
            if bytes[i] != 0xFF {
                i += 1;
                continue;
            }
            let marker = bytes[i + 1];
            if marker == 0xD8 || marker == 0x01 || (0xD0..=0xD7).contains(&marker) {
                i += 2;
                continue;
            }
            if i + 4 > bytes.len() {
                break;
            }
            let seg_len = u16::from_be_bytes([bytes[i + 2], bytes[i + 3]]) as usize;
            if matches!(marker, 0xC0 | 0xC1 | 0xC2 | 0xC3) && i + 9 < bytes.len() {
                let h = u16::from_be_bytes([bytes[i + 5], bytes[i + 6]]) as u32;
                let w = u16::from_be_bytes([bytes[i + 7], bytes[i + 8]]) as u32;
                if w > 0 && h > 0 {
                    return Some((w, h));
                }
            }
            i += 2 + seg_len.max(2);
        }
    }
    None
}

/// 读取图片为 data url（供前端显示，规避 asset 协议权限问题）
pub fn read_image_data_url(name: &str) -> Option<String> {
    let bytes = read_image_bytes(name)?;
    let ext = name.rsplit('.').next().unwrap_or("png").to_lowercase();
    let mime = match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        _ => "image/png",
    };
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Some(format!("data:{mime};base64,{b64}"))
}

// ---------- 供 command 使用的锁 ----------

pub fn with_store<R>(state: &AppState, f: impl FnOnce(&mut Store) -> R) -> R {
    let mut guard = state.store.lock().unwrap_or_else(|e| e.into_inner());
    f(&mut guard)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn data_dir_resolves_and_creates() {
        let dir = data_dir();
        eprintln!("data_dir = {:?}", dir);
        assert!(dir.exists(), "data_dir should exist: {:?}", dir);
        assert!(dir.is_dir());
    }

    #[test]
    fn save_and_load_roundtrip() {
        let mut s = Store::default();
        s.sample_seeded = true; // 不灌示例画板，保持断言简单
        s.items.push(add_text("inbox", "hello"));
        save(&s);
        let sp = store_path();
        eprintln!("store_path = {:?} exists={}", sp, sp.exists());
        assert!(sp.exists(), "store.json should exist after save: {:?}", sp);
        let loaded = load();
        assert_eq!(loaded.items.len(), 1);
        assert_eq!(loaded.items[0].text, "hello");
    }

    /// 设置耐久性：所有字段写盘后能原样读回
    #[test]
    fn settings_roundtrip_all_fields() {
        let mut s = Store::default();
        s.sample_seeded = true;
        s.settings.close_action = "exit".into();
        s.settings.work_always_on_top = false;
        s.settings.theme = "solid".into();
        s.settings.mode = "work".into();
        s.settings.current_board = "b-test".into();
        s.boards.push(Board { id: "b-test".into(), name: "测试画板".into() });
        save(&s);
        let l = load();
        assert_eq!(l.settings.close_action, "exit");
        assert_eq!(l.settings.work_always_on_top, false);
        assert_eq!(l.settings.theme, "solid");
        assert_eq!(l.settings.mode, "work");
        assert_eq!(l.settings.current_board, "b-test");
        assert_eq!(l.boards.len(), 2);
        // 恢复默认后再存再读，验证反向也持久
        s.settings.close_action = "tray".into();
        s.settings.work_always_on_top = true;
        s.settings.theme = "paper".into();
        s.settings.mode = "normal".into();
        save(&s);
        let l2 = load();
        assert_eq!(l2.settings.close_action, "tray");
        assert_eq!(l2.settings.work_always_on_top, true);
        assert_eq!(l2.settings.theme, "paper");
        assert_eq!(l2.settings.mode, "normal");
    }

    /// 旧版本 / 缺字段 / 非法值：settings 容错不丢其余数据
    #[test]
    fn settings_tolerant_deserialize() {
        // 旧 store.json 只有部分字段
        let old = r#"{"version":1,"boards":[{"id":"inbox","name":"板"}],"items":[],"settings":{"workAlwaysOnTop":false,"theme":"solid"}}"#;
        let s: Store = serde_json::from_str(old).expect("old settings should parse");
        assert_eq!(s.settings.close_action, "tray"); // 缺省回落
        assert_eq!(s.settings.work_always_on_top, false); // 保留用户值
        assert_eq!(s.settings.theme, "solid");
        assert_eq!(s.settings.mode, "normal"); // 缺省回落
        assert_eq!(s.settings.current_board, DEFAULT_BOARD);

        // 非法值：theme / mode / closeAction 回归默认，不让整库解析失败
        let bad = r#"{"version":1,"boards":[{"id":"inbox","name":"板"}],"items":[],"settings":{"closeAction":"nope","workAlwaysOnTop":true,"theme":"rainbow","mode":"godmode","currentBoard":"  "}}"#;
        let s2: Store = serde_json::from_str(bad).expect("bad settings should not break store");
        assert_eq!(s2.settings.close_action, "tray");
        assert_eq!(s2.settings.theme, "glass");
        assert_eq!(s2.settings.mode, "normal");
        assert_eq!(s2.settings.current_board, DEFAULT_BOARD);
    }

    /// sanitize 单独可用（update_settings 命令入口用）
    #[test]
    fn settings_sanitize() {
        let mut st = Settings { close_action: "bad".into(), work_always_on_top: true, theme: "x".into(), mode: "y".into(), current_board: "".into(), alarm_interval_sec: 0, alarm_duration_sec: 9999 };
        st.sanitize();
        assert_eq!(st.close_action, "tray");
        assert_eq!(st.theme, "glass");
        assert_eq!(st.mode, "normal");
        assert_eq!(st.current_board, DEFAULT_BOARD);
        assert!(st.work_always_on_top);
        // 提醒周期/时长越界回落默认 60 / 15
        assert_eq!(st.alarm_interval_sec, 60);
        assert_eq!(st.alarm_duration_sec, 15);
    }

    /// 原子写：tmp 文件不会残留，且连续多次覆盖写不会丢数据
    #[test]
    fn save_is_atomic_and_overwrites() {
        let mut s = Store::default();
        s.settings.theme = "paper".into();
        save(&s);
        s.settings.theme = "solid".into();
        save(&s);
        assert!(!data_dir().join("store.tmp").exists(), "tmp should be cleaned up");
        let l = load();
        assert_eq!(l.settings.theme, "solid");
    }

    /// 旧版 store.json 字节直接解析：缺 settings 字段 / 额外字段 / 旧 values 都不丢数据
    #[test]
    fn parse_old_store_bytes() {
        // 不含 settings 与 window 的最早期格式
        let tiny = r#"{"version":1,"boards":[{"id":"inbox","name":"板"}],"items":[{"id":"t1","type":"text","boardId":"inbox","text":"旧数据","createdAt":1,"status":"todo"}]}"#;
        let s = parse_store_bytes(tiny.as_bytes()).expect("tiny old store should parse");
        // 旧库升级：原有条目保留，另补灌内置示例画板（第一版新特性）
        assert!(s.items.iter().any(|i| i.text == "旧数据"));
        assert!(s.boards.iter().any(|b| b.id == SAMPLE_BOARD), "sample board should be seeded");
        assert!(s.sample_seeded);
        assert_eq!(s.settings.theme, "glass");
        assert_eq!(s.settings.close_action, "tray");
        assert_eq!(s.settings.current_board, "inbox");
        // 汉字必须来自文件本身而不是用户设置
        let with_settings = r#"{"version":1,"boards":[{"id":"inbox","name":"板"}],"items":[],"settings":{"theme":"paper","mode":"work","currentBoard":"gone"}}"#;
        let s2 = parse_store_bytes(with_settings.as_bytes()).unwrap();
        assert_eq!(s2.settings.theme, "paper");
        assert_eq!(s2.settings.current_board, "inbox"); // 悬空 currentBoard 被修正
    }

    /// 切换到「已有数据目录」：采用其数据而不是覆盖，且不改动原目录文件
    #[test]
    fn set_data_dir_into_existing_legacy_dir() {
        let root = std::env::temp_dir().join(format!("memo-board-test-{}", new_id("d")));
        let cur = root.join("current");
        let old = root.join("old-cache");
        fs::create_dir_all(&cur).unwrap();
        fs::create_dir_all(old.join("images")).unwrap();
        let old_store = r#"{"version":1,"boards":[{"id":"inbox","name":"旧画板"},{"id":"b2","name":"第二板"}],"items":[{"id":"t1","type":"text","boardId":"b2","text":"旧数据","createdAt":1,"status":"todo"}],"settings":{"closeAction":"exit","workAlwaysOnTop":false,"theme":"solid","mode":"work","currentBoard":"b2"}}"#;
        fs::write(old.join("store.json"), old_store).unwrap();

        // 把内存 cell 指向当前目录
        *data_dir_cell().lock().unwrap() = cur.clone();
        fs::create_dir_all(cur.join("images")).unwrap();
        let mut mem = Store::default();
        mem.items.push(add_text("inbox", "当前新数据"));
        save(&mem);
        let state = crate::AppState { store: std::sync::Mutex::new(mem), snap: Default::default() };

        let (_dir, got) = set_data_dir(old.clone(), &state).unwrap();
        assert_eq!(got.items.iter().filter(|i| i.board_id == "b2").count(), 1);
        assert!(got.items.iter().any(|i| i.text == "旧数据"));
        assert_eq!(got.boards.iter().filter(|b| b.id != SAMPLE_BOARD).count(), 2);
        assert_eq!(got.settings.current_board, "b2");
        assert_eq!(got.settings.theme, "solid");
        assert_eq!(got.settings.close_action, "exit");
        // 旧目录文件没被覆盖
        let raw = fs::read_to_string(old.join("store.json")).unwrap();
        assert!(raw.contains("旧数据"));
        // 指针已指向旧目录
        let ptr = fs::read_to_string(default_dir().join("data_dir.txt")).unwrap_or_default();
        assert!(ptr.trim().ends_with("old-cache"), "pointer should point to old dir: {ptr}");
        let _ = fs::remove_dir_all(&root);
    }

    /// 从路径导入图片：PNG 成功、扩展名/魔数正确；非图片文件拒绝且不写盘
    #[test]
    fn add_image_from_path_ok_and_reject() {
        let root = std::env::temp_dir().join(format!("memo-board-img-{}", new_id("d")));
        fs::create_dir_all(&root).unwrap();
        let png = root.join("a.png");
        // 1x1 透明 PNG
        let png_bytes: Vec<u8> = vec![
            0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0x0D, 0x49, 0x48, 0x44, 0x52,
            0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1F, 0x15, 0xC4, 0x89,
        ];
        fs::write(&png, &png_bytes).unwrap();
        let txt = root.join("b.txt");
        fs::write(&txt, b"not an image").unwrap();

        let (it, url) = add_image_from_path("inbox", png.to_str().unwrap()).unwrap();
        assert_eq!(it.kind, "image");
        assert_eq!(it.board_id, "inbox");
        assert!(it.image.ends_with(".png"));
        assert!(url.starts_with("data:image/png;base64,"));
        assert!(images_dir().join(&it.image).exists());

        let err = add_image_from_path("inbox", txt.to_str().unwrap()).unwrap_err();
        assert!(err.contains("仅支持"), "err = {err}");
        assert!(add_image_from_path("inbox", root.join("missing.png").to_str().unwrap()).is_err());
        let _ = fs::remove_dir_all(&root);
    }
}
