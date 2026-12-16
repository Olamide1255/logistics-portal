# LogiFlow Operations & Notifications

## Architecture

- Shipment status and payment transitions create durable rows in `notification_events` in the same database transaction.
- The existing `notify` Supabase Edge Function receives outbox events through the existing Vault-backed webhook configuration.
- `notification_policies` controls role recipients and enabled channels.
- `workflow_stage_ownership` controls the role queue shown in My Work. Tenant Super Admins can change stage ownership; existing shipment transition authorization remains enforced separately.
- `notifications` and `notification_reads` remain the in-app notification store.
- The existing notification insert trigger continues to invoke OneSignal for push delivery.
- Email uses Resend only when `RESEND_API_KEY` and `RESEND_FROM_EMAIL` are configured. Employees can opt out through their personal email notification preference.
- `notification_delivery_logs` records channel delivery attempts. It is not the operational completion history.
- `shipment_assignments` stores explicit person/role assignments, due dates and completion state. Shipment timeline remains the source for shipment milestone history.

## Access boundaries

- Platform Admins do not receive tenant dashboard, workflow settings, assignment or notification-policy access.
- Workflow ownership and notification policies are managed by the tenant Super Admin.
- Employees can read their tenant role queue and assignments under tenant RLS.
- Assignment creation is restricted to tenant Super Admins; assignees can update their own assignments.
- Outbox and delivery-log tables are backend-only.

## Delivery configuration

The existing Vault values `logiflow_webhook_secret` and `notify_function_url` are reused for event dispatch. The existing Edge Function secrets for OneSignal remain in use. Resend sender configuration is optional until a verified sender domain is available.

## Important operational note

A deployment must apply the two `20261216` migrations before enabling the updated Edge Function and UI. Do not apply them to production until the complete feature validation has passed. The event outbox is durable; delivery retries and scheduled recovery still require validation before production enablement.
