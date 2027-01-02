#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

// Damar Tauri shell. Behavioural parity target is the Electron host
// (apps/desktop/src/presence/main.cjs + preload.cjs + host-policy.cjs in
// Damar-electron): same surface geometry, click-through, focus borrowing,
// tray, Alt+D, single instance, drop window, and bridge surface. The
// renderer is the original product page served by Core; nothing here adds
// UI elements of its own.
//
// The bridge is installed as a Tauri initialization script, which runs
// before any page script in the main frame: the same position the
// Electron preload occupied. Core's injected shim only defines
// window.damarDesktop when it is absent, so this bridge wins and the
// shim's no-op / NOT_MIGRATED stubs never take effect. File paths for
// drops come from Tauri's native drag-drop events in this process (the
// WebView2 File object carries no path, the exact failure the Electron
// preload-world listener worked around); results return to the page as
// plain data events, like damar-drop-resolved did.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use tauri::{Emitter, Manager};

mod browser_host;
mod voice_probe;

// ---------------------------------------------------------------- state

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum SurfaceMode {
    Full,
    CollapsedOrb,
    StandbyOrb,
    Notch,
}

impl SurfaceMode {
    fn parse(s: &str) -> Option<Self> {
        match s {
            "full" | "presence" => Some(Self::Full),
            "collapsed-orb" => Some(Self::CollapsedOrb),
            "standby-orb" | "orb" => Some(Self::StandbyOrb),
            "notch" => Some(Self::Notch),
            _ => None,
        }
    }
    fn as_str(self) -> &'static str {
        match self {
            Self::Full => "full",
            Self::CollapsedOrb => "collapsed-orb",
            Self::StandbyOrb => "standby-orb",
            Self::Notch => "notch",
        }
    }
    /// Core notch_state vocabulary (lib.rs): presence | orb | notch | hidden.
    fn core_state(self) -> &'static str {
        match self {
            Self::Full => "presence",
            Self::CollapsedOrb | Self::StandbyOrb => "orb",
            Self::Notch => "notch",
        }
    }
}

struct ShellState {
    mode: SurfaceMode,
    notch_state: String,
    focus_held: bool,
    standby_surface: bool,
    renderer_ignore: bool,
    watch_override: bool,
    cli_focus_yielded: bool,
    drop_armed: bool,
    drop_hovering: bool,
    mouse_down: bool,
    drag_started_outside_top_zone: bool,
    closing_confirmed: bool,
    outro_hidden: bool,
    quitting: bool,
    owns_core: bool,
    port: u16,
    last_forwarded_cursor: String,
    was_minimized: bool,
    last_work_area: Option<(i32, i32, i32, i32)>,
    bridge_log_seen: HashMap<String, (u128, u64)>,
    hit_shapes: Arc<Vec<HitShape>>,
    hit_scale: f64,
    hit_rect: (i32, i32, i32, i32),
    hit_hwnd: usize,
    click_through: bool,
    // Explicit show lease: set only by an explicit owner command
    // (perlihatkan/tampilkan ...), never by hover. While active the
    // Full surface stays in front so WebView2 is not occluded and
    // video/timers are not throttled. Owner clicking another window
    // or expiry ends it and normal yield-to-foreground resumes.
    explicit_show_until: Option<std::time::Instant>,
    explicit_show_started: Option<std::time::Instant>,
}

#[derive(Clone, Debug)]
enum HitShape {
    Polygon(Vec<(f64, f64)>),
    Ellipse { cx: f64, cy: f64, rx: f64, ry: f64 },
}

impl HitShape {
    fn contains(&self, x: f64, y: f64) -> bool {
        match self {
            Self::Ellipse { cx, cy, rx, ry } => {
                *rx > 0.0 && *ry > 0.0 && ((x - cx) / rx).powi(2) + ((y - cy) / ry).powi(2) <= 1.0
            }
            Self::Polygon(points) => {
                if points.len() < 3 { return false; }
                let mut inside = false;
                let mut j = points.len() - 1;
                for i in 0..points.len() {
                    let (xi, yi) = points[i];
                    let (xj, yj) = points[j];
                    if (yi > y) != (yj > y) {
                        let x_at_y = (xj - xi) * (y - yi) / (yj - yi) + xi;
                        if x < x_at_y { inside = !inside; }
                    }
                    j = i;
                }
                inside
            }
        }
    }
}

impl Default for ShellState {
    fn default() -> Self {
        Self {
            mode: SurfaceMode::Full,
            notch_state: "hidden".into(),
            focus_held: false,
            standby_surface: false,
            renderer_ignore: false,
            watch_override: false,
            cli_focus_yielded: false,
            drop_armed: false,
            drop_hovering: false,
            mouse_down: false,
            drag_started_outside_top_zone: false,
            closing_confirmed: false,
            outro_hidden: false,
            quitting: false,
            owns_core: false,
            port: 0,
            last_forwarded_cursor: String::new(),
            was_minimized: false,
            last_work_area: None,
            bridge_log_seen: HashMap::new(),
            hit_shapes: Arc::new(Vec::new()),
            hit_scale: 1.0,
            hit_rect: (0, 0, 0, 0),
            hit_hwnd: 0,
            click_through: false,
            explicit_show_until: None,
            explicit_show_started: None,
        }
    }
}

fn shell() -> &'static Mutex<ShellState> {
    static S: OnceLock<Mutex<ShellState>> = OnceLock::new();
    S.get_or_init(|| Mutex::new(ShellState::default()))
}

fn with_state<R>(f: impl FnOnce(&mut ShellState) -> R) -> R {
    let mut guard = shell().lock().unwrap_or_else(|e| e.into_inner());
    f(&mut guard)
}

// ------------------------------------------------------------- geometry
// Electron host-policy geometry. Full Presence is the whole work
// area: a smaller transparent window clips card and main-window CSS
// shadows at its rectangular bounds, which is precisely the visible
// canvas rectangle the owner rejected. Transparent areas stay
// click-through through native WM_NCHITTEST shapes below, the Tauri
// equivalent of Electron setIgnoreMouseEvents(forward:true).
//   Full         full work area
//   CollapsedOrb 640x420 centre
//   StandbyOrb   480x180 bottom centre
//   Notch        740x340 top centre. The expanded island stays the
//                Electron 640px; the host adds 20px per side over
//                Electron's 700px so the 34px island box-shadow can
//                fade completely inside the transparent window
//                instead of being cut into a visible vertical edge.
// Units are logical (Electron DIP); the work area is converted from
// physical pixels by the monitor scale factor before this runs.

#[derive(Clone, Copy, Debug, PartialEq)]
struct RectF {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct Geometry {
    bounds: RectF,
    always_on_top: bool,
    standby: bool,
    focusable: bool,
}

fn compute_geometry(mode: SurfaceMode, wa: RectF) -> Geometry {
    surface_geometry(mode, wa, false)
}

fn surface_geometry(mode: SurfaceMode, wa: RectF, orb_call: bool) -> Geometry {
    let wa = RectF {
        x: wa.x.round(),
        y: wa.y.round(),
        width: wa.width.round().max(320.0),
        height: wa.height.round().max(240.0),
    };
    match mode {
        SurfaceMode::Notch => {
            let width = wa.width.min(740.0);
            let height = wa.height.min(340.0);
            Geometry {
                bounds: RectF {
                    x: (wa.x + (wa.width - width) / 2.0).round(),
                    y: wa.y,
                    width,
                    height,
                },
                always_on_top: true,
                standby: true,
                focusable: false,
            }
        }
        SurfaceMode::StandbyOrb => {
            let width = if orb_call { wa.width } else { wa.width.min(480.0) };
            let height = if orb_call { wa.height } else { wa.height.min(180.0) };
            Geometry {
                bounds: RectF {
                    x: (wa.x + (wa.width - width) / 2.0).round(),
                    y: (wa.y + wa.height - height).round(),
                    width,
                    height,
                },
                always_on_top: true,
                standby: true,
                focusable: false,
            }
        }
        SurfaceMode::CollapsedOrb => {
            let width = wa.width.min(640.0);
            let height = wa.height.min(420.0);
            Geometry {
                bounds: RectF {
                    x: (wa.x + (wa.width - width) / 2.0).round(),
                    y: (wa.y + (wa.height - height) / 2.0).round(),
                    width,
                    height,
                },
                always_on_top: false,
                standby: false,
                focusable: true,
            }
        }
        SurfaceMode::Full => {
            let width = wa.width;
            let height = wa.height;
            Geometry {
                bounds: RectF {
                    x: wa.x,
                    y: wa.y,
                    width,
                    height,
                },
                always_on_top: false,
                standby: false,
                focusable: true,
            }
        }
    }
}

/// Electron shouldUnignoreForFileDrag (BRIEF-NOTCH5): only an external
/// drag that began outside the top zone may un-ignore the window.
fn should_unignore_for_file_drag(
    renderer_ignore: bool,
    in_top_zone: bool,
    mouse_button_down: bool,
    drag_started_outside_top_zone: bool,
) -> bool {
    renderer_ignore && in_top_zone && mouse_button_down && drag_started_outside_top_zone
}

// ------------------------------------------------------------ win32 ffi
// Raw declarations instead of a new dependency: the shell only needs a
// handful of user32/kernel32/shell32 entry points, and Cargo.lock stays
// untouched apart from the tray-icon feature.

#[cfg(target_os = "windows")]
mod win32 {
    use core::ffi::c_void;

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    pub struct Rect {
        pub left: i32,
        pub top: i32,
        pub right: i32,
        pub bottom: i32,
    }
    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    pub struct Point {
        pub x: i32,
        pub y: i32,
    }
    #[repr(C)]
    pub struct MonitorInfo {
        pub cb_size: u32,
        pub rc_monitor: Rect,
        pub rc_work: Rect,
        pub dw_flags: u32,
    }
    #[repr(C)]
    pub struct Msg {
        pub hwnd: *mut c_void,
        pub message: u32,
        pub w_param: usize,
        pub l_param: isize,
        pub time: u32,
        pub pt: Point,
    }
    #[repr(C)]
    pub struct BrowseInfoW {
        pub hwnd_owner: *mut c_void,
        pub pidl_root: *const c_void,
        pub psz_display_name: *mut u16,
        pub lpsz_title: *const u16,
        pub ul_flags: u32,
        pub lpfn: Option<extern "system" fn(*mut c_void, u32, isize, isize) -> i32>,
        pub l_param: isize,
        pub i_image: i32,
    }

    pub const MONITOR_DEFAULTTONEAREST: u32 = 2;
    pub const SPI_GETWORKAREA: u32 = 0x0030;
    pub const SM_SWAPBUTTON: i32 = 23;
    pub const MOD_ALT: u32 = 0x0001;
    pub const MOD_NOREPEAT: u32 = 0x4000;
    pub const VK_D: u32 = 0x44;
    pub const WM_HOTKEY: u32 = 0x0312;
    pub const ERROR_ALREADY_EXISTS: u32 = 183;
    pub const INFINITE: u32 = 0xFFFF_FFFF;
    pub const BIF_RETURNONLYFSDIRS: u32 = 0x0001;
    pub const BIF_EDITBOX: u32 = 0x0010;
    pub const BIF_NEWDIALOGSTYLE: u32 = 0x0040;
    pub const COINIT_APARTMENTTHREADED: u32 = 0x2;
    pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    pub const DETACHED_PROCESS: u32 = 0x0000_0008;
    pub const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
    pub const WM_NCHITTEST: u32 = 0x0084;
    pub const WM_NCDESTROY: u32 = 0x0082;
    pub const HTTRANSPARENT: isize = -1;
    pub const GA_ROOT: u32 = 2;
    pub const GWL_EXSTYLE: i32 = -20;
    pub const WS_EX_TRANSPARENT: isize = 0x0000_0020;
    pub const WS_EX_LAYERED: isize = 0x0008_0000;
    pub const WS_EX_TOPMOST: isize = 0x0000_0008;
    pub const HWND_TOPMOST: *mut c_void = -1isize as *mut c_void;
    pub const HWND_NOTOPMOST: *mut c_void = -2isize as *mut c_void;
    pub const SWP_NOSIZE: u32 = 0x0001;
    pub const SWP_NOMOVE: u32 = 0x0002;
    pub const SWP_NOZORDER: u32 = 0x0004;
    pub const SWP_NOACTIVATE: u32 = 0x0010;
    pub const SWP_FRAMECHANGED: u32 = 0x0020;
    pub const SWP_NOOWNERZORDER: u32 = 0x0200;
    pub const SWP_SHOWWINDOW: u32 = 0x0040;
    pub const HWND_TOP: *mut c_void = 0isize as *mut c_void;
    #[link(name = "user32")]
    extern "system" {
        pub fn GetCursorPos(pt: *mut Point) -> i32;
        pub fn GetForegroundWindow() -> *mut c_void;
        pub fn EnumWindows(cb: extern "system" fn(*mut c_void, isize) -> i32, lparam: isize) -> i32;
        pub fn GetAsyncKeyState(vk: i32) -> i16;
        pub fn GetSystemMetrics(index: i32) -> i32;
        pub fn MonitorFromWindow(hwnd: *mut c_void, flags: u32) -> *mut c_void;
        pub fn MonitorFromPoint(pt: Point, flags: u32) -> *mut c_void;
        pub fn GetMonitorInfoW(monitor: *mut c_void, info: *mut MonitorInfo) -> i32;
        pub fn SystemParametersInfoW(action: u32, param: u32, pv: *mut c_void, win_ini: u32) -> i32;
        pub fn RegisterHotKey(hwnd: *mut c_void, id: i32, modifiers: u32, vk: u32) -> i32;
        pub fn UnregisterHotKey(hwnd: *mut c_void, id: i32) -> i32;
        pub fn GetMessageW(msg: *mut Msg, hwnd: *mut c_void, min: u32, max: u32) -> i32;
        pub fn TranslateMessage(msg: *const Msg) -> i32;
        pub fn DispatchMessageW(msg: *const Msg) -> isize;
        pub fn GetWindowRect(hwnd: *mut c_void, rect: *mut Rect) -> i32;
        pub fn IsIconic(hwnd: *mut c_void) -> i32;
        pub fn IsWindowVisible(hwnd: *mut c_void) -> i32;
        pub fn GetAncestor(hwnd: *mut c_void, flags: u32) -> *mut c_void;
        pub fn WindowFromPoint(pt: Point) -> *mut c_void;
        pub fn GetDpiForWindow(hwnd: *mut c_void) -> u32;
        pub fn EnumChildWindows(parent: *mut c_void, cb: extern "system" fn(*mut c_void, isize) -> i32, lparam: isize) -> i32;
        pub fn GetWindowLongPtrW(hwnd: *mut c_void, index: i32) -> isize;
        pub fn SetWindowLongPtrW(hwnd: *mut c_void, index: i32, value: isize) -> isize;
        pub fn SetWindowPos(hwnd: *mut c_void, insert_after: *mut c_void, x: i32, y: i32, cx: i32, cy: i32, flags: u32) -> i32;
    }
    pub const DWMWA_CLOAK: u32 = 13;
    #[link(name = "dwmapi")]
    extern "system" {
        pub fn DwmSetWindowAttribute(hwnd: *mut c_void, attr: u32, value: *const c_void, size: u32) -> i32;
    }
    #[link(name = "comctl32")]
    extern "system" {
        pub fn SetWindowSubclass(hwnd: *mut c_void, proc: extern "system" fn(*mut c_void, u32, usize, isize, usize, usize) -> isize, id: usize, ref_data: usize) -> i32;
        pub fn RemoveWindowSubclass(hwnd: *mut c_void, proc: extern "system" fn(*mut c_void, u32, usize, isize, usize, usize) -> isize, id: usize) -> i32;
        pub fn DefSubclassProc(hwnd: *mut c_void, msg: u32, w_param: usize, l_param: isize) -> isize;
    }
    #[link(name = "kernel32")]
    extern "system" {
        pub fn CreateMutexW(attrs: *mut c_void, initial_owner: i32, name: *const u16) -> *mut c_void;
        pub fn CreateEventW(attrs: *mut c_void, manual_reset: i32, initial: i32, name: *const u16) -> *mut c_void;
        pub fn SetEvent(event: *mut c_void) -> i32;
        pub fn WaitForSingleObject(handle: *mut c_void, ms: u32) -> u32;
        pub fn GetLastError() -> u32;
        pub fn SetLastError(err: u32);
        pub fn CloseHandle(handle: *mut c_void) -> i32;
    }
    #[link(name = "shell32")]
    extern "system" {
        pub fn SHBrowseForFolderW(bi: *mut BrowseInfoW) -> *mut c_void;
        pub fn SHGetPathFromIDListW(pidl: *const c_void, path: *mut u16) -> i32;
    }
    #[link(name = "ole32")]
    extern "system" {
        pub fn CoInitializeEx(reserved: *mut c_void, coinit: u32) -> i32;
        pub fn CoUninitialize();
        pub fn CoTaskMemFree(pv: *mut c_void);
    }

    pub fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }
}

#[cfg(target_os = "windows")]
fn hwnd_of(win: &tauri::WebviewWindow) -> *mut core::ffi::c_void {
    win.hwnd().map(|h| h.0).unwrap_or(std::ptr::null_mut())
}
#[cfg(not(target_os = "windows"))]
fn hwnd_of(_win: &tauri::WebviewWindow) -> *mut core::ffi::c_void {
    std::ptr::null_mut()
}

/// DWM cloak hides the window from composition without hiding it from
/// the shell: geometry, focus and WebView2 keep running. Used while
/// the standby window expands to Full, because DWM otherwise paints
/// the stale WebView2 surface (the orb, rendered for the small window)
/// at the top-left of the enlarged window for a frame. That flash at
/// the left edge is what reads as Presence arriving from the side.
#[cfg(target_os = "windows")]
fn set_window_cloak(hwnd: *mut core::ffi::c_void, cloak: bool) {
    if hwnd.is_null() { return; }
    unsafe {
        let value: i32 = if cloak { 1 } else { 0 };
        win32::DwmSetWindowAttribute(
            hwnd,
            win32::DWMWA_CLOAK,
            &value as *const i32 as *const core::ffi::c_void,
            4,
        );
    }
}
#[cfg(not(target_os = "windows"))]
fn set_window_cloak(_hwnd: *mut core::ffi::c_void, _cloak: bool) {}

#[cfg(target_os = "windows")]
const HIT_TEST_SUBCLASS_ID: usize = 0x4441_4d41;

#[cfg(target_os = "windows")]
extern "system" fn hit_test_subclass_proc(
    hwnd: *mut core::ffi::c_void,
    msg: u32,
    w_param: usize,
    l_param: isize,
    _id: usize,
    _ref_data: usize,
) -> isize {
    unsafe {
        if msg == win32::WM_NCDESTROY {
            let _ = win32::RemoveWindowSubclass(hwnd, hit_test_subclass_proc, HIT_TEST_SUBCLASS_ID);
            return win32::DefSubclassProc(hwnd, msg, w_param, l_param);
        }
        if msg == win32::WM_NCHITTEST {
            let (shapes_empty, mouse_down, watch) = with_state(|s| {
                (s.hit_shapes.is_empty(), s.mouse_down, s.watch_override)
            });
            // No registered shapes yet (startup or a surface morph):
            // keep the window interactive rather than dead. A held
            // mouse button or an armed external file drag also keeps
            // the whole surface reachable until the gesture ends.
            if !shapes_empty && !mouse_down && !watch {
                let root = win32::GetAncestor(hwnd, win32::GA_ROOT);
                let root = if root.is_null() { hwnd } else { root };
                let mut rect = win32::Rect::default();
                if win32::GetWindowRect(root, &mut rect) != 0 {
                    let sx = (l_param & 0xffff) as i16 as f64;
                    let sy = ((l_param >> 16) & 0xffff) as i16 as f64;
                    let dpi = win32::GetDpiForWindow(root);
                    let scale = if dpi == 0 {
                        with_state(|s| s.hit_scale)
                    } else {
                        dpi as f64 / 96.0
                    }
                    .max(0.5);
                    let x = (sx - rect.left as f64) / scale;
                    let y = (sy - rect.top as f64) / scale;
                    let hit = with_state(|s| s.hit_shapes.iter().any(|shape| shape.contains(x, y)));
                    if !hit {
                        return win32::HTTRANSPARENT;
                    }
                }
            }
        }
        win32::DefSubclassProc(hwnd, msg, w_param, l_param)
    }
}

