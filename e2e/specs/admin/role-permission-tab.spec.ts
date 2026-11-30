import { test, expect, type APIRequestContext } from '@playwright/test';
import { cleanDatabase, getPrismaClient } from '../../fixtures/database';
import { createTestUser } from '../../fixtures/auth.fixtures';
import { loginAsUser } from '../../helpers/auth-actions';
import { API_BASE_URL } from '../../config';
import { loginViaApi } from '../../helpers/auth-api';

/**
 * ユーザー管理画面の権限タブ（ロールへの権限の割り当て）と、管理メニューのロール管理・権限管理のE2Eテスト
 *
 * 既存の不具合の是正（2026-11-30）:
 * - 権限タブの「割り当て済み権限」が常に空だった（GET /api/v1/roles/:id/permissions を読んでいなかった）
 * - そのため割り当て済みの権限が「利用可能な権限」に残り、押すと「権限を追加しました」と出た
 * - 管理メニューのロール管理・権限管理は「今後実装予定」の仮の画面だった。ユーザー管理画面の該当のタブへ移す
 *
 * @requirement user-authentication/REQ-19.1 システム管理者がロールに権限を追加しロール・権限の紐付けを保存
 * @requirement user-authentication/REQ-19.3 システム管理者がロールから権限を削除し紐付けを削除
 * @requirement user-authentication/REQ-19.4 システム管理者がロールの権限一覧を取得し全ての割り当てられた権限を返す
 * @requirement user-authentication/REQ-28.38 ロール管理リンククリック → ユーザー管理画面のロールタブへ遷移
 * @requirement user-authentication/REQ-28.39 権限管理リンククリック → ユーザー管理画面の権限タブへ遷移
 */
