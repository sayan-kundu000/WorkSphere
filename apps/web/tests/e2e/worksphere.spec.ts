import { expect, test } from '@playwright/test';

test('WorkSphere full UI journey: login, analytics, 409 concurrency guard, and tenant isolation', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'WorkSphere' })).toBeVisible();

  // 1. Login as Acme Org Owner
  await page.getByRole('button', { name: /Org Owner \(Acme\)/i }).click();
  await expect(page.getByText('Delivery Health Score')).toBeVisible();
  await expect(page.getByText('Acme Cloud Corp (enterprise)')).toBeVisible();

  // 2. Navigate to Tasks & Concurrency via NextJS App Router link and test 409 Optimistic Concurrency Guard in TaskDrawer
  await page.getByRole('link', { name: /Tasks & Concurrency/i }).first().click();
  await expect(page).toHaveURL(/\/tasks/, { timeout: 15000 });
  await page.getByRole('button', { name: 'Inspect' }).first().click();
  await expect(page.getByText('Immutable Activity Timeline')).toBeVisible({ timeout: 10000 });

  // Bump version once cleanly via Task Status (works repeatedly regardless of current status), then trigger stale 409 test
  const statusSelect = page.getByLabel('Task Status');
  const currentStatus = await statusSelect.inputValue();
  await statusSelect.selectOption(currentStatus === 'in_review' ? 'in_progress' : 'in_review');
  await expect(page.getByText(/Version v[2-9]/i)).toBeVisible({ timeout: 10000 });

  await page.getByRole('button', { name: /Test Stale 409 Guard/i }).click();
  await expect(page.getByText(/Optimistic Concurrency Guard Triggered \(409 Conflict\)/i)).toBeVisible();

  await page.getByRole('button', { name: 'Close task drawer' }).click();

  // 3. Sign out and verify Nova Health Labs tenant isolation
  await page.getByRole('button', { name: /Sign Out & Revoke Token/i }).click();
  await page.getByRole('button', { name: /Nova Health Owner/i }).click();
  await expect(page.getByText('Nova Health Labs (pro)')).toBeVisible();
  await expect(page.getByText('HIPAA Vault Migration')).toBeVisible();
  await expect(page.getByText('Zero-Trust Auth & RBAC Rollout')).toHaveCount(0);
});