#[cfg(target_os = "windows")]
extern "system" fn subclass_child(hwnd: *mut core::ffi::c_void, _lparam: isize) -> i32 {
    unsafe {
        let _ = win32::SetWindowSubclass(hwnd, hit_test_subclass_proc, HIT_TEST_SUBCLASS_ID, 0);
    }
    1
}

/// Same-thread HWNDs can answer synchronously. Cross-process WebView2
/// children also need the cursor sensor below. Never clip composition.
#[cfg(target_os = "windows")]
fn install_hit_test(win: &tauri::WebviewWindow) {
    let hwnd = hwnd_of(win) as usize;
    if hwnd == 0 { return; }
    let _ = win.run_on_main_thread(move || unsafe {
        let root = hwnd as *mut core::ffi::c_void;
        let _ = win32::SetWindowSubclass(root, hit_test_subclass_proc, HIT_TEST_SUBCLASS_ID, 0);
        let _ = win32::EnumChildWindows(root, subclass_child, 0);
    });
}
#[cfg(not(target_os = "windows"))]
fn install_hit_test(_win: &tauri::WebviewWindow) {}

/// Match input to the painted elements without applying a visual HRGN.
/// Keep the original target during a drag. The style itself is synced
/// directly below because WebView2's cross-process children answer
/// HTCLIENT regardless of the root's WM_NCHITTEST.
fn should_pass_pointer_in(
    s: &ShellState,
    cursor: (i32, i32),
    rect: (i32, i32, i32, i32),
    scale: f64,
) -> bool {
    if s.watch_override { return false; }
    if s.mouse_down { return s.click_through; }
    if s.hit_shapes.is_empty() {
        // Full Presence must never become a dead window because a stale
        // renderer or startup state asked for ignore-mouse before shapes
        // arrived. Standby surfaces keep their renderer-driven ignore.
        return s.mode != SurfaceMode::Full && s.renderer_ignore;
    }
    let (left, top, _, _) = rect;
    let scale = if scale.is_finite() && scale >= 0.5 { scale } else { 1.0 };
    let x = (cursor.0 - left) as f64 / scale;
    let y = (cursor.1 - top) as f64 / scale;
    !s.hit_shapes.iter().any(|shape| shape.contains(x, y))
}

fn should_pass_pointer(s: &ShellState, cursor: (i32, i32)) -> bool {
    should_pass_pointer_in(s, cursor, s.hit_rect, s.hit_scale)
}

#[cfg(target_os = "windows")]
fn live_hit_geometry(hwnd: usize) -> Option<((i32, i32, i32, i32), f64)> {
    if hwnd == 0 { return None; }
    unsafe {
        let hwnd = hwnd as *mut core::ffi::c_void;
        let mut rect = win32::Rect::default();
        if win32::GetWindowRect(hwnd, &mut rect) == 0 { return None; }
        let dpi = win32::GetDpiForWindow(hwnd);
        let scale = if dpi == 0 { 1.0 } else { dpi as f64 / 96.0 }.max(0.5);
        Some((
            (rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top),
            scale,
        ))
    }
}

#[cfg(not(target_os = "windows"))]
fn live_hit_geometry(_hwnd: usize) -> Option<((i32, i32, i32, i32), f64)> {
    None
}

#[cfg(target_os = "windows")]
fn apply_click_through_style(hwnd: *mut core::ffi::c_void, ignore: bool) -> bool {
    if hwnd.is_null() { return false; }
    unsafe {
        let current = win32::GetWindowLongPtrW(hwnd, win32::GWL_EXSTYLE);
        let mut wanted = current;
        if ignore {
            wanted |= win32::WS_EX_TRANSPARENT | win32::WS_EX_LAYERED;
        } else {
            wanted &= !win32::WS_EX_TRANSPARENT;
        }
        if wanted != current {
            win32::SetLastError(0);
            let prev = win32::SetWindowLongPtrW(hwnd, win32::GWL_EXSTYLE, wanted);
            if prev == 0 && win32::GetLastError() != 0 {
                return false;
            }
            win32::SetWindowPos(
                hwnd,
                std::ptr::null_mut(),
                0,
                0,
                0,
                0,
                win32::SWP_NOMOVE
                    | win32::SWP_NOSIZE
                    | win32::SWP_NOZORDER
                    | win32::SWP_NOACTIVATE
                    | win32::SWP_FRAMECHANGED,
            );
        }
        let actual = win32::GetWindowLongPtrW(hwnd, win32::GWL_EXSTYLE);
        ((actual & win32::WS_EX_TRANSPARENT) != 0) == ignore
    }
}

fn sync_pointer(app: &tauri::AppHandle, cursor: (i32, i32)) {
    let hwnd = with_state(|s| s.hit_hwnd);
    let (rect, scale) = live_hit_geometry(hwnd)
        .unwrap_or_else(|| with_state(|s| (s.hit_rect, s.hit_scale)));
    let ignore = with_state(|s| should_pass_pointer_in(s, cursor, rect, scale));

    #[cfg(target_os = "windows")]
    {
        if hwnd != 0 {
            let target = hwnd as *mut core::ffi::c_void;
            if apply_click_through_style(target, ignore) {
                with_state(|s| s.click_through = ignore);
            }
            return;
        }
    }

    let change = with_state(|s| (ignore != s.click_through).then_some(ignore));
    if let Some(ignore) = change {
        if let Some(win) = presence_win(app) {
            if win.set_ignore_cursor_events(ignore).is_ok() {
                let hwnd = hwnd_of(&win) as usize;
                with_state(|s| {
                    s.click_through = ignore;
                    if hwnd != 0 { s.hit_hwnd = hwnd; }
                });
            }
        }
    }
}

/// Physical work area of the monitor the window is on (Electron
/// targetDisplay().workArea; config display is "primary" in Rust Core,
/// and the window starts on the primary monitor).
#[cfg(target_os = "windows")]
fn work_area_physical(win: Option<&tauri::WebviewWindow>) -> (i32, i32, i32, i32) {
    unsafe {
        let monitor = match win {
            Some(w) if !hwnd_of(w).is_null() => {
                win32::MonitorFromWindow(hwnd_of(w), win32::MONITOR_DEFAULTTONEAREST)
            }
            _ => win32::MonitorFromPoint(win32::Point { x: 0, y: 0 }, win32::MONITOR_DEFAULTTONEAREST),
        };
        if !monitor.is_null() {
            let mut info = win32::MonitorInfo {
                cb_size: std::mem::size_of::<win32::MonitorInfo>() as u32,
                rc_monitor: Default::default(),
                rc_work: Default::default(),
                dw_flags: 0,
            };
            if win32::GetMonitorInfoW(monitor, &mut info) != 0 {
                let r = info.rc_work;
                return (r.left, r.top, r.right - r.left, r.bottom - r.top);
            }
        }
        let mut rect = win32::Rect::default();
        if win32::SystemParametersInfoW(
            win32::SPI_GETWORKAREA,
            0,
            &mut rect as *mut _ as *mut core::ffi::c_void,
            0,
        ) != 0
        {
            return (rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top);
        }
    }
    (0, 0, 1280, 800)
}

#[cfg(not(target_os = "windows"))]
fn work_area_physical(win: Option<&tauri::WebviewWindow>) -> (i32, i32, i32, i32) {
    if let Some(w) = win {
        if let Ok(Some(m)) = w.current_monitor().or_else(|_| w.primary_monitor()) {
            let p = m.position();
            let s = m.size();
            return (p.x, p.y, s.width as i32, s.height as i32);
        }
    }
    (0, 0, 1280, 800)
}

fn scale_of(win: &tauri::WebviewWindow) -> f64 {
    #[cfg(target_os = "windows")]
    unsafe {
        let hwnd = hwnd_of(win);
        if !hwnd.is_null() {
            let dpi = win32::GetDpiForWindow(hwnd);
            if dpi > 0 {
                return (dpi as f64 / 96.0).max(0.5);
            }
        }
        1.0
    }
    #[cfg(not(target_os = "windows"))]
    {
        win.scale_factor().unwrap_or(1.0).max(0.5)
    }
}

fn win_is_minimized(win: &tauri::WebviewWindow) -> bool {
    #[cfg(target_os = "windows")]
    unsafe {
        let hwnd = hwnd_of(win);
        !hwnd.is_null() && win32::IsIconic(hwnd) != 0
    }
    #[cfg(not(target_os = "windows"))]
    {
        win.is_minimized().unwrap_or(false)
    }
}

fn win_is_visible(win: &tauri::WebviewWindow) -> bool {
    #[cfg(target_os = "windows")]
    unsafe {
        let hwnd = hwnd_of(win);
        !hwnd.is_null() && win32::IsWindowVisible(hwnd) != 0
    }
    #[cfg(not(target_os = "windows"))]
    {
        win.is_visible().unwrap_or(false)
    }
}

fn win_outer_rect(win: &tauri::WebviewWindow) -> (i32, i32, i32, i32) {
    #[cfg(target_os = "windows")]
    unsafe {
        let hwnd = hwnd_of(win);
        let mut rect = win32::Rect::default();
        if !hwnd.is_null() && win32::GetWindowRect(hwnd, &mut rect) != 0 {
            return (rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top);
        }
        (0, 0, 0, 0)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let pos = win.outer_position().unwrap_or_default();
        let size = win.outer_size().unwrap_or_default();
        (pos.x, pos.y, size.width as i32, size.height as i32)
    }
}

fn work_area_logical(win: &tauri::WebviewWindow) -> RectF {
    let (x, y, w, h) = work_area_physical(Some(win));
    let s = scale_of(win);
    RectF {
        x: x as f64 / s,
        y: y as f64 / s,
        width: w as f64 / s,
        height: h as f64 / s,
    }
}

#[cfg(target_os = "windows")]
fn cursor_physical() -> (i32, i32) {
    unsafe {
        let mut pt = win32::Point::default();
        if win32::GetCursorPos(&mut pt) != 0 {
            return (pt.x, pt.y);
        }
    }
    (0, 0)
}

#[cfg(not(target_os = "windows"))]
fn cursor_physical() -> (i32, i32) {
    (0, 0)
}

// ------------------------------------------------------------ data dirs

fn data_dir() -> PathBuf {
    damar_core::data_dir()
}

fn presence_profile_dir() -> PathBuf {
    std::env::var_os("DAMAR_PRESENCE_WEBVIEW_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| data_dir().join("presence-webview"))
}

fn startup_trace(stage: &str) {
    append_line(
        &data_dir().join("logs").join("shell-startup.log"),
        &format!("{} stage={stage}", iso8601_utc(now_ms())),
    );
}

/// Same repo-root resolution as Core (lib.rs repo_root): env override,
/// else ancestors of cwd / exe containing the Presence page.
fn repo_root() -> Option<PathBuf> {
    if let Ok(p) = std::env::var("DAMAR_RUST_ROOT") {
        let p = PathBuf::from(p);
        if p.is_absolute() {
            return Some(p);
        }
    }
    let mut starts = vec![std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))];
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            starts.push(parent.to_path_buf());
        }
    }
    for start in starts {
        let mut cur: Option<&Path> = Some(&start);
        while let Some(p) = cur {
            if p.join("apps/desktop/src/presence/renderer/idle_present.html").is_file() {
                return Some(p.to_path_buf());
            }
            cur = p.parent();
        }
    }
    None
}

fn now_ms() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

/// UTC ISO-8601 from unix milliseconds (manifest timestamps, Electron
/// used Date#toISOString).
fn iso8601_utc(ms: u128) -> String {
    let secs = (ms / 1000) as i64;
    let millis = (ms % 1000) as u32;
    let days = secs.div_euclid(86_400);
    let tod = secs.rem_euclid(86_400);
    // Civil-from-days (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{millis:03}Z",
        tod / 3600,
        (tod % 3600) / 60,
        tod % 60
    )
}

fn append_line(path: &Path, line: &str) {
    use std::io::Write;
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(f, "{line}");
    }
}

// ------------------------------------------------------- window control

fn presence_win(app: &tauri::AppHandle) -> Option<tauri::WebviewWindow> {
    app.get_webview_window("presence")
}

fn drop_win(app: &tauri::AppHandle) -> Option<tauri::WebviewWindow> {
    app.get_webview_window("drop")
}

fn emit_presence(app: &tauri::AppHandle, event: &str, payload: serde_json::Value) {
    let _ = app.emit_to("presence", event, payload);
}

/// Full Presence may sit in front only while it is the foreground
/// surface (explicit click or wake). While another top-level window
/// owns the foreground, a non-topmost Full window above it would cover
/// the owner's focused window as soon as a hit shape becomes
/// interactive on hover.
fn full_must_yield_to_foreground(
    mode: SurfaceMode,
    presence_hwnd: usize,
    foreground_hwnd: usize,
    presence_above_foreground: bool,
) -> bool {
    mode == SurfaceMode::Full
        && presence_hwnd != 0
        && foreground_hwnd != 0
        && foreground_hwnd != presence_hwnd
        && presence_above_foreground
}

#[cfg(target_os = "windows")]
struct ZOrderProbe {
    presence: usize,
    foreground: usize,
    index: i32,
    presence_index: i32,
    foreground_index: i32,
}

#[cfg(target_os = "windows")]
extern "system" fn zorder_probe_proc(hwnd: *mut core::ffi::c_void, lparam: isize) -> i32 {
    unsafe {
        let probe = &mut *(lparam as *mut ZOrderProbe);
        let h = hwnd as usize;
        if h == probe.presence { probe.presence_index = probe.index; }
        if h == probe.foreground { probe.foreground_index = probe.index; }
        probe.index += 1;
        if probe.presence_index >= 0 && probe.foreground_index >= 0 { 0 } else { 1 }
    }
}

#[cfg(target_os = "windows")]
fn presence_is_above_in_z_order(hwnd: *mut core::ffi::c_void, other: *mut core::ffi::c_void) -> bool {
    unsafe {
        let mut probe = ZOrderProbe {
            presence: hwnd as usize,
            foreground: other as usize,
            index: 0,
            presence_index: -1,
            foreground_index: -1,
        };
        win32::EnumWindows(zorder_probe_proc, &mut probe as *mut ZOrderProbe as isize);
        probe.presence_index >= 0
            && probe.foreground_index >= 0
            && probe.presence_index < probe.foreground_index
    }
}

fn explicit_show_active() -> bool {
    with_state(|s| match s.explicit_show_until {
        Some(until) if std::time::Instant::now() < until => true,
        Some(_) => {
            s.explicit_show_until = None;
            s.explicit_show_started = None;
            false
        }
        None => false,
    })
}

fn cancel_explicit_show() {
    with_state(|s| {
        s.explicit_show_until = None;
        s.explicit_show_started = None;
    });
}

/// Explicit owner show command (perlihatkan/tampilkan CCTV, lokasi,
/// organ): raise Full Presence to the front and hold it there for a
/// bounded lease so WebView2 occlusion cannot throttle the panel
/// video. Hover never calls this, so hover still cannot cover the
/// owner's focused window. Not topmost: HWND_TOP only.
fn raise_presence_explicit(app: &tauri::AppHandle, secs: u64) {
    let secs = secs.clamp(15, 600);
    with_state(|s| {
        s.explicit_show_started = Some(std::time::Instant::now());
        s.explicit_show_until =
            Some(std::time::Instant::now() + std::time::Duration::from_secs(secs));
        s.renderer_ignore = false;
        s.watch_override = false;
    });
    sync_surface(app, SurfaceMode::Full, None, Some(true));
    if let Some(win) = presence_win(app) {
        if win_is_minimized(&win) {
            let _ = win.unminimize();
        }
        let _ = win.show();
        let _ = win.set_focusable(true);
        #[cfg(target_os = "windows")]
        unsafe {
            let hwnd = hwnd_of(&win);
            if !hwnd.is_null() {
                // Clear any stale topmost first, then plain HWND_TOP.
                win32::SetWindowPos(
                    hwnd,
                    win32::HWND_NOTOPMOST,
                    0, 0, 0, 0,
                    win32::SWP_NOMOVE | win32::SWP_NOSIZE | win32::SWP_NOACTIVATE
                        | win32::SWP_NOOWNERZORDER,
                );
                win32::SetWindowPos(
                    hwnd,
                    win32::HWND_TOP,
                    0, 0, 0, 0,
                    win32::SWP_NOMOVE | win32::SWP_NOSIZE | win32::SWP_SHOWWINDOW
                        | win32::SWP_NOOWNERZORDER,
                );
            }
        }
        let _ = win.set_focus();
    }
    emit_presence(app, "request-window-state-sync", serde_json::Value::Null);
}

/// Keeps the Full surface out of the owner's way: no WS_EX_TOPMOST and,
/// while another window owns the foreground, below that window in the
/// z-order. Never changes foreground/focus and never runs for Orb/Notch.
#[cfg(target_os = "windows")]
fn enforce_full_behind_foreground(app: &tauri::AppHandle, hwnd: *mut core::ffi::c_void) -> bool {
    if hwnd.is_null() || with_state(|s| s.mode != SurfaceMode::Full) {
        return false;
    }
    unsafe {
        let mut changed = false;
        let ex = win32::GetWindowLongPtrW(hwnd, win32::GWL_EXSTYLE);
        if (ex & win32::WS_EX_TOPMOST) != 0 {
            // Full Presence is never topmost: clear the OS bit right
            // away, then sync tao's cached WindowFlags so a later
            // standby transition can still re-enable topmost.
            win32::SetWindowPos(
                hwnd,
                win32::HWND_NOTOPMOST,
                0, 0, 0, 0,
                win32::SWP_NOMOVE | win32::SWP_NOSIZE | win32::SWP_NOACTIVATE | win32::SWP_NOOWNERZORDER,
            );
            if let Some(win) = presence_win(app) {
                let _ = win.set_always_on_top(false);
            }
            changed = true;
            let ex_now = win32::GetWindowLongPtrW(hwnd, win32::GWL_EXSTYLE);
            if (ex_now & win32::WS_EX_TOPMOST) != 0 {
                return changed;
            }
        }
        let fg = win32::GetForegroundWindow();
        if fg.is_null() {
            return changed;
        }
        if win32::GetAncestor(fg, win32::GA_ROOT) == hwnd {
            return changed;
        }
        let fg_ex = win32::GetWindowLongPtrW(fg, win32::GWL_EXSTYLE);
        if (fg_ex & win32::WS_EX_TOPMOST) != 0 {
            return changed;
        }
        if explicit_show_active() {
            // Explicit show lease: stay in front, never topmost.
            return changed;
        }
        let above = presence_is_above_in_z_order(hwnd, fg);
        if full_must_yield_to_foreground(SurfaceMode::Full, hwnd as usize, fg as usize, above) {
            win32::SetWindowPos(
                hwnd,
                fg,
                0, 0, 0, 0,
                win32::SWP_NOMOVE | win32::SWP_NOSIZE | win32::SWP_NOACTIVATE | win32::SWP_NOOWNERZORDER,
            );
            changed = true;
        }
        changed
    }
}

#[cfg(not(target_os = "windows"))]
fn enforce_full_behind_foreground(_app: &tauri::AppHandle, _hwnd: *mut core::ffi::c_void) -> bool {
    false
}

/// Self-heals the OS topmost bit for standby surfaces (Orb/Notch) when tao's
/// asynchronous flag update did not stick. Only acts while the window is
/// actually in a standby mode; never runs during Full.
#[cfg(target_os = "windows")]
fn enforce_standby_topmost(win: &tauri::WebviewWindow) -> bool {
    let hwnd = hwnd_of(win);
    if hwnd.is_null()
        || !with_state(|s| matches!(s.mode, SurfaceMode::StandbyOrb | SurfaceMode::Notch))
    {
        return false;
    }
    unsafe {
        let ex = win32::GetWindowLongPtrW(hwnd, win32::GWL_EXSTYLE);
        if (ex & win32::WS_EX_TOPMOST) != 0 {
            return false;
        }
        let _ = win.set_always_on_top(true);
        win32::SetWindowPos(
            hwnd,
            win32::HWND_TOPMOST,
            0, 0, 0, 0,
            win32::SWP_NOMOVE | win32::SWP_NOSIZE | win32::SWP_NOACTIVATE | win32::SWP_NOOWNERZORDER,
        );
        true
    }
}

