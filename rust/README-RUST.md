# Damar Rust

Backend Rust native, UI Tauri, tanpa Electron, cross-platform Windows Linux macOS.
Workspace: damar-core dan aplikasi Tauri.
Build target di D:\CargoTarget.
Toolchain Windows: stable-x86_64-pc-windows-msvc.

Selesai tahap ini:
- Core HTTP Rust di 127.0.0.1:29624 untuk dev, tidak mengganggu Damar asli 29623.
- Endpoint /health, /api/status, /api/presence.
- Presence asli disajikan persis dari apps/desktop/src/presence/renderer/idle_present.html dengan script produk yang sama.
- Control asli disajikan dari apps/desktop/src/control.
- Tauri membuka Presence dari Core Rust.
- Tes damar-core 2 lulus, build exe 13.319.680 byte, health READY, Presence 200, Control 200, screenshot Session 1 terverifikasi.

Berikutnya: bridge Presence ke Core Rust, provider, memori, Pandawa, Notch, voice, Mata Dewa, lalu port final 29623 saat cutover.
