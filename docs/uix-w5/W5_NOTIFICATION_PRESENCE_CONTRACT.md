# Notification Presence: policy ownership

NotificationItem uses W4 notificationProjection and preserves notification identity, delivery, acknowledgement, urgency, sensitivity and source event. Only records whose canonical target_surfaces includes idle_presence are eligible for the expanded projection. The UI does not compute urgency, routing, acknowledgement or interruption policy.

Sensitive summaries remain generic until user reveal, and collapse/hide revoke reveal. No local notification store, fabricated arrival or interruption on every mission update exists. Production policy/result ingress and notification inspection/acknowledgement interactions remain pending. Projection tests do not establish completed S18.