/// Only Orb and Notch may be topmost. Full Presence never is, even if the
/// renderer still reports a stale standby flag during a transition.
fn surface_wants_topmost(mode: SurfaceMode, standby: bool, yielded: bool) -> bool {
    standby
        && !yielded
        && matches!(mode, SurfaceMode::StandbyOrb | SurfaceMode::Notch)
}

/// Electron applyWindowZOrder: always-on-top only in standby surfaces,
/// yielded while the CLI terminal must be seen. Electron used the
/// 'screen-saver' level; Windows topmost is the highest level Tauri
/// exposes and is what other topmost windows share.
fn apply_z_order(app: &tauri::AppHandle, standby: bool) {
    let (yielded, mode) = with_state(|s| {
        s.standby_surface = standby;
        (s.cli_focus_yielded, s.mode)
    });
    if let Some(win) = presence_win(app) {
        let want_topmost = surface_wants_topmost(mode, standby, yielded);
        let _ = win.set_always_on_top(want_topmost);
        #[cfg(target_os = "windows")]
        if want_topmost {
            enforce_standby_topmost(&win);
        } else {
            enforce_full_behind_foreground(app, hwnd_of(&win));
        }
        #[cfg(not(target_os = "windows"))]
        let _ = (app, win);
    }
}

/// Electron syncWindowSurfaceState. Every surface mode the renderer can
/// ask for is accepted whenever it asks (host-policy); there is no
/// transition guard in the shell.
fn sync_surface(
    app: &tauri::AppHandle,
    mode: SurfaceMode,
    notch_state: Option<String>,
    focus_held: Option<bool>,
) {
    let Some(win) = presence_win(app) else { return };
    let (focus_held, outro_hidden, changed, orb_call) = with_state(|s| {
        let changed = s.mode != mode || (mode == SurfaceMode::StandbyOrb &&
            notch_state.as_deref().is_some_and(|ns| (ns == "orb-call") != (s.notch_state == "orb-call")));
        if changed { s.hit_shapes = Arc::new(Vec::new()); }
        s.mode = mode;
        if let Some(ns) = notch_state {
            s.notch_state = ns;
        }
        if let Some(f) = focus_held {
            s.focus_held = f;
        }
        (s.focus_held, s.outro_hidden, changed, s.notch_state == "orb-call")
    });
    if changed {
        emit_presence(app, "damar-hit-regions-reset", serde_json::Value::Null);
    }
    let wa = work_area_logical(&win);
    let geom = if orb_call { surface_geometry(mode, wa, true) } else { compute_geometry(mode, wa) };
    {
        let scale = scale_of(&win);
        let b = geom.bounds;
        let hwnd = hwnd_of(&win) as usize;
        with_state(|s| {
            s.hit_scale = scale;
            s.hit_hwnd = hwnd;
            s.hit_rect = (
                (b.x * scale).round() as i32,
                (b.y * scale).round() as i32,
                (b.width * scale).round() as i32,
                (b.height * scale).round() as i32,
            );
        });
    }
    apply_z_order(app, geom.always_on_top);
    let want_focusable = geom.focusable || focus_held;
    let _ = win.set_focusable(want_focusable);
    let full = mode == SurfaceMode::Full;
    browser_host::set_surface_full(full);
    let _ = win.set_min_size(if full {
        Some(tauri::LogicalSize::new(geom.bounds.width.min(1060.0), geom.bounds.height.min(600.0)))
    } else { None });
    let _ = win.set_resizable(full);
    let _ = win.set_maximizable(full);
    if !win_is_minimized(&win) && !outro_hidden {
        if win.is_maximized().unwrap_or(false) && mode != SurfaceMode::Full {
            let _ = win.unmaximize();
        }
        let scale = scale_of(&win);
        let cur_pos = win.outer_position().unwrap_or_default();
        let cur_size = win.outer_size().unwrap_or_default();
        let cur = RectF {
            x: cur_pos.x as f64 / scale,
            y: cur_pos.y as f64 / scale,
            width: cur_size.width as f64 / scale,
            height: cur_size.height as f64 / scale,
        };
        let b = geom.bounds;
        if !win.is_maximized().unwrap_or(false) && ((cur.x - b.x).abs() > 0.5
            || (cur.y - b.y).abs() > 0.5
            || (cur.width - b.width).abs() > 0.5
            || (cur.height - b.height).abs() > 0.5)
        {
            #[cfg(target_os = "windows")]
            {
                let hwnd = hwnd_of(&win);
                // Expanding standby -> Full: cloak before the native
                // resize so the stale orb surface never paints at the
                // top-left of the full window. The renderer uncloaks
                // via its morph-origin signal once the tiny workspace
                // is materialised at the orb; the timer is a fallback
                // so the window can never stay cloaked.
                let expanding_to_full = full && cur.width < b.width - 400.0;
                if expanding_to_full {
                    set_window_cloak(hwnd, true);
                    let hwnd_usize = hwnd as usize;
                    std::thread::spawn(move || {
                        std::thread::sleep(std::time::Duration::from_millis(900));
                        set_window_cloak(hwnd_usize as *mut core::ffi::c_void, false);
                    });
                }
                let moved = if hwnd.is_null() {
                    0
                } else {
                    unsafe {
                        win32::SetWindowPos(
                            hwnd,
                            core::ptr::null_mut(),
                            (b.x * scale).round() as i32,
                            (b.y * scale).round() as i32,
                            (b.width * scale).round() as i32,
                            (b.height * scale).round() as i32,
                            win32::SWP_NOZORDER
                                | win32::SWP_NOACTIVATE
                                | win32::SWP_NOOWNERZORDER,
                        )
                    }
                };
                if moved == 0 {
                    let _ = win.set_size(tauri::Size::Logical(tauri::LogicalSize {
                        width: b.width,
                        height: b.height,
                    }));
                    let _ = win.set_position(tauri::Position::Logical(tauri::LogicalPosition {
                        x: b.x,
                        y: b.y,
                    }));
                }
            }
            #[cfg(not(target_os = "windows"))]
            {
                let _ = win.set_size(tauri::Size::Logical(tauri::LogicalSize {
                    width: b.width,
                    height: b.height,
                }));
                let _ = win.set_position(tauri::Position::Logical(tauri::LogicalPosition {
                    x: b.x,
                    y: b.y,
                }));
            }
        }
        if !win_is_visible(&win) {
            let _ = win.show();
        }
    }
    if !geom.standby {
        with_state(|s| {
            s.renderer_ignore = false;
            s.watch_override = false;
        });
    }
    arm_drop(app, geom.standby);
}

/// Electron bringWindowToFront, plus one Rust adaptation: after the
/// outro force-close the process (and Core) stays alive hidden, so
/// bringing Damar back reloads the page to a fresh renderer instead of
/// resurrecting the shut-down one. Electron relaunched the process.
fn bring_window_to_front(app: &tauri::AppHandle) {
    let Some(win) = presence_win(app) else { return };
    let (mode, notch_state, focus_held, standby, outro_hidden) = with_state(|s| {
        s.renderer_ignore = false;
        s.watch_override = false;
        (
            s.mode,
            s.notch_state.clone(),
            s.focus_held,
            s.standby_surface,
            s.outro_hidden,
        )
    });
    if outro_hidden {
        with_state(|s| {
            s.outro_hidden = false;
            s.closing_confirmed = false;
        });
        let _ = win.eval("location.reload()");
        sync_surface(app, SurfaceMode::Full, None, Some(false));
        let _ = win.show();
        let _ = win.set_focusable(true);
        let _ = win.set_focus();
        emit_presence(app, "request-window-state-sync", serde_json::Value::Null);
        return;
    }
    if win_is_minimized(&win) {
        let _ = win.unminimize();
    }
    // Tray click, tray "Buka Dashboard", single-instance relaunch and
    // Alt+D-from-hidden are explicit open commands: they must land on
    // full Idle Presence, not resurrect whatever Orb/Notch surface was
    // last shown. The renderer owns the layout transition (it expands,
    // then syncs the full geometry), so ask it first; the fallback
    // below guarantees the shell window itself reaches Full even if
    // the renderer is desynced or its transition never lands.
    let _ = (mode, notch_state, focus_held, standby);
    emit_presence(
        app,
        "set-surface-mode",
        serde_json::json!({ "mode": "presence" }),
    );
    let _ = win.show();
    let _ = win.set_focusable(true);
    let _ = win.set_focus();
    let app2 = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(1400));
        let (mode, outro_hidden, quitting) =
            with_state(|s| (s.mode, s.outro_hidden, s.quitting));
        if mode != SurfaceMode::Full && !outro_hidden && !quitting {
            sync_surface(&app2, SurfaceMode::Full, None, Some(true));
            if let Some(win) = presence_win(&app2) {
                let _ = win.show();
                let _ = win.set_focusable(true);
                let _ = win.set_focus();
            }
            emit_presence(
                &app2,
                "set-surface-mode",
                serde_json::json!({ "mode": "presence" }),
            );
        }
    });
}

fn open_control(_app: &tauri::AppHandle) {
    // Electron opened the owner launch URL (credential in fragment);
    // Rust Core has no launch-fragment route yet, so this is the same
    // /control/ URL Core's own /api/surface/open uses.
    let port = with_state(|s| s.port);
    let url = format!("http://127.0.0.1:{port}/control/");
    open_external(&url);
}

fn open_external(url: &str) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let _ = std::process::Command::new("cmd.exe")
            .raw_arg(format!("/d /s /c start \"\" \"{url}\""))
            .creation_flags(win32::CREATE_NO_WINDOW)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn();
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = std::process::Command::new("xdg-open").arg(url).spawn();
    }
}

/// Native taskbar controls. Close retains the resident Core after the outro.
fn window_control(app: &tauri::AppHandle, action: &str) {
    // Electron setIgnoreMouseEvents(false) before every window-control
    // action: the click lands on a real control, and the surface must
    // never stay click-through while the transition runs.
    if matches!(action, "minimize" | "maximize" | "close") {
        with_state(|s| {
            s.renderer_ignore = false;
            s.watch_override = false;
        });
        if let Some(win) = presence_win(app) {
            if win.set_ignore_cursor_events(false).is_ok() {
                with_state(|s| s.click_through = false);
            }
        }
    }
    match action {
        // Electron window-control verbatim: minimize folds Presence
        // into the standby orb (owner behaviour 2026-11-30), it is
        // NOT an OS minimize; maximize returns to the full surface.
        "minimize" => {
            emit_presence(app, "enter-standby", serde_json::Value::Null);
        }
        "maximize" => {
            emit_presence(
                app,
                "set-surface-mode",
                serde_json::json!({ "mode": "presence" }),
            );
            sync_surface(app, SurfaceMode::Full, None, Some(false));
        }
        "close" => {
            emit_presence(app, "play-outro-before-close", serde_json::Value::Null);
        }
        "force-close" => {
            let owns_core = with_state(|s| {
                s.closing_confirmed = true;
                s.owns_core
            });
            hide_drop(app);
            if owns_core {
                // Core lives in this process; quitting would kill it.
                // Electron quit Presence while Core kept running under
                // its supervisor, so the shell hides and stays resident
                // (tray / Alt+D / single-instance raise bring it back).
                with_state(|s| {
                    s.outro_hidden = true;
                    s.renderer_ignore = false;
                    s.watch_override = false;
                });
                if let Some(win) = presence_win(app) {
                    let _ = win.hide();
                }
            } else {
                with_state(|s| s.quitting = true);
                app.exit(0);
            }
        }
        _ => {}
    }
}

// ------------------------------------------------------------ drop window
// Electron's dedicated 280x130 drop target: shown only during an
// external drag that started outside the top zone (or while a drag is
// hovering it), never a visible box over a hidden Notch.

fn in_drop_zone(app: &tauri::AppHandle, cursor: (i32, i32)) -> bool {
    let win = presence_win(app);
    let (x, y, w, _h) = work_area_physical(win.as_ref());
    let scale = win.as_ref().map(scale_of).unwrap_or(1.0);
    let cx = x as f64 + w as f64 / 2.0;
    let half = 140.0 * scale;
    cursor.0 as f64 >= cx - half
        && cursor.0 as f64 <= cx + half
        && cursor.1 >= y
        && cursor.1 as f64 <= y as f64 + 130.0 * scale
}

fn hide_drop(app: &tauri::AppHandle) {
    with_state(|s| s.drop_hovering = false);
    if let Some(win) = drop_win(app) {
        if win_is_visible(&win) {
            let _ = win.hide();
        }
    }
}

fn sync_drop_visibility(app: &tauri::AppHandle, inside_override: Option<bool>) {
    let (armed, quitting, closing, hovering, mouse_down, drag_outside) = with_state(|s| {
        (
            s.drop_armed,
            s.quitting,
            s.closing_confirmed,
            s.drop_hovering,
            s.mouse_down,
            s.drag_started_outside_top_zone,
        )
    });
    let presence_ok = presence_win(app)
        .map(|w| !win_is_minimized(&w))
        .unwrap_or(false);
    if !armed || quitting || closing || !presence_ok {
        hide_drop(app);
        return;
    }
    let inside = inside_override.unwrap_or_else(|| in_drop_zone(app, cursor_physical()));
    let active_external_drag = hovering || (mouse_down && drag_outside && inside);
    if !active_external_drag {
        hide_drop(app);
        return;
    }
    let Some(win) = drop_win(app) else { return };
    if let Some(presence) = presence_win(app) {
        let wa = work_area_logical(&presence);
        let want_x = (wa.x + wa.width / 2.0 - 140.0).round();
        let want_y = wa.y;
        let scale = scale_of(&win);
        let cur = win_outer_rect(&win);
        if (cur.0 as f64 / scale - want_x).abs() > 0.5
            || (cur.1 as f64 / scale - want_y).abs() > 0.5
        {
            let _ = win.set_position(tauri::Position::Logical(tauri::LogicalPosition {
                x: want_x,
                y: want_y,
            }));
        }
    }
    if !win_is_visible(&win) {
        // Electron showInactive; the window is built non-focusable so
        // showing it cannot steal focus from the drag source.
        let _ = win.show();
    }
}

fn arm_drop(app: &tauri::AppHandle, armed: bool) {
    with_state(|s| s.drop_armed = armed);
    if !armed {
        hide_drop(app);
        return;
    }
    sync_drop_visibility(app, None);
}

// ------------------------------------------------------------- file drop
// Electron main.cjs dropRefusal + processDropEntries + core-presence
// dropFiles storage: validate each path on its own, store under
// ~/Damar Drop, record a manifest row. The renderer never sends bytes
// and never names a destination.

const DROP_MAX_BYTES: u64 = 25 * 1024 * 1024;

fn drop_refusal(path: &Path, data_root: &Path) -> Option<&'static str> {
    if !path.is_absolute() {
        return Some("PATH_TIDAK_ABSOLUT");
    }
    let meta = match std::fs::symlink_metadata(path) {
        Ok(m) => m,
        Err(_) => return Some("BERKAS_TIDAK_ADA"),
    };
    if meta.file_type().is_symlink() {
        return Some("TAUTAN_SIMBOLIK");
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::fs::MetadataExt;
        // FILE_ATTRIBUTE_REPARSE_POINT: junctions and other reparse
        // points are refused like symlinks.
        if meta.file_attributes() & 0x400 != 0 {
            return Some("TAUTAN_SIMBOLIK");
        }
    }
    if !meta.is_file() {
        return Some("BUKAN_BERKAS_REGULER");
    }
    if meta.len() == 0 || meta.len() > DROP_MAX_BYTES {
        return Some("UKURAN_DI_LUAR_BATAS");
    }
    let real = match std::fs::canonicalize(path) {
        Ok(p) => p,
        Err(_) => return Some("BERKAS_TIDAK_ADA"),
    };
    if let Ok(root) = std::fs::canonicalize(data_root) {
        #[cfg(windows)]
        let inside = Path::new(&strip_verbatim(&real).to_lowercase())
            .starts_with(strip_verbatim(&root).to_lowercase());
        #[cfg(not(windows))]
        let inside = real.starts_with(&root);
        if inside {
            return Some("LOKASI_DATA_DAMAR");
        }
    }
    None
}

#[cfg(windows)]
fn strip_verbatim(p: &Path) -> String {
    let s = p.to_string_lossy().to_string();
    s.strip_prefix(r"\\?\").map(|v| v.to_string()).unwrap_or(s)
}

fn sanitize_drop_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| if (c as u32) < 0x20 || c as u32 == 0x7f { ' ' } else { c })
        .take(120)
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        "berkas".to_string()
    } else {
        trimmed.to_string()
    }
}

fn process_drop_entries(paths: &[PathBuf]) -> serde_json::Value {
    let data_root = data_dir();
    let home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(|_| data_root.clone());
    let drop_dir = home.join("Damar Drop");
    let _ = std::fs::create_dir_all(&drop_dir);
    let manifest = data_root.join("dropped-files.jsonl");
    let rejected = data_root.join("dropped-files-rejected.jsonl");
    let mut saved = Vec::new();
    for path in paths.iter().take(5) {
        if let Some(reason) = drop_refusal(path, &data_root) {
            let row = serde_json::json!({
                "at": iso8601_utc(now_ms()),
                "path": path.to_string_lossy().chars().take(520).collect::<String>(),
                "reason": reason,
            });
            append_line(&rejected, &row.to_string());
            continue;
        }
        let base = sanitize_drop_name(
            &path
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| "berkas".into()),
        );
        let mut target = drop_dir.join(&base);
        if target.exists() {
            let (stem, ext) = match base.rsplit_once('.') {
                Some((s, e)) if !s.is_empty() => (s.to_string(), format!(".{e}")),
                _ => (base.clone(), String::new()),
            };
            let stamp = iso8601_utc(now_ms())
                .chars()
                .take(19)
                .map(|c| if c == ':' || c == '.' { '-' } else { c })
                .collect::<String>();
            target = drop_dir.join(format!("{stem} {stamp}{ext}"));
        }
        let copied = (|| -> std::io::Result<u64> {
            let mut src = std::fs::File::open(path)?;
            let mut dst = std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&target)?;
            std::io::copy(&mut src, &mut dst)
        })();
        match copied {
            Ok(size) if size > 0 && size <= DROP_MAX_BYTES => {
                let row = serde_json::json!({
                    "name": base,
                    "stored": target.to_string_lossy(),
                    "size": size,
                    "at": iso8601_utc(now_ms()),
                    "consumed": false,
                });
                append_line(&manifest, &row.to_string());
                saved.push(serde_json::json!({
                    "name": base,
                    "stored": target.to_string_lossy(),
                    "size": size,
                }));
            }
            _ => {
                let _ = std::fs::remove_file(&target);
                let row = serde_json::json!({
                    "at": iso8601_utc(now_ms()),
                    "path": path.to_string_lossy().chars().take(520).collect::<String>(),
                    "reason": "DROP_FAILED",
                });
                append_line(&rejected, &row.to_string());
            }
        }
    }
    if saved.is_empty() {
        serde_json::json!({ "ok": false, "error": "NO_VALID_FILES", "saved": [] })
    } else {
        serde_json::json!({ "ok": true, "saved": saved })
    }
}

// ----------------------------------------------------------------- media
// Electron core-host/media-session.cjs: one fixed PowerShell SMTC
// script, the action mapped through a frozen allowlist, nothing
// caller-supplied interpolated into the script.

fn media_method(action: &str) -> Option<&'static str> {
    match action {
        "play" => Some("TryPlayAsync"),
        "pause" => Some("TryPauseAsync"),
        "next" => Some("TrySkipNextAsync"),
        "previous" => Some("TrySkipPreviousAsync"),
        _ => None,
    }
}

