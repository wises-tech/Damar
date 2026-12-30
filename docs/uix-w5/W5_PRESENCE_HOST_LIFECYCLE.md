# Presence host and lifecycle

Host: CURRENT_BROWSER_SURFACE. Native floating window, tray, global summon shortcut and multi-monitor placement are DESIGNED_FOR_IMPLEMENTATION. Existing tray/hotkey ports have no OS implementation and are not activated here.

One deterministic surface identity: `damar.presence.primary`. A document-scoped WeakMap makes duplicate boots return the existing instance. Separate browser tabs can observe the daemon concurrently; no cross-tab singleton enforcement is claimed. They do not acquire canonical ownership.

COLLAPSE selects AMBIENT, clears reveal state and removes expanded content from the DOM. HIDE hides the surface without stopping its read attachment. Ctrl+Shift+D (or Command+Shift+D) restores a hidden surface while its browser document has keyboard focus. This is a browser-local shortcut, not a global OS hotkey. Escape collapses while focus is inside Presence.

EXIT_PRESENCE calls unmount: abort snapshot/query consumers, detach subscriptions, abort pending UI decision acknowledgement, remove keydown and reduced-motion listeners, dispose the canonical router and shell, clear DOM references, and release document singleton ownership. Browser close has ordinary page teardown semantics. None of these operations cancels or shuts down a canonical mission or daemon.

SHUTDOWN_DAMAR is not exposed. It remains an explicit runtime-governed action; no close/hide button delegates to it.

Reconnect disposes the previous attachment, clears display freshness, requests a forced canonical snapshot and attaches a fresh source refresh. It never resends a command. A lost decision acknowledgement is described as uncertain rather than safe to retry.

Refresh cadence is 30 seconds, with one abortable timer per attachment. Core motion is CSS; no particles, requestAnimationFrame loop or high-frequency polling is used. Native smoke proves snapshot abort and suppression of late post-unmount DOM commits. Heap growth and complete lifecycle performance audit remain pending.
