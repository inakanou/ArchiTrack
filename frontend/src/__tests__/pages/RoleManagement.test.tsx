/**
 * @fileoverview ロール管理の旧 URL のテスト
 *
 * Requirements:
 * - REQ-17: 動的ロール管理
 * - REQ-28.38: ロール管理リンククリック → ユーザー管理画面のロールタブへ遷移
 */

import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { describe, it, expect } from 'vitest';
import { RoleManagement } from '../../pages/RoleManagement';

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

describe('RoleManagement', () => {
  it('/admin/roles を開くとユーザー管理画面のロールタブへ移ること', () => {
    render(
      <MemoryRouter initialEntries={['/admin/roles']}>
        <Routes>
          <Route path="/admin/roles" element={<RoleManagement />} />
          <Route path="/admin/users" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByTestId('location')).toHaveTextContent('/admin/users?tab=roles');
  });
});
