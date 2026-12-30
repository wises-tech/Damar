# Mission Presence: projection only

The projection accepts canonical mission identity, title, state, current activity, verification result and real progress. Identity uses `mission_id` and W4 entityRef. Progress is delegated to W4 bindVisualState; invalid/unknown progress is absent. COMPLETED requires the frozen W4 verification condition. Stale/unknown read models remove mission projections rather than imply current health.

Mission Focus is rendered when explicitly selected. Its fixture test proves presentation and handoff identity, not a production mission source. Production canonical mission ingress and lifecycle scenarios S7, S8 and S15 remain pending.

Collapse, hide, reconnect and unmount do not issue mission commands. No Project Registry, repository/git intelligence, diff engine or coding agent is implemented. Generic W4 project/entity references remain available for later canonical extensions. Mission lifecycle never belongs to Presence.
