import { ReactElement } from 'react';
import { Navigate } from 'react-router-dom';

/**
 * ロール管理の旧 URL（/admin/roles）
 *
 * ロールの一覧・作成・編集・削除は、ユーザー管理画面のロールタブで行う。
 * 旧 URL を開いたとき（ブックマークなど）は、そのタブへ移す。
 *
 * ## 要件
 * - REQ-17: 動的ロール管理
 * - REQ-28.38: ロール管理リンククリック → ユーザー管理画面のロールタブへ遷移
 */
export function RoleManagement(): ReactElement {
  return <Navigate to="/admin/users?tab=roles" replace />;
}