fn media_control_blocking(action: &str) -> serde_json::Value {
    let Some(method) = media_method(action) else {
        return serde_json::json!({ "ok": false, "error": "MEDIA_ACTION_INVALID" });
    };
    let script = format!(
        "$ErrorActionPreference = 'Stop'\n\
         try {{\n\
           Add-Type -AssemblyName System.Runtime.WindowsRuntime\n\
           $null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media, ContentType = WindowsRuntime]\n\
           $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {{ $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation*' }})[0]\n\
           function AwaitOp($asyncOp, $resultType) {{ $task = $asTaskGeneric.MakeGenericMethod($resultType).Invoke($null, @($asyncOp)); $task.Wait(-1) | Out-Null; return $task.Result }}\n\
           $manager = AwaitOp ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])\n\
           $session = $manager.GetCurrentSession()\n\
           if ($null -eq $session) {{ @{{ available = $false; reason = 'NO_SESSION' }} | ConvertTo-Json -Compress; exit 0 }}\n\
           $ok = AwaitOp ($session.{method}()) ([bool])\n\
           @{{ available = $true; controlled = $ok }} | ConvertTo-Json -Compress\n\
         }} catch {{ @{{ available = $false; reason = 'SMTC_ERROR' }} | ConvertTo-Json -Compress }}"
    );
    let mut cmd = std::process::Command::new("powershell.exe");
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        &script,
    ])
    .stdin(std::process::Stdio::null())
    .stdout(std::process::Stdio::piped())
    .stderr(std::process::Stdio::null());
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(win32::CREATE_NO_WINDOW);
    }
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(_) => return serde_json::json!({ "ok": false, "error": "SMTC_UNREACHABLE" }),
    };
    let deadline = std::time::Instant::now() + std::time::Duration::from_millis(9000);
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if std::time::Instant::now() > deadline {
                    let _ = child.kill();
                    return serde_json::json!({ "ok": false, "error": "SMTC_TIMEOUT" });
                }
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
            Err(_) => return serde_json::json!({ "ok": false, "error": "SMTC_UNREACHABLE" }),
        }
    }
    use std::io::Read;
    let mut out = String::new();
    if let Some(mut stdout) = child.stdout.take() {
        let _ = stdout.read_to_string(&mut out);
    }
    let line = out.lines().map(|l| l.trim()).filter(|l| !l.is_empty()).last();
    let parsed: Option<serde_json::Value> = line.and_then(|l| serde_json::from_str(l).ok());
    match parsed {
        Some(v) => serde_json::json!({
            "ok": v["controlled"].as_bool().unwrap_or(false),
            "available": v["available"].as_bool().unwrap_or(false),
        }),
        None => serde_json::json!({ "ok": false, "error": "MEDIA_BAD_OUTPUT" }),
    }
}

// ------------------------------------------------------------ pick folder
// Electron dialog.showOpenDialog openDirectory + createDirectory.

fn pick_folder_blocking(app: &tauri::AppHandle, title: &str) -> serde_json::Value {
    #[cfg(target_os = "windows")]
    {
        let owner = presence_win(app).map(|w| hwnd_of(&w)).unwrap_or(std::ptr::null_mut());
        let title_w = win32::wide(title);
        let mut display = vec![0u16; 260];
        unsafe {
            let hr = win32::CoInitializeEx(std::ptr::null_mut(), win32::COINIT_APARTMENTTHREADED);
            let mut bi = win32::BrowseInfoW {
                hwnd_owner: owner,
                pidl_root: std::ptr::null(),
                psz_display_name: display.as_mut_ptr(),
                lpsz_title: title_w.as_ptr(),
                ul_flags: win32::BIF_RETURNONLYFSDIRS
                    | win32::BIF_NEWDIALOGSTYLE
                    | win32::BIF_EDITBOX,
                lpfn: None,
                l_param: 0,
                i_image: 0,
            };
            let pidl = win32::SHBrowseForFolderW(&mut bi);
            let result = if pidl.is_null() {
                serde_json::json!({ "ok": true, "canceled": true, "path": null })
            } else {
                let mut buf = vec![0u16; 4096];
                let ok = win32::SHGetPathFromIDListW(pidl, buf.as_mut_ptr());
                win32::CoTaskMemFree(pidl);
                if ok == 0 {
                    serde_json::json!({ "ok": false, "canceled": true, "error": "FOLDER_PICKER_FAILED" })
                } else {
                    let len = buf.iter().position(|c| *c == 0).unwrap_or(buf.len());
                    let path = String::from_utf16_lossy(&buf[..len]);
                    serde_json::json!({ "ok": true, "canceled": false, "path": path })
                }
            };
            if hr >= 0 {
                win32::CoUninitialize();
            }
            result
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, title);
        serde_json::json!({ "ok": false, "canceled": true, "error": "FOLDER_PICKER_FAILED" })
    }
}

// --------------------------------------------------------------- launch cli
// Owner brief 24 Desember 2026: DAMAR CLI runs headless in the background
// (no terminal window on the owner desktop) unless the owner explicitly asks
// for a visible terminal. The Presence CLI button and agent/UI-action launches
// stay headless; only an explicit visible=true IPC request opens a terminal.
// A visible terminal keeps the Electron launch-damar-cli behaviour (titled
// DAMAR CLI, Presence always-on-top yielded so the terminal can be seen).

static HEADLESS_CLI_RUNNING: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

/// Arguments for cmd.exe: visible uses `start "DAMAR CLI"`, headless runs
/// damar.cmd directly inside the hidden console of cmd.exe.
fn cli_cmd_args(path: &str, visible: bool) -> String {
    if visible {
        format!("/d /s /c start \"DAMAR CLI\" \"{path}\"")
    } else {
        format!("/d /s /c \"\"{path}\"\"")
    }
}

fn launch_cli(app: &tauri::AppHandle, visible: bool) -> Result<bool, String> {
    let root = repo_root().ok_or("DAMAR CLI launcher unavailable.")?;
    let damar_cmd = root.join("apps/desktop/damar.cmd");
    let path = damar_cmd.to_string_lossy().to_string();
    if !damar_cmd.is_file() || path.contains('"') || path.contains('\r') || path.contains('\n') {
        return Err("DAMAR CLI launcher unavailable.".into());
    }
    use std::sync::atomic::Ordering;
    if !visible && HEADLESS_CLI_RUNNING.swap(true, Ordering::SeqCst) {
        // One headless CLI at a time; repeated launches do not pile up hidden consoles.
        return Ok(true);
    }
    if visible {
        with_state(|s| s.cli_focus_yielded = true);
        if let Some(win) = presence_win(app) {
            let _ = win.set_always_on_top(false);
        }
    }
    #[cfg(target_os = "windows")]
    let spawned = {
        use std::os::windows::process::CommandExt;
        let mut cmd = std::process::Command::new("cmd.exe");
        if visible {
            cmd.creation_flags(win32::DETACHED_PROCESS | win32::CREATE_NEW_PROCESS_GROUP)
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null());
        } else {
            // CREATE_NO_WINDOW: own hidden console, nothing appears on the desktop.
            cmd.creation_flags(win32::CREATE_NO_WINDOW | win32::CREATE_NEW_PROCESS_GROUP);
        }
        cmd.raw_arg(cli_cmd_args(&path, visible)).spawn()
    };
    #[cfg(not(target_os = "windows"))]
    let spawned = std::process::Command::new(&damar_cmd).spawn();
    match spawned {
        Ok(mut child) => {
            std::thread::spawn(move || {
                let _ = child.wait();
                if !visible {
                    HEADLESS_CLI_RUNNING.store(false, Ordering::SeqCst);
                }
            });
            Ok(true)
        }
        Err(e) => {
            if visible {
                let standby = with_state(|s| {
                    s.cli_focus_yielded = false;
                    s.standby_surface
                });
                apply_z_order(app, standby);
            } else {
                HEADLESS_CLI_RUNNING.store(false, Ordering::SeqCst);
            }
            Err(e.to_string())
        }
    }
}

// --------------------------------------------------------- decide permission
// Electron permission-decision: accepted only for the request Core
// currently reports as pending, Allow only where the notch shows the
// whole request. Rust Core does not expose a pending permission or a
// decision route in Core (damar_core::decide_permission, first decision
// wins); the shell enforces the same validation before calling it.

fn decide_permission(permission_id: &str, decision: &str) -> serde_json::Value {
    let message = damar_core::presence_message();
    let pending = message.view.permission.clone();
    let Some(pending) = pending else {
        return serde_json::json!({ "ok": false, "error": "PERMISSION_NOT_PENDING" });
    };
    if pending["permissionId"].as_str() != Some(permission_id) {
        return serde_json::json!({ "ok": false, "error": "PERMISSION_NOT_PENDING" });
    }
    let allowable = pending["allowable"].as_bool().unwrap_or(false);
    if !matches!(decision, "once" | "session" | "deny") || (decision != "deny" && !allowable) {
        return serde_json::json!({ "ok": false, "error": "DECISION_NOT_ALLOWED_FROM_NOTCH" });
    }
    damar_core::decide_permission(permission_id, decision)
}

// --------------------------------------------------------- mode transition log
// Each voice decision belongs to a distinct utterance. Keep the 60 s
// deduplication for UI events without storing per-utterance keys.
fn should_log_transition(
    seen: &mut HashMap<String, (u128, u64)>,
    action: &str,
    to: &str,
    now: u128,
) -> bool {
    if matches!(action, "speaker-check" | "wake-candidate" | "wake-slap") {
        return true;
    }
    let key = format!("mode-transition:{action}:{to}");
    if let Some((start, count)) = seen.get_mut(&key) {
        if now.saturating_sub(*start) < 60_000 {
            *count += 1;
            return false;
        }
    }
    seen.insert(key, (now, 1));
    true
}

fn log_mode_transition(entry: &serde_json::Value) {
    let ok = entry["ok"].as_bool().unwrap_or(false);
    let action = entry["action"].as_str().unwrap_or("unknown").chars().take(48).collect::<String>();
    let reason = entry["reason"]
        .as_str()
        .filter(|r| !r.is_empty())
        .map(|r| r.chars().take(96).collect::<String>())
        .or_else(|| if ok { None } else { Some("UNKNOWN".into()) });
    let record = serde_json::json!({
        "route": "mode-transition",
        "method": "FSM",
        "status": if ok { 200 } else { 409 },
        "code": if ok { "MODE_TRANSITION_OK" } else { "MODE_TRANSITION_FAILED" },
        "action": action,
        "from": entry["from"].as_str().map(|v| v.chars().take(32).collect::<String>()),
        "to": entry["to"].as_str().map(|v| v.chars().take(32).collect::<String>()),
        "reason": reason,
        "source": entry["source"].as_str().map(|v| v.chars().take(64).collect::<String>()),
        "detail": entry["detail"].as_str().map(|v| v.chars().take(240).collect::<String>()),
        "voiceActive": entry["voiceActive"].as_bool(),
        "notchEnabled": entry["notchEnabled"].as_bool(),
        "orbPhaseDone": entry["orbPhaseDone"].as_bool(),
    });
    let now = now_ms();
    let should_append = with_state(|s| {
        should_log_transition(&mut s.bridge_log_seen, &action, entry["to"].as_str().unwrap_or(""), now)
    });
    if should_append {
        let row = serde_json::json!({
            "route": "mode-transition",
            "method": "FSM",
            "code": record["code"],
            "status": record["status"],
            "action": record["action"],
            "from": record["from"],
            "to": record["to"],
            "reason": record["reason"],
            "source": record["source"],
            "detail": record["detail"],
            "start": now as u64,
            "count": 1,
            "t": iso8601_utc(now),
        });
        append_line(&data_dir().join("presence-bridge.log"), &row.to_string());
    }
    if !ok {
        let mut line_obj = record.clone();
        line_obj["at"] = serde_json::json!(iso8601_utc(now));
        append_line(
            &data_dir().join("logs/core.log"),
            &format!("MODE_TRANSITION_FAILED {line_obj}"),
        );
    }
}

// ---------------------------------------------------------------- commands

/// Only the primary Presence webview may drive the shell surface and
/// pointer hit-test. Child browser webviews (and any page loaded in
/// them) must never register hit shapes or toggle click-through.
fn presence_caller(webview: &tauri::Webview<tauri::Wry>) -> bool {
    presence_caller_label(webview.label())
}

fn presence_caller_label(label: &str) -> bool {
    label == "presence"
}

#[tauri::command]
fn status() -> damar_core::Status {
    damar_core::status()
}

#[tauri::command]
async fn presence_message() -> Result<damar_core::PresenceMessage, String> {
    // Profile, provider and session reads may block on disk during polling.
    tauri::async_runtime::spawn_blocking(damar_core::presence_message)
        .await
        .map_err(|e| e.to_string())
}

/// Compatibility command (Core shim / older callers): every surface
/// mode is accepted and applied immediately, like Electron. Core's own
/// notch_state guard may still refuse the bookkeeping transition; the
/// window geometry never waits on it.
#[tauri::command]
fn notch_window(app: tauri::AppHandle, mode: String, webview: tauri::Webview<tauri::Wry>) -> Result<String, String> {
    if !presence_caller(&webview) { return Err("FORBIDDEN_WEBVIEW".into()); }
    if mode == "hidden" {
        let _ = damar_core::set_notch_state("hidden");
        hide_drop(&app);
        if let Some(win) = presence_win(&app) {
            let _ = win.hide();
        }
        return Ok("hidden".into());
    }
    let surface = SurfaceMode::parse(&mode).ok_or("BAD_NOTCH_STATE")?;
    let _ = damar_core::set_notch_state(surface.core_state());
    sync_surface(&app, surface, None, None);
    Ok(surface.as_str().to_string())
}

#[tauri::command]
fn shell_sync_window_state(
    app: tauri::AppHandle,
    mode: String,
    notch_state: Option<String>,
    focus_held: Option<bool>,
    webview: tauri::Webview<tauri::Wry>,
) {
    if !presence_caller(&webview) { return; }
    if let Some(surface) = SurfaceMode::parse(&mode) {
        sync_surface(&app, surface, notch_state, focus_held);
    }
}

#[tauri::command]
fn shell_raise_presence(app: tauri::AppHandle, secs: Option<u64>, webview: tauri::Webview<tauri::Wry>) {
    if !presence_caller(&webview) { return; }
    raise_presence_explicit(&app, secs.unwrap_or(180));
}

#[tauri::command]
fn shell_set_ignore_mouse(app: tauri::AppHandle, ignore: bool, webview: tauri::Webview<tauri::Wry>) {
    if !presence_caller(&webview) { return; }
    // The drag watcher also needs the renderer intent during a morph.
    if presence_win(&app)
        .map(|w| win_is_minimized(&w))
        .unwrap_or(false)
    {
        return;
    }
    with_state(|s| {
        // Full Presence is driven by registered hit shapes. A renderer
        // ignore flag left over from a standby transition must not turn
        // the entire Presence surface click-through.
        s.renderer_ignore = if s.mode == SurfaceMode::Full { false } else { ignore };
        if !ignore {
            s.watch_override = false;
        }
    });
}

#[tauri::command]
async fn shell_set_hit_regions(shapes: serde_json::Value, webview: tauri::Webview<tauri::Wry>) {
    if !presence_caller(&webview) { return; }
    // Renderer-registered real-element shapes in client logical
    // coordinates: polygons from getBoxQuads (tilted cards keep their
    // true slanted edges, so the transparent wedge between cards is
    // not captured by a bounding rectangle) and ellipses for the orb.
    let mut clean: Vec<HitShape> = Vec::new();
    if let Some(items) = shapes.as_array() {
        for item in items.iter().take(64) {
            match item.get("kind").and_then(|v| v.as_str()) {
                Some("polygon") => {
                    if let Some(points) = item.get("points").and_then(|v| v.as_array()) {
                        let pts: Vec<(f64, f64)> = points
                            .iter()
                            .take(32)
                            .filter_map(|pt| {
                                let a = pt.as_array()?;
                                let x = a.first()?.as_f64()?;
                                let y = a.get(1)?.as_f64()?;
                                (x.is_finite() && y.is_finite()).then_some((x, y))
                            })
                            .collect();
                        if pts.len() >= 3 {
                            clean.push(HitShape::Polygon(pts));
                        }
                    }
                }
                Some("ellipse") => {
                    if let Some(r) = item.get("rect").and_then(|v| v.as_array()) {
                        let vals: Vec<f64> = r.iter().filter_map(|v| v.as_f64()).collect();
                        if vals.len() == 4 && vals.iter().all(|v| v.is_finite()) && vals[2] > vals[0] && vals[3] > vals[1] {
                            clean.push(HitShape::Ellipse {
                                cx: (vals[0] + vals[2]) / 2.0,
                                cy: (vals[1] + vals[3]) / 2.0,
                                rx: (vals[2] - vals[0]) / 2.0,
                                ry: (vals[3] - vals[1]) / 2.0,
                            });
                        }
                    }
                }
                _ => {}
            }
        }
    }
    with_state(|s| s.hit_shapes = Arc::new(clean));
}

#[tauri::command]
fn shell_set_focusable(app: tauri::AppHandle, focusable: bool, webview: tauri::Webview<tauri::Wry>) {
    if !presence_caller(&webview) { return; }
    // Electron set-focusable: the notch prompt borrows focusability
    // while open; standby otherwise stays non-focusable.
    with_state(|s| s.focus_held = focusable);
    if let Some(win) = presence_win(&app) {
        let _ = win.set_focusable(focusable);
        if focusable {
            let _ = win.set_focus();
        }
    }
}

#[tauri::command]
fn shell_set_standby_mode(app: tauri::AppHandle, standby: bool, webview: tauri::Webview<tauri::Wry>) {
    if !presence_caller(&webview) { return; }
    // Electron set-standby-mode, verbatim.
    apply_z_order(&app, standby);
    if !standby {
        let mode = with_state(|s| {
            if s.mode == SurfaceMode::CollapsedOrb {
                SurfaceMode::CollapsedOrb
            } else {
                SurfaceMode::Full
            }
        });
        sync_surface(&app, mode, None, Some(false));
    } else {
        if let Some(win) = presence_win(&app) {
            let _ = win.set_focusable(false);
        }
        arm_drop(&app, true);
    }
}

#[tauri::command]
fn shell_window_control(app: tauri::AppHandle, action: String, webview: tauri::Webview<tauri::Wry>) {
    if !presence_caller(&webview) { return; }
    window_control(&app, &action);
}

#[tauri::command]
fn shell_log_mode_transition(app: tauri::AppHandle, entry: serde_json::Value, webview: tauri::Webview<tauri::Wry>) {
    if !presence_caller(&webview) { return; }
    // Renderer has measured the morph origin and is about to reveal
    // the tiny workspace at the orb: first visible frame of the wake
    // must be that, not the stale orb surface at the window origin.
    if entry["action"].as_str() == Some("morph-origin") {
        if let Some(win) = presence_win(&app) {
            set_window_cloak(hwnd_of(&win), false);
        }
    }
    log_mode_transition(&entry);
}

#[tauri::command]
fn shell_set_drop_arm(app: tauri::AppHandle, armed: bool, webview: tauri::Webview<tauri::Wry>) {
    if !presence_caller(&webview) { return; }
    arm_drop(&app, armed);
}

#[tauri::command]
fn shell_launch_cli(
    app: tauri::AppHandle,
    visible: Option<bool>,
    webview: tauri::Webview<tauri::Wry>,
) -> Result<bool, String> {
    if !presence_caller(&webview) {
        return Err("DAMAR CLI launcher unavailable.".into());
    }
    launch_cli(&app, visible.unwrap_or(false))
}

#[tauri::command]
async fn shell_pick_folder(app: tauri::AppHandle, title: Option<String>) -> serde_json::Value {
    let title = title
        .filter(|t| !t.trim().is_empty())
        .map(|t| t.trim().chars().take(120).collect::<String>())
        .unwrap_or_else(|| "Pilih Folder Tujuan Project".into());
    tauri::async_runtime::spawn_blocking(move || pick_folder_blocking(&app, &title))
        .await
        .unwrap_or_else(|_| {
            serde_json::json!({ "ok": false, "canceled": true, "error": "FOLDER_PICKER_FAILED" })
        })
}

#[tauri::command]
async fn shell_media_control(action: String) -> serde_json::Value {
    tauri::async_runtime::spawn_blocking(move || media_control_blocking(&action))
        .await
        .unwrap_or_else(|_| serde_json::json!({ "ok": false, "error": "SMTC_UNREACHABLE" }))
}

