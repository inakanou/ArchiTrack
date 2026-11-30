/**
 * @fileoverview 権限管理の旧 URL のテスト
 *
 * Requirements:
 * - REQ-18: 権限管理
 * - REQ-28.39: 権限管理リンククリック → ユーザー管理画面の権限タブへ遷移
 */

import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { describe, it, expect } from 'vitest';
import { PermissionManagement } from '../../pages/PermissionManagement';

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

describe('PermissionManagement', () => {
  it('/admin/permissions を開くとユーザー管理画面の権限タブへ移ること', () => {
    render(
      <MemoryRouter initialEntries={['/admin/permissions']}>
        <Routes>
          <Route path="/admin/permissions" element={<PermissionManagement />} />
          <Route path="/admin/users" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByTestId('location')).toHaveTextContent('/admin/users?tab=permissions');
  });
});
