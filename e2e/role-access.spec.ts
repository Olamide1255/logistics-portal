import { expect, test, type Page } from '@playwright/test';

type RoleAccount = {
  role: string;
  email?: string;
  password?: string;
  allowedLinks: string[];
  deniedLinks: string[];
};

async function signIn(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: /sign in/i }).click();
}

const accounts: RoleAccount[] = [
  {
    role: 'Super Admin',
    email: process.env.E2E_ROLE_SUPER_ADMIN_EMAIL,
    password: process.env.E2E_ROLE_SUPER_ADMIN_PASSWORD,
    allowedLinks: ['Register', 'Reports', 'Clients', 'Employees', 'Company Settings', 'Audit Logs'],
    deniedLinks: [],
  },
  {
    role: 'Customer Service',
    email: process.env.E2E_ROLE_CUSTOMER_SERVICE_EMAIL,
    password: process.env.E2E_ROLE_CUSTOMER_SERVICE_PASSWORD,
    allowedLinks: ['Register'],
    deniedLinks: ['Reports', 'Clients', 'Employees', 'Company Settings', 'Audit Logs'],
  },
  {
    role: 'Finance',
    email: process.env.E2E_ROLE_FINANCE_EMAIL,
    password: process.env.E2E_ROLE_FINANCE_PASSWORD,
    allowedLinks: ['Reports', 'Clients'],
    deniedLinks: ['Register', 'Employees', 'Company Settings', 'Audit Logs'],
  },
  {
    role: 'Freight',
    email: process.env.E2E_ROLE_FREIGHT_EMAIL,
    password: process.env.E2E_ROLE_FREIGHT_PASSWORD,
    allowedLinks: ['Register'],
    deniedLinks: ['Reports', 'Clients', 'Employees', 'Company Settings', 'Audit Logs'],
  },
  {
    role: 'RFS',
    email: process.env.E2E_ROLE_RFS_EMAIL,
    password: process.env.E2E_ROLE_RFS_PASSWORD,
    allowedLinks: [],
    deniedLinks: ['Register', 'Reports', 'Clients', 'Employees', 'Company Settings', 'Audit Logs'],
  },
  {
    role: 'Operations',
    email: process.env.E2E_ROLE_OPERATIONS_EMAIL,
    password: process.env.E2E_ROLE_OPERATIONS_PASSWORD,
    allowedLinks: [],
    deniedLinks: ['Register', 'Reports', 'Clients', 'Employees', 'Company Settings', 'Audit Logs'],
  },
];

for (const account of accounts) {
  test(`${account.role} sees only the permitted tenant navigation and screens`, async ({ page }) => {
    test.skip(
      !account.email || !account.password,
      `Dedicated production ${account.role} test credentials are not configured.`
    );

    await signIn(page, account.email!, account.password!);
    await expect(page).toHaveURL(/\/dashboard(?:$|[/?#])/);

    for (const label of account.allowedLinks) {
      await expect(page.getByRole('link', { name: label, exact: true })).toBeVisible();
    }
    for (const label of account.deniedLinks) {
      await expect(page.getByRole('link', { name: label, exact: true })).toHaveCount(0);
    }

    await page.goto('/dashboard/shipments');
    await expect(page.getByRole('heading', { name: 'All Shipments' })).toBeVisible();

    if (account.role === 'Super Admin') {
      await page.goto('/dashboard/employees');
      await expect(page.getByRole('heading', { name: 'Employee Management' })).toBeVisible();
      await page.goto('/dashboard/admin');
      await expect(page).toHaveURL(/\/dashboard\/employees$/);
      await expect(page.getByRole('heading', { name: 'Employee Management' })).toBeVisible();
      await page.goto('/dashboard/settings');
      await expect(page.getByText(/Access Denied/i)).toHaveCount(0);
      await expect(page.getByText(/Company Settings/i).first()).toBeVisible();
      await page.goto('/dashboard/reports');
      await expect(page.getByRole('heading', { name: 'Reports centre' })).toBeVisible();
      await page.goto('/dashboard/clients');
      await expect(page.getByRole('heading', { name: 'Client Reports' })).toBeVisible();
      await page.goto('/dashboard/audit-logs');
      await expect(page.getByRole('heading', { name: 'Company Audit History' })).toBeVisible();
    }

    if (account.role === 'Finance') {
      await page.goto('/dashboard/reports');
      await expect(page.getByRole('heading', { name: 'Reports centre' })).toBeVisible();
      await page.goto('/dashboard/clients');
      await expect(page.getByRole('heading', { name: 'Client Reports' }).first()).toBeVisible();
    }

    if (account.role === 'Customer Service' || account.role === 'Freight') {
      await page.goto('/dashboard/register');
      await expect(page.getByRole('heading', { name: 'Register New Shipment' })).toBeVisible();
    }

    if (account.role === 'RFS' || account.role === 'Operations') {
      await page.goto('/dashboard/register');
      await expect(page.getByRole('heading', { name: 'Access Denied' })).toBeVisible();
    }

    if (!['Finance', 'Super Admin'].includes(account.role)) {
      await page.goto('/dashboard/reports');
      await expect(page.getByRole('heading', { name: 'Access restricted' })).toBeVisible();
      await page.goto('/dashboard/clients');
      await expect(page.getByRole('heading', { name: 'Access restricted' })).toBeVisible();
    }
  });
}

test('Platform Admin stays in the platform console and cannot enter tenant screens', async ({ page }) => {
  const email = process.env.E2E_ROLE_PLATFORM_ADMIN_EMAIL;
  const password = process.env.E2E_ROLE_PLATFORM_ADMIN_PASSWORD;
  test.skip(!email || !password, 'Dedicated production Platform Admin test credentials are not configured.');

  await signIn(page, email!, password!);
  await expect(page).toHaveURL(/\/platform(?:$|[/?#])/);
  await expect(page.getByRole('heading', { name: 'SaaS Dashboard' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'SaaS Dashboard' })).toBeVisible();
  await expect(page.locator('#onboard-company')).toBeVisible();
  await expect(page.locator('#tenant-companies')).toBeVisible();

  await page.goto('/dashboard/shipments');
  await expect(page).toHaveURL(/\/platform(?:$|[/?#])/);
  await expect(page.getByRole('heading', { name: 'SaaS Dashboard' })).toBeVisible();
});