#[tauri::command]
fn shell_decide_permission(permission_id: String, decision: String) -> serde_json::Value {
    decide_permission(&permission_id, &decision)
}

#[tauri::command]
fn shell_drop_files(paths: Vec<String>) -> serde_json::Value {
    let paths: Vec<PathBuf> = paths.into_iter().map(PathBuf::from).collect();
    process_drop_entries(&paths)
}

/// Computer-use executor in the shell process, which runs in the owner's
/// interactive session: real SendInput mouse/keyboard, validated and
/// journaled by Core. Session 0 execution is refused inside Core.
#[tauri::command]
fn computer_use_execute(actions: serde_json::Value, dry_run: bool) -> Result<serde_json::Value, String> {
    damar_core::computer_use_execute(&actions, dry_run)
}

#[tauri::command]
fn computer_use_status() -> serde_json::Value {
    damar_core::computer_use_status()
}

/// Named-element grounding through UI Automation in the shell session.
#[tauri::command]
fn computer_use_ground(name: String, automation_id: String, control_type: String)
    -> Result<serde_json::Value, String> {
    damar_core::uia_ground(&name, &automation_id, &control_type)
}

// ------------------------------------------------------------------ bridge
// window.damarDesktop, same surface as preload.cjs. Shell-backed
// functions go through Tauri commands (queued in call order, like
// Electron's ordered ipc send); Core-backed functions keep the exact
// same-origin fetch behaviour the Core shim had, so nothing that
// already worked changes shape.

const BRIDGE_JS: &str = r##"
(() => {
  if (window.top !== window) return;
  if (location.origin !== '__ORIGIN__') return;
  if (window.damarDesktop) return;
  const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);
  const listen = (event, fn) => window.__TAURI__.event.listen(event, fn);
  // Electron ipcRenderer.send is ordered; Tauri invokes are not, and the
  // island relies on setStandbyMode -> setWindowState -> setIgnoreMouse
  // landing in that order. Serialize shell commands through one chain.
  let chain = Promise.resolve();
  const send = (cmd, args) => {
    chain = chain.then(() => invoke(cmd, args)).catch(e => {
      // A denied shell command must not fail silently: the surface
      // looks alive while every bridge call is dead (cards, ignore
      // mouse, window sync). Surface it in the toast and title.
      try {
        const msg = 'BRIDGE ' + cmd + ': ' + String(e && e.message || e).slice(0, 120);
        document.title = msg;
        const t = document.getElementById('toastBanner');
        if (t) { t.textContent = msg; t.style.opacity = '1'; }
      } catch {}
    });
    return chain;
  };
  const EVENTS = new Set(['play-outro-before-close', 'window-restored', 'toggle-standby-orb', 'enter-standby', 'request-window-state-sync', 'set-surface-mode', 'damar-hit-regions-reset']);
  const ALLOWED_SURFACE_MODES = new Set(['full', 'collapsed-orb', 'standby-orb', 'notch']);
  const presenceListeners = new Set();
  let __damarToken = '';
  async function __damarRecover() {
    try {
      const r = await fetch('/api/r9/control/session-recover', { method: 'POST',
        headers: { 'x-damar-control-recover': '1' }, cache: 'no-store' });
      const j = r.ok ? await r.json().catch(() => null) : null;
      if (j && j.data && typeof j.data.owner === 'string') __damarToken = j.data.owner;
    } catch (e) {}
    return __damarToken;
  }
  // Core mutations need the owner Bearer token; recover it same-origin
  // exactly like the Core shim and Control do.
  async function authFetch(url, opts) {
    opts = opts || {};
    if (!__damarToken) await __damarRecover();
    const headers = Object.assign({}, opts.headers || {});
    if (__damarToken && !headers.Authorization && !headers.authorization) {
      headers.Authorization = 'Bearer ' + __damarToken;
    }
    let r = await fetch(url, Object.assign({}, opts, { headers }));
    if (r.status === 401) {
      __damarToken = '';
      await __damarRecover();
      if (__damarToken) {
        headers.Authorization = 'Bearer ' + __damarToken;
        r = await fetch(url, Object.assign({}, opts, { headers }));
      }
    }
    return r;
  }

  let lastJson = '';
  async function getPresence() {
    try { return await invoke('presence_message'); } catch (e) { /* fall through to same-origin Core */ }
    const r = await authFetch('/api/presence', { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP_' + r.status);
    return r.json();
  }
  async function poll() {
    try {
      const msg = await getPresence();
      const json = JSON.stringify(msg);
      if (json !== lastJson) { lastJson = json; presenceListeners.forEach(fn => { try { fn(msg); } catch (e) {} }); }
    } catch (e) { /* adapter keeps last state; next poll retries */ }
  }
  setInterval(poll, 5000);
  const onShellEvent = (event, listener, map) => {
    if (typeof listener !== 'function') return () => {};
    let unlisten = null;
    listen(event, e => listener(map ? map(e.payload) : e.payload))
      .then(fn => { unlisten = fn; }).catch(e => {
        try {
          const msg = 'BRIDGE listen ' + event + ': ' + String(e && e.message || e).slice(0, 120);
          document.title = msg;
          const t = document.getElementById('toastBanner');
          if (t) { t.textContent = msg; t.style.opacity = '1'; }
        } catch {}
      });
    return () => { if (unlisten) unlisten(); };
  };
  window.damarDesktop = Object.freeze({
    setIgnoreMouse: ignore => { send('shell_set_ignore_mouse', { ignore: Boolean(ignore) }); },
    setStandbyMode: standby => { send('shell_set_standby_mode', { standby: Boolean(standby) }); },
    setWindowState: async state => {
      const mode = typeof state === 'string' ? state : String((state && state.mode) || '');
      if (!ALLOWED_SURFACE_MODES.has(mode)) return { ok: false, error: 'BAD_SURFACE_MODE' };
      await send('shell_sync_window_state', {
        mode,
        notchState: typeof (state && state.notchState) === 'string' ? state.notchState.slice(0, 24) : null,
        focusHeld: Boolean(state && state.focusHeld),
      });
      const coreState = mode === 'standby-orb' || mode === 'collapsed-orb' ? 'orb' : mode === 'full' ? 'presence' : mode;
      try {
        const r = await authFetch('/api/notch/state', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ state: coreState }) });
        const d = await r.json().catch(() => null);
        return r.ok ? { ok: true, data: d } : { ok: false, error: (d && d.error) || ('HTTP_' + r.status) };
      } catch (e) { return { ok: false, error: 'CORE_UNREACHABLE' }; }
    },
    raisePresence: secs => { send('shell_raise_presence', { secs: Math.max(15, Math.min(600, Number(secs) || 180)) }); },
    setFocusable: focusable => { send('shell_set_focusable', { focusable: Boolean(focusable) }); },
    setHitRegions: shapes => { invoke('shell_set_hit_regions', { shapes: Array.isArray(shapes) ? shapes.slice(0, 64) : [] }).catch(e => { try { document.title = 'BRIDGE hit-regions: ' + String(e && e.message || e).slice(0, 100); } catch {} }); },
    logModeTransition: entry => {
      if (!entry || typeof entry !== 'object') return;
      send('shell_log_mode_transition', { entry: {
        ok: Boolean(entry.ok),
        action: typeof entry.action === 'string' ? entry.action.slice(0, 48) : 'unknown',
        from: typeof entry.from === 'string' ? entry.from.slice(0, 32) : null,
        to: typeof entry.to === 'string' ? entry.to.slice(0, 32) : null,
        reason: typeof entry.reason === 'string' ? entry.reason.slice(0, 96) : null,
        source: typeof entry.source === 'string' ? entry.source.slice(0, 64) : null,
        detail: typeof entry.detail === 'string' ? entry.detail.slice(0, 240) : null,
        voiceActive: typeof entry.voiceActive === 'boolean' ? entry.voiceActive : null,
        notchEnabled: typeof entry.notchEnabled === 'boolean' ? entry.notchEnabled : null,
        orbPhaseDone: typeof entry.orbPhaseDone === 'boolean' ? entry.orbPhaseDone : null,
      } });
    },
    windowControl: action => { send('shell_window_control', { action: String(action) }); },
    navigateSurface: async surface => {
      const r = await authFetch('/api/surface/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ surface: String(surface) }) });
      return r.ok;
    },
    launchCli: opts => invoke('shell_launch_cli', { visible: !!(opts && opts.visible === true) }),
    runtimeRequest: async req => {
      const r = await authFetch(req.path, { method: req.method || 'GET', headers: { 'Content-Type': 'application/json' }, body: req.body ? JSON.stringify(req.body) : undefined });
      const data = await r.json().catch(() => null);
      if (!r.ok) return { ok: false, error: { message: (data && data.error) || ('HTTP_' + r.status) } };
      return { ok: true, data };
    },
    runtimeStream: async (req, onEvent) => {
      const r = await authFetch(req.path, { method: req.method || 'POST', headers: { 'Content-Type': 'application/json' }, body: req.body ? JSON.stringify(req.body) : undefined });
      if (!r.ok) {
        const data = await r.json().catch(() => null);
        return { ok: false, last: null, error: { message: (data && data.error) || ('HTTP_' + r.status) } };
      }
      let last = null;
      const emitLine = line => {
        const text = String(line || '').trim();
        if (!text) return;
        let ev;
        try { ev = JSON.parse(text); } catch (e) { return; }
        last = ev;
        if (typeof onEvent === 'function') { try { onEvent(ev); } catch (e) {} }
      };
      if (!r.body || typeof r.body.getReader !== 'function') {
        for (const line of (await r.text()).split(/\r?\n/)) emitLine(line);
        return { ok: true, last };
      }
      const reader = r.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          emitLine(buf.slice(0, nl));
          buf = buf.slice(nl + 1);
        }
      }
      buf += decoder.decode();
      if (buf.trim()) emitLine(buf);
      return { ok: true, last };
    },
    getPresence,
    ensureCore: () => getPresence().then(() => true).catch(() => false),
    getNotchModel: async () => { const r = await authFetch('/notch-3d/damar-notch-base-3d.glb'); if (!r.ok) return null; return new Uint8Array(await r.arrayBuffer()); },
    decidePermission: request => invoke('shell_decide_permission', {
      permissionId: String((request && request.permissionId) || ''),
      decision: String((request && request.decision) || ''),
    }),
    councilAction: async arg => {
      if (!arg || typeof arg !== 'object' || !arg.action) {
        const topic = typeof arg === 'string' ? arg : (arg && (arg.topic || arg.text)) || '';
        if (!topic) { const r = await authFetch('/api/pandawa'); return { ok: true, data: await r.json() }; }
        const r = await authFetch('/api/pandawa/council', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ topic }) });
        const d = await r.json().catch(() => null);
        return r.ok ? { ok: true, data: d } : { ok: false, error: (d && d.error) || ('HTTP_' + r.status) };
      }
      const r = await authFetch('/api/council/action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: String(arg.action), payload: arg.payload && typeof arg.payload === 'object' ? arg.payload : {} }) });
      const d = await r.json().catch(() => null);
      if (d && typeof d === 'object' && 'ok' in d) return d;
      return r.ok ? { ok: true, data: d } : { ok: false, error: (d && d.error) || ('HTTP_' + r.status) };
    },
    pickFolder: opts => invoke('shell_pick_folder', {
      title: typeof (opts && opts.title) === 'string' ? opts.title.slice(0, 120) : null,
    }),
    mediaControl: action => invoke('shell_media_control', { action: String(action || '') }),
    synthesizeVoice: async arg => {
      const text = typeof arg === 'string' ? arg : (arg && arg.text) || '';
      const voice = (arg && arg.voice) || ''; // empty = Core uses the saved preset (owner M5), never force M2
      const opts = arg && typeof arg === 'object' ? arg : {};
      const payload = { text, voice };
      if (Number.isInteger(opts.steps)) payload.steps = opts.steps;
      if (typeof opts.turnId === 'string' && opts.turnId) payload.turnId = opts.turnId;
      if (Number.isInteger(opts.chunkIndex)) payload.chunkIndex = opts.chunkIndex;
      if (typeof opts.surface === 'string' && opts.surface) payload.surface = opts.surface;
      if (typeof opts.pitchSemitones === 'number') payload.pitchSemitones = opts.pitchSemitones;
      if (typeof opts.style === 'string' && opts.style) payload.style = opts.style;
      if (opts.recover === true) payload.recover = true;
      const r = await authFetch('/api/voice/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const d = await r.json().catch(() => null);
      const data = (d && d.data) || d;
      if (data && !data.wavBase64 && data.audioBase64) data.wavBase64 = data.audioBase64;
      return r.ok ? { ok: true, data } : { ok: false, error: (d && d.error) || ('HTTP_' + r.status) };
    },
    transcribeVoice: async arg => {
      if (arg && arg.probe) {
        const r = await authFetch('/api/voice', { cache: 'no-store' });
        const d = await r.json().catch(() => null);
        if (!r.ok || !d) return { ok: false, error: 'CORE_CONNECTING' };
        return { ok: true, data: { stt: { ready: !!d.stt_ready, engine: d.stt || null } } };
      }
      let audioBase64 = (arg && (arg.wavBase64 || arg.audioBase64 || arg.wav_base64 || arg.audio_base64)) || '';
      const comma = audioBase64.indexOf(',');
      if (audioBase64.startsWith('data:') && comma >= 0) audioBase64 = audioBase64.slice(comma + 1);
      const r = await authFetch('/api/voice/stt', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audioBase64, speakerCheck: arg?.speakerCheck === true, prompt: arg?.prompt || '', language: (arg && arg.language) || 'id' }) });
      const d = await r.json().catch(() => null);
      return r.ok ? { ok: true, data: (d && d.data) || d } : { ok: false, error: (d && d.error) || ('HTTP_' + r.status) };
    },
    voicePrewarm: async () => {
      const r = await authFetch('/api/voice/prewarm', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const d = await r.json().catch(() => null);
      return r.ok ? { ok: true, data: (d && d.data) || d } : { ok: false, error: (d && d.error) || ('HTTP_' + r.status) };
    },
    // Electron preload resolved File objects to paths with
    // webUtils.getPathForFile in its own world. WebView2 File objects
    // have no path; real Explorer drops arrive through the shell's
    // native drag-drop events instead. This entry point accepts the
    // already-resolved shape ({ path } entries or path strings).
    dropFiles: files => {
      const paths = [];
      for (const f of Array.from(files || []).slice(0, 5)) {
        const p = typeof f === 'string' ? f : (f && typeof f.path === 'string' ? f.path : '');
        if (p) paths.push(p);
      }
      if (!paths.length) return Promise.resolve({ ok: false, error: 'NO_VALID_FILES', saved: [] });
      return invoke('shell_drop_files', { paths });
    },
    setDropArm: armed => { send('shell_set_drop_arm', { armed: Boolean(armed) }); },
    onDropHover: listener => onShellEvent('damar-drop-hover', listener, on => Boolean(on)),
    onDropResult: listener => onShellEvent('damar-drop-result', listener),
    onDropMove: listener => onShellEvent('damar-drop-move', listener),
    onDropClick: listener => onShellEvent('damar-drop-click', listener),
    saveOnboarding: async values => { const r = await authFetch('/api/onboarding', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values) }); const d = await r.json().catch(() => null); return r.ok ? { ok: true, data: d } : { ok: false, error: (d && d.error) || ('HTTP_' + r.status) }; },
    connectProvider: async arg => {
      const r = await authFetch('/api/r9/connect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider: (arg && arg.provider) || 'custom', baseUrl: (arg && arg.baseUrl) || '', apiKey: (arg && arg.apiKey) || '', model: (arg && arg.model) || '' }) });
      const d = await r.json().catch(() => null);
      const data = (d && d.data) || d;
      if (r.ok && data && data.ok !== false) return Object.assign({ ok: true }, data);
      return { ok: false, error: (data && data.error) || (d && d.error) || ('HTTP_' + r.status) };
    },
    providerPicker: async () => { const r = await authFetch('/api/oauth/providers'); const d = await r.json().catch(() => null); return r.ok ? { ok: true, data: d } : { ok: false, error: 'HTTP_' + r.status }; },
    oauthStart: async arg => {
      const provider = typeof arg === 'string' ? arg : (arg && (arg.provider || arg.id)) || '';
      const r = await authFetch('/api/oauth/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider }) });
      const d = await r.json().catch(() => null);
      return r.ok ? { ok: true, data: d.data } : { ok: false, error: (d && d.error) || ('HTTP_' + r.status) };
    },
    oauthWait: async arg => {
      const provider = typeof arg === 'string' ? arg : (arg && (arg.provider || arg.id)) || '';
      const timeoutMs = Math.min((arg && arg.timeoutMs) || 180000, 600000);
      const started = Date.now();
      while (Date.now() - started < timeoutMs) {
        const r = await authFetch('/api/oauth/status', { cache: 'no-store' });
        const d = await r.json().catch(() => null);
        const entry = d && (d.one_click || []).find(p => p.id === provider);
        if (entry && entry.connected) return { ok: true, data: entry };
        await new Promise(res => setTimeout(res, 2000));
      }
      return { ok: false, error: 'OAUTH_WAIT_TIMEOUT' };
    },
    oauthDisconnect: async arg => {
      const provider = typeof arg === 'string' ? arg : (arg && (arg.provider || arg.id)) || '';
      const r = await authFetch('/api/r9/oauth/' + encodeURIComponent(provider) + '/disconnect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const d = await r.json().catch(() => null);
      return r.ok ? { ok: true, data: (d && d.data) || d } : { ok: false, error: (d && d.error) || ('HTTP_' + r.status) };
    },
    oauthExchange: async (provider, code) => {
      const pid = typeof provider === 'string' ? provider : (provider && (provider.provider || provider.id)) || '';
      const pasted = typeof code === 'string' ? code : (provider && (provider.code || provider.callbackUrl)) || '';
      const r = await authFetch('/api/r9/oauth/' + encodeURIComponent(pid) + '/exchange', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ callbackUrl: pasted, code: pasted }) });
      const d = await r.json().catch(() => null);
      return r.ok ? { ok: true, data: (d && d.data) || d } : { ok: false, error: (d && d.error) || ('HTTP_' + r.status), data: d && d.data };
    },
    onboardingChat: async history => { const r = await authFetch('/api/onboarding/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ history }) }); const d = await r.json().catch(() => null); return r.ok ? { ok: true, data: d } : { ok: false, error: (d && d.error) || ('HTTP_' + r.status) }; },
    onPresence: listener => {
      if (typeof listener !== 'function') return () => {};
      presenceListeners.add(listener);
      return () => presenceListeners.delete(listener);
    },
    on: (event, listener) => {
      if (!EVENTS.has(event) || typeof listener !== 'function') return () => {};
      return onShellEvent(event, listener, payload => payload);
    },
  });
  // Preload-pattern drop listener: registered here, before page
  // scripts, on the shared document. When an HTML5 drop does reach the
  // page with resolvable paths, the shell processes them and the
  // result returns as damar-drop-resolved plain data, exactly like
  // Electron. Native Explorer drops are handled by the shell itself.
  document.addEventListener('drop', e => {
    const dt = e && e.dataTransfer;
    if (!dt || !Array.from(dt.types || []).includes('Files')) return;
    const paths = [];
    for (const f of Array.from(dt.files || []).slice(0, 5)) {
      if (f && typeof f.path === 'string' && f.path) paths.push(f.path);
    }
    if (!paths.length) return;
    invoke('shell_drop_files', { paths })
      .then(res => { document.dispatchEvent(new CustomEvent('damar-drop-resolved', { detail: res })); })
      .catch(() => { document.dispatchEvent(new CustomEvent('damar-drop-resolved', { detail: { ok: false, error: 'INVOKE_FAILED', saved: [] } })); });
  });
})();
"##;

// ------------------------------------------------- mouse sensor + watcher
// Electron: a Python button sensor (30 ms) plus a 60 ms interval for
// the drop-zone watcher and forwarded cursor. Same cadence here, in
// process: GetAsyncKeyState + GetCursorPos.

