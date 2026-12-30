# Approval Presence: authority boundary

ApprovalCard derives identity/state/expiry/risk/effect/authority/verification from W4 approvalProjection. Only available effect/risk metadata is rendered. Missing metadata is described as unavailable rather than invented. The canonical approval ID is retained for W4 entity handoff.

Production decision ingress is not yet connected. Default UI contains no Approve/Deny controls. The composition can expose those controls only when a reachable canonical decision capability is explicitly supplied. Controls then submit through the existing W4 CommandClient.decideApproval; they do not execute an action, mint authority or mark an approval approved locally. Acknowledgement refresh is snapshot-only, never command replay. An uncertain acknowledgement displays an uncertainty message.

The frozen `/api/ui/commands` contract has no mounted production route. Connecting it to the actual approval ingress is outstanding. Existing Owner proof and authority ratification gates cannot be replaced with UI clicks or token possession. S5/S6 and cross-surface CLI approval tests remain pending.

APPROVAL_UI_CAN_EXECUTE_DIRECTLY=NO
