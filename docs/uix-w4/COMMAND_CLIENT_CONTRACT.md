# Command client contract

`CommandClient` is the only UI command abstraction. It preserves W2 command kinds and sends requests to the canonical backend command boundary. Approval decisions are typed as `APPROVAL_DECISION`; UI controls never authorize or execute effects directly.