fn mouse_button_down() -> bool {
    #[cfg(target_os = "windows")]
    unsafe {
        let vk = if win32::GetSystemMetrics(win32::SM_SWAPBUTTON) != 0 { 2 } else { 1 };
        win32::GetAsyncKeyState(vk) & 0x8000u16 as i16 != 0
    }
    #[cfg(not(target_os = "windows"))]
    {
        false
    }
}

fn spawn_sensor(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        let mut tick: u64 = 0;
        loop {
            std::thread::sleep(std::time::Duration::from_millis(8));
            tick += 1;
            // Button transitions.
            let cursor = cursor_physical();
            let down = mouse_button_down();
            let was_down = with_state(|s| s.mouse_down);
            if down != was_down {
                let inside = in_drop_zone(&app, cursor);
                if down {
                    // Owner clicking another window ends an explicit
                    // show lease at once; hover alone never does.
                    #[cfg(target_os = "windows")]
                    {
                        let lease_old_enough = with_state(|s| {
                            s.explicit_show_started
                                .map(|t| t.elapsed() > std::time::Duration::from_millis(600))
                                .unwrap_or(false)
                        });
                        if lease_old_enough {
                            if let Some(win) = presence_win(&app) {
                                let ph = hwnd_of(&win);
                                unsafe {
                                    let hit = win32::WindowFromPoint(win32::Point {
                                        x: cursor.0,
                                        y: cursor.1,
                                    });
                                    let root = if hit.is_null() {
                                        hit
                                    } else {
                                        win32::GetAncestor(hit, win32::GA_ROOT)
                                    };
                                    if !root.is_null() && root != ph {
                                        cancel_explicit_show();
                                    }
                                }
                            }
                        }
                    }
                    let drop_visible = drop_win(&app)
                        .map(|w| win_is_visible(&w))
                        .unwrap_or(false);
                    with_state(|s| {
                        s.mouse_down = true;
                        s.drag_started_outside_top_zone = !inside;
                    });
                    // Electron dropwin-press: a press that lands on the
                    // visible drop window is forwarded as an island
                    // click and the drop window hides.
                    if drop_visible && inside {
                        hide_drop(&app);
                        if let Some(win) = presence_win(&app) {
                            let scale = scale_of(&win);
                            emit_presence(
                                &app,
                                "damar-drop-click",
                                serde_json::json!({
                                    "x": cursor.0 as f64 / scale,
                                    "y": cursor.1 as f64 / scale,
                                }),
                            );
                        }
                    }
                } else {
                    with_state(|s| {
                        s.mouse_down = false;
                        s.drag_started_outside_top_zone = false;
                    });
                    sync_drop_visibility(&app, None);
                }
            }
            // No renderer round trip or region repaint on cursor moves.
            // Apply after the button transition so release immediately
            // restores shape-based pointer routing.
            sync_pointer(&app, cursor);
            if tick % 8 != 0 {
                continue;
            }
            // Drop-zone watcher + forwarded cursor (64 ms).
            let Some(win) = presence_win(&app) else { continue };
            #[cfg(target_os = "windows")]
            {
                let (mode, yielded) = with_state(|s| (s.mode, s.cli_focus_yielded));
                match mode {
                    SurfaceMode::Full => {
                        enforce_full_behind_foreground(&app, hwnd_of(&win));
                    }
                    SurfaceMode::StandbyOrb | SurfaceMode::Notch if !yielded => {
                        enforce_standby_topmost(&win);
                    }
                    _ => {}
                }
            }
            if win_is_minimized(&win) {
                with_state(|s| s.was_minimized = true);
                continue;
            }
            let was_minimized = with_state(|s| {
                let was = s.was_minimized;
                s.was_minimized = false;
                was
            });
            if was_minimized && win_is_visible(&win) {
                // Electron win 'restore': bring to front, tell the
                // renderer, ask it to re-sync window state.
                bring_window_to_front(&app);
                emit_presence(&app, "window-restored", serde_json::Value::Null);
                emit_presence(&app, "request-window-state-sync", serde_json::Value::Null);
            }
            // Display metrics changed (Electron display-metrics-changed
            // -> fitToDisplay): work area moved/resized under us.
            if tick % 128 == 0 {
                let wa = work_area_physical(Some(&win));
                let changed = with_state(|s| {
                    let changed = s.last_work_area.map(|prev| prev != wa).unwrap_or(false);
                    s.last_work_area = Some(wa);
                    changed
                });
                if changed {
                    let (mode, ns, focus) =
                        with_state(|s| (s.mode, s.notch_state.clone(), s.focus_held));
                    sync_surface(&app, mode, Some(ns), Some(focus));
                }
            }
            let cursor = cursor_physical();
            let inside = down && in_drop_zone(&app, cursor);
            let (renderer_ignore, _standby, mouse_down, drag_outside, watch, mode) = with_state(|s| {
                (
                    s.renderer_ignore,
                    s.standby_surface,
                    s.mouse_down,
                    s.drag_started_outside_top_zone,
                    s.watch_override,
                    s.mode,
                )
            });
            let want_unignore =
                should_unignore_for_file_drag(renderer_ignore, inside, mouse_down, drag_outside);
            if want_unignore && !watch {
                with_state(|s| s.watch_override = true);
            } else if !want_unignore && watch && (!inside || !mouse_down) {
                with_state(|s| s.watch_override = false);
            }
            if mouse_down || watch || with_state(|s| s.drop_hovering) {
                sync_drop_visibility(&app, Some(inside));
            }
            // Window geometry getters round-trip to the main thread;
            // cache them at 1Hz instead of every 64ms sensor tick.
            if tick % 128 == 0 {
                // Resolve every window value BEFORE taking the
                // shell-state mutex. Holding it across a window
                // call deadlocked the shell on 2026-12-23.
                let rect = win_outer_rect(&win);
                let scale = scale_of(&win);
                let hwnd = hwnd_of(&win) as usize;
                with_state(|s| {
                    s.hit_scale = scale;
                    s.hit_hwnd = hwnd;
                    s.hit_rect = rect;
                });
            }
            // Electron forward:true parity for standby surfaces: the
            // island needs cursor moves over transparent space for
            // wake-strip reveal and hover expand, and native hit
            // testing means the page never sees those moves itself.
            // Full Presence does not need forwarding; real moves over
            // elements arrive natively and gaps click through.
            if mode != SurfaceMode::Full {
                let rect = with_state(|s| s.hit_rect);
                if cursor.0 >= rect.0
                    && cursor.0 <= rect.0 + rect.2
                    && cursor.1 >= rect.1
                    && cursor.1 <= rect.1 + rect.3
                {
                    let key = format!("{},{}", cursor.0, cursor.1);
                    let fresh = with_state(|s| {
                        if s.last_forwarded_cursor == key {
                            false
                        } else {
                            s.last_forwarded_cursor = key;
                            true
                        }
                    });
                    if fresh {
                        let scale = scale_of(&win);
                        emit_presence(
                            &app,
                            "damar-drop-move",
                            serde_json::json!({
                                "x": cursor.0 as f64 / scale,
                                "y": cursor.1 as f64 / scale,
                            }),
                        );
                    }
                } else {
                    // A fast exit may skip the last transparent margin.
                    let left = with_state(|s| !std::mem::take(&mut s.last_forwarded_cursor).is_empty());
                    if left {
                        let scale = with_state(|s| s.hit_scale);
                        emit_presence(&app, "damar-drop-move", serde_json::json!({
                            "x": cursor.0 as f64 / scale, "y": cursor.1 as f64 / scale,
                        }));
                    }
                }
            } else {
                with_state(|s| s.last_forwarded_cursor.clear());
            }
        }
    });
}

/// External Core notch_state changes (Control / API raise) still move
/// the window, but renderer-driven sync is primary and immediate; the
/// poll only acts when Core disagrees with the shell's current mode.
fn core_state_needs_surface_sync(
    cur: &str,
    shell: &str,
    last_cur: &str,
    last_shell: &str,
) -> bool {
    if cur == shell {
        return false;
    }
    !(cur == last_cur && shell == last_shell)
}

fn spawn_core_state_poll(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        let mut last_cur = damar_core::notch_state();
        let mut last_shell = with_state(|s| s.mode.core_state().to_string());
        loop {
            std::thread::sleep(std::time::Duration::from_millis(400));
            let cur = damar_core::notch_state();
            let shell_core = with_state(|s| s.mode.core_state().to_string());
            if cur == shell_core {
                last_cur = cur;
                last_shell = shell_core;
                continue;
            }
            if !core_state_needs_surface_sync(&cur, &shell_core, &last_cur, &last_shell) {
                continue;
            }
            last_cur = cur.clone();
            last_shell = shell_core;
            match cur.as_str() {
                // Renderer owns the mode transition (Electron flow):
                // it collapses/expands its layout, then calls
                // setWindowState and the shell resizes to fit. Resizing
                // the shell first left the Presence layout garbled
                // inside the small Orb/Notch window.
                "presence" | "orb" | "notch" => {
                    if let Some(win) = presence_win(&app) {
                        if win_is_minimized(&win) {
                            let _ = win.unminimize();
                        }
                        let _ = win.show();
                    }
                    emit_presence(
                        &app,
                        "set-surface-mode",
                        serde_json::json!({ "mode": cur }),
                    );
                }
                "hidden" => {
                    hide_drop(&app);
                    if let Some(win) = presence_win(&app) {
                        let _ = win.hide();
                    }
                }
                _ => {}
            }
        }
    });
}

// ------------------------------------------------------- single instance
// Electron requestSingleInstanceLock: a second process brings the
// existing window to front and exits. Named mutex + raise event in
// the session-local namespace; the selftest probe is exempt, as in
// Electron.

#[cfg(target_os = "windows")]
fn acquire_single_instance() -> bool {
    if std::env::var("DAMAR_PRESENCE_SELFTEST").as_deref() == Ok("1") {
        return true;
    }
    unsafe {
        let mutex_name = win32::wide("Local\\DamarPresenceShell");
        let mutex = win32::CreateMutexW(std::ptr::null_mut(), 0, mutex_name.as_ptr());
        if mutex.is_null() {
            return true; // cannot prove another instance; do not block startup
        }
        if win32::GetLastError() == win32::ERROR_ALREADY_EXISTS {
            let event_name = win32::wide("Local\\DamarPresenceRaise");
            let event = win32::CreateEventW(std::ptr::null_mut(), 0, 0, event_name.as_ptr());
            if !event.is_null() {
                win32::SetEvent(event);
                win32::CloseHandle(event);
            }
            win32::CloseHandle(mutex);
            return false;
        }
        // Mutex handle intentionally held for the process lifetime.
        true
    }
}

#[cfg(not(target_os = "windows"))]
fn acquire_single_instance() -> bool {
    true
}

fn spawn_raise_listener(app: tauri::AppHandle) {
    #[cfg(target_os = "windows")]
    std::thread::spawn(move || unsafe {
        let event_name = win32::wide("Local\\DamarPresenceRaise");
        let event = win32::CreateEventW(std::ptr::null_mut(), 0, 0, event_name.as_ptr());
        if event.is_null() {
            return;
        }
        loop {
            if win32::WaitForSingleObject(event, win32::INFINITE) != 0 {
                break;
            }
            bring_window_to_front(&app);
        }
    });
    #[cfg(not(target_os = "windows"))]
    let _ = app;
}

// ----------------------------------------------------------------- Alt+D
// Electron globalShortcut Alt+D: minimized/hidden -> bring to front,
// otherwise toggle the standby orb in the renderer.

fn spawn_hotkey(app: tauri::AppHandle) {
    #[cfg(target_os = "windows")]
    std::thread::spawn(move || unsafe {
        if win32::RegisterHotKey(
            std::ptr::null_mut(),
            1,
            win32::MOD_ALT | win32::MOD_NOREPEAT,
            win32::VK_D,
        ) == 0
        {
            eprintln!("Damar shell: Alt+D global shortcut could not be registered");
            return;
        }
        let mut msg = win32::Msg {
            hwnd: std::ptr::null_mut(),
            message: 0,
            w_param: 0,
            l_param: 0,
            time: 0,
            pt: Default::default(),
        };
        loop {
            let r = win32::GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0);
            if r <= 0 {
                break;
            }
            if msg.message == win32::WM_HOTKEY {
                let hidden_or_minimized = presence_win(&app)
                    .map(|w| {
                        win_is_minimized(&w) || !win_is_visible(&w)
                    })
                    .unwrap_or(true);
                if hidden_or_minimized {
                    bring_window_to_front(&app);
                } else {
                    emit_presence(&app, "toggle-standby-orb", serde_json::Value::Null);
                }
            }
            win32::TranslateMessage(&msg);
            win32::DispatchMessageW(&msg);
        }
        win32::UnregisterHotKey(std::ptr::null_mut(), 1);
    });
    #[cfg(not(target_os = "windows"))]
    let _ = app;
}

// -------------------------------------------------------------------- tray
// Electron tray: brand icon, tooltip DAMAR Presence, click brings the
// window forward, menu labels verbatim.

fn build_tray(app: &tauri::AppHandle) {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    let menu = (|| -> tauri::Result<Menu<tauri::Wry>> {
        let dashboard = MenuItem::with_id(
            app,
            "tray-dashboard",
            "Buka Dashboard Damar (Alt+D)",
            true,
            None::<&str>,
        )?;
        let control =
            MenuItem::with_id(app, "tray-control", "Open DAMAR Control", true, None::<&str>)?;
        let separator = PredefinedMenuItem::separator(app)?;
        let close = MenuItem::with_id(app, "tray-close", "Tutup Damar", true, None::<&str>)?;
        Menu::with_items(app, &[&dashboard, &control, &separator, &close])
    })();
    let Ok(menu) = menu else {
        eprintln!("Damar tray could not be initialized: menu");
        return;
    };
    let mut builder = TrayIconBuilder::with_id("damar-presence")
        .tooltip("DAMAR Presence")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "tray-dashboard" => bring_window_to_front(app),
            "tray-control" => open_control(app),
            "tray-close" => {
                emit_presence(app, "play-outro-before-close", serde_json::Value::Null)
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                bring_window_to_front(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    if let Err(e) = builder.build(app) {
        eprintln!("Damar tray could not be initialized: {e}");
    }
}

// ------------------------------------------------------------ drag & drop
// Native Tauri drag-drop gives real paths in this process. Presence
// window drops behave like the Electron page drop; drop-window drops
// behave like dropwin-files (hover off, result, disarm).

fn handle_drag_drop(app: &tauri::AppHandle, label: &str, event: &tauri::DragDropEvent) {
    use tauri::DragDropEvent;
    let standby = with_state(|s| s.standby_surface);
    match event {
        DragDropEvent::Enter { position, .. } => {
            if label == "drop" {
                with_state(|s| s.drop_hovering = true);
                emit_presence(app, "damar-drop-hover", serde_json::json!(true));
            } else if standby {
                emit_presence(app, "damar-drop-hover", serde_json::json!(true));
                emit_drop_move(app, position.x, position.y);
            }
        }
        DragDropEvent::Over { position } => {
            if label == "drop" || standby {
                emit_drop_move(app, position.x, position.y);
            }
        }
        DragDropEvent::Leave => {
            if label == "drop" {
                with_state(|s| s.drop_hovering = false);
                emit_presence(app, "damar-drop-hover", serde_json::json!(false));
                sync_drop_visibility(app, None);
            } else if standby {
                emit_presence(app, "damar-drop-hover", serde_json::json!(false));
            }
        }
        DragDropEvent::Drop { paths, .. } => {
            let paths = paths.clone();
            let from_drop_window = label == "drop";
            if from_drop_window {
                with_state(|s| s.drop_hovering = false);
                hide_drop(app);
                emit_presence(app, "damar-drop-hover", serde_json::json!(false));
            } else if standby {
                emit_presence(app, "damar-drop-hover", serde_json::json!(false));
            }
            let app = app.clone();
            std::thread::spawn(move || {
                let result = process_drop_entries(&paths);
                emit_presence(&app, "damar-drop-result", result);
                if from_drop_window {
                    arm_drop(&app, false);
                }
            });
        }
        _ => {}
    }
}

fn emit_drop_move(app: &tauri::AppHandle, physical_x: f64, physical_y: f64) {
    if let Some(win) = presence_win(app) {
        let scale = scale_of(&win);
        emit_presence(
            app,
            "damar-drop-move",
            serde_json::json!({ "x": physical_x / scale, "y": physical_y / scale }),
        );
    }
}

/// Append one microphone permission decision to the data root log.
/// The shell is a windows-subsystem binary, so stderr alone would
/// vanish; Electron parity includes observability, not just gating.
#[cfg(target_os = "windows")]
fn log_mic_permission(line: &str) {
    eprintln!("{line}");
    append_line(&data_dir().join("mic-permission.log"), line);
}

fn install_mic_gate(win: &tauri::WebviewWindow, allowed_origin: String) {
    // Electron parity (presence/main.cjs + host-policy micAllowed):
    // microphone only, own Core origin only, owner voice opt-in only,
    // every decision logged.
    #[cfg(target_os = "windows")]
    {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            COREWEBVIEW2_COLOR, COREWEBVIEW2_PERMISSION_KIND_MICROPHONE,
            COREWEBVIEW2_PERMISSION_STATE_ALLOW, COREWEBVIEW2_PERMISSION_STATE_DENY,
            ICoreWebView2Controller2,
        };
        use windows_core::Interface;
        use webview2_com::PermissionRequestedEventHandler;
        let _ = win.with_webview(move |wv| unsafe {
            // Electron transparent:true means no tinted rectangle behind
            // Presence, Orb, or Notch. Force WebView2 default background
            // fully transparent instead of relying on builder defaults.
            if let Ok(controller2) = wv.controller().cast::<ICoreWebView2Controller2>() {
                let clear = COREWEBVIEW2_COLOR { A: 0, R: 0, G: 0, B: 0 };
                let _ = controller2.SetDefaultBackgroundColor(clear);
            }
            if let Ok(core) = wv.controller().CoreWebView2() {
                let handler = PermissionRequestedEventHandler::create(Box::new(
                    move |_sender, args| {
                        if let Some(args) = args {
                            let mut kind = Default::default();
                            let _ = args.PermissionKind(&mut kind);
                            let mut uri = Default::default();
                            let _ = args.Uri(&mut uri);
                            // Uri is a CoTaskMemAlloc string the caller
                            // must free.
                            let uri = {
                                let ptr = uri.0;
                                let text = if ptr.is_null() {
                                    String::new()
                                } else {
                                    let mut len = 0usize;
                                    while *ptr.add(len) != 0 {
                                        len += 1;
                                    }
                                    String::from_utf16_lossy(std::slice::from_raw_parts(
                                        ptr, len,
                                    ))
                                };
                                if !ptr.is_null() {
                                    win32::CoTaskMemFree(ptr as *mut core::ffi::c_void);
                                }
                                text
                            };
                            let is_mic = kind == COREWEBVIEW2_PERMISSION_KIND_MICROPHONE;
                            let own_origin = uri == allowed_origin
                                || uri.starts_with(&format!("{allowed_origin}/"));
                            let opt_in = damar_core::voice_enabled();
                            let allow = is_mic && own_origin && opt_in;
                            log_mic_permission(&format!(
                                "damar mic permission: kind={kind:?} uri={uri} own_origin={own_origin} opt_in={opt_in} allow={allow}"));
                            let _ = args.SetState(if allow {
                                COREWEBVIEW2_PERMISSION_STATE_ALLOW
                            } else {
                                COREWEBVIEW2_PERMISSION_STATE_DENY
                            });
                        }
                        Ok(())
                    },
                ));
                let mut token = 0i64;
                let _ = core.add_PermissionRequested(&handler, &mut token);
            }
        });
    }
    #[cfg(not(target_os = "windows"))]
    let _ = (win, allowed_origin);
}

// ------------------------------------------------------- browser organ
//
// The browser organ is a real child WebView2 inside the Presence window.
// Core HTTP routes and agent tools drive it through this in-process host
// bridge; the renderer sends the panel rectangle so the page renders in
// the main panel. Owner takeover only changes who is assumed in control:
// the same webview keeps session, tabs and form state.

static BROWSER_APP: OnceLock<tauri::AppHandle> = OnceLock::new();

struct BrowserTab {
    url: String,
    title: String,
}

struct BrowserPanel {
    webview: Option<tauri::Webview<tauri::Wry>>,
    tabs: Vec<BrowserTab>,
    active: usize,
    takeover: bool,
    rect: (f64, f64, f64, f64),
    rect_set: bool,
    visible: bool,
    surface_full: bool,
    last_error: String,
}

fn browser_lock() -> std::sync::MutexGuard<'static, BrowserPanel> {
    static B: OnceLock<Mutex<BrowserPanel>> = OnceLock::new();
    B.get_or_init(|| {
        Mutex::new(BrowserPanel {
            webview: None,
            tabs: Vec::new(),
            active: 0,
            takeover: false,
            rect: (140.0, 150.0, 820.0, 520.0),
            rect_set: false,
            visible: false,
            surface_full: true,
            last_error: String::new(),
        })
    })
    .lock()
    .unwrap_or_else(|e| e.into_inner())
}

