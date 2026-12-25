# Damar

**A Super AI Agent that knows itself, its home, and your computer.**

Damar lives on your machine, understands its own organs and tools, and acts
with your permission. Talk to it, give it work, and watch it use the computer
in front of you instead of only describing what could be done.

Damar is under active development on the `develop` branch. Windows is the
primary platform today.

## What Damar can do

- **Be present.** Presence, Orb, Notch, CLI, and Control are one connected
  body. Open an organ by name and Damar opens the real panel.
- **Think with a team.** The Pandawa specialists research, plan, build, and
  review under Damar, with Council debates you can follow and interrupt.
- **See the world.** Mata Dewa and Cybersec map live public data, cameras,
  traffic, weather, and network threats with honest source and location labels.
- **Run daily life.** Finance, memory, projects, browser work, files, and
  automation share the same local Core and the same permission rules.
- **Talk like a call.** Wake Damar once, then keep speaking. Interrupt it,
  give commands during the call, and choose your own speech providers or stay
  fully local.

## Start here

You need Windows, Node.js 20 or newer, and a current stable Rust toolchain.

```powershell
git clone --branch develop https://github.com/wises-tech/Damar.git
cd Damar
npm install
cargo build --release --manifest-path rust/Cargo.toml
npm run damar
```

On first run, open Control and connect a model provider. Damar does not lock
you to one vendor. Use a subscription login where supported, an API key, or a
local model endpoint, then grant only the models Damar may call.

## Your computer, your rules

- Data, memory, settings, and credentials stay on your machine by default.
- Authority modes decide when Damar asks before acting.
- Credentials and deletion always need your explicit approval.
- Provider choice is yours, including separate providers for chat, speech to
  text, and text to speech.
- Status comes from the real source. Unknown stays unknown.

## Contributing

Issues and pull requests are welcome. Keep changes focused, explain what you
verified, and never include credentials, private data, or test answer keys.

## License

MIT. See [LICENSE](LICENSE).

Damar is built by Wises Technology in Indonesia.
