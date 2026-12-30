# Runtime binaries

These files were copied for local tests and must remain untracked. A clone can restore Node from inherited-v53, the Python embeddable runtime from its distribution, and Electron and native modules through npm.

| Path | Bytes | SHA-256 | Origin |
|---|---:|---|---|
| inherited-v53/node.exe | 92825416 | 3602f2bb1a10f2cbab4c36886218a33c1ab3db87290e73b033c46c77147d0237 | Node from inherited-v53 |

## Restore dependencies

The following runtime directories are copied locally and remain Git-ignored. Their adjacent package locks allow restoration with `npm ci` from the package directory:

| Ignored path | Files | Bytes | Restore command |
|---|---:|---:|---|
| `core-snapshot/node_modules/` | 2,832 | 15,322,212 | `cd core-snapshot && npm ci` |
| `src/presence/node_modules/` | 934 | 271,895,981 | `cd src/presence && npm ci` |

The largest Presence file is an Electron runtime binary (177,038,336 bytes). The directories above are local test dependencies, not staging candidates. `python-vendor/` is tracked source (819 files, 8,502,659 bytes); its largest file is 157,900 bytes, below the 20 MB limit.