fn browser_apply_geometry(p: &BrowserPanel) {
    let Some(wv) = p.webview.as_ref() else { return };
    let (x, y, w, h) = p.rect;
    let _ = wv.set_position(tauri::LogicalPosition::new(x, y));
    let _ = wv.set_size(tauri::LogicalSize::new(w.max(120.0), h.max(80.0)));
    if p.visible && p.surface_full && p.rect_set {
        let _ = wv.show();
    } else {
        let _ = wv.hide();
    }
}

fn browser_set_surface_full(full: bool) {
    let mut p = browser_lock();
    p.surface_full = full;
    browser_apply_geometry(&p);
}

fn browser_state(p: &BrowserPanel) -> serde_json::Value {
    let live_url = p
        .webview
        .as_ref()
        .and_then(|w| w.url().ok())
        .map(|u| u.to_string())
        .unwrap_or_default();
    let url = if live_url.starts_with("http") {
        live_url
    } else {
        p.tabs.get(p.active).map(|t| t.url.clone()).unwrap_or_default()
    };
    serde_json::json!({
        "open": p.webview.is_some(),
        "url": url,
        "title": p.tabs.get(p.active).map(|t| t.title.clone()).unwrap_or_default(),
        "tabs": p.tabs.iter().enumerate().map(|(i, t)| serde_json::json!({
            "url": t.url, "title": t.title, "active": i == p.active })).collect::<Vec<_>>(),
        "active": p.active,
        "takeover": p.takeover,
        "remote": !p.takeover,
        "visible": p.visible && p.surface_full && p.rect_set,
        "rectSet": p.rect_set,
        "lastError": p.last_error,
    })
}

fn browser_sync_active(p: &mut BrowserPanel) {
    let live = p
        .webview
        .as_ref()
        .and_then(|w| w.url().ok())
        .map(|u| u.to_string())
        .unwrap_or_default();
    if live.starts_with("http") || live.starts_with("about:") {
        if let Some(t) = p.tabs.get_mut(p.active) {
            if t.url != live {
                t.url = live;
            }
        }
    }
}

fn browser_create(
    app: &tauri::AppHandle,
    url: &str,
    rect: (f64, f64, f64, f64),
) -> Result<tauri::Webview<tauri::Wry>, String> {
    let parsed = url.parse::<tauri::Url>().map_err(|_| "URL_INVALID".to_string())?;
    let win = app
        .get_window("presence")
        .ok_or_else(|| "PRESENCE_WINDOW_MISSING".to_string())?;
    let builder =
        tauri::WebviewBuilder::new("damar-browser", tauri::WebviewUrl::External(parsed))
            .on_navigation(|u| matches!(u.scheme(), "http" | "https" | "about"));
    win.add_child(
        builder,
        tauri::LogicalPosition::new(rect.0, rect.1),
        tauri::LogicalSize::new(rect.2.max(120.0), rect.3.max(80.0)),
    )
    .map_err(|e| format!("BROWSER_CREATE_FAILED: {e}"))
}

fn browser_eval(
    wv: &tauri::Webview<tauri::Wry>,
    js: String,
    timeout_ms: u64,
) -> Result<serde_json::Value, String> {
    let (tx, rx) = std::sync::mpsc::channel::<String>();
    wv.eval_with_callback(js, move |s| {
        let _ = tx.send(s);
    })
    .map_err(|e| format!("EVAL_FAILED: {e}"))?;
    let raw = rx
        .recv_timeout(std::time::Duration::from_millis(timeout_ms))
        .map_err(|_| "EVAL_TIMEOUT".to_string())?;
    let mut v: serde_json::Value =
        serde_json::from_str(&raw).unwrap_or(serde_json::Value::String(raw));
    if let serde_json::Value::String(inner) = &v {
        if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(inner) {
            v = parsed;
        }
    }
    Ok(v)
}

fn browser_js_click(sel: &str, txt: &str) -> String {
    let s = serde_json::to_string(sel).unwrap_or_else(|_| "\"\"".into());
    let t = serde_json::to_string(txt).unwrap_or_else(|_| "\"\"".into());
    [
        "(()=>{try{const sel=",
        s.as_str(),
        ",txt=",
        t.as_str(),
        ";let el=null;",
        "if(sel){try{el=document.querySelector(sel)}catch(e){return JSON.stringify({ok:false,error:'BAD_SELECTOR'})}}",
        "if(!el&&txt){const needle=String(txt).trim().toLowerCase();",
        "const cs=Array.from(document.querySelectorAll('a,button,input[type=submit],input[type=button],[role=button],label,li,span,div')).filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0});",
        "el=cs.find(e=>((e.innerText||e.value||'').trim().toLowerCase()===needle))||cs.find(e=>((e.innerText||e.value||'').trim().toLowerCase().includes(needle)))}",
        "if(!el)return JSON.stringify({ok:true,clicked:false});",
        "el.scrollIntoView({block:'center'});try{el.click()}catch(e){}",
        "return JSON.stringify({ok:true,clicked:true,tag:el.tagName.toLowerCase(),text:(el.innerText||el.value||'').trim().slice(0,120)})",
        "}catch(e){return JSON.stringify({ok:false,error:String(e&&e.message||e)})}})()",
    ]
    .concat()
}

fn browser_js_type(sel: &str, val: &str, submit: bool) -> String {
    let s = serde_json::to_string(sel).unwrap_or_else(|_| "\"\"".into());
    let v = serde_json::to_string(val).unwrap_or_else(|_| "\"\"".into());
    let sub = if submit { "true" } else { "false" };
    [
        "(()=>{try{const sel=",
        s.as_str(),
        ",val=",
        v.as_str(),
        ",submit=",
        sub,
        ";let el=sel?document.querySelector(sel):document.activeElement;",
        "if(!el)return JSON.stringify({ok:false,error:'ELEMENT_NOT_FOUND'});el.focus();",
        "const proto=el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:(el.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype);",
        "const d=Object.getOwnPropertyDescriptor(proto,'value');if(d&&d.set)d.set.call(el,val);else el.value=val;",
        "try{el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:val}))}catch(e){el.dispatchEvent(new Event('input',{bubbles:true}))}",
        "el.dispatchEvent(new Event('change',{bubbles:true}));let submitted=false;",
        "if(submit){const f=el.form;if(f){try{if(f.requestSubmit)f.requestSubmit();else f.submit();submitted=true}catch(e){try{f.submit();submitted=true}catch(_){}}}}",
        "return JSON.stringify({ok:true,tag:el.tagName.toLowerCase(),value:(el.value||'').slice(0,200),submitted:submitted})",
        "}catch(e){return JSON.stringify({ok:false,error:String(e&&e.message||e)})}})()",
    ]
    .concat()
}

const BROWSER_JS_EXTRACT: &str = "(()=>{try{const text=(document.body?document.body.innerText:'').slice(0,20000);const links=Array.from(document.querySelectorAll('a[href]')).slice(0,50).map(a=>({text:(a.innerText||'').trim().slice(0,160),href:a.href}));const inputs=Array.from(document.querySelectorAll('input,textarea,select')).slice(0,40).map(e=>({tag:e.tagName.toLowerCase(),type:e.type||'',name:e.name||'',id:e.id||'',placeholder:e.placeholder||'',value:(e.type==='password'?'':(e.value||'').slice(0,200))}));return JSON.stringify({title:document.title||'',url:location.href,text:text,links:links,inputs:inputs})}catch(e){return JSON.stringify({ok:false,error:String(e&&e.message||e)})}})()";

fn browser_navigate_to(p: &mut BrowserPanel, url: &str) -> Result<(), String> {
    let parsed = url.parse::<tauri::Url>().map_err(|_| "URL_INVALID".to_string())?;
    let nav = {
        let wv = p.webview.as_ref().ok_or("BROWSER_NOT_OPEN")?;
        wv.navigate(parsed).map_err(|e| format!("NAVIGATE_FAILED: {e}"))
    };
    if let Err(e) = nav {
        p.last_error = e.clone();
        return Err(e);
    }
    Ok(())
}

