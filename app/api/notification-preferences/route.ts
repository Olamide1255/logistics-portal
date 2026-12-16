import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';

function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) {
    throw new Error('Notification preference service is not configured.');
  }
  return createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export async function POST(req: Request) {
  try {
    const authorization = req.headers.get('authorization');
    if (!authorization?.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const token = authorization.slice('Bearer '.length).trim();
    if (!token) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const admin = getAdminClient();
    const {
      data: { user },
      error: authError,
    } = await admin.auth.getUser(token);

    if (authError || !user) {
      return NextResponse.json({ error: 'Invalid session' }, { status: 401 });
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'A valid JSON request is required.' }, { status: 400 });
    }

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Notification preferences are required.' }, { status: 400 });
    }

    const input = body as Record<string, unknown>;
    if (
      typeof input.sound_alerts !== 'boolean' ||
      typeof input.push_notifications !== 'boolean' ||
      typeof input.email_notifications !== 'boolean'
    ) {
      return NextResponse.json({ error: 'Both notification preferences must be boolean values.' }, { status: 400 });
    }

    const { data: profile, error: profileError } = await admin
      .from('profiles')
      .select('company_id, role, is_platform_admin')
      .eq('id', user.id)
      .maybeSingle();

    const tenantRoles = ['Super Admin', 'Customer Service', 'Finance', 'Freight', 'Operations', 'RFS'];
    if (
      profileError ||
      !profile ||
      !profile.company_id ||
      profile.is_platform_admin === true ||
      !tenantRoles.includes(profile.role)
    ) {
      return NextResponse.json({ error: 'An active tenant employee profile is required.' }, { status: 403 });
    }

    const { data: company, error: companyError } = await admin
      .from('companies')
      .select('status')
      .eq('id', profile.company_id)
      .maybeSingle();

    if (companyError || company?.status !== 'Active') {
      return NextResponse.json({ error: 'Your company account is not active.' }, { status: 403 });
    }

    const { data: updated, error: updateError } = await admin
      .from('profiles')
      .update({
        sound_alerts: input.sound_alerts,
        push_notifications: input.push_notifications,
        email_notifications: input.email_notifications,
      })
      .eq('id', user.id)
      .eq('company_id', profile.company_id)
      .select('id')
      .maybeSingle();

    if (updateError || !updated) {
      return NextResponse.json({ error: 'Unable to save notification preferences.' }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error(
      'Notification preference update failed:',
      error instanceof Error ? error.message : 'Unknown error',
    );
    return NextResponse.json({ error: 'Notification preferences are temporarily unavailable.' }, { status: 500 });
  }
}
