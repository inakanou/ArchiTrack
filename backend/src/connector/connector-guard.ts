/**
 * @fileoverview 要求に依存しない許可の判定（claude-connector タスク 2.1）
 *
 * 操作の呼び出しごとに、権限 → 閲覧範囲 → 親の一致の順で判定する。Express の要求を受けず、
 * {@link ConnectorCallContext} だけを受ける。
 * - 権限は毎回 `hasPermission` で確かめる。既定は画面の `requirePermission` と同じ共有の RBACService で、
 *   権限の変更（ロールの権限・利用者のロール）はキャッシュの世代の無効化で次の判定から効く（2.6）。
 *   本ファイルは判定の結果を持ち越さない
 * - 権限が無ければ、外部アプリつきで権限の拒否を記録し、権限の拒否の観測を流し、FORBIDDEN にする（2.3, 3.4）。
 *   `recordPermissionCheckFailure` は観測を流さないため、ここで流す
 * - 閲覧範囲は `evaluateProjectAccess` で確かめる。範囲外は外部アプリつきで記録し（観測は
 *   `recordProjectScopeDenied` の中で流れる）、不在と同じ NOT_FOUND にする（2.4, 3.4）
 * - 子（現場調査・写真・見積依頼・受領見積書）の実際の案件（写真は現場調査）を解決して指定の親と比べ、
 *   食い違えば NOT_FOUND にする。実際の案件が範囲外のときだけ記録する（2.5。user-authentication 39.8 と同じ規則。
 *   指定の親の側は判定しない）
 * - 論理削除された現場調査（写真の現場調査を含む）は NOT_FOUND にする。閲覧範囲の判定（と範囲外の記録）の後に見る
 * - NOT_FOUND の応答は不在・範囲外・食い違い・論理削除のどれでも同じ（案件や対象の ID を含めない）
 * - `hasPermission` は、拒否ではなく結果の一部の表示を絞るための権限の有無だけを返し、記録も観測もしない。
 *   画面の案件の詳細が受領見積書の欄を `RBACService.hasPermission` で絞り、記録を残さないのと同じ
 *   （get_project の受領見積書の件数。2.7。2026-11-28 の利用者の判断）
 *
 * Requirements (claude-connector): 2.1, 2.3, 2.4, 2.5, 2.6, 2.7, 3.4
 * Design: ConnectorGuard
 */

import getPrismaClient from '../db.js';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { recordPermissionCheckFailure } from '../middleware/authorize.middleware.js';
import { findProjectIdOfReceivedQuotation } from '../middleware/estimate-request-project-scope.middleware.js';
import {
  getSharedProjectScopeService,
  type ProjectScopeService,
} from '../services/project-scope.service.js';
import {
  recordProjectScopeDenied,
  type ProjectScopeDenialContext,
} from '../services/project-scope-denial.service.js';
import { getSharedRBACService, type RBACService } from '../services/rbac.service.js';
import {
  observeSecurityAnomaly,
  type AnomalyObservation,
} from '../services/security-anomaly-monitor.service.js';
import {
  toScopeDenialContext,
  type ConnectorCallContext,
  type ConnectorError,
} from './connector.types.js';
import { createToolError } from './tool-errors.js';

/** 操作と権限の対応（2.7。画面の同じ機能と同じ権限） */
export const CONNECTOR_TOOL_PERMISSIONS = {
  list_projects: 'project:read',
  get_project: 'project:read',
  list_site_surveys: 'site_survey:read',
  get_site_survey: 'site_survey:read',
  get_survey_photos: 'site_survey:read',
  get_survey_photo_original_urls: 'site_survey:read',
  list_received_quotations: 'estimate_request:read',
  get_received_quotation: 'estimate_request:read',
  create_upload_slot: 'estimate_request:update',
  register_received_quotation: 'estimate_request:update',
  search_similar_prices: 'estimate:update',
} as const satisfies Readonly<Record<string, string>>;

export type ConnectorToolName = keyof typeof CONNECTOR_TOOL_PERMISSIONS;

/** 判定の対象。子は指定の親（案件、写真は現場調査）を持つ */
export type ParentRef =
  | { readonly kind: 'project'; readonly projectId: string }
  | { readonly kind: 'siteSurvey'; readonly projectId: string; readonly siteSurveyId: string }
  | { readonly kind: 'surveyImage'; readonly siteSurveyId: string; readonly imageId: string }
  | {
      readonly kind: 'estimateRequest';
      readonly projectId: string;
      readonly estimateRequestId: string;
    }
  | {
      readonly kind: 'receivedQuotation';
      readonly projectId: string;
      readonly receivedQuotationId: string;
    };

