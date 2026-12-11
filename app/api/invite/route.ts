import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { rateLimit, getClientIP } from '@/lib/rateLimit';
import { findAuthUserByEmail } from '@/lib/findAuthUserByEmail';

const ALLOWED_ROLES = ['Customer Service', 'Finance', 'Freight', 'RFS', 'Operations'] as const;
const ALLOWED_DEPARTMENTS = ['Customer Service', 'Finance', 'Freight', 'RFS', 'Operations', 'Management'] as const;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;


function getInvitationRedirectUrl() {
  const configuredUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/+$/, '');
  const vercelUrl = process.env.VERCEL_URL?.trim();
  const vercelPreviewUrl =
    process.env.VERCEL_ENV === 'preview' && vercelUrl
      ? 'https://' + vercelUrl
      : null;

  const siteUrl =
    vercelPreviewUrl ||
    configuredUrl ||
    (process.env.NODE_ENV === 'development' ? 'http://localhost:3000' : null);

  if (!siteUrl) {
    throw new Error('NEXT_PUBLIC_SITE_URL must be configured before sending invitations.');
  }

  return siteUrl + '/auth/callback?flow=invite';
}
function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) throw new Error('Invitation service is not configured.');
  return createClient(url, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });
}

export async function POST(req: Request) {
  let admin: ReturnType<typeof getAdminClient> | null = null;
  let targetCompanyId = '';
  let platformAdminCompanyId = '';
  let email = '';

  try {
    const authorization = req.headers.get('authorization');
    if (!authorization?.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    admin = getAdminClient();
    const token = authorization.slice('Bearer '.length).trim();
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { data: { user: caller }, error: authError } = await admin.auth.getUser(token);
    if (authError || !caller) return NextResponse.json({ error: 'Invalid session' }, { status: 401 });

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'A valid JSON request is required.' }, { status: 400 });
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Invitation details are required.' }, { status: 400 });
    }

    const input = body as Record<string, unknown>;
    email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
    const requestedRole = typeof input.role === 'string' ? input.role : '';
    const requestedDepartment = typeof input.department === 'string' ? input.department : '';
    const requestedCompanyId = typeof input.companyId === 'string' ? input.companyId : '';

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      return NextResponse.json({ error: 'A valid email address is required.' }, { status: 400 });
    }
    if (!ALLOWED_DEPARTMENTS.includes(requestedDepartment as (typeof ALLOWED_DEPARTMENTS)[number])) {
      return NextResponse.json({ error: 'The selected department is not permitted.' }, { status: 400 });
    }
    if (!UUID_PATTERN.test(requestedCompanyId)) {
      return NextResponse.json({ error: 'A valid company is required.' }, { status: 400 });
    }

    const { data: callerProfile, error: callerProfileError } = await admin
      .from('profiles')
      .select('role, company_id, is_platform_admin')
      .eq('id', caller.id)
      .maybeSingle();

    if (callerProfileError || !callerProfile) {
      return NextResponse.json({ error: 'Unable to verify account permissions.' }, { status: 403 });
    }

    const isPlatformAdmin = callerProfile.is_platform_admin === true;
    const isCompanyAdmin =
      callerProfile.role === 'Super Admin' &&
      !isPlatformAdmin &&
      !!callerProfile.company_id;

    if (isPlatformAdmin) {
      // Platform Admin may invite only the initial Super Admin for a tenant.
      if (requestedRole !== 'Super Admin' || requestedDepartment !== 'Management') {
        return NextResponse.json(
          { error: 'Platform Admin can only invite a company Super Admin.' },
          { status: 403 },
        );
      }
      targetCompanyId = requestedCompanyId;
      platformAdminCompanyId = targetCompanyId;
    } else {
      if (!isCompanyAdmin) {
        return NextResponse.json(
          { error: 'Only your company Super Admin can invite employees.' },
          { status: 403 },
        );
      }
      if (!ALLOWED_ROLES.includes(requestedRole as (typeof ALLOWED_ROLES)[number])) {
        return NextResponse.json({ error: 'The selected role is not permitted.' }, { status: 400 });
      }
      targetCompanyId = callerProfile.company_id!;
      if (requestedCompanyId !== targetCompanyId) {
        return NextResponse.json(
          { error: 'You can only invite users into your own company.' },
          { status: 403 },
        );
      }
    }

    const { data: company, error: companyError } = await admin
      .from('companies')
      .select('id, status, admin_invite_email')
      .eq('id', targetCompanyId)
      .maybeSingle();

    if (companyError || !company) return NextResponse.json({ error: 'The selected company does not exist.' }, { status: 404 });
    if (isPlatformAdmin && company.admin_invite_email?.trim().toLowerCase() !== email) {
      return NextResponse.json(
        { error: 'The invitation email must match the administrator email recorded for this company.' },
        { status: 403 },
      );
    }
    if (isPlatformAdmin) {
      const { data: existingAdmins, error: existingAdminsError } = await admin
        .from('profiles')
        .select('id')
        .eq('company_id', targetCompanyId)
        .eq('role', 'Super Admin')
        .limit(1);
      if (existingAdminsError) throw existingAdminsError;
      if (existingAdmins?.length) {
        const { data: matchingProfile, error: matchingProfileError } = await admin
          .from('profiles')
          .select('id')
          .eq('company_id', targetCompanyId)
          .eq('role', 'Super Admin')
          .eq('email', email)
          .maybeSingle();
        if (matchingProfileError) throw matchingProfileError;
        if (!matchingProfile) {
          return NextResponse.json(
            { error: 'This company already has a Super Admin. Employee invitations must be sent by that company administrator.' },
            { status: 409 },
          );
        }
      }
    }
    if (company.status !== 'Active') {
      return NextResponse.json(
        { error: 'Invitations are disabled for suspended or inactive companies. Reactivate the company before inviting users.' },
        { status: 409 },
      );
    }

    const markPlatformInviteSent = async () => {
      if (!platformAdminCompanyId) return;
      const { error: statusError } = await admin!.from('companies').update({
        admin_invite_status: 'sent',
        admin_invite_error: null,
        admin_invited_at: new Date().toISOString(),
      }).eq('id', platformAdminCompanyId);
      if (statusError) console.error('Unable to record company administrator invitation status:', statusError);
    };

    const [userLimit, ipLimit] = await Promise.all([
      rateLimit('invite:user:' + caller.id, 10, 60 * 60 * 1000),
      rateLimit('invite:ip:' + getClientIP(req), 30, 60 * 60 * 1000),
    ]);
    const success = userLimit.success && ipLimit.success;
    const retryAfterMs = Math.max(userLimit.retryAfterMs, ipLimit.retryAfterMs);
    if (!success) {
      return NextResponse.json(
        { error: 'Too many invitation attempts. Please try again later.', retryAfterMs },
        { status: 429, headers: { 'Retry-After': String(Math.max(1, Math.ceil(retryAfterMs / 1000))) } },
      );
    }


    const invitationRedirectTo = getInvitationRedirectUrl();

    // If the first attempt created the Auth user but failed before creating its profile,
    // reuse that pending identity instead of creating a duplicate or deleting the account.
    const existingUser = await findAuthUserByEmail(admin, email);

    let authUserId: string;
    if (existingUser) {
      const { data: existingProfile, error: existingProfileError } = await admin
        .from('profiles')
        .select('id, company_id, role')
        .eq('id', existingUser.id)
        .maybeSingle();
      if (existingProfileError) throw existingProfileError;

      if (existingProfile) {
        if (existingProfile.company_id !== targetCompanyId || existingProfile.role !== requestedRole) {
          throw new Error('This email is already associated with another account. Contact platform support.');
        }
        await markPlatformInviteSent();
        return NextResponse.json({ success: true, alreadyOnboarded: true });
      }

      // Confirmed identities can be attached without another email. Pending identities
      // receive a fresh confirmation message before the missing tenant profile is added.
      if (!existingUser.email_confirmed_at) {
        const { error: resendError } = await admin.auth.resend({
          type: 'signup',
          email,
          options: { emailRedirectTo: invitationRedirectTo },
        });
        if (resendError) throw new Error('The account exists but its invitation could not be resent: ' + resendError.message);
      }
      authUserId = existingUser.id;
    } else {
      const { data: inviteData, error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, {
        redirectTo: invitationRedirectTo,
      });
      if (inviteError || !inviteData.user) throw inviteError || new Error('Unable to create the invitation.');
      authUserId = inviteData.user.id;
    }

    const { error: profileError } = await admin.from('profiles').insert({
      id: authUserId,
      email,
      role: requestedRole,
      department: requestedDepartment,
      company_id: targetCompanyId,
      is_platform_admin: false,
    });

    if (profileError) {
      // Keep the Auth identity so the next retry can safely complete the missing profile.
      throw new Error('The invitation email was initiated, but the company profile could not be completed. Retry the invitation.');
    }

    await markPlatformInviteSent();
    return NextResponse.json({ success: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'An unexpected error occurred while creating the invitation.';
    console.error('Invite API error:', message);
    if (admin && platformAdminCompanyId) {
      const { error: statusError } = await admin.from('companies').update({
        admin_invite_status: 'failed',
        admin_invite_error: message.slice(0, 1000),
      }).eq('id', platformAdminCompanyId);
      if (statusError) console.error('Unable to record failed company administrator invitation:', statusError);
    }
    return NextResponse.json(
      { error: 'The invitation could not be completed. Please retry or contact platform support.' },
      { status: 500 },
    );
  }
}
