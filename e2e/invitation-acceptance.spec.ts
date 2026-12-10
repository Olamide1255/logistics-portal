import { expect, test, type Page } from '@playwright/test';

const INVITEE = {
  id: 'b2f0d4f7-3b8c-4a61-9c12-9b7f4f3d2a10',
  email: 'invitee@logiflow.test',
};

function makeAccessToken() {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    aud: 'authenticated',
    role: 'authenticated',
    sub: INVITEE.id,
    email: INVITEE.email,
    exp: now + 60 * 60,
    iat: now,
    app_metadata: { provider: 'email', providers: ['email'] },
    user_metadata: {},
  })).toString('base64url');

  // The browser tests mock Supabase's user endpoint; the signature is not used.
  return `${header}.${payload}.browser-test-signature`;
}

async function mockInviteSession(page: Page, profileExists = true) {
  const user = {
    id: INVITEE.id,
    aud: 'authenticated',
    role: 'authenticated',
    email: INVITEE.email,
    email_confirmed_at: new Date().toISOString(),
    created_at: new Date().toISOString(),
    app_metadata: { provider: 'email', providers: ['email'] },
    user_metadata: {},
    identities: [],
    is_anonymous: false,
  };

  await page.route('**/auth/v1/user**', async (route) => {
    const method = route.request().method();
    if (method === 'DELETE') {
      await route.fulfill({ status: 204, body: '' });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(user),
    });
  });

  await page.route('**/rest/v1/profiles**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(profileExists ? [{
        id: INVITEE.id,
        email: INVITEE.email,
        role: 'Customer Service',
        company_id: 'd0e1b9c3-6a27-4d8b-a42f-2e2a9d8e7c11',
        is_platform_admin: false,
      }] : []),
    });
  });

  const token = makeAccessToken();
  return `/auth/callback?flow=invite#access_token=${token}&token_type=bearer&expires_in=3600&refresh_token=browser-test-refresh-token&type=invite`;
}

test.describe('Invitation acceptance browser journey', () => {
  test('verifies invite session, sets password, and enters the assigned workspace', async ({ page }) => {
    const callbackPath = await mockInviteSession(page);

    await page.goto(callbackPath);

    await expect(page).toHaveURL(/\/accept-invite$/);
    await expect(page.getByRole('heading', { name: 'Accept your invitation' })).toBeVisible();
    await expect(page.getByText(INVITEE.email)).toBeVisible();

    // Dismiss optional analytics consent so it cannot intercept the form submit.
    const rejectOptional = page.getByRole('button', { name: 'Reject optional' });
    if (await rejectOptional.isVisible().catch(() => false)) {
      await rejectOptional.click();
    }

    await page.getByLabel('Create password').fill('A-Strong-Test-Password-2026!');
    await page.getByLabel('Confirm password').fill('A-Strong-Test-Password-2026!');

    const passwordUpdate = page.waitForRequest((request) =>
      request.url().includes('/auth/v1/user') && request.method() === 'PUT'
    );
    await page.getByRole('button', { name: 'Accept invitation' }).click();
    await passwordUpdate;

    await expect(page).toHaveURL(/\/dashboard$/);
    await expect.poll(() => page.evaluate(() =>
      window.sessionStorage.getItem('logiflow-invite-acceptance')
    )).toBeNull();
  });

  test('rejects an expired, reused, or sessionless invitation link', async ({ page }) => {
    await page.goto('/auth/callback?flow=invite#type=invite');

    await expect(page.getByRole('heading', { name: 'Link verification failed' })).toBeVisible();
    await expect(page.getByText(/missing its verification token/i)).toBeVisible();
  });

  test('does not treat an existing signed-in session as proof of an invitation', async ({ page }) => {
    await mockInviteSession(page);
    const accessToken = makeAccessToken();

    await page.addInitScript(({ token, invitee }) => {
      const now = Math.floor(Date.now() / 1000);
      window.localStorage.setItem('sb-wudpgqqicypdipxzsrgj-auth-token', JSON.stringify({
        access_token: token,
        refresh_token: 'pre-existing-session-refresh-token',
        token_type: 'bearer',
        expires_in: 3600,
        expires_at: now + 3600,
        user: {
          id: invitee.id,
          aud: 'authenticated',
          role: 'authenticated',
          email: invitee.email,
          email_confirmed_at: new Date().toISOString(),
          created_at: new Date().toISOString(),
          app_metadata: { provider: 'email', providers: ['email'] },
          user_metadata: {},
          identities: [],
          is_anonymous: false,
        },
      }));
    }, { token: accessToken, invitee: INVITEE });

    await page.goto('/auth/callback?flow=invite#type=invite');

    await expect(page.getByRole('heading', { name: 'Link verification failed' })).toBeVisible();
    await expect(page.getByText(/missing its verification token/i)).toBeVisible();
    await expect(page).toHaveURL((url) => url.pathname === '/auth/callback' && url.searchParams.get('flow') === 'invite' && url.hash === '#type=invite');
  });

  test('routes a resent signup credential back through invitation acceptance', async ({ page }) => {
    const callbackPath = await mockInviteSession(page);
    await page.goto(callbackPath.replace('type=invite', 'type=signup'));

    await expect(page).toHaveURL(/\/accept-invite$/);
    await expect(page.getByRole('heading', { name: 'Accept your invitation' })).toBeVisible();
    await expect(page.getByLabel('Create password')).toBeVisible();
  });

  test('does not allow password setup when the invitation has no company profile', async ({ page }) => {
    const callbackPath = await mockInviteSession(page, false);

    await page.goto(callbackPath);

    await expect(page).toHaveURL(/\/accept-invite$/);
    await expect(
      page.getByText(/could not find the company access assigned to this invitation/i)
    ).toBeVisible();
    await expect(page.getByLabel('Create password')).toHaveCount(0);
  });

  test('keeps ordinary signup confirmation separate from invitation acceptance', async ({ page }) => {
    await mockInviteSession(page);

    const token = makeAccessToken();
    await page.goto(
      `/auth/callback#access_token=${token}&token_type=bearer&expires_in=3600&refresh_token=browser-test-refresh-token&type=signup`
    );

    await expect(page).toHaveURL(/\/login\?confirmed=1$/);
    await expect(page.getByText('Your email has been confirmed. You can now sign in.')).toBeVisible();
  });
});