test.describe('ユーザー管理画面の権限タブ', () => {
  test.describe.configure({ mode: 'serial' });

  let accessToken: string;

  test.beforeEach(async ({ context, request }) => {
    await context.clearCookies();
    await cleanDatabase();
    await createTestUser('ADMIN_USER');
    accessToken = (await loginViaApi(request, 'ADMIN_USER')).accessToken;
  });

  async function createRoleWithPermission(
    request: APIRequestContext,
    name: string,
    permission: { resource: string; action: string }
  ) {
    const prisma = getPrismaClient();
    const createResponse = await request.post(`${API_BASE_URL}/api/v1/roles`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      data: { name, description: '権限タブの確かめ用', priority: 10 },
    });
    expect(createResponse.ok()).toBeTruthy();
    const role = (await createResponse.json()) as { id: string };

    const assignedPermission = await prisma.permission.findFirst({ where: permission });
    expect(assignedPermission).not.toBeNull();
    const assignResponse = await request.post(
      `${API_BASE_URL}/api/v1/roles/${role.id}/permissions`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
        data: { permissionId: assignedPermission!.id },
      }
    );
    expect(assignResponse.ok()).toBeTruthy();
    return role;
  }

  /**
   * 要件19.4: ロールを選ぶと割り当て済みの権限を出し、利用可能な権限からは除く
   * @requirement user-authentication/REQ-19.4
   *
   * 判定根拠: API で adr:read を割り当てたロールを画面で選び、「adr:readを削除」が出て「adr:readを追加」が出ないことを主張している。
   */
  test('ロールを選ぶと割り当て済みの権限を表示し、利用可能な権限から除く', async ({
    page,
    request,
  }) => {
    const roleName = `Permission Tab Role ${Date.now()}`;
    await createRoleWithPermission(request, roleName, { resource: 'adr', action: 'read' });

    await loginAsUser(page, 'ADMIN_USER');
    await page.goto('/admin/users?tab=permissions');

    const roleSelect = page.getByLabel('ロールを選択:');
    await expect(roleSelect.locator('option', { hasText: roleName })).toHaveCount(1);
    await roleSelect.selectOption({ label: roleName });

    await expect(page.getByRole('button', { name: 'adr:readを削除' })).toBeVisible();
    await expect(page.getByText('権限が割り当てられていません')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'adr:readを追加' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'adr:createを追加' })).toBeVisible();
  });

  /**
   * 要件19.1・19.3: 画面から権限を足すと割り当て済みに移り、外すと利用可能な権限へ戻る
   * @requirement user-authentication/REQ-19.1 @requirement user-authentication/REQ-19.3
   *
   * 判定根拠: 画面で adr:create を足して「adr:createを削除」が出て DB に紐付けが入り、
   * 確認に了承して外すと「adr:createを追加」に戻り DB の紐付けが消えることを主張している。
   */
  test('画面から権限を足すと割り当て済みに出し、外すと利用可能な権限へ戻す', async ({
    page,
    request,
  }) => {
    const prisma = getPrismaClient();
    const roleName = `Permission Tab Edit Role ${Date.now()}`;
    const role = await createRoleWithPermission(request, roleName, {
      resource: 'adr',
      action: 'read',
    });
    const adrCreate = await prisma.permission.findFirst({
      where: { resource: 'adr', action: 'create' },
    });
    expect(adrCreate).not.toBeNull();

    await loginAsUser(page, 'ADMIN_USER');
    await page.goto('/admin/users?tab=permissions');
    const roleSelect = page.getByLabel('ロールを選択:');
    await expect(roleSelect.locator('option', { hasText: roleName })).toHaveCount(1);
    await roleSelect.selectOption({ label: roleName });
    await expect(page.getByRole('button', { name: 'adr:readを削除' })).toBeVisible();

    // 足す
    await page.getByRole('button', { name: 'adr:createを追加' }).click();
    await expect(page.getByText('権限を追加しました')).toBeVisible();
    await expect(page.getByRole('button', { name: 'adr:createを削除' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'adr:createを追加' })).toHaveCount(0);
    await expect
      .poll(() =>
        prisma.rolePermission.count({ where: { roleId: role.id, permissionId: adrCreate!.id } })
      )
      .toBe(1);

    // 外す（確認のダイアログに了承する）
    page.once('dialog', (dialog) => {
      expect(dialog.message()).toBe('この権限を削除してもよろしいですか？');
      void dialog.accept();
    });
    await page.getByRole('button', { name: 'adr:createを削除' }).click();
    await expect(page.getByText('権限を削除しました')).toBeVisible();
    await expect(page.getByRole('button', { name: 'adr:createを追加' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'adr:createを削除' })).toHaveCount(0);
    await expect
      .poll(() =>
        prisma.rolePermission.count({ where: { roleId: role.id, permissionId: adrCreate!.id } })
      )
      .toBe(0);
    // 外していない adr:read は残る
    await expect(page.getByRole('button', { name: 'adr:readを削除' })).toBeVisible();

    // 最後の adr:read も外すと、割り当てが無い表示になり adr:read は利用可能な権限へ戻る
    page.once('dialog', (dialog) => void dialog.accept());
    await page.getByRole('button', { name: 'adr:readを削除' }).click();
    await expect(page.getByText('権限が割り当てられていません')).toBeVisible();
    await expect(page.getByRole('button', { name: 'adr:readを追加' })).toBeVisible();
    await expect.poll(() => prisma.rolePermission.count({ where: { roleId: role.id } })).toBe(0);
  });

  /**
   * 要件28.38: 管理メニューのロール管理でユーザー管理画面のロールタブを開く
   * @requirement user-authentication/REQ-28.38
   *
   * 判定根拠: admin-menu-roles を実際にクリックし、URL が /admin/users?tab=roles になり、ロールタブが選ばれていることを主張している。
   */
  test('管理メニューのロール管理でユーザー管理画面のロールタブを開く', async ({ page }) => {
    await loginAsUser(page, 'ADMIN_USER');
    await page.goto('/dashboard');
    await page.waitForURL(/\/dashboard/);

    await page.getByRole('button', { name: '管理メニュー' }).click();
    await page.getByTestId('admin-menu-roles').click();

    await expect(page).toHaveURL(/\/admin\/users\?tab=roles$/);
    await expect(page.getByRole('tab', { name: 'ロールタブ' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
  });

  /**
   * 要件28.39: 管理メニューの権限管理でユーザー管理画面の権限タブを開く
   * @requirement user-authentication/REQ-28.39
   *
   * 判定根拠: admin-menu-permissions を実際にクリックし、URL が /admin/users?tab=permissions になり、
   * 権限タブが選ばれてロールの選択が出ることを主張している。
   */
  test('管理メニューの権限管理でユーザー管理画面の権限タブを開く', async ({ page }) => {
    await loginAsUser(page, 'ADMIN_USER');
    await page.goto('/dashboard');
    await page.waitForURL(/\/dashboard/);

    await page.getByRole('button', { name: '管理メニュー' }).click();
    await page.getByTestId('admin-menu-permissions').click();

    await expect(page).toHaveURL(/\/admin\/users\?tab=permissions$/);
    await expect(page.getByRole('tab', { name: '権限タブ' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    await expect(page.getByLabel('ロールを選択:')).toBeVisible();
  });

  /**
   * 旧 URL（/admin/roles・/admin/permissions）はユーザー管理画面の該当のタブへ移す
   * @requirement user-authentication/REQ-28.38 @requirement user-authentication/REQ-28.39
   *
   * 判定根拠: 旧 URL を直接開き、URL が該当の ?tab に替わり、そのタブが選ばれていることを主張している。
   */
  test('旧 URL を開くとユーザー管理画面の該当のタブへ移す', async ({ page }) => {
    await loginAsUser(page, 'ADMIN_USER');

    await page.goto('/admin/roles');
    await expect(page).toHaveURL(/\/admin\/users\?tab=roles$/);
    await expect(page.getByRole('tab', { name: 'ロールタブ' })).toHaveAttribute(
      'aria-selected',
      'true'
    );

    await page.goto('/admin/permissions');
    await expect(page).toHaveURL(/\/admin\/users\?tab=permissions$/);
    await expect(page.getByRole('tab', { name: '権限タブ' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
  });
});
