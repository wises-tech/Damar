// Custom commands invoked from the Presence page (remote origin
// http://127.0.0.1:29624 or the installed launcher on port 29623) are denied by Tauri ACL unless they are
// declared in the app manifest and allowed in capabilities/default.json.
// Without this every bridge call failed silently: setIgnoreMouse never
// reached the shell, click-through never lifted over cards, and the
// cards stayed dead while the orb kept working (owner 2026-12-22).
fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new().commands(&[
                "status",
                "presence_message",
                "notch_window",
                "shell_sync_window_state",
                "shell_raise_presence",
                "shell_set_ignore_mouse",
                "shell_set_hit_regions",
                "shell_set_focusable",
                "shell_set_standby_mode",
                "shell_window_control",
                "shell_log_mode_transition",
                "shell_set_drop_arm",
                "shell_launch_cli",
                "shell_pick_folder",
                "shell_media_control",
                "shell_decide_permission",
                "shell_drop_files",
                "computer_use_execute",
                "computer_use_status",
                "computer_use_ground",
            ]),
        ),
    )
    .expect("failed to run tauri-build");
}
