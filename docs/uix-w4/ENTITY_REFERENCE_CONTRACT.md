# Entity reference contract

An entity reference is `{entity_type, entity_id, optional context, source_surface}`. Safe IDs are validated and deep links are derived from them. Handoff passes identity and optional cursor/context only; consumers re-read canonical projections. Model Gateway and Agent Gateway are distinct entity types.
