import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function PATCH(req: Request) {
  try {
    const authorization = req.headers.get('authorization');

    if (!authorization?.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const token = authorization.slice('Bearer '.length).trim();
    if (!token) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!url || !serviceRoleKey) {
      return NextResponse.json(
        { error: 'Company administration is temporarily unavailable.' },
        { status: 503 }
      );
    }

    const admin = createClient(url, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: { user }, error: authError } = await admin.auth.getUser(token);

    if (authError || !user) {
      return NextResponse.json({ error: 'Invalid session' }, { status: 401 });
    }

    const { data: profile, error: profileError } = await admin
      .from('profiles')
      .select('is_platform_admin')
      .eq('id', user.id)
      .maybeSingle();

    if (profileError || profile?.is_platform_admin !== true) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    let body: unknown;

    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'A valid JSON request is required.' }, { status: 400 });
    }

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
    }

    const input = body as Record<string, unknown>;

    if (
      Object.keys(input).length !== 3 ||
      !['companyId', 'action', 'value'].every(key => key in input)
    ) {
      return NextResponse.json({ error: 'Invalid request fields.' }, { status: 400 });
    }

    const companyId = input.companyId;
    const action = input.action;
    const value = input.value;

    if (typeof companyId !== 'string' || !UUID_PATTERN.test(companyId)) {
      return NextResponse.json({ error: 'A valid company is required.' }, { status: 400 });
    }

    let updates: { status?: string; subscription_tier?: string };

    if (action === 'status' && ['Active', 'Suspended'].includes(value as string)) {
      updates = { status: value as string };
    } else if (
      action === 'subscription_tier' &&
      ['Basic', 'Pro', 'Enterprise'].includes(value as string)
    ) {
      updates = { subscription_tier: value as string };
    } else {
      return NextResponse.json({ error: 'The requested company update is not permitted.' }, { status: 400 });
    }

    const { data: company, error: updateError } = await admin
      .from('companies')
      .update(updates)
      .eq('id', companyId)
      .select('id')
      .maybeSingle();

    if (updateError) {
      console.error('Platform company update failed:', updateError);
      return NextResponse.json({ error: 'Unable to update the company.' }, { status: 500 });
    }

    if (!company) {
      return NextResponse.json({ error: 'Company not found.' }, { status: 404 });
    }

    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    console.error('Platform company API error:', error);
    return NextResponse.json({ error: 'An unexpected error occurred.' }, { status: 500 });
  }
}


const DELETION_STORAGE_BUCKET = 'shipment-documents';
const DELETION_PAGE_SIZE = 1000;
const DELETION_BATCH_SIZE = 100;

type CompanyDeletionJob = {
  id: string;
  company_id: string;
  company_name: string;
  auth_user_ids: string[];
  status: string;
};

async function requirePlatformAdmin(req: Request) {
  const authorization = req.headers.get('authorization');
  if (!authorization?.startsWith('Bearer ')) {
    return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  }

  const token = authorization.slice('Bearer '.length).trim();
  if (!token) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) {
    return { error: NextResponse.json({ error: 'Company administration is temporarily unavailable.' }, { status: 503 }) };
  }

  const admin = createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: { user }, error: authError } = await admin.auth.getUser(token);
  if (authError || !user) {
    return { error: NextResponse.json({ error: 'Invalid session' }, { status: 401 }) };
  }

  const { data: profile, error: profileError } = await admin
    .from('profiles')
    .select('is_platform_admin')
    .eq('id', user.id)
    .maybeSingle();

  if (profileError || profile?.is_platform_admin !== true) {
    return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) };
  }

  return { admin, user };
}

async function collectCompanyStorageFiles(
  admin: ReturnType<typeof createClient>,
  folder: string,
  depth = 0,
): Promise<string[]> {
  if (depth > 20) throw new Error('Company storage folder nesting is unexpectedly deep.');

  const files: string[] = [];
  for (let offset = 0; ; offset += DELETION_PAGE_SIZE) {
    const { data, error } = await admin.storage.from(DELETION_STORAGE_BUCKET).list(folder, {
      limit: DELETION_PAGE_SIZE,
      offset,
      sortBy: { column: 'name', order: 'asc' },
    });
    if (error) throw new Error('Unable to enumerate company files: ' + error.message);

    const entries = data || [];
    for (const entry of entries) {
      const path = folder + '/' + entry.name;
      if (entry.id === null) {
        files.push(...await collectCompanyStorageFiles(admin, path, depth + 1));
      } else {
        files.push(path);
      }
    }
    if (entries.length < DELETION_PAGE_SIZE) break;
  }
  return files;
}

