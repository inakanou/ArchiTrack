import { ReactElement } from 'react';
import { Navigate } from 'react-router-dom';

/**
 * 権限管理の旧 URL（/admin/permissions）
 *
 * ロールへの権限の割り当て・取り外しは、ユーザー管理画面の権限タブで行う。
 * 旧 URL を開いたとき（ブックマークなど）は、そのタブへ移す。
 *
 * ## 要件
 * - REQ-18: 権限管理
 * - REQ-19: ロールへの権限割り当て
 * - REQ-28.39: 権限管理リンククリック → ユーザー管理画面の権限タブへ遷移
 */
export function PermissionManagement(): ReactElement {
  return <Navigate to="/admin/users?tab=permissions" replace />;
}