export type GuardDecision =
  | { readonly allowed: true; readonly projectId: string | null }
  | { readonly allowed: false; readonly error: ConnectorError };

export interface ConnectorGuard {
  /** 権限だけを確かめる（案件の無い操作・一覧の操作）。許すときの projectId は null */
  requirePermission(ctx: ConnectorCallContext, permission: string): Promise<GuardDecision>;
  /** 権限 → 閲覧範囲 → 親の一致を確かめる。許すときは対象の実際の案件 ID を返す */
  authorize(
    ctx: ConnectorCallContext,
    permission: string,
    target: ParentRef
  ): Promise<GuardDecision>;
  /**
   * 権限の有無だけを返す（結果の一部の表示を絞るため。2.7）。拒否ではないため、無くても記録も観測もしない。
   * 判定は requirePermission と同じ共有の RBACService で、呼び出しごとに確かめる（2.6）
   */
  hasPermission(ctx: ConnectorCallContext, permission: string): Promise<boolean>;
  /** 一覧の閲覧範囲の絞り込みの条件（画面の一覧と同じ）。全案件の閲覧なら null */
  projectScopeWhere(ctx: ConnectorCallContext): Promise<Prisma.ProjectWhereInput | null>;
}

export interface ConnectorGuardDeps {
  readonly prisma: PrismaClient;
  readonly rbac: Pick<RBACService, 'hasPermission'>;
  readonly projectScope: Pick<
    ProjectScopeService,
    'evaluateProjectAccess' | 'buildProjectScopeWhere'
  >;
  /** 権限の拒否の記録（既定は画面の経路と同じ `recordPermissionCheckFailure`） */
  readonly recordPermissionDenied?: typeof recordPermissionCheckFailure;
  /** 範囲外の記録と観測（既定は `recordProjectScopeDenied`） */
  readonly recordScopeDenied?: (
    context: ProjectScopeDenialContext,
    userId: string,
    projectId: string
  ) => Promise<void>;
  /** 異常の検知への観測（既定は `observeSecurityAnomaly`） */
  readonly observe?: (observation: AnomalyObservation) => void;
}

/** 権限の拒否の記録で、欠けた送信元 IP・端末の情報に置く値（既存の判定部品と同じ） */
const UNKNOWN_REQUEST_VALUE = 'unknown';

const ALLOWED_WITHOUT_PROJECT: GuardDecision = { allowed: true, projectId: null };

function denied(error: ConnectorError): GuardDecision {
  return { allowed: false, error };
}

function notFound(): GuardDecision {
  return denied(createToolError('NOT_FOUND'));
}

function allowedIn(projectId: string): GuardDecision {
  return { allowed: true, projectId };
}

function presentOrNull(value: string | null): string | null {
  return value === null || value === '' ? null : value;
}

/** 子の解決の結果。null は不在 */
interface ResolvedChild {
  /** 子が実際に属する案件 */
  readonly projectId: string;
  /** 指定の親と一致するか */
  readonly matchesParent: boolean;
  /** 子（または写真の現場調査）が論理削除されているか */
  readonly deleted: boolean;
}

