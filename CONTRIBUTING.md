# Contributing to DAMAR

Thanks for your interest in improving DAMAR. This document describes how to
set up a development checkout, the conventions this project follows, and
what to include with a change.

## Development setup

Requirements:

- Windows 10 (1809+) or Windows 11, x64
- Node.js (current LTS)
- Git

Clone the repository and install dependencies:

```powershell
git clone https://github.com/maintainer-design/Damar.git
cd Damar
npm install
```

Run Core and the CLI from the checkout:

```powershell
npm start          # DAMAR Core (local service)
npm run cli        # DAMAR CLI in the current folder
```

The desktop app sources live under `apps/desktop/`. Its `damar.cmd`,
`START_DAMAR_CORE.ps1`, and `RUN_DAMAR_CLI.ps1` scripts start the desktop
pieces from a checkout.

## Tests

Run the test suite before proposing a change:

```powershell
npm test               # full test suite
npm run test:safety    # safety / governance suites
npm run test:acc       # cognition acceptance suites
```

A change that breaks existing tests needs a clear justification in the pull
request; new behavior should come with tests.

## Branches and pull requests

- `develop` is the integration branch. Branch off it, and open your pull
  request against it.
- Use short, prefixed branch names: `feat/â€¦`, `fix/â€¦`, `docs/â€¦`, `test/â€¦`,
  `chore/â€¦`.
- Keep commits focused. Write commit subjects in the imperative mood, and
  explain the *why* in the body when it is not obvious.
- In the pull request description, state what changed, how you tested it,
  and any limitations or follow-ups you know about.

## What never belongs in a commit

- Secrets or personal configuration. `configs/` (except templates),
  `.env*` files, runtime state, and per-installation data are covered by
  `.gitignore` and must stay on your machine.
- Build artifacts, including Python bytecode (`__pycache__/`, `*.pyc`) and
  `node_modules/`.
- Personal data of any kind (real locations, names, private datasets).
  Tests use synthetic fixtures only.

## Reporting bugs and security issues

- Bugs: open a GitHub Issue, including the output of `damar version` and
  `damar core status` where relevant.
- Security vulnerabilities: do **not** open a public issue â€” follow
  [SECURITY.md](SECURITY.md) instead.
