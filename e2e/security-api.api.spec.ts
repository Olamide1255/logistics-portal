import { expect, test } from '@playwright/test';

const TEST_COMPANY_ID = '00000000-0000-4000-8000-000000000001';

test('employee invitation endpoint rejects unauthenticated requests', async ({ request }) => {
  const response = await request.post('/api/invite', {
    data: {
      email: 'unauthorized@example.com',
      role: 'Super Admin',
      department: 'Management',
      companyId: TEST_COMPANY_ID,
    },
  });

  expect(response.status()).toBe(401);
});

test('company deletion endpoint rejects unauthenticated requests', async ({ request }) => {
  const response = await request.post('/api/delete-company', {
    data: { companyId: TEST_COMPANY_ID },
  });

  expect(response.status()).toBe(401);
});



test('platform company deletion endpoints reject unauthenticated requests', async ({ request }) => {
  const getResponse = await request.get('/api/platform/company');
  expect(getResponse.status()).toBe(401);

  const deleteResponse = await request.delete('/api/platform/company', {
    data: {
      companyId: TEST_COMPANY_ID,
      confirmationName: 'Unauthorized test company',
    },
  });
  expect(deleteResponse.status()).toBe(401);

  const retryResponse = await request.post('/api/platform/company', {
    data: { action: 'retry_cleanup', jobId: TEST_COMPANY_ID },
  });
  expect(retryResponse.status()).toBe(401);
});

test('public tracking logo endpoint rejects malformed tracking tokens', async ({ request }) => {
  const response = await request.get('/api/track/not-a-valid-token/logo');

  expect(response.status()).toBe(404);
});

test('personal notification preferences endpoint rejects unauthenticated requests', async ({ request }) => {
  const response = await request.post('/api/notification-preferences', {
    data: {
      sound_alerts: false,
      push_notifications: false,
    },
  });

  expect(response.status()).toBe(401);
});

test('personal notification preferences endpoint rejects an empty bearer token', async ({ request }) => {
  const response = await request.post('/api/notification-preferences', {
    headers: { Authorization: 'Bearer ' },
    data: {
      sound_alerts: false,
      push_notifications: false,
    },
  });

  expect(response.status()).toBe(401);
});
