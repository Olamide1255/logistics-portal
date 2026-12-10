# LogiFlow email architecture

Status: email provider preparation plus invitation-acceptance implementation. Resend is not connected. The invitation flow changes are isolated on this feature branch and are not active in production until reviewed and merged.

## Current audit baseline

Audited repository: `main` at `119f7d584665f2a14319c051dce2ad4753d3ede3`.

| Flow | Current implementation | Status |
|---|---|---|
| Workspace signup confirmation | `app/api/signup-company/route.ts` calls `auth.signUp()` with `emailRedirectTo` | Present |
| Confirmation callback | `app/auth/callback/page.tsx` distinguishes invitation callbacks from signup confirmation | Updated on this branch |
| Team invitation | `app/api/invite/route.ts` calls `auth.admin.inviteUserByEmail()` with an environment-aware callback URL | Updated on this branch |
| Signup confirmation resend | No user-facing resend action found | Missing |
| Password recovery request | `components/auth/forgot-password-form.tsx` calls `resetPasswordForEmail()` | Present |
| Password update | `components/auth/update-password-form.tsx` calls `updateUser({ password })` | Present |
| Email address change | No dedicated UI or flow found in reviewed paths | Not implemented |
| Operational email (shipment/status/etc.) | No Resend or other email sender found in reviewed repository paths | Not implemented |
| Push notifications | `supabase/functions/notify/index.ts` uses OneSignal | Separate channel; not email |

The repository's `supabase/config.toml` currently declares only the `notify` Edge Function. `package.json` does not include the Resend SDK. The actual hosted Supabase SMTP credentials, Auth templates, Site URL, redirect allow list and email rate limits cannot be established from repository files.

## Recommended architecture

### Phase 1 — Authentication email (first Resend integration)

Keep Supabase Auth as the source of truth for authentication emails:

```text
LogiFlow Next.js app
  └─ Supabase Auth methods
       └─ Supabase Auth SMTP
            └─ Resend SMTP
                 └─ User inbox
```

Use Resend as the SMTP delivery provider, not as a second authentication system. Do not add a browser-side Resend SDK or expose an API key. For this phase, the Resend credential belongs in Supabase Auth's custom SMTP configuration, not in `NEXT_PUBLIC_*` variables or the frontend.

Recommended Resend SMTP values once the sending domain is verified:
- Host: `smtp.resend.com`
- Port: `465` (SSL) or `587` (STARTTLS)
- Username: `resend`
- Password: Resend API key
- Sender: a verified address on the owned domain

Use a dedicated authentication sending subdomain (for example, `auth.example.com`) if available. Configure the DNS records Resend supplies, including DKIM and SPF; publish DMARC for the domain. Disable click/open tracking for authentication messages because link rewriting can break Supabase confirmation and recovery URLs.

### Phase 2 — Complete and harden the auth journeys

1. **Signup confirmation:** retain the existing `signUp()` call and use an explicit environment-specific `NEXT_PUBLIC_SITE_URL` for the callback. Do not silently fall back to production for preview/staging builds.
2. **Confirmation resend:** add a rate-limited user-facing action that calls `supabase.auth.resend({ type: 'signup', email, options: { emailRedirectTo } })`. Keep the response generic to avoid account enumeration.
3. **Invitations (implemented on this branch):** the invite API passes an explicit `redirectTo` to `inviteUserByEmail()` and uses the Vercel preview hostname for preview deployments. The callback preserves a verified invitation session and routes it to `/accept-invite`. That page verifies the authenticated user and their existing company profile, then lets them set and confirm a password. It does not assign or modify the user's role or company. Signup confirmation continues to sign out and return to login. Existing pending identities use `auth.resend()` with the same invitation callback redirect.
4. **Password recovery:** retain the existing `resetPasswordForEmail()` and `updateUser({ password })` flow. Verify the redirect allow list includes the exact app callback/recovery destinations.
5. **Email change:** add a dedicated settings flow only when the product supports changing a user's login email. Use Supabase Auth's confirmation process rather than sending an unverified custom link.
6. **Security notices:** enable and brand relevant Supabase Auth security notifications in the dashboard when operationally appropriate.

### Phase 3 — Optional business-event email

Do not route shipment alerts or operational messages through authentication templates. If LogiFlow later needs these, add a server-only email service using Resend's API from a Next.js server route or Supabase Edge Function. Store the API key only in that server runtime's secret store, validate tenant permissions before sending, and use idempotency/retry controls. Keep push notifications on the existing OneSignal path unless the product requirements change.

## Required environment and dashboard setup (deferred)

No credentials or dashboard changes are made in this preparation branch.

- Obtain a domain whose DNS records the project owner can manage.
- Verify the domain in Resend and publish its required DNS records.
- Configure Supabase Auth custom SMTP on **staging first**.
- Set Supabase Site URL and exact redirect allow-list entries for staging and production.
- Set `NEXT_PUBLIC_SITE_URL` explicitly for production and non-Vercel deployments. Vercel preview invitations use the deployment's `VERCEL_URL` so preview links do not silently fall back to production.
- Apply the HTML templates in `supabase/templates/email/` to the matching Supabase Auth template slots.
- Send and verify end-to-end messages in staging before production approval.

Supabase's default SMTP is restricted and not intended for production delivery. Supabase also documents that new Free-plan projects using default SMTP may not be able to customize Auth templates; custom SMTP is therefore part of the eventual branded production setup.

## Required test matrix

- Signup: valid email receives confirmation; valid link returns to the matching environment; confirmed user can sign in.
- Resend: unconfirmed account receives a fresh confirmation; rate limit works; response does not disclose whether an account exists.
- Invitation: invite link returns to the matching environment; new invitee sets a password while the verified session is active; the preassigned tenant role/company remain unchanged; expired/used links show a safe recovery path. Exercise both a fresh invite and an existing unconfirmed Auth identity.
- Recovery: request returns a generic response; valid link opens password setup; expired/used link can be requested again.
- Email change: old/new address confirmation behavior is correct and notifications are sent as configured.
- Environment isolation: staging links never land on production and production links never land on staging.
- Delivery: verify inbox placement, SPF/DKIM/DMARC, bounce/complaint handling and provider events.

The existing `e2e/saas-signup.spec.ts` is stale: it expects old placeholders, old success text, immediate login and a different password minimum. It must be rewritten around the current confirmation-required flow. It is guarded by `E2E_TESTS_ENABLED=true` because it creates external staging records; do not enable it against a shared or production project.

## Explicit non-goals for this preparation

- No Resend account, API key, SMTP password or domain is assumed.
- No Supabase Auth settings, secrets, SMTP credentials, active hosted templates or migrations are changed.
- No Vercel environment variables or deployments are changed.
- No Resend dependency is added until the provider connection and actual sending use case are approved.
- No operational shipment-email workflow is introduced by this documentation.