fn browser_host(op: &str, args: &serde_json::Value) -> Result<serde_json::Value, String> {
    let app = BROWSER_APP
        .get()
        .cloned()
        .ok_or_else(|| "BROWSER_HOST_UNAVAILABLE".to_string())?;
    let mut p = browser_lock();
    match op {
        "panel" => {
            browser_sync_active(&mut p);
            let x = args["x"].as_f64().unwrap_or(p.rect.0);
            let y = args["y"].as_f64().unwrap_or(p.rect.1);
            let w = args["w"].as_f64().unwrap_or(p.rect.2);
            let h = args["h"].as_f64().unwrap_or(p.rect.3);
            p.rect = (x, y, w, h);
            p.visible = args["visible"].as_bool().unwrap_or(p.visible);
            p.rect_set = args["rectSet"].as_bool().unwrap_or(true);
            browser_apply_geometry(&p);
            Ok(browser_state(&p))
        }
        "state" => {
            browser_sync_active(&mut p);
            Ok(browser_state(&p))
        }
        "open" | "navigate" | "tab-new" => {
            let url = args["url"].as_str().unwrap_or("").to_string();
            if url.is_empty() {
                return Err("URL_REQUIRED".into());
            }
            if p.webview.is_none() {
                let wv = match browser_create(&app, &url, p.rect) {
                    Ok(w) => w,
                    Err(e) => {
                        p.last_error = e.clone();
                        return Err(e);
                    }
                };
                p.webview = Some(wv);
                if p.tabs.is_empty() {
                    p.tabs.push(BrowserTab { url: url.clone(), title: String::new() });
                    p.active = 0;
                } else {
                    let idx = p.active;
                    p.tabs[idx].url = url.clone();
                    p.tabs[idx].title.clear();
                }
            } else if op == "tab-new" || (op == "open" && args["newTab"].as_bool() == Some(true)) {
                browser_navigate_to(&mut p, &url)?;
                p.tabs.push(BrowserTab { url: url.clone(), title: String::new() });
                p.active = p.tabs.len() - 1;
            } else {
                browser_navigate_to(&mut p, &url)?;
                let idx = p.active;
                if let Some(t) = p.tabs.get_mut(idx) {
                    t.url = url.clone();
                    t.title.clear();
                } else {
                    p.tabs.push(BrowserTab { url: url.clone(), title: String::new() });
                    p.active = p.tabs.len() - 1;
                }
            }
            p.last_error.clear();
            browser_apply_geometry(&p);
            Ok(browser_state(&p))
        }
        "back" | "forward" | "reload" => {
            {
                let wv = p.webview.as_ref().ok_or("BROWSER_NOT_OPEN")?;
                let js = match op {
                    "back" => "history.back(); 'ok'",
                    "forward" => "history.forward(); 'ok'",
                    _ => "location.reload(); 'ok'",
                };
                let _ = wv.eval(js);
            }
            Ok(browser_state(&p))
        }
        "click" => {
            let r = {
                let wv = p.webview.as_ref().ok_or("BROWSER_NOT_OPEN")?;
                browser_eval(
                    wv,
                    browser_js_click(
                        args["selector"].as_str().unwrap_or(""),
                        args["text"].as_str().unwrap_or(""),
                    ),
                    8000,
                )?
            };
            Ok(r)
        }
        "type" => {
            let r = {
                let wv = p.webview.as_ref().ok_or("BROWSER_NOT_OPEN")?;
                browser_eval(
                    wv,
                    browser_js_type(
                        args["selector"].as_str().unwrap_or(""),
                        args["text"].as_str().unwrap_or(""),
                        args["submit"].as_bool().unwrap_or(false),
                    ),
                    8000,
                )?
            };
            Ok(r)
        }
        "extract" => {
            let mut r = {
                let wv = p.webview.as_ref().ok_or("BROWSER_NOT_OPEN")?;
                browser_eval(wv, BROWSER_JS_EXTRACT.to_string(), 12000)?
            };
            if let Some(title) = r["title"].as_str().map(str::to_string) {
                let live_url = r["url"].as_str().unwrap_or("").to_string();
                let idx = p.active;
                if let Some(t) = p.tabs.get_mut(idx) {
                    t.title = title;
                    if live_url.starts_with("http") {
                        t.url = live_url;
                    }
                }
            }
            if r.get("text").is_none() && r.get("ok").is_none() {
                r = serde_json::json!({"ok": false, "error": "EXTRACT_EMPTY", "raw": r});
            }
            Ok(r)
        }
        "tabs" => {
            browser_sync_active(&mut p);
            Ok(browser_state(&p))
        }
        "tab-switch" => {
            browser_sync_active(&mut p);
            let idx = args["index"].as_u64().unwrap_or(0) as usize;
            if idx >= p.tabs.len() {
                return Err("TAB_NOT_FOUND".into());
            }
            let url = p.tabs[idx].url.clone();
            browser_navigate_to(&mut p, &url)?;
            p.active = idx;
            Ok(browser_state(&p))
        }
        "tab-close" => {
            let idx = args["index"].as_u64().map(|v| v as usize).unwrap_or(p.active);
            if idx < p.tabs.len() {
                p.tabs.remove(idx);
                if p.tabs.is_empty() {
                    if let Some(wv) = p.webview.as_ref() {
                        let _ = wv.close();
                    }
                    p.webview = None;
                    p.active = 0;
                    p.takeover = false;
                } else {
                    if p.active >= p.tabs.len() {
                        p.active = p.tabs.len() - 1;
                    } else if idx < p.active {
                        p.active -= 1;
                    }
                    let url = p.tabs[p.active].url.clone();
                    let _ = browser_navigate_to(&mut p, &url);
                }
            }
            Ok(browser_state(&p))
        }
        "takeover" | "release" => {
            p.takeover = op == "takeover";
            Ok(browser_state(&p))
        }
        "close" => {
            if let Some(wv) = p.webview.as_ref() {
                let _ = wv.close();
            }
            p.webview = None;
            p.tabs.clear();
            p.active = 0;
            p.takeover = false;
            p.visible = false;
            Ok(browser_state(&p))
        }
        _ => Err(format!("BROWSER_ACTION_UNKNOWN: {op}")),
    }
}
fn main() {
    startup_trace("process-start");
    let mut args=std::env::args_os().skip(1);
    if args.next().as_deref()==Some(std::ffi::OsStr::new("--check-voice-session")) {
        let Some(dir)=args.next() else {std::process::exit(2)};
        let online=args.next().as_deref()==Some(std::ffi::OsStr::new("--youtube"));
        if let Err(e)=voice_probe::run(PathBuf::from(dir),online){eprintln!("{e}");std::process::exit(1)}
        return
    }
    // CLI first: `damar status|chat|doctor` must work while the GUI
    // instance is already running (single-instance would swallow it).
    if let Some(code) = damar_core::cli_maybe_run() {
        std::process::exit(code);
    }
    startup_trace("cli-dispatch-complete");
    // Single instance first (Electron): a second shell raises the
    // existing window and exits without touching Core or the port.
    if !acquire_single_instance() {
        return;
    }
    startup_trace("single-instance-acquired");
    // If the Core port is taken, another Damar Rust instance is already
    // serving it. Reuse it instead of crashing the shell; the original
    // Electron launcher refusing to start was a recurring owner-facing
    // bug. A foreign Core is never impersonated.
    let (port, owns_core) = match damar_core::spawn_core() {
        Ok(p) => (p, true),
        Err(_) => {
            let port = damar_core::core_port();
            if !damar_core::core_identity_is_rust(port) {
                eprintln!("Damar Rust: port {port} is held by a non-Rust process; not reusing it.");
                std::process::exit(2);
            }
            (port, false)
        }
    };
    startup_trace("core-listener-started");
    with_state(|s| {
        s.port = port;
        s.owns_core = owns_core;
    });
    let url = format!(
        "http://127.0.0.1:{port}/presence/idle_present.html?v={}",
        now_ms()
    );
    let drop_url = format!("http://127.0.0.1:{port}/presence/drop-target.html");
    let allowed_origin = format!("http://127.0.0.1:{port}");
    let bridge_js = BRIDGE_JS.replace("__ORIGIN__", &allowed_origin);
    let nav_origin = allowed_origin.clone();

    let result = std::panic::catch_unwind(|| {
        tauri::Builder::default()
            .invoke_handler(tauri::generate_handler![
                status,
                presence_message,
                notch_window,
                shell_sync_window_state,
                shell_raise_presence,
                shell_set_ignore_mouse,
                shell_set_hit_regions,
                shell_set_focusable,
                shell_set_standby_mode,
                shell_window_control,
                shell_log_mode_transition,
                shell_set_drop_arm,
                shell_launch_cli,
                shell_pick_folder,
                shell_media_control,
                shell_decide_permission,
                shell_drop_files,
                computer_use_execute,
                computer_use_status,
                computer_use_ground
            ])
            .on_window_event(|window, event| {
                let app = window.app_handle().clone();
                let label = window.label().to_string();
                match event {
                    tauri::WindowEvent::CloseRequested { api, .. } => {
                        // Electron win close: outro first, never an
                        // abrupt kill. The drop window just hides.
                        api.prevent_close();
                        if label == "presence" {
                            if !with_state(|s| s.quitting) {
                                emit_presence(
                                    &app,
                                    "play-outro-before-close",
                                    serde_json::Value::Null,
                                );
                            }
                        } else {
                            hide_drop(&app);
                        }
                    }
                    tauri::WindowEvent::Focused(true) if label == "presence" => {
                        // Electron focus: CLI focus yield ends.
                        let (yielded, standby) = with_state(|s| {
                            let y = s.cli_focus_yielded;
                            s.cli_focus_yielded = false;
                            (y, s.standby_surface)
                        });
                        if yielded {
                            apply_z_order(&app, standby);
                        }
                    }
                    tauri::WindowEvent::ScaleFactorChanged { .. } if label == "presence" => {
                        let (mode, ns, focus) =
                            with_state(|s| (s.mode, s.notch_state.clone(), s.focus_held));
                        sync_surface(&app, mode, Some(ns), Some(focus));
                    }
                    tauri::WindowEvent::DragDrop(drag) => {
                        handle_drag_drop(&app, &label, drag);
                    }
                    _ => {}
                }
            })
            .setup(move |app| {
                let handle = app.handle().clone();
                browser_host::init(&handle);
                damar_core::browser_panel::set_host(browser_host::host);
                startup_trace("tauri-setup-entered");
                let profile_dir = presence_profile_dir();
                if let Err(e) = std::fs::create_dir_all(&profile_dir) {
                    startup_trace("presence-profile-create-failed");
                    eprintln!("Damar Presence profile unavailable: {e}");
                    return Err(e.into());
                }
                startup_trace("presence-profile-ready");
                // Full Presence starts at the Electron full work area, never
                // always-on-top.
                let (wa_x, wa_y, wa_w, wa_h) = work_area_physical(None);
                let full0 = compute_geometry(
                    SurfaceMode::Full,
                    RectF {
                        x: wa_x as f64,
                        y: wa_y as f64,
                        width: wa_w as f64,
                        height: wa_h as f64,
                    },
                )
                .bounds;
                let presence = tauri::WebviewWindowBuilder::new(
                    app,
                    "presence",
                    tauri::WebviewUrl::External(url.parse().expect("presence url")),
                )
                .title("Damar")
                .inner_size(full0.width, full0.height)
                .position(full0.x, full0.y)
                .decorations(false)
                .transparent(true)
                .shadow(false)
                .resizable(true)
                .minimizable(true)
                .maximizable(true)
                .always_on_top(false)
                .skip_taskbar(true)
                .focusable(true);
                // WebView2 occlusion throttling froze CCTV video and
                // timers whenever another window covered Presence.
                // Presence is a resident agent surface: keep its
                // renderer and media running while occluded. Z-order
                // policy above still keeps it behind the owner's
                // focused window except during an explicit show lease.
                #[cfg(windows)]
                let presence = presence.additional_browser_args(
                    "--disable-features=CalculateNativeWinOcclusion \
                     --disable-backgrounding-occluded-windows \
                     --disable-renderer-backgrounding \
                     --disable-background-timer-throttling",
                );
                #[cfg(windows)]
                let presence = presence.drag_and_drop(true);
                let presence = presence
                .data_directory(profile_dir.clone())
                .initialization_script(bridge_js.clone())
                .on_navigation(move |target| {
                    // Electron will-navigate: the surface never
                    // navigates away. Own Core origin (reload, organ
                    // pages) and loopback organ bridges stay allowed;
                    // everything else is refused in place.
                    let text = target.as_str();
                    text.starts_with(&nav_origin)
                        || text.starts_with("http://127.0.0.1:")
                        || text.starts_with("http://localhost:")
                        || text == "about:blank"
                })
                .on_new_window(|_url, _features| tauri::webview::NewWindowResponse::Deny)
                .on_page_load(|window, payload| {
                    if window.label() == "presence"
                        && matches!(payload.event(), tauri::webview::PageLoadEvent::Finished)
                    {
                        let app = window.app_handle().clone();
                        hide_drop(&app);
                        emit_presence(
                            &app,
                            "request-window-state-sync",
                            serde_json::Value::Null,
                        );
                    }
                })
                .visible(true)
                .build()?;
                startup_trace("presence-window-built");
                // Preserve Tao’s transparent DWM surface. Clearing effects on resize
                // can leave an opaque bitmap the size of the previous dock.
                install_hit_test(&presence);
                startup_trace("presence-window-visible");

                // Keep optional startup work out of setup's synchronous path.
                // The event loop can paint Presence before the secondary
                // WebView, permission hook, tray, or background workers run.
                let deferred_handle = handle.clone();
                let deferred_presence = presence.clone();
                let deferred_allowed_origin = allowed_origin.clone();
                let deferred_drop_url = drop_url.clone();
                let deferred_profile_dir = profile_dir.clone();
                if let Err(e) = handle.run_on_main_thread(move || {
                    startup_trace("deferred-initialization-started");
                    install_mic_gate(&deferred_presence, deferred_allowed_origin);
                    sync_surface(&deferred_handle, SurfaceMode::Full, None, Some(false));

                    let drop_result = (|| -> tauri::Result<()> {
                        let wa = work_area_logical(&deferred_presence);
                        let drop_window = tauri::WebviewWindowBuilder::new(
                            &deferred_handle,
                            "drop",
                            tauri::WebviewUrl::External(
                                deferred_drop_url.parse().expect("drop url"),
                            ),
                        )
                        .title("Damar drop target")
                        .inner_size(280.0, 130.0)
                        .position((wa.x + wa.width / 2.0 - 140.0).round(), wa.y)
                        .decorations(false)
                        .transparent(true)
                        .shadow(false)
                        .always_on_top(true)
                        .skip_taskbar(true)
                        .focusable(false)
                        .resizable(false)
                        .data_directory(deferred_profile_dir);
                        #[cfg(windows)]
                        let drop_window = drop_window.drag_and_drop(true);
                        drop_window
                            .on_navigation(|target| {
                                let text = target.as_str();
                                text.starts_with("http://127.0.0.1:") || text == "about:blank"
                            })
                            .on_new_window(|_url, _features| {
                                tauri::webview::NewWindowResponse::Deny
                            })
                            .visible(false)
                            .build()?;
                        Ok(())
                    })();
                    match drop_result {
                        Ok(()) => startup_trace("drop-window-ready"),
                        Err(e) => {
                            startup_trace("drop-window-failed");
                            eprintln!("Damar optional drop window unavailable: {e}");
                        }
                    }

                    build_tray(&deferred_handle);
                    spawn_sensor(deferred_handle.clone());
                    spawn_core_state_poll(deferred_handle.clone());
                    spawn_raise_listener(deferred_handle.clone());
                    spawn_hotkey(deferred_handle);
                    startup_trace("deferred-initialization-complete");
                }) {
                    startup_trace("deferred-initialization-dispatch-failed");
                    eprintln!("Damar optional startup work could not be scheduled: {e}");
                }
                Ok(())
            })
            .build(tauri::generate_context!())
            .map(|app| {
                app.run(|_app, event| {
                    if let tauri::RunEvent::ExitRequested { api, .. } = event {
                        // The Core owner never exits through the shell:
                        // closing the surface must not kill Core.
                        let (owns, quitting) =
                            with_state(|s| (s.owns_core, s.quitting));
                        if owns && !quitting {
                            api.prevent_exit();
                        }
                    }
                })
            })
    });
    let failed = match result {
        Ok(Ok(())) => false,
        Ok(Err(e)) => {
            eprintln!("Damar shell failed: {e}");
            true
        }
        Err(_) => true,
    };
    if failed {
        // Shell failure must not kill Core: organs stay reachable
        // headless and the shell can be relaunched. Only the Core
        // owner stays alive; a duplicate shell that reused another
        // instance exits.
        if owns_core {
            loop {
                std::thread::sleep(std::time::Duration::from_secs(3600));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn voice_decisions_are_individual_even_in_the_same_minute() {
        let mut seen = HashMap::new();
        for action in ["speaker-check", "wake-candidate", "wake-slap"] {
            assert!(should_log_transition(&mut seen, action, "", 1_000));
            assert!(should_log_transition(&mut seen, action, "", 1_100));
        }
        assert!(seen.is_empty());
        assert!(should_log_transition(&mut seen, "card-click", "home", 1_000));
        assert!(!should_log_transition(&mut seen, "card-click", "home", 1_100));
        assert!(should_log_transition(&mut seen, "card-click", "other", 1_100));
        assert!(should_log_transition(&mut seen, "card-click", "home", 61_000));
    }

    #[test]
    fn cli_is_headless_unless_owner_asks_for_a_terminal() {
        let p = r"C:\Workspace\Damar\apps\desktop\damar.cmd";
        let headless = cli_cmd_args(p, false);
        assert!(!headless.contains("start"), "{headless}");
        assert!(headless.contains(p));
        let visible = cli_cmd_args(p, true);
        assert!(visible.contains("start \"DAMAR CLI\""), "{visible}");
        assert!(visible.contains(p));
    }

    fn wa() -> RectF {
        RectF { x: 0.0, y: 0.0, width: 2560.0, height: 1392.0 }
    }

    #[test]
    fn geometry_matches_electron() {
        let full = compute_geometry(SurfaceMode::Full, wa());
        assert_eq!(
            full.bounds,
            RectF { x: 0.0, y: 0.0, width: 2560.0, height: 1392.0 }
        );
        assert!(!full.always_on_top && !full.standby && full.focusable);

        let collapsed = compute_geometry(SurfaceMode::CollapsedOrb, wa());
        assert_eq!(
            collapsed.bounds,
            RectF { x: 960.0, y: 486.0, width: 640.0, height: 420.0 }
        );
        assert!(!collapsed.always_on_top && !collapsed.standby && collapsed.focusable);

        let standby = compute_geometry(SurfaceMode::StandbyOrb, wa());
        let call = surface_geometry(SurfaceMode::StandbyOrb, wa(), true);
        assert_eq!(call.bounds, wa());
        assert_eq!(call.bounds.y + call.bounds.height, standby.bounds.y + standby.bounds.height);
        assert!(call.always_on_top && !call.focusable);
        assert_eq!(
            standby.bounds,
            RectF { x: 1040.0, y: 1212.0, width: 480.0, height: 180.0 }
        );
        assert!(standby.always_on_top && standby.standby && !standby.focusable);

        let notch = compute_geometry(SurfaceMode::Notch, wa());
        assert_eq!(
            notch.bounds,
            RectF { x: 910.0, y: 0.0, width: 740.0, height: 340.0 }
        );
        assert!(notch.always_on_top && notch.standby && !notch.focusable);
    }

    #[test]
    fn geometry_clamps_to_small_work_area_and_offsets() {
        let small = RectF { x: 100.0, y: 50.0, width: 500.0, height: 300.0 };
        let notch = compute_geometry(SurfaceMode::Notch, small);
        assert_eq!(notch.bounds.width, 500.0);
        assert_eq!(notch.bounds.height, 300.0);
        assert_eq!(notch.bounds.x, 100.0);
        assert_eq!(notch.bounds.y, 50.0);
        let orb = compute_geometry(SurfaceMode::StandbyOrb, small);
        assert_eq!(orb.bounds.y, 50.0 + 300.0 - 180.0);
    }

    #[test]
    fn unignore_only_for_external_drag() {
        assert!(should_unignore_for_file_drag(true, true, true, true));
        assert!(!should_unignore_for_file_drag(true, true, false, true));
        assert!(!should_unignore_for_file_drag(true, true, true, false));
        assert!(!should_unignore_for_file_drag(false, true, true, true));
        assert!(!should_unignore_for_file_drag(true, false, true, true));
    }

    #[test]
    fn explicit_show_lease_expires_and_cancels() {
        cancel_explicit_show();
        assert!(!explicit_show_active());
        with_state(|s| {
            s.explicit_show_started = Some(std::time::Instant::now());
            s.explicit_show_until =
                Some(std::time::Instant::now() + std::time::Duration::from_secs(60));
        });
        assert!(explicit_show_active());
        cancel_explicit_show();
        assert!(!explicit_show_active());
        with_state(|s| {
            s.explicit_show_until =
                Some(std::time::Instant::now() - std::time::Duration::from_secs(1));
        });
        assert!(!explicit_show_active());
    }

    #[test]
    fn full_surface_yields_to_a_foreground_window() {
        assert!(full_must_yield_to_foreground(SurfaceMode::Full, 100, 200, true));
        assert!(!full_must_yield_to_foreground(SurfaceMode::Full, 100, 200, false));
        assert!(!full_must_yield_to_foreground(SurfaceMode::Full, 100, 100, true));
        assert!(!full_must_yield_to_foreground(SurfaceMode::StandbyOrb, 100, 200, true));
        assert!(!full_must_yield_to_foreground(SurfaceMode::Notch, 100, 200, true));
        assert!(!full_must_yield_to_foreground(SurfaceMode::CollapsedOrb, 100, 200, true));
        assert!(!full_must_yield_to_foreground(SurfaceMode::Full, 0, 200, true));
        assert!(!full_must_yield_to_foreground(SurfaceMode::Full, 100, 0, true));
    }

    #[test]
    fn topmost_only_for_orb_and_notch() {
        assert!(!surface_wants_topmost(SurfaceMode::Full, false, false));
        // A stale standby flag from the renderer must never make Full topmost.
        assert!(!surface_wants_topmost(SurfaceMode::Full, true, false));
        assert!(!surface_wants_topmost(SurfaceMode::CollapsedOrb, true, false));
        assert!(surface_wants_topmost(SurfaceMode::StandbyOrb, true, false));
        assert!(surface_wants_topmost(SurfaceMode::Notch, true, false));
        assert!(!surface_wants_topmost(SurfaceMode::StandbyOrb, true, true));
        assert!(!surface_wants_topmost(SurfaceMode::Notch, true, true));
        assert!(!surface_wants_topmost(SurfaceMode::StandbyOrb, false, false));
    }

    #[test]
    fn surface_modes_accept_every_renderer_mode() {
        for mode in ["full", "collapsed-orb", "standby-orb", "notch"] {
            assert!(SurfaceMode::parse(mode).is_some(), "{mode}");
        }
        assert_eq!(SurfaceMode::parse("presence"), Some(SurfaceMode::Full));
        assert_eq!(SurfaceMode::parse("orb"), Some(SurfaceMode::StandbyOrb));
        assert!(SurfaceMode::parse("hidden").is_none());
        assert_eq!(SurfaceMode::CollapsedOrb.core_state(), "orb");
        assert_eq!(SurfaceMode::Full.core_state(), "presence");
    }

    #[test]
    fn core_poll_retries_when_shell_lags_behind_short_core_state() {
        assert!(core_state_needs_surface_sync("presence", "orb", "presence", "presence"));
        assert!(core_state_needs_surface_sync("presence", "orb", "orb", "orb"));
        assert!(!core_state_needs_surface_sync("presence", "presence", "orb", "presence"));
        assert!(!core_state_needs_surface_sync("presence", "orb", "presence", "orb"));
    }

    #[test]
    fn hit_shapes_exclude_transparent_gaps() {
        let card = HitShape::Polygon(vec![(10.0, 20.0), (110.0, 10.0), (110.0, 60.0), (10.0, 70.0)]);
        assert!(card.contains(60.0, 40.0));
        assert!(!card.contains(15.0, 12.0));
        assert!(!card.contains(105.0, 68.0));
        let orb = HitShape::Ellipse { cx: 50.0, cy: 50.0, rx: 30.0, ry: 30.0 };
        assert!(orb.contains(50.0, 50.0));
        assert!(!orb.contains(25.0, 25.0));
    }

    #[test]
    fn browser_child_webviews_cannot_drive_presence_shell() {
        assert!(presence_caller_label("presence"));
        assert!(!presence_caller_label("tab-1"));
        assert!(!presence_caller_label("damar-browser"));
        assert!(!presence_caller_label("drop"));
    }

    #[test]
    fn pointer_uses_screen_origin_dpi_and_drag_owner() {
        let mut s = ShellState::default();
        s.hit_rect = (-900, 100, 720, 270);
        s.hit_scale = 1.5;
        s.hit_shapes = Arc::new(vec![HitShape::Ellipse { cx: 240.0, cy: 131.0, rx: 24.0, ry: 24.0 }]);
        assert!(!should_pass_pointer(&s, (-540, 297)));
        assert!(should_pass_pointer(&s, (-510, 327)));
        s.mouse_down = true;
        assert!(!should_pass_pointer(&s, (-510, 327)));
        s.click_through = true;
        assert!(should_pass_pointer(&s, (-540, 297)));
        s.watch_override = true;
        assert!(!should_pass_pointer(&s, (-540, 297)));
    }

    #[test]
    fn full_surface_is_interactive_without_hit_shapes_even_when_renderer_ignores() {
        let mut s = ShellState::default();
        s.mode = SurfaceMode::Full;
        s.renderer_ignore = true;
        s.click_through = true;
        s.hit_shapes = Arc::new(Vec::new());
        assert!(!should_pass_pointer(&s, (10, 10)));
        assert!(!should_pass_pointer_in(&s, (10, 10), (-100, 50, 400, 300), 2.0));
        s.watch_override = true;
        assert!(!should_pass_pointer(&s, (10, 10)));
    }

    #[test]
    fn standby_surface_honors_renderer_ignore_without_shapes() {
        let mut s = ShellState::default();
        s.mode = SurfaceMode::StandbyOrb;
        s.hit_shapes = Arc::new(Vec::new());
        s.renderer_ignore = true;
        assert!(should_pass_pointer(&s, (10, 10)));
        s.renderer_ignore = false;
        assert!(!should_pass_pointer(&s, (10, 10)));
        s.renderer_ignore = true;
        s.mouse_down = true;
        s.click_through = false;
        assert!(!should_pass_pointer(&s, (10, 10)));
    }

    #[test]
    fn pointer_decision_accepts_fresh_physical_geometry() {
        let mut s = ShellState::default();
        s.hit_rect = (0, 0, 100, 100);
        s.hit_scale = 1.0;
        s.hit_shapes = Arc::new(vec![HitShape::Ellipse { cx: 100.0, cy: 100.0, rx: 20.0, ry: 20.0 }]);
        assert!(!should_pass_pointer_in(&s, (300, 300), (100, 100, 800, 600), 2.0));
        assert!(should_pass_pointer_in(&s, (250, 300), (100, 100, 800, 600), 2.0));
    }

    #[test]
    fn media_allowlist_is_exact() {
        assert_eq!(media_method("play"), Some("TryPlayAsync"));
        assert_eq!(media_method("pause"), Some("TryPauseAsync"));
        assert_eq!(media_method("next"), Some("TrySkipNextAsync"));
        assert_eq!(media_method("previous"), Some("TrySkipPreviousAsync"));
        assert_eq!(media_method("toggle"), None);
        assert_eq!(media_method("play; rm"), None);
        assert_eq!(media_method(""), None);
    }

    #[test]
    fn drop_refusal_matches_electron_rules() {
        let dir = std::env::temp_dir().join(format!("damar-shell-test-{}", std::process::id()));
        let data = dir.join("data");
        std::fs::create_dir_all(&data).unwrap();
        let good = dir.join("good.txt");
        std::fs::write(&good, b"isi").unwrap();
        assert_eq!(drop_refusal(&good, &data), None);
        assert_eq!(
            drop_refusal(Path::new("relative.txt"), &data),
            Some("PATH_TIDAK_ABSOLUT")
        );
        assert_eq!(
            drop_refusal(&dir.join("missing.txt"), &data),
            Some("BERKAS_TIDAK_ADA")
        );
        assert_eq!(drop_refusal(&dir, &data), Some("BUKAN_BERKAS_REGULER"));
        let empty = dir.join("empty.txt");
        std::fs::write(&empty, b"").unwrap();
        assert_eq!(drop_refusal(&empty, &data), Some("UKURAN_DI_LUAR_BATAS"));
        let inside = data.join("secret.txt");
        std::fs::write(&inside, b"x").unwrap();
        assert_eq!(drop_refusal(&inside, &data), Some("LOKASI_DATA_DAMAR"));
        let sibling = dir.join("data-copy");
        std::fs::create_dir_all(&sibling).unwrap();
        let outside = sibling.join("ok.txt");
        std::fs::write(&outside, b"x").unwrap();
        assert_eq!(drop_refusal(&outside, &data), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn drop_name_sanitized() {
        assert_eq!(sanitize_drop_name("laporan.pdf"), "laporan.pdf");
        assert_eq!(sanitize_drop_name("a\u{1}b\u{7f}c.txt"), "a b c.txt");
        assert_eq!(sanitize_drop_name(""), "berkas");
        assert_eq!(sanitize_drop_name(&"x".repeat(200)).len(), 120);
    }

    #[test]
    fn iso8601_utc_known_values() {
        assert_eq!(iso8601_utc(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(iso8601_utc(1_767_225_600_000), "2026-01-01T00:00:00.000Z");
        assert_eq!(iso8601_utc(1_767_225_600_123), "2026-01-01T00:00:00.123Z");
    }

    #[test]
    fn bridge_exposes_full_preload_surface_without_not_migrated() {
        for name in [
            "setIgnoreMouse", "setStandbyMode", "setWindowState", "setFocusable",
            "logModeTransition", "windowControl", "navigateSurface", "launchCli",
            "runtimeRequest", "runtimeStream", "getPresence", "ensureCore", "getNotchModel",
            "decidePermission", "councilAction", "pickFolder", "mediaControl",
            "synthesizeVoice", "transcribeVoice", "voicePrewarm", "dropFiles", "setDropArm",
            "onDropHover", "onDropResult", "onDropMove", "onDropClick",
            "saveOnboarding", "connectProvider", "providerPicker", "oauthStart",
            "oauthWait", "oauthDisconnect", "oauthExchange", "onboardingChat", "onPresence",
        ] {
            assert!(BRIDGE_JS.contains(name), "bridge missing {name}");
        }
        assert!(!BRIDGE_JS.contains("NOT_MIGRATED"));
        for needle in ["council-command", "/api/council/action", "/api/r9/connect",
                       "session-recover", "authFetch"] {
            // council action names ride the payload; routes must be wired.
            if needle != "council-command" {
                assert!(BRIDGE_JS.contains(needle), "bridge missing {needle}");
            }
        }
        for event in [
            "play-outro-before-close", "window-restored", "toggle-standby-orb",
            "enter-standby", "request-window-state-sync", "set-surface-mode",
        ] {
            assert!(BRIDGE_JS.contains(event), "bridge missing event {event}");
        }
    }
}