async function runCompanyDeletionCleanup(
  admin: ReturnType<typeof createClient>,
  job: CompanyDeletionJob,
) {
  const failures: string[] = [];

  try {
    const files = await collectCompanyStorageFiles(admin, job.company_id);
    for (let index = 0; index < files.length; index += DELETION_BATCH_SIZE) {
      const { error } = await admin.storage
        .from(DELETION_STORAGE_BUCKET)
        .remove(files.slice(index, index + DELETION_BATCH_SIZE));
      if (error) throw new Error(error.message);
    }
  } catch (error) {
    failures.push('Company files: ' + (error instanceof Error ? error.message : 'cleanup failed.'));
  }

  for (const userId of job.auth_user_ids || []) {
    const { data, error: lookupError } = await admin.auth.admin.getUserById(userId);
    if (lookupError) {
      if (lookupError.status === 404 || /not found|does not exist/i.test(lookupError.message)) continue;
      failures.push('Account ' + userId + ': ' + lookupError.message);
      continue;
    }
    if (!data.user) continue;

    const { error: deleteError } = await admin.auth.admin.deleteUser(userId);
    if (deleteError) failures.push('Account ' + userId + ': ' + deleteError.message);
  }

  const failure = failures.length ? failures.join(' ') : null;
  const rpc = admin.rpc as unknown as (
    functionName: string,
    args: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message: string } | null }>;
  const { error: finishError } = await rpc('finish_company_deletion', {
    p_job_id: job.id,
    p_error: failure,
  });

  if (finishError) {
    console.error('Unable to record company deletion cleanup status:', finishError);
    return { completed: false, error: failure || 'Cleanup ran, but its final status could not be recorded. Retry cleanup.' };
  }
  return { completed: !failure, error: failure };
}

export async function GET(req: Request) {
  const auth = await requirePlatformAdmin(req);
  if ('error' in auth) return auth.error;

  const { data, error } = await auth.admin.rpc('list_company_deletion_jobs');
  if (error) {
    console.error('Unable to list company deletion cleanup jobs:', error);
    return NextResponse.json({ error: 'Unable to load company deletion follow-up.' }, { status: 500 });
  }
  return NextResponse.json({ jobs: Array.isArray(data) ? data : [] });
}

export async function DELETE(req: Request) {
  const auth = await requirePlatformAdmin(req);
  if ('error' in auth) return auth.error;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'A valid JSON request is required.' }, { status: 400 });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }

  const input = body as Record<string, unknown>;
  if (
    Object.keys(input).length !== 2 ||
    typeof input.companyId !== 'string' ||
    !UUID_PATTERN.test(input.companyId) ||
    typeof input.confirmationName !== 'string' ||
    !input.confirmationName.trim()
  ) {
    return NextResponse.json({ error: 'A company ID and exact company-name confirmation are required.' }, { status: 400 });
  }

  const { data: company, error: companyError } = await auth.admin
    .from('companies')
    .select('id, name')
    .eq('id', input.companyId)
    .maybeSingle();

  if (companyError) {
    console.error('Unable to verify company before deletion:', companyError);
    return NextResponse.json({ error: 'Unable to verify the selected company.' }, { status: 500 });
  }
  if (!company) return NextResponse.json({ error: 'Company not found.' }, { status: 404 });
  if (company.name !== input.confirmationName.trim()) {
    return NextResponse.json({ error: 'The company name confirmation does not match.' }, { status: 409 });
  }

  const { data: job, error: deleteError } = await auth.admin.rpc('begin_company_deletion', {
    p_company_id: company.id,
    p_actor_id: auth.user.id,
  });

  if (deleteError || !job || typeof job !== 'object' || !('id' in job)) {
    console.error('Unable to begin company deletion:', deleteError);
    return NextResponse.json({ error: 'The company could not be deleted. No cleanup was started.' }, { status: 500 });
  }

  const cleanup = await runCompanyDeletionCleanup(auth.admin as unknown as ReturnType<typeof createClient>, job as CompanyDeletionJob);
  if (!cleanup.completed) {
    return NextResponse.json({
      success: true,
      cleanupPending: true,
      jobId: (job as CompanyDeletionJob).id,
      companyName: company.name,
      warning: 'The company record was deleted, but some related files or sign-in accounts still need cleanup.',
      error: cleanup.error,
    }, { status: 202 });
  }

  return NextResponse.json({ success: true, companyName: company.name, cleanupCompleted: true });
}

export async function POST(req: Request) {
  const auth = await requirePlatformAdmin(req);
  if ('error' in auth) return auth.error;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'A valid JSON request is required.' }, { status: 400 });
  }

  if (
    !body ||
    typeof body !== 'object' ||
    Array.isArray(body) ||
    Object.keys(body).length !== 2 ||
    (body as Record<string, unknown>).action !== 'retry_cleanup' ||
    typeof (body as Record<string, unknown>).jobId !== 'string' ||
    !UUID_PATTERN.test((body as Record<string, unknown>).jobId as string)
  ) {
    return NextResponse.json({ error: 'A valid cleanup retry request is required.' }, { status: 400 });
  }

  const jobId = (body as Record<string, string>).jobId;
  const { data: job, error: claimError } = await auth.admin.rpc('claim_company_deletion', {
    p_job_id: jobId,
  });

  if (claimError) {
    console.error('Unable to claim company deletion cleanup:', claimError);
    return NextResponse.json({ error: 'Unable to retry company cleanup.' }, { status: 500 });
  }
  if (!job || typeof job !== 'object' || !('id' in job)) {
    return NextResponse.json({ error: 'This cleanup job is not available for retry yet.' }, { status: 409 });
  }

  const cleanup = await runCompanyDeletionCleanup(auth.admin as unknown as ReturnType<typeof createClient>, job as CompanyDeletionJob);
  if (!cleanup.completed) {
    return NextResponse.json({ success: false, cleanupPending: true, jobId, error: cleanup.error }, { status: 202 });
  }
  return NextResponse.json({ success: true, cleanupCompleted: true, jobId });
}