/** 判定の部品を組み立てる。依存は単体の試験で差し替える */
export function createConnectorGuard(deps: ConnectorGuardDeps): ConnectorGuard {
  const recordPermissionDenied = deps.recordPermissionDenied ?? recordPermissionCheckFailure;
  const recordScopeDenied =
    deps.recordScopeDenied ??
    ((context: ProjectScopeDenialContext, userId: string, projectId: string) =>
      recordProjectScopeDenied(context, userId, projectId));
  const observe = deps.observe ?? observeSecurityAnomaly;

  function denialContextOf(ctx: ConnectorCallContext): ProjectScopeDenialContext {
    return { ...toScopeDenialContext(ctx.request), externalClientId: ctx.principal.clientId };
  }

  async function requirePermission(
    ctx: ConnectorCallContext,
    permission: string
  ): Promise<GuardDecision> {
    const { userId, clientId } = ctx.principal;
    // 判定の結果を持ち越さず、呼び出しごとに確かめる（2.6）
    if (await deps.rbac.hasPermission(userId, permission)) {
      return ALLOWED_WITHOUT_PROJECT;
    }
    const ipAddress = presentOrNull(ctx.request.ipAddress);
    // 権限の拒否を異常の検知へ送る（recordPermissionCheckFailure は観測を流さない）
    observe({ signal: 'permission_denied', sourceIp: ipAddress, userId });
    await recordPermissionDenied(
      userId,
      permission,
      ipAddress ?? UNKNOWN_REQUEST_VALUE,
      presentOrNull(ctx.request.userAgent) ?? UNKNOWN_REQUEST_VALUE,
      deps.prisma,
      { externalClientId: clientId }
    );
    return denied(createToolError('FORBIDDEN'));
  }

  /** 案件の閲覧範囲を判定し、範囲外なら記録する。範囲内なら true */
  async function checkProjectAccess(
    ctx: ConnectorCallContext,
    projectId: string
  ): Promise<boolean> {
    const { userId } = ctx.principal;
    const decision = await deps.projectScope.evaluateProjectAccess(userId, projectId);
    if (decision === 'out_of_scope') {
      await recordScopeDenied(denialContextOf(ctx), userId, projectId);
    }
    return decision === 'allowed';
  }

  async function resolveChild(
    target: Exclude<ParentRef, { kind: 'project' }>
  ): Promise<ResolvedChild | null> {
    switch (target.kind) {
      case 'siteSurvey': {
        const survey = await deps.prisma.siteSurvey.findUnique({
          where: { id: target.siteSurveyId },
          select: { projectId: true, deletedAt: true },
        });
        return survey === null
          ? null
          : {
              projectId: survey.projectId,
              matchesParent: survey.projectId === target.projectId,
              deleted: survey.deletedAt !== null,
            };
      }
      case 'surveyImage': {
        const image = await deps.prisma.surveyImage.findUnique({
          where: { id: target.imageId },
          select: { surveyId: true, survey: { select: { projectId: true, deletedAt: true } } },
        });
        return image === null
          ? null
          : {
              projectId: image.survey.projectId,
              matchesParent: image.surveyId === target.siteSurveyId,
              deleted: image.survey.deletedAt !== null,
            };
      }
      case 'estimateRequest': {
        // findProjectIdOfEstimateRequest と同じ列（論理削除は区別しない）を、注入したクライアントで読む
        const estimateRequest = await deps.prisma.estimateRequest.findUnique({
          where: { id: target.estimateRequestId },
          select: { projectId: true },
        });
        return estimateRequest === null
          ? null
          : {
              projectId: estimateRequest.projectId,
              matchesParent: estimateRequest.projectId === target.projectId,
              deleted: false,
            };
      }
      case 'receivedQuotation': {
        // 受領見積書と見積依頼の論理削除は null（不在）になる
        const projectId = await findProjectIdOfReceivedQuotation(
          deps.prisma,
          target.receivedQuotationId
        );
        return projectId === null
          ? null
          : { projectId, matchesParent: projectId === target.projectId, deleted: false };
      }
    }
  }

  async function authorizeTarget(
    ctx: ConnectorCallContext,
    target: ParentRef
  ): Promise<GuardDecision> {
    if (target.kind === 'project') {
      return (await checkProjectAccess(ctx, target.projectId))
        ? allowedIn(target.projectId)
        : notFound();
    }

    const child = await resolveChild(target);
    if (child === null) {
      return notFound();
    }
    // 食い違い：実際の案件を判定し、範囲外のときだけ記録する。結果に関わらず不在と同じ（2.5）
    // 範囲内の食い違い・不在・論理削除は記録しない（checkProjectAccess は out_of_scope だけを記録する）
    if (!child.matchesParent) {
      await checkProjectAccess(ctx, child.projectId);
      return notFound();
    }
    if (!(await checkProjectAccess(ctx, child.projectId))) {
      return notFound();
    }
    return child.deleted ? notFound() : allowedIn(child.projectId);
  }

  return {
    requirePermission,

    async authorize(ctx, permission, target) {
      const permissionDecision = await requirePermission(ctx, permission);
      if (!permissionDecision.allowed) {
        return permissionDecision;
      }
      return authorizeTarget(ctx, target);
    },

    hasPermission(ctx, permission) {
      return deps.rbac.hasPermission(ctx.principal.userId, permission);
    },

    projectScopeWhere(ctx) {
      return deps.projectScope.buildProjectScopeWhere(ctx.principal.userId);
    },
  };
}

/**
 * 共有の PrismaClient・RBACService（画面の requirePermission と同じ権限キャッシュ）・
 * ProjectScopeService で組み立てた判定の部品を返す。共有のものは、この関数を呼んだ時点で 1 回だけ解決する。
 * app.ts は組み立ての時（起動の時）に 1 回だけ呼び、全ての要求で同じ部品を使う。判定の部品は要求ごとの状態を持たず、
 * 権限の変更は RBAC のキャッシュの世代で次の操作から効き、Redis のクライアントは RBACService が呼び出しの時点で解決するため、
 * 要求ごとに作り直す必要はない（design の ConnectorGuard「要求に依存しない」・要件2.6）
 */
export function getSharedConnectorGuard(): ConnectorGuard {
  return createConnectorGuard({
    prisma: getPrismaClient(),
    rbac: getSharedRBACService(),
    projectScope: getSharedProjectScopeService(),
  });
}
