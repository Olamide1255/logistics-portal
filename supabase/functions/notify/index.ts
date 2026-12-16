import { serve } from "https://deno.land/std@0.168.0/http/server.ts"

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
const ONESIGNAL_APP_ID = Deno.env.get("ONESIGNAL_APP_ID")
const ONESIGNAL_REST_API_KEY = Deno.env.get("ONESIGNAL_REST_API_KEY")
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY")
const RESEND_FROM_EMAIL = Deno.env.get("RESEND_FROM_EMAIL")
const APP_URL = "https://logistics-portal-ten.vercel.app"

const headers = {
  apikey: SERVICE_KEY,
  Authorization: `Bearer ${SERVICE_KEY}`,
  "Content-Type": "application/json",
}

async function rest(path: string, init: RequestInit = {}) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { ...headers, ...(init.headers || {}) },
  })
  const body = await response.json().catch(() => null)
  if (!response.ok) throw new Error(`Database request failed (${response.status}): ${JSON.stringify(body)}`)
  return body
}

async function getWebhookSecret() {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/get_notify_webhook_secret`, {
    method: "POST",
    headers,
    body: "{}",
  })
  if (!response.ok) throw new Error("Webhook secret lookup failed.")
  const secret = await response.json()
  if (typeof secret !== "string" || secret.length < 32) throw new Error("Webhook secret is unavailable.")
  return secret
}

async function getResendConfig() {
  if (RESEND_API_KEY && RESEND_FROM_EMAIL) {
    return { apiKey: RESEND_API_KEY, fromEmail: RESEND_FROM_EMAIL }
  }
  const config = await rest("rpc/get_resend_delivery_config", {
    method: "POST",
    body: "{}",
  })
  if (typeof config?.api_key !== "string" || !config.api_key ||
      typeof config?.from_email !== "string" || !config.from_email) {
    return null
  }
  return { apiKey: config.api_key, fromEmail: config.from_email }
}

function matchesConditions(conditions: Record<string, unknown>, payload: Record<string, unknown>) {
  return Object.entries(conditions || {}).every(([key, value]) => payload[key] === value)
}

async function logDelivery(eventId: string, companyId: string, channel: string, role: string, status: string, error?: string, userId?: string, attempt = 1) {
  await rest("notification_delivery_logs", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      event_id: eventId,
      company_id: companyId,
      channel,
      target_role: role,
      target_user_id: userId || null,
      status,
      error_message: error || null,
      attempts: attempt,
      delivered_at: status === "sent" ? new Date().toISOString() : null,
    }),
  })
}

async function sendEmail(to: string, subject: string, text: string, html: string, eventId: string, userId: string) {
  if (!RESEND_API_KEY || !RESEND_FROM_EMAIL) throw new Error("Resend is not configured with a verified sender domain.")
  let lastError: Error | null = null
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json", "Idempotency-Key": `${eventId}:${userId}` },
        body: JSON.stringify({ from: RESEND_FROM_EMAIL, to: [to], subject, text, html }),
      })
      const result = await response.json().catch(() => null)
      if (!response.ok) throw new Error(`Resend rejected the email (${response.status}): ${JSON.stringify(result)}`)
      return result?.id as string | undefined
    } catch (error) {
      lastError = error instanceof Error ? error : new Error("Email delivery failed.")
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 750 * (attempt + 1)))
    }
  }
  throw lastError || new Error("Email delivery failed.")
}

async function processOperationsEvent(record: Record<string, any>) {
  // Conditional claim makes duplicate webhook deliveries harmless.
  const claimed = await rest(
    `notification_events?id=eq.${encodeURIComponent(record.id)}&status=in.(pending,failed)&next_attempt_at=lte.${encodeURIComponent(new Date().toISOString())}&attempts=lt.5&select=*`,
    {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ status: "processing", attempts: Number(record.attempts || 0) + 1, updated_at: new Date().toISOString() }),
    },
  )
  const event = Array.isArray(claimed) ? claimed[0] : null
  if (!event) return { ok: true, duplicate: true }

  try {
    const policies = await rest(
      `notification_policies?company_id=eq.${event.company_id}&event_type=eq.${encodeURIComponent(event.event_type)}&is_enabled=eq.true&select=*`,
    )
    const payload = event.payload || {}
    const matching = (policies || []).filter((policy: any) =>
      matchesConditions(policy.match_conditions || {}, payload),
    )

    for (const policy of matching) {
      const role = policy.target_role as string
      const channels = Array.isArray(policy.channels) ? policy.channels : ["in_app"]
      const title = event.event_type === "shipment.payment_changed"
        ? "Shipment payment updated"
        : "Shipment milestone updated"
      const awb = String(payload.awb_number || "")
      const message = event.event_type === "shipment.payment_changed"
        ? `${awb}: payment status is now ${payload.payment_status || "updated"}.`
        : `${awb}: shipment moved from ${payload.previous_status || "Unknown"} to ${payload.current_status || "updated"}.`

      if (channels.includes("in_app")) {
        let notification = (await rest("notifications?on_conflict=event_id,role_target&select=id,title,message,shipment_awb,company_id,role_target", {
          method: "POST",
          headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
          body: JSON.stringify({
            role_target: role,
            title,
            message,
            shipment_awb: awb || null,
            company_id: event.company_id,
            event_id: event.id,
            push_delivery_enabled: false,
          }),
        }))?.[0]
        if (!notification) {
          notification = (await rest(`notifications?event_id=eq.${event.id}&role_target=eq.${encodeURIComponent(role)}&select=id,title,message,shipment_awb,company_id,role_target&limit=1`))?.[0]
        }
        if (!notification?.id) throw new Error("In-app notification was not persisted.")
        await logDelivery(event.id, event.company_id, "in_app", role, "sent", undefined, undefined, Number(event.attempts || 1))

        if (channels.includes("push")) {
          try {
            const pushResult = await deliverPush(notification)
            await logDelivery(event.id, event.company_id, "push", role, pushResult.delivered ? "sent" : "skipped", pushResult.reason, undefined, Number(event.attempts || 1))
          } catch (error) {
            await logDelivery(event.id, event.company_id, "push", role, "failed", error instanceof Error ? error.message : "Push delivery failed", undefined, Number(event.attempts || 1))
            throw error
          }
        }
      }

      if (channels.includes("email")) {
        const emailConfig = await getResendConfig()
        if (!emailConfig) {
          await logDelivery(event.id, event.company_id, "email", role, "skipped", "Add resend_api_key and resend_from_email to Supabase Vault after verifying the sender domain.", undefined, Number(event.attempts || 1))
        } else {
          const recipients = await rest(
            `profiles?company_id=eq.${event.company_id}&role=eq.${encodeURIComponent(role)}&email_notifications=eq.true&select=id,email`,
          )
          if (!recipients?.length) {
            await logDelivery(event.id, event.company_id, "email", role, "skipped", "No role members have email notifications enabled.", undefined, Number(event.attempts || 1))
          }
          for (const recipient of recipients || []) {
            try {
              const providerId = await sendEmail(
                emailConfig.apiKey,
                emailConfig.fromEmail,
                recipient.email,
                title,
                message,
                `<p>${message.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</p><p><a href="${APP_URL}/dashboard/my-work">Open My Work</a></p>`,
                event.id,
                recipient.id,
              )
              await logDelivery(event.id, event.company_id, "email", role, "sent", undefined, recipient.id, Number(event.attempts || 1))
              if (providerId) console.log("Email delivered", { eventId: event.id, providerId })
            } catch (error) {
              await logDelivery(event.id, event.company_id, "email", role, "failed", error instanceof Error ? error.message : "Email delivery failed", recipient.id, Number(event.attempts || 1))
              throw error
            }
          }
        }
      }
    }

    await rest(`notification_events?id=eq.${event.id}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ status: "processed", processed_at: new Date().toISOString(), last_error: null, updated_at: new Date().toISOString() }),
    })
    return { ok: true, processed: true, policyCount: matching.length }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown event processing error"
    await rest(`notification_events?id=eq.${event.id}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        status: "failed",
        last_error: message.slice(0, 2000),
        next_attempt_at: new Date(Date.now() + Math.min(60, 2 ** Number(event.attempts || 0)) * 60_000).toISOString(),
        updated_at: new Date().toISOString(),
      }),
    })
    throw error
  }
}

async function deliverPush(record: Record<string, any>) {
  if (!ONESIGNAL_APP_ID || !ONESIGNAL_REST_API_KEY) {
    return { ok: true, delivered: false, reason: "Push provider is not configured" }
  }
  const body = {
    app_id: ONESIGNAL_APP_ID,
    target_channel: "push",
    idempotency_key: record.id,
    headings: { en: record.title },
    contents: { en: record.message },
    url: record.shipment_awb
      ? `${APP_URL}/dashboard/shipments/${encodeURIComponent(record.shipment_awb)}`
      : `${APP_URL}/dashboard/my-work`,
    filters: record.role_target === "ALL"
      ? [
          { field: "tag", key: "company_id", relation: "=", value: record.company_id },
          { field: "tag", key: "push_notifications", relation: "=", value: "true" },
        ]
      : [
          { field: "tag", key: "company_id", relation: "=", value: record.company_id },
          { field: "tag", key: "role", relation: "=", value: record.role_target },
          { field: "tag", key: "push_notifications", relation: "=", value: "true" },
        ],
  }
  let lastError: Error | null = null
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch("https://api.onesignal.com/notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8", Authorization: `Key ${ONESIGNAL_REST_API_KEY}` },
        body: JSON.stringify(body),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error("OneSignal rejected the notification.")
      return { ok: true, delivered: Boolean(data?.id), notificationId: data?.id || null }
    } catch (error) {
      lastError = error instanceof Error ? error : new Error("Push delivery failed.")
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)))
    }
  }
  throw lastError || new Error("Push delivery failed.")
}

serve(async (req) => {
  try {
    const secret = await getWebhookSecret()
    if (req.headers.get("authorization") !== `Bearer ${secret}`) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 })
    }
    const payload = await req.json()
    if (payload?.type !== "INSERT" || !payload?.record) {
      return Response.json({ ok: true })
    }
    if (payload.table === "notification_events") {
      const result = await processOperationsEvent(payload.record)
      return Response.json(result)
    }
    if (payload.table === "notifications") {
      const record = payload.record as Record<string, any>
      try {
        const result = await deliverPush(record)
        if (record.event_id) {
          await logDelivery(
            record.event_id,
            record.company_id,
            "push",
            record.role_target,
            result.delivered ? "sent" : "skipped",
          )
        }
        return Response.json(result)
      } catch (error) {
        if (record.event_id) {
          await logDelivery(
            record.event_id,
            record.company_id,
            "push",
            record.role_target,
            "failed",
            error instanceof Error ? error.message : "Push delivery failed",
          )
        }
        throw error
      }
    }
    return Response.json({ ok: true, ignored: true })
  } catch (error) {
    console.error("Notification processing failed:", error instanceof Error ? error.message : "Unknown error")
    return Response.json({ error: "Notification processing failed" }, { status: 500 })
  }
})
