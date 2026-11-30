/**
 * ユーザー管理画面のテスト
 *
 * 要件17: 動的ロール管理
 * 要件18: 権限管理
 * 要件19: ロールへの権限割り当て
 * 要件20: ユーザーへのロール割り当て
 * 要件21: 権限チェック機能
 */

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { UserManagement } from '../../pages/UserManagement';
import type { Role, Permission, UserWithRoles } from '../../types/role.types';

// API clientをモック
vi.mock('../../api/client', () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-search">{location.search}</div>;
}

/**
 * 画面はタブを URL の `?tab=` で持つので、ルーターの中で描く
 */
function renderUserManagement(initialEntry = '/admin/users') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <UserManagement />
      <LocationProbe />
    </MemoryRouter>
  );
}

describe('UserManagement Component', () => {
  const mockUsers: UserWithRoles[] = [
    {
      id: 'user-1',
      email: 'admin@example.com',
      displayName: 'Admin User',
      createdAt: '2025-01-01T00:00:00Z',
      roles: [
        {
          id: 'role-1',
          name: 'admin',
          description: '管理者',
          priority: 100,
          isSystem: true,
          createdAt: '2025-01-01T00:00:00Z',
        },
      ],
    },
    {
      id: 'user-2',
      email: 'user@example.com',
      displayName: 'Test User',
      createdAt: '2025-01-02T00:00:00Z',
      roles: [
        {
          id: 'role-2',
          name: 'user',
          description: '一般ユーザー',
          priority: 50,
          isSystem: true,
          createdAt: '2025-01-01T00:00:00Z',
        },
      ],
    },
  ];

  const mockRoles: Role[] = [
    {
      id: 'role-1',
      name: 'admin',
      description: '管理者',
      priority: 100,
      isSystem: true,
      userCount: 1,
      createdAt: '2025-01-01T00:00:00Z',
    },
    {
      id: 'role-2',
      name: 'user',
      description: '一般ユーザー',
      priority: 50,
      isSystem: true,
      userCount: 1,
      createdAt: '2025-01-01T00:00:00Z',
    },
    {
      id: 'role-3',
      name: 'manager',
      description: 'マネージャー',
      priority: 75,
      isSystem: false,
      userCount: 0,
      createdAt: '2025-01-01T00:00:00Z',
    },
  ];

  const mockPermissions: Permission[] = [
    {
      id: 'perm-1',
      resource: 'user',
      action: 'read',
      description: 'ユーザー読み取り',
    },
    {
      id: 'perm-2',
      resource: 'user',
      action: 'write',
      description: 'ユーザー書き込み',
    },
    {
      id: 'perm-3',
      resource: 'role',
      action: 'manage',
      description: 'ロール管理',
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('初期表示とタブ切り替え', () => {
    it('初期ロード時にユーザー、ロール、権限のデータを取得する', async () => {
      const { apiClient } = await import('../../api/client');
      vi.mocked(apiClient.get).mockImplementation((url: string) => {
        if (url.includes('/users')) return Promise.resolve(mockUsers);
        if (url.includes('/roles')) return Promise.resolve(mockRoles);
        if (url.includes('/permissions')) return Promise.resolve(mockPermissions);
        return Promise.resolve([]);
      });

      renderUserManagement();

      // 3つのAPIが呼ばれる
      await waitFor(() => {
        expect(apiClient.get).toHaveBeenCalledWith('/api/v1/users');
        expect(apiClient.get).toHaveBeenCalledWith('/api/v1/roles');
        expect(apiClient.get).toHaveBeenCalledWith('/api/v1/permissions');
      });
    });

    it('タブをクリックして切り替えられる（要件17-21）', async () => {
      const user = userEvent.setup();
      const { apiClient } = await import('../../api/client');
      vi.mocked(apiClient.get).mockImplementation((url: string) => {
        if (url.includes('/users')) return Promise.resolve(mockUsers);
        if (url.includes('/roles')) return Promise.resolve(mockRoles);
        if (url.includes('/permissions')) return Promise.resolve(mockPermissions);
        return Promise.resolve([]);
      });

      renderUserManagement();

      await waitFor(() => {
        expect(screen.getByText('admin@example.com')).toBeInTheDocument();
      });

      // ロールタブに切り替え
      const rolesTab = screen.getByLabelText('ロールタブ');
      await user.click(rolesTab);

      expect(screen.getByText('ロール一覧')).toBeInTheDocument();
      expect(screen.getByText('+ ロール作成')).toBeInTheDocument();

      // 権限タブに切り替え
      const permissionsTab = screen.getByLabelText('権限タブ');
      await user.click(permissionsTab);

      expect(screen.getByText('ロール・権限管理')).toBeInTheDocument();
    });
  });

  describe('ユーザータブ', () => {
    it('ユーザー一覧を表示する（要件20.1）', async () => {
      const { apiClient } = await import('../../api/client');
      vi.mocked(apiClient.get).mockImplementation((url: string) => {
        if (url.includes('/users')) return Promise.resolve(mockUsers);
        if (url.includes('/roles')) return Promise.resolve(mockRoles);
        if (url.includes('/permissions')) return Promise.resolve(mockPermissions);
        return Promise.resolve([]);
      });

      renderUserManagement();

      await waitFor(() => {
        expect(screen.getByText('admin@example.com')).toBeInTheDocument();
      });

      // ユーザー情報が表示される
      expect(screen.getByText('Admin User')).toBeInTheDocument();
      expect(screen.getByText('user@example.com')).toBeInTheDocument();
      expect(screen.getByText('Test User')).toBeInTheDocument();

      // ロール情報が表示される
      expect(screen.getAllByText('admin').length).toBeGreaterThan(0);
      expect(screen.getAllByText('user').length).toBeGreaterThan(0);
    });

    it('ユーザーにロールを追加できる（要件20.2）', async () => {
      const user = userEvent.setup();
      const { apiClient } = await import('../../api/client');

      // 初回データ取得
      vi.mocked(apiClient.get).mockImplementation((url: string) => {
        if (url.includes('/users')) return Promise.resolve(mockUsers);
        if (url.includes('/roles')) return Promise.resolve(mockRoles);
        if (url.includes('/permissions')) return Promise.resolve(mockPermissions);
        return Promise.resolve([]);
      });

      // ロール追加
      vi.mocked(apiClient.post).mockResolvedValue({ message: 'ロールを追加しました' });

      renderUserManagement();

      await waitFor(() => {
        expect(screen.getByText('admin@example.com')).toBeInTheDocument();
      });

      // ユーザーにロールを追加
      const roleSelects = screen.getAllByLabelText(/ロールを追加:/);
      await user.selectOptions(roleSelects[0]!, 'role-3'); // manager ロール

      // APIが呼ばれる
      await waitFor(() => {
        // API の契約（user-roles.routes.ts の roleIds: string[] 必須）に揃えて送る（タスク36.1）
        expect(apiClient.post).toHaveBeenCalledWith('/api/v1/users/user-1/roles', {
          roleIds: ['role-3'],
        });
      });

      // 成功メッセージが表示される
      await waitFor(() => {
        expect(screen.getByText('ロールを追加しました')).toBeInTheDocument();
      });
    });

    it('ユーザーからロールを削除できる（要件20.3）', async () => {
      const user = userEvent.setup();
      const { apiClient } = await import('../../api/client');

      // managerロールを持つユーザーを用意
      const usersWithManager: UserWithRoles[] = [
        {
          ...mockUsers[0]!,
          roles: [
            ...mockUsers[0]!.roles,
            mockRoles[2]!, // manager (isSystem: false)
          ],
        },
      ];

      vi.mocked(apiClient.get).mockImplementation((url: string) => {
        if (url.includes('/users')) return Promise.resolve(usersWithManager);
        if (url.includes('/roles')) return Promise.resolve(mockRoles);
        if (url.includes('/permissions')) return Promise.resolve(mockPermissions);
        return Promise.resolve([]);
      });

      vi.mocked(apiClient.delete).mockResolvedValue({ message: 'ロールを削除しました' });

      // window.confirm をモック
      vi.stubGlobal(
        'confirm',
        vi.fn(() => true)
      );

      renderUserManagement();

      await waitFor(() => {
        expect(screen.getByText('admin@example.com')).toBeInTheDocument();
      });

      // managerロールの削除ボタンをクリック
      const deleteButtons = screen.getAllByLabelText(/を削除/);
      const managerDeleteButton = deleteButtons.find((btn) =>
        btn.getAttribute('aria-label')?.includes('manager')
      );

      if (managerDeleteButton) {
        await user.click(managerDeleteButton);

        // 確認ダイアログが表示される
        expect(window.confirm).toHaveBeenCalled();

        // APIが呼ばれる
        await waitFor(() => {
          expect(apiClient.delete).toHaveBeenCalledWith('/api/v1/users/user-1/roles/role-3');
        });

        // 成功メッセージが表示される
        await waitFor(() => {
          expect(screen.getByText('ロールを削除しました')).toBeInTheDocument();
        });
      }

      vi.unstubAllGlobals();
    });

    it('システムロールは削除ボタンが表示されない（要件17.2）', async () => {
      const { apiClient } = await import('../../api/client');
      vi.mocked(apiClient.get).mockImplementation((url: string) => {
        if (url.includes('/users')) return Promise.resolve(mockUsers);
        if (url.includes('/roles')) return Promise.resolve(mockRoles);
        if (url.includes('/permissions')) return Promise.resolve(mockPermissions);
        return Promise.resolve([]);
      });

      renderUserManagement();

      await waitFor(() => {
        expect(screen.getByText('admin@example.com')).toBeInTheDocument();
      });

      // admin と user はシステムロールなので削除ボタンがない
      const deleteButtons = screen.queryAllByLabelText(/adminを削除/);
      expect(deleteButtons.length).toBe(0);
    });

    it('ユーザーがいない場合は空状態を表示する', async () => {
      const { apiClient } = await import('../../api/client');
      vi.mocked(apiClient.get).mockImplementation((url: string) => {
        if (url.includes('/users')) return Promise.resolve([]);
        if (url.includes('/roles')) return Promise.resolve(mockRoles);
        if (url.includes('/permissions')) return Promise.resolve(mockPermissions);
        return Promise.resolve([]);
      });

      renderUserManagement();

      await waitFor(() => {
        expect(screen.getByText('ユーザーがいません')).toBeInTheDocument();
      });
    });
  });

  describe('ロールタブ', () => {
    it('ロール一覧を表示する（要件17.1）', async () => {
      const user = userEvent.setup();
      const { apiClient } = await import('../../api/client');
      vi.mocked(apiClient.get).mockImplementation((url: string) => {
        if (url.includes('/users')) return Promise.resolve(mockUsers);
        if (url.includes('/roles')) return Promise.resolve(mockRoles);
        if (url.includes('/permissions')) return Promise.resolve(mockPermissions);
        return Promise.resolve([]);
      });

      renderUserManagement();

      await waitFor(() => {
        expect(screen.getByText('admin@example.com')).toBeInTheDocument();
      });

      // ロールタブに切り替え
      const rolesTab = screen.getByLabelText('ロールタブ');
      await user.click(rolesTab);

      // ロール一覧が表示される
      expect(screen.getByText('admin')).toBeInTheDocument();
      expect(screen.getByText('user')).toBeInTheDocument();
      expect(screen.getByText('manager')).toBeInTheDocument();

      // システムロールバッジが表示される
      const systemBadges = screen.getAllByText('システム');
      expect(systemBadges.length).toBe(2); // admin と user
    });

    it('ロール作成ダイアログを表示できる（要件17.3）', async () => {
      const user = userEvent.setup();
      const { apiClient } = await import('../../api/client');
      vi.mocked(apiClient.get).mockImplementation((url: string) => {
        if (url.includes('/users')) return Promise.resolve(mockUsers);
        if (url.includes('/roles')) return Promise.resolve(mockRoles);
        if (url.includes('/permissions')) return Promise.resolve(mockPermissions);
        return Promise.resolve([]);
      });

      renderUserManagement();

      await waitFor(() => {
        expect(screen.getByText('admin@example.com')).toBeInTheDocument();
      });

      // ロールタブに切り替え
      const rolesTab = screen.getByLabelText('ロールタブ');
      await user.click(rolesTab);

      // ロール作成ボタンをクリック
      const createButton = screen.getByLabelText('新しいロールを作成');
      await user.click(createButton);

      // ダイアログが表示される
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(screen.getByText('ロール作成')).toBeInTheDocument();
      expect(screen.getByLabelText('ロール名 *')).toBeInTheDocument();
      expect(screen.getByLabelText('説明')).toBeInTheDocument();
      expect(screen.getByLabelText('優先順位 (0-100)')).toBeInTheDocument();
    });

    it('ロールを作成できる（要件17.3）', async () => {
      const user = userEvent.setup();
      const { apiClient } = await import('../../api/client');
      vi.mocked(apiClient.get).mockImplementation((url: string) => {
        if (url.includes('/users')) return Promise.resolve(mockUsers);
        if (url.includes('/roles')) return Promise.resolve(mockRoles);
        if (url.includes('/permissions')) return Promise.resolve(mockPermissions);
        return Promise.resolve([]);
      });

      vi.mocked(apiClient.post).mockResolvedValue({
        id: 'role-4',
        name: 'developer',
        description: '開発者',
        priority: 60,
        isSystem: false,
      });

      renderUserManagement();

      await waitFor(() => {
        expect(screen.getByText('admin@example.com')).toBeInTheDocument();
      });

      // ロールタブに切り替え
      const rolesTab = screen.getByLabelText('ロールタブ');
      await user.click(rolesTab);

      // ロール作成ボタンをクリック
      const createButton = screen.getByLabelText('新しいロールを作成');
      await user.click(createButton);

      // フォームに入力
      const nameInput = screen.getByLabelText('ロール名 *');
      const descriptionInput = screen.getByLabelText('説明');
      const priorityInput = screen.getByLabelText('優先順位 (0-100)');

      await user.clear(nameInput);
      await user.type(nameInput, 'developer');
      await user.clear(descriptionInput);
      await user.type(descriptionInput, '開発者');
      await user.clear(priorityInput);
      await user.type(priorityInput, '60');

      // 作成ボタンをクリック
      const submitButton = screen.getByLabelText('ロールを作成');
      await user.click(submitButton);

      // APIが呼ばれる
      await waitFor(() => {
        expect(apiClient.post).toHaveBeenCalledWith('/api/v1/roles', {
          name: 'developer',
          description: '開発者',
          priority: 60,
        });
      });

      // 成功メッセージが表示される
      await waitFor(() => {
        expect(screen.getByText('ロールを作成しました')).toBeInTheDocument();
      });
    });

    it('ロール名が空の場合はバリデーションエラーを表示する', async () => {
      const user = userEvent.setup();
      const { apiClient } = await import('../../api/client');
      vi.mocked(apiClient.get).mockImplementation((url: string) => {
        if (url.includes('/users')) return Promise.resolve(mockUsers);
        if (url.includes('/roles')) return Promise.resolve(mockRoles);
        if (url.includes('/permissions')) return Promise.resolve(mockPermissions);
        return Promise.resolve([]);
      });

      renderUserManagement();

      await waitFor(() => {
        expect(screen.getByText('admin@example.com')).toBeInTheDocument();
      });

      // ロールタブに切り替え
      const rolesTab = screen.getByLabelText('ロールタブ');
      await user.click(rolesTab);

      // ロール作成ボタンをクリック
      const createButton = screen.getByLabelText('新しいロールを作成');
      await user.click(createButton);

      // ロール名を空にして作成ボタンをクリック
      const nameInput = screen.getByLabelText('ロール名 *');
      await user.clear(nameInput);

      const submitButton = screen.getByLabelText('ロールを作成');
      await user.click(submitButton);

      // バリデーションエラーが表示される
      await waitFor(() => {
        expect(screen.getByText('ロール名を入力してください')).toBeInTheDocument();
      });

      // APIは呼ばれない
      expect(apiClient.post).not.toHaveBeenCalled();
    });

    it('ロールを編集できる（要件17.4）', async () => {
      const user = userEvent.setup();
      const { apiClient } = await import('../../api/client');
      vi.mocked(apiClient.get).mockImplementation((url: string) => {
        if (url.includes('/users')) return Promise.resolve(mockUsers);
        if (url.includes('/roles')) return Promise.resolve(mockRoles);
        if (url.includes('/permissions')) return Promise.resolve(mockPermissions);
        return Promise.resolve([]);
      });

      vi.mocked(apiClient.patch).mockResolvedValue({
        id: 'role-3',
        name: 'manager-updated',
        description: 'マネージャー（更新）',
        priority: 80,
      });

      renderUserManagement();

      await waitFor(() => {
        expect(screen.getByText('admin@example.com')).toBeInTheDocument();
      });

      // ロールタブに切り替え
      const rolesTab = screen.getByLabelText('ロールタブ');
      await user.click(rolesTab);

      // manager の編集ボタンをクリック
      const editButtons = screen.getAllByLabelText(/を編集/);
      const managerEditButton = editButtons.find((btn) =>
        btn.getAttribute('aria-label')?.includes('manager')
      );

      if (managerEditButton) {
        await user.click(managerEditButton);

        // ダイアログが表示される
        expect(screen.getByText('ロール編集')).toBeInTheDocument();

        // フォームに既存の値が入っている
        const nameInput = screen.getByLabelText('ロール名 *');
        expect(nameInput).toHaveValue('manager');

        // フォームを編集
        await user.clear(nameInput);
        await user.type(nameInput, 'manager-updated');

        const priorityInput = screen.getByLabelText('優先順位 (0-100)');
        await user.clear(priorityInput);
        await user.type(priorityInput, '80');

        // 更新ボタンをクリック
        const submitButton = screen.getByLabelText('ロールを更新');
        await user.click(submitButton);

        // APIが呼ばれる
        await waitFor(() => {
          expect(apiClient.patch).toHaveBeenCalledWith('/api/v1/roles/role-3', {
            name: 'manager-updated',
            description: 'マネージャー',
            priority: 80,
          });
        });

        // 成功メッセージが表示される
        await waitFor(() => {
          expect(screen.getByText('ロールを更新しました')).toBeInTheDocument();
        });
      }
    });

    it('ロールを削除できる（要件17.5）', async () => {
      const user = userEvent.setup();
      const { apiClient } = await import('../../api/client');
      vi.mocked(apiClient.get).mockImplementation((url: string) => {
        if (url.includes('/users')) return Promise.resolve(mockUsers);
        if (url.includes('/roles')) return Promise.resolve(mockRoles);
        if (url.includes('/permissions')) return Promise.resolve(mockPermissions);
        return Promise.resolve([]);
      });

      vi.mocked(apiClient.delete).mockResolvedValue({ message: 'ロールを削除しました' });

      vi.stubGlobal(
        'confirm',
        vi.fn(() => true)
      );

      renderUserManagement();

      await waitFor(() => {
        expect(screen.getByText('admin@example.com')).toBeInTheDocument();
      });

      // ロールタブに切り替え
      const rolesTab = screen.getByLabelText('ロールタブ');
      await user.click(rolesTab);

      // manager の削除ボタンをクリック
      const deleteButtons = screen.getAllByLabelText(/を削除/);
      const managerDeleteButton = deleteButtons.find((btn) =>
        btn.getAttribute('aria-label')?.includes('manager')
      );

      if (managerDeleteButton) {
        await user.click(managerDeleteButton);

        // 確認ダイアログが表示される
        expect(window.confirm).toHaveBeenCalled();

        // APIが呼ばれる
        await waitFor(() => {
          expect(apiClient.delete).toHaveBeenCalledWith('/api/v1/roles/role-3');
        });

        // 成功メッセージが表示される
        await waitFor(() => {
          expect(screen.getByText('ロールを削除しました')).toBeInTheDocument();
        });
      }

      vi.unstubAllGlobals();
    });

    it('システムロールは削除ボタンが表示されない（要件17.2）', async () => {
      const user = userEvent.setup();
      const { apiClient } = await import('../../api/client');
      vi.mocked(apiClient.get).mockImplementation((url: string) => {
        if (url.includes('/users')) return Promise.resolve(mockUsers);
        if (url.includes('/roles')) return Promise.resolve(mockRoles);
        if (url.includes('/permissions')) return Promise.resolve(mockPermissions);
        return Promise.resolve([]);
      });

      renderUserManagement();

      await waitFor(() => {
        expect(screen.getByText('admin@example.com')).toBeInTheDocument();
      });

      // ロールタブに切り替え
      const rolesTab = screen.getByLabelText('ロールタブ');
      await user.click(rolesTab);

      // admin ロールに削除ボタンがない（システムロール）
      const adminRow = screen.getByText('admin').closest('tr');
      const deleteButton = adminRow?.querySelector('button[aria-label*="削除"]');
      expect(deleteButton).toBeNull();
    });
  });

  describe('権限タブ', () => {
    /** role-1 には user:read（perm-1）が割り当て済み、role-3 には何も無い */
    const assigned: Record<string, Array<Record<string, string>>> = {
      'role-1': [
        {
          permissionId: 'perm-1',
          resource: 'user',
          action: 'read',
          description: 'ユーザー読み取り',
          assignedAt: '2025-01-01T00:00:00Z',
        },
      ],
      'role-3': [],
    };

    /**
     * GET の応答を URL ごとに返す。ロールの権限の一覧（/api/v1/roles/:id/permissions）を先に見分ける
     */
    async function mockGet(rolePermissions = assigned) {
      const { apiClient } = await import('../../api/client');
      vi.mocked(apiClient.get).mockImplementation((url: string) => {
        const match = /^\/api\/v1\/roles\/([^/]+)\/permissions$/.exec(url);
        if (match) {
          const list = rolePermissions[decodeURIComponent(match[1]!)];
          return list
            ? Promise.resolve(list.map((p) => ({ ...p })))
            : Promise.reject(new Error('404'));
        }
        if (url === '/api/v1/users') return Promise.resolve(mockUsers);
        if (url === '/api/v1/roles') return Promise.resolve(mockRoles);
        if (url === '/api/v1/permissions') return Promise.resolve(mockPermissions);
        return Promise.resolve([]);
      });
      return apiClient;
    }

    async function openPermissionsTabAndSelect(roleId: string) {
      const user = userEvent.setup();
      renderUserManagement('/admin/users?tab=permissions');
      const roleSelect = await screen.findByLabelText('ロールを選択:');
      await waitFor(() => {
        expect(within(roleSelect).getByRole('option', { name: 'admin' })).toBeInTheDocument();
      });
      await user.selectOptions(roleSelect, roleId);
      return user;
    }

    it('権限タブでロールを選択できる（要件19.1）', async () => {
      const user = userEvent.setup();
      await mockGet();

      renderUserManagement();

      await waitFor(() => {
        expect(screen.getByText('admin@example.com')).toBeInTheDocument();
      });

      // 権限タブに切り替え
      await user.click(screen.getByLabelText('権限タブ'));

      const roleSelect = screen.getByLabelText('ロールを選択:');
      await user.selectOptions(roleSelect, 'role-1');

      expect(roleSelect).toHaveValue('role-1');
    });

    it('ロールを選ぶと割り当て済みの権限を API から読み、利用可能な権限から除く（要件19.4・19.2）', async () => {
      const apiClient = await mockGet();

      await openPermissionsTabAndSelect('role-1');

      expect(await screen.findByLabelText('user:readを削除')).toBeInTheDocument();
      expect(apiClient.get).toHaveBeenCalledWith('/api/v1/roles/role-1/permissions');
      expect(screen.queryByText('権限が割り当てられていません')).not.toBeInTheDocument();

      // 割り当て済みの user:read は、利用可能な権限に出さない（割り当て済みを足して「追加しました」と出ない）
      expect(screen.queryByLabelText('user:readを追加')).not.toBeInTheDocument();
      expect(screen.getByLabelText('user:writeを追加')).toBeInTheDocument();
      expect(screen.getByLabelText('role:manageを追加')).toBeInTheDocument();
    });

    it('割り当てが無いロールでは「権限が割り当てられていません」と全ての権限を出す', async () => {
      await mockGet();

      await openPermissionsTabAndSelect('role-3');

      expect(await screen.findByText('権限が割り当てられていません')).toBeInTheDocument();
      expect(screen.getByLabelText('user:readを追加')).toBeInTheDocument();
      expect(screen.getByLabelText('user:writeを追加')).toBeInTheDocument();
      expect(screen.getByLabelText('role:manageを追加')).toBeInTheDocument();
    });

    it('割り当て済みの読み込み中は読み込み中を出し、利用可能な権限を出さない', async () => {
      const apiClient = await mockGet();
      let resolveRole1: (value: unknown) => void = () => {};
      const base = vi.mocked(apiClient.get).getMockImplementation()!;
      vi.mocked(apiClient.get).mockImplementation((url: string) => {
        if (url === '/api/v1/roles/role-1/permissions') {
          return new Promise((resolve) => {
            resolveRole1 = resolve;
          });
        }
        return base(url);
      });

      await openPermissionsTabAndSelect('role-1');

      expect(await screen.findByText('読み込み中...')).toBeInTheDocument();
      expect(screen.queryByText('権限が割り当てられていません')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('user:readを追加')).not.toBeInTheDocument();

      resolveRole1(assigned['role-1']);

      expect(await screen.findByLabelText('user:readを削除')).toBeInTheDocument();
      expect(screen.queryByText('読み込み中...')).not.toBeInTheDocument();
    });

    it('権限を追加すると POST し、読み直した割り当て済みの一覧に出す（要件19.1）', async () => {
      const current = { 'role-3': [] as Array<Record<string, string>> };
      const apiClient = await mockGet(current);
      vi.mocked(apiClient.post).mockImplementation(async () => {
        current['role-3'] = [
          {
            permissionId: 'perm-2',
            resource: 'user',
            action: 'write',
            description: 'ユーザー書き込み',
            assignedAt: '2025-01-02T00:00:00Z',
          },
        ];
        return undefined;
      });

      const user = await openPermissionsTabAndSelect('role-3');
      await user.click(await screen.findByLabelText('user:writeを追加'));

      expect(apiClient.post).toHaveBeenCalledWith('/api/v1/roles/role-3/permissions', {
        permissionId: 'perm-2',
      });
      expect(await screen.findByText('権限を追加しました')).toBeInTheDocument();
      expect(await screen.findByLabelText('user:writeを削除')).toBeInTheDocument();
      expect(screen.queryByLabelText('user:writeを追加')).not.toBeInTheDocument();
    });

    it('権限の追加に失敗すると「権限追加に失敗しました」を出す', async () => {
      const apiClient = await mockGet();
      vi.mocked(apiClient.post).mockRejectedValue(new Error('403'));

      const user = await openPermissionsTabAndSelect('role-3');
      await user.click(await screen.findByLabelText('user:writeを追加'));

      expect(await screen.findByText('権限追加に失敗しました')).toBeInTheDocument();
    });

    it('確認で了承すると権限を DELETE し、読み直した一覧から消す（要件19.3）', async () => {
      const current = { ...assigned };
      const apiClient = await mockGet(current);
      vi.mocked(apiClient.delete).mockImplementation(async () => {
        current['role-1'] = [];
        return undefined;
      });
      const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);

      const user = await openPermissionsTabAndSelect('role-1');
      await user.click(await screen.findByLabelText('user:readを削除'));

      expect(confirmSpy).toHaveBeenCalledWith('この権限を削除してもよろしいですか？');
      expect(apiClient.delete).toHaveBeenCalledWith('/api/v1/roles/role-1/permissions/perm-1');
      expect(await screen.findByText('権限を削除しました')).toBeInTheDocument();
      expect(await screen.findByText('権限が割り当てられていません')).toBeInTheDocument();
      expect(screen.getByLabelText('user:readを追加')).toBeInTheDocument();
      confirmSpy.mockRestore();
    });

    it('確認で取り消すと DELETE しない', async () => {
      const apiClient = await mockGet();
      const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);

      const user = await openPermissionsTabAndSelect('role-1');
      await user.click(await screen.findByLabelText('user:readを削除'));

      expect(apiClient.delete).not.toHaveBeenCalled();
      expect(screen.getByLabelText('user:readを削除')).toBeInTheDocument();
      confirmSpy.mockRestore();
    });

    it('権限の削除に失敗すると「権限削除に失敗しました」を出す（要件19.6 の拒否など）', async () => {
      const apiClient = await mockGet();
      vi.mocked(apiClient.delete).mockRejectedValue(new Error('400'));
      const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);

      const user = await openPermissionsTabAndSelect('role-1');
      await user.click(await screen.findByLabelText('user:readを削除'));

      expect(await screen.findByText('権限削除に失敗しました')).toBeInTheDocument();
      expect(screen.getByLabelText('user:readを削除')).toBeInTheDocument();
      confirmSpy.mockRestore();
    });

    it('割り当て済みの取得に失敗すると理由を出し、空の一覧と誤って見せない', async () => {
      // role-2 は応答を用意しないので取得が失敗する
      await mockGet();

      await openPermissionsTabAndSelect('role-2');

      expect(
        await screen.findByText('割り当て済みの権限を取得できませんでした')
      ).toBeInTheDocument();
    });

    it('ロールを切り替えた後に前のロールの応答が届いても、選択中のロールの一覧を上書きしない', async () => {
      const apiClient = await mockGet();
      let resolveRole1: (value: unknown) => void = () => {};
      const base = vi.mocked(apiClient.get).getMockImplementation()!;
      vi.mocked(apiClient.get).mockImplementation((url: string) => {
        if (url === '/api/v1/roles/role-1/permissions') {
          return new Promise((resolve) => {
            resolveRole1 = resolve;
          });
        }
        return base(url);
      });

      const user = await openPermissionsTabAndSelect('role-1');
      await user.selectOptions(screen.getByLabelText('ロールを選択:'), 'role-3');
      expect(await screen.findByText('権限が割り当てられていません')).toBeInTheDocument();

      // 遅れて role-1 の応答が届く
      resolveRole1(assigned['role-1']);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(screen.getByText('権限が割り当てられていません')).toBeInTheDocument();
      expect(screen.queryByLabelText('user:readを削除')).not.toBeInTheDocument();
      expect(screen.getByLabelText('user:readを追加')).toBeInTheDocument();
    });

    it('ロールを切り替えた後に前のロールの取得が失敗しても、選択中のロールに理由を出さない', async () => {
      const apiClient = await mockGet();
      let rejectRole1: (reason: unknown) => void = () => {};
      const base = vi.mocked(apiClient.get).getMockImplementation()!;
      vi.mocked(apiClient.get).mockImplementation((url: string) => {
        if (url === '/api/v1/roles/role-1/permissions') {
          return new Promise((_resolve, reject) => {
            rejectRole1 = reject;
          });
        }
        return base(url);
      });

      const user = await openPermissionsTabAndSelect('role-1');
      await user.selectOptions(screen.getByLabelText('ロールを選択:'), 'role-3');
      expect(await screen.findByText('権限が割り当てられていません')).toBeInTheDocument();

      // 遅れて role-1 の取得が失敗する
      rejectRole1(new Error('timeout'));
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(
        screen.queryByText('割り当て済みの権限を取得できませんでした')
      ).not.toBeInTheDocument();
      expect(screen.getByLabelText('user:readを追加')).toBeInTheDocument();
    });

    it('ロールの選択を外すと割り当て済みの一覧を消す', async () => {
      await mockGet();
      const user = await openPermissionsTabAndSelect('role-1');
      expect(await screen.findByLabelText('user:readを削除')).toBeInTheDocument();

      await user.selectOptions(screen.getByLabelText('ロールを選択:'), '');

      expect(screen.queryByText('割り当て済み権限')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('user:readを削除')).not.toBeInTheDocument();
    });
  });

  describe('URL のタブの指定（要件28.38・28.39）', () => {
    beforeEach(async () => {
      const { apiClient } = await import('../../api/client');
      vi.mocked(apiClient.get).mockImplementation((url: string) => {
        if (url === '/api/v1/users') return Promise.resolve(mockUsers);
        if (url === '/api/v1/roles') return Promise.resolve(mockRoles);
        if (url === '/api/v1/permissions') return Promise.resolve(mockPermissions);
        return Promise.resolve([]);
      });
    });

    it('?tab=roles で開くとロールタブを選ぶ', async () => {
      renderUserManagement('/admin/users?tab=roles');

      expect(screen.getByLabelText('ロールタブ')).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByLabelText('ユーザータブ')).toHaveAttribute('aria-selected', 'false');
    });

    it('?tab=permissions で開くと権限タブを選ぶ', async () => {
      renderUserManagement('/admin/users?tab=permissions');

      expect(screen.getByLabelText('権限タブ')).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByLabelText('ロールを選択:')).toBeInTheDocument();
    });

    it('?tab が無いか不明な値ならユーザータブを選ぶ', async () => {
      renderUserManagement('/admin/users?tab=unknown');

      expect(screen.getByLabelText('ユーザータブ')).toHaveAttribute('aria-selected', 'true');
    });

    it('タブを押すと URL の ?tab を替え、ユーザータブでは外す', async () => {
      const user = userEvent.setup();
      renderUserManagement();

      await user.click(screen.getByLabelText('権限タブ'));
      expect(screen.getByTestId('location-search')).toHaveTextContent('?tab=permissions');

      await user.click(screen.getByLabelText('ロールタブ'));
      expect(screen.getByTestId('location-search')).toHaveTextContent('?tab=roles');

      await user.click(screen.getByLabelText('ユーザータブ'));
      expect(screen.getByTestId('location-search')).toBeEmptyDOMElement();
    });
  });

  describe('エラーハンドリング', () => {
    it('ユーザー一覧取得失敗時にエラーメッセージを表示する', async () => {
      const { apiClient } = await import('../../api/client');
      vi.mocked(apiClient.get).mockImplementation((url: string) => {
        if (url.includes('/users')) return Promise.reject(new Error('サーバーエラー'));
        if (url.includes('/roles')) return Promise.resolve(mockRoles);
        if (url.includes('/permissions')) return Promise.resolve(mockPermissions);
        return Promise.resolve([]);
      });

      renderUserManagement();

      await waitFor(() => {
        expect(screen.getByText('ユーザー一覧を取得できませんでした')).toBeInTheDocument();
      });
    });

    it('ロール作成失敗時にエラーメッセージを表示する', async () => {
      const user = userEvent.setup();
      const { apiClient } = await import('../../api/client');
      vi.mocked(apiClient.get).mockImplementation((url: string) => {
        if (url.includes('/users')) return Promise.resolve(mockUsers);
        if (url.includes('/roles')) return Promise.resolve(mockRoles);
        if (url.includes('/permissions')) return Promise.resolve(mockPermissions);
        return Promise.resolve([]);
      });

      // ApiError と同じ形（response は応答の本文そのもの。roles.routes.ts の 409 ROLE_NAME_CONFLICT）
      vi.mocked(apiClient.post).mockRejectedValue({
        statusCode: 409,
        response: {
          error: "Role with name 'admin' already exists",
          code: 'ROLE_NAME_CONFLICT',
        },
      });

      renderUserManagement();

      await waitFor(() => {
        expect(screen.getByText('admin@example.com')).toBeInTheDocument();
      });

      // ロールタブに切り替え
      const rolesTab = screen.getByLabelText('ロールタブ');
      await user.click(rolesTab);

      // ロール作成ボタンをクリック
      const createButton = screen.getByLabelText('新しいロールを作成');
      await user.click(createButton);

      // フォームに入力
      const nameInput = screen.getByLabelText('ロール名 *');
      await user.type(nameInput, 'admin'); // 重複

      const submitButton = screen.getByLabelText('ロールを作成');
      await user.click(submitButton);

      // 要件17.2: ロール名の重複の理由が表示される
      await waitFor(() => {
        expect(
          within(screen.getByRole('dialog')).getByText(
            'ロールの保存に失敗しました。同じ名前のロールが既に存在します'
          )
        ).toBeInTheDocument();
      });
    });
  });

  describe('アクセシビリティ', () => {
    it('タブにrole属性が設定されている', async () => {
      const { apiClient } = await import('../../api/client');
      vi.mocked(apiClient.get).mockImplementation((url: string) => {
        if (url.includes('/users')) return Promise.resolve(mockUsers);
        if (url.includes('/roles')) return Promise.resolve(mockRoles);
        if (url.includes('/permissions')) return Promise.resolve(mockPermissions);
        return Promise.resolve([]);
      });

      renderUserManagement();

      await waitFor(() => {
        expect(screen.getByText('admin@example.com')).toBeInTheDocument();
      });

      const usersTab = screen.getByLabelText('ユーザータブ');
      expect(usersTab).toHaveAttribute('role', 'tab');
      expect(usersTab).toHaveAttribute('aria-selected', 'true');
    });

    it('ダイアログにrole属性が設定されている', async () => {
      const user = userEvent.setup();
      const { apiClient } = await import('../../api/client');
      vi.mocked(apiClient.get).mockImplementation((url: string) => {
        if (url.includes('/users')) return Promise.resolve(mockUsers);
        if (url.includes('/roles')) return Promise.resolve(mockRoles);
        if (url.includes('/permissions')) return Promise.resolve(mockPermissions);
        return Promise.resolve([]);
      });

      renderUserManagement();

      await waitFor(() => {
        expect(screen.getByText('admin@example.com')).toBeInTheDocument();
      });

      // ロールタブに切り替え
      const rolesTab = screen.getByLabelText('ロールタブ');
      await user.click(rolesTab);

      // ロール作成ボタンをクリック
      const createButton = screen.getByLabelText('新しいロールを作成');
      await user.click(createButton);

      const dialog = screen.getByRole('dialog');
      expect(dialog).toHaveAttribute('aria-labelledby', 'role-dialog-title');
    });
  });

  describe('レスポンシブデザイン', () => {
    it('モバイルビューポートでモバイル最適化クラスを適用する', async () => {
      // モバイルビューポートをシミュレート（768px未満）
      Object.defineProperty(window, 'innerWidth', {
        writable: true,
        configurable: true,
        value: 375,
      });

      const { apiClient } = await import('../../api/client');
      vi.mocked(apiClient.get).mockImplementation((url: string) => {
        if (url.includes('/users')) return Promise.resolve(mockUsers);
        if (url.includes('/roles')) return Promise.resolve(mockRoles);
        if (url.includes('/permissions')) return Promise.resolve(mockPermissions);
        return Promise.resolve([]);
      });

      renderUserManagement();

      const container = screen.getByTestId('user-management-container');
      expect(container).toHaveClass('mobile-optimized');
    });
  });

  describe('ロールダイアログ操作', () => {
    it('ロール作成ダイアログのキャンセルボタンでダイアログを閉じる', async () => {
      const user = userEvent.setup();
      const { apiClient } = await import('../../api/client');
      vi.mocked(apiClient.get).mockImplementation((url: string) => {
        if (url.includes('/users')) return Promise.resolve(mockUsers);
        if (url.includes('/roles')) return Promise.resolve(mockRoles);
        if (url.includes('/permissions')) return Promise.resolve(mockPermissions);
        return Promise.resolve([]);
      });

      renderUserManagement();

      await waitFor(() => {
        expect(screen.getByText('admin@example.com')).toBeInTheDocument();
      });

      // ロールタブに切り替え
      const rolesTab = screen.getByLabelText('ロールタブ');
      await user.click(rolesTab);

      // ロール作成ボタンをクリック
      const createButton = screen.getByLabelText('新しいロールを作成');
      await user.click(createButton);

      // ダイアログが表示される
      expect(screen.getByRole('dialog')).toBeInTheDocument();

      // キャンセルボタンをクリック
      const cancelButton = screen.getByRole('button', { name: 'キャンセル' });
      await user.click(cancelButton);

      // ダイアログが閉じる
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });
    });
  });
});
