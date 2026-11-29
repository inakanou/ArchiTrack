/**
 * @fileoverview 要求に依存しない許可の判定の確かめ（claude-connector タスク 2.1）
 *
 * - 権限は呼び出しごとに確かめ、権限を外した直後の次の判定で拒否になる（2.3, 2.6）
 * - 権限の拒否は外部アプリつきで記録し、権限の拒否の観測を流し、FORBIDDEN にする（2.3, 3.4）
 * - 範囲外は記録して NOT_FOUND、不在と同じ応答にする（2.4, 3.4）
 * - 親の食い違いは NOT_FOUND。実際の案件が範囲外のときだけ記録する（2.5）
 * - 論理削除された現場調査は NOT_FOUND（2.5）
 * - 操作と権限の対応は画面と同じ（2.7）
 * - 表示を絞るための権限の有無は、無くても記録も観測もしない（2.7）
 *
 * Requirements (claude-connector): 2.1, 2.3, 2.4, 2.5, 2.6, 2.7, 3.4
 * Design: ConnectorGuard
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CONNECTOR_TOOL_PERMISSIONS,
  createConnectorGuard,
  type ConnectorGuard,
  type ConnectorGuardDeps,
  type GuardDecision,
  type ParentRef,
} from '../../../connector/connector-guard.js';
import type { ConnectorCallContext } from '../../../connector/connector.types.js';
import type { PrismaClient } from '../../../generated/prisma/client.js';
import type { ProjectAccessDecision } from '../../../services/project-scope.service.js';
import type { ProjectScopeDenialContext } from '../../../services/project-scope-denial.service.js';
import type { AnomalyObservation } from '../../../services/security-anomaly-monitor.service.js';

const USER_ID = 'user-1';
const CLIENT_ID = 'client-claude';
const PROJECT_A = '11111111-1111-4111-8111-111111111111';
const PROJECT_B = '22222222-2222-4222-8222-222222222222';
const SURVEY_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_SURVEY_ID = '44444444-4444-4444-8444-444444444444';
const IMAGE_ID = '55555555-5555-4555-8555-555555555555';
const ESTIMATE_REQUEST_ID = '66666666-6666-4666-8666-666666666666';
const QUOTATION_ID = '77777777-7777-4777-8777-777777777777';
const MISSING_ID = '00000000-0000-4000-8000-000000000000';

function contextOf(request: Partial<ConnectorCallContext['request']> = {}): ConnectorCallContext {
  return {
    principal: {
      userId: USER_ID,
      clientId: CLIENT_ID,
      connectionId: 'conn-1',
      scopes: ['read', 'write'],
    },
    request: {
      requestId: 'req-1',
      method: 'POST',
      path: '/mcp',
      ipAddress: '203.0.113.10',
      userAgent: 'Claude-User/1.0',
      ...request,
    },
    now: new Date('2026-11-28T00:00:00.000Z'),
  };
}

const CTX = contextOf();

interface SurveyRow {
  projectId: string;
  deletedAt: Date | null;
}
interface ImageRow {
  surveyId: string;
  survey: SurveyRow;
}
interface EstimateRequestRow {
  projectId: string;
}
interface QuotationRow {
  projectId: string | null;
  deletedAt: Date | null;
  estimateRequest: { projectId: string; deletedAt: Date | null } | null;
}

/** 試験の中のデータ（ID → 行） */
interface Fixture {
  surveys: Map<string, SurveyRow>;
  images: Map<string, ImageRow>;
  estimateRequests: Map<string, EstimateRequestRow>;
  quotations: Map<string, QuotationRow>;
  /** 案件 ID → 判定の結果（無い ID は not_found） */
  access: Map<string, ProjectAccessDecision>;
  /** 利用者が持つ権限 */
  permissions: Set<string>;
  scopeWhere: { OR: Array<Record<string, string>> } | null;
}

function byId<T>(rows: Map<string, T>) {
  return vi.fn(async (args: { where: { id: string } }) => rows.get(args.where.id) ?? null);
}

function setup(): {
  fixture: Fixture;
  guard: ConnectorGuard;
  hasPermission: ReturnType<typeof vi.fn>;
  evaluateProjectAccess: ReturnType<typeof vi.fn>;
  recordPermissionDenied: ReturnType<typeof vi.fn>;
  recordScopeDenied: ReturnType<typeof vi.fn>;
  observe: ReturnType<typeof vi.fn>;
} {
  const fixture: Fixture = {
    surveys: new Map(),
    images: new Map(),
    estimateRequests: new Map(),
    quotations: new Map(),
    access: new Map([
      [PROJECT_A, 'allowed'],
      [PROJECT_B, 'allowed'],
    ]),
    permissions: new Set(Object.values(CONNECTOR_TOOL_PERMISSIONS)),
    scopeWhere: { OR: [{ salesPersonId: USER_ID }] },
  };
  const prisma = {
    siteSurvey: { findUnique: byId(fixture.surveys) },
    surveyImage: { findUnique: byId(fixture.images) },
    estimateRequest: { findUnique: byId(fixture.estimateRequests) },
    receivedQuotation: { findUnique: byId(fixture.quotations) },
  } as unknown as PrismaClient;
  const hasPermission = vi.fn(async (_userId: string, permission: string) =>
    fixture.permissions.has(permission)
  );
  const evaluateProjectAccess = vi.fn(
    async (_userId: string, projectId: string): Promise<ProjectAccessDecision> =>
      fixture.access.get(projectId) ?? 'not_found'
  );
  const buildProjectScopeWhere = vi.fn(async () => fixture.scopeWhere);
  const recordPermissionDenied = vi.fn(async () => undefined);
  const recordScopeDenied = vi.fn(async () => undefined);
  const observe = vi.fn();
  const deps: ConnectorGuardDeps = {
    prisma,
    rbac: { hasPermission },
    projectScope: { evaluateProjectAccess, buildProjectScopeWhere },
    recordPermissionDenied,
    recordScopeDenied,
    observe,
  };
  return {
    fixture,
    guard: createConnectorGuard(deps),
    hasPermission,
    evaluateProjectAccess,
    recordPermissionDenied,
    recordScopeDenied,
    observe,
  };
}

/** 範囲外の記録に渡るはずの要求の識別（外部アプリつき） */
const EXPECTED_DENIAL_CONTEXT: ProjectScopeDenialContext = {
  requestId: 'req-1',
  method: 'POST',
  path: '/mcp',
  ipAddress: '203.0.113.10',
  userAgent: 'Claude-User/1.0',
  externalClientId: CLIENT_ID,
};

function errorOf(decision: GuardDecision) {
  expect(decision.allowed).toBe(false);
  if (decision.allowed) {
    throw new Error('拒否のはず');
  }
  return decision.error;
}

describe('ConnectorGuard', () => {
  let s: ReturnType<typeof setup>;
  /** 不在（存在しない案件）の応答。範囲外・食い違い・論理削除はこれと同じでなければならない */
  let notFoundResponse: GuardDecision;

  beforeEach(async () => {
    s = setup();
    notFoundResponse = await s.guard.authorize(CTX, 'project:read', {
      kind: 'project',
      projectId: MISSING_ID,
    });
    s.recordScopeDenied.mockClear();
    s.recordPermissionDenied.mockClear();
    s.observe.mockClear();
    s.hasPermission.mockClear();
    s.evaluateProjectAccess.mockClear();
  });

  describe('操作と権限の対応（2.7）', () => {
    it('11 の操作に画面と同じ権限を求める', () => {
      expect(CONNECTOR_TOOL_PERMISSIONS).toEqual({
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
      });
    });
  });

  describe('権限（2.3, 2.6, 3.4）', () => {
    it('権限があれば許し、記録も観測もしない', async () => {
      const decision = await s.guard.requirePermission(CTX, 'project:read');
      expect(decision).toEqual({ allowed: true, projectId: null });
      expect(s.hasPermission).toHaveBeenCalledWith(USER_ID, 'project:read');
      expect(s.recordPermissionDenied).not.toHaveBeenCalled();
      expect(s.observe).not.toHaveBeenCalled();
    });

    it('権限が無ければ FORBIDDEN にし、外部アプリつきで記録し、権限の拒否の観測を流す', async () => {
      s.fixture.permissions.delete('site_survey:read');
      const decision = await s.guard.requirePermission(CTX, 'site_survey:read');
      const error = errorOf(decision);
      expect(error.code).toBe('FORBIDDEN');
      expect(error.retryable).toBe(false);
      expect(s.recordPermissionDenied).toHaveBeenCalledTimes(1);
      expect(s.recordPermissionDenied).toHaveBeenCalledWith(
        USER_ID,
        'site_survey:read',
        '203.0.113.10',
        'Claude-User/1.0',
        expect.anything(),
        { externalClientId: CLIENT_ID }
      );
      expect(s.observe).toHaveBeenCalledTimes(1);
      expect(s.observe).toHaveBeenCalledWith({
        signal: 'permission_denied',
        sourceIp: '203.0.113.10',
        userId: USER_ID,
      } satisfies AnomalyObservation);
      expect(s.recordScopeDenied).not.toHaveBeenCalled();
    });

    it('送信元 IP と端末の情報が欠けていれば unknown で記録し、観測の送信元は null にする', async () => {
      s.fixture.permissions.clear();
      await s.guard.requirePermission(
        contextOf({ ipAddress: null, userAgent: '' }),
        'project:read'
      );
      expect(s.recordPermissionDenied).toHaveBeenCalledWith(
        USER_ID,
        'project:read',
        'unknown',
        'unknown',
        expect.anything(),
        { externalClientId: CLIENT_ID }
      );
      expect(s.observe).toHaveBeenCalledWith({
        signal: 'permission_denied',
        sourceIp: null,
        userId: USER_ID,
      });
    });

    it('権限を外した直後の次の判定で拒否になる（判定の結果を持ち越さない）', async () => {
      expect((await s.guard.requirePermission(CTX, 'project:read')).allowed).toBe(true);
      s.fixture.permissions.delete('project:read');
      const after = await s.guard.requirePermission(CTX, 'project:read');
      expect(errorOf(after).code).toBe('FORBIDDEN');
      // 呼び出しごとに権限を確かめる
      expect(s.hasPermission).toHaveBeenCalledTimes(2);
    });

    it('authorize は権限の拒否を閲覧範囲より先に返し、案件を読まない', async () => {
      s.fixture.permissions.delete('project:read');
      s.fixture.access.set(PROJECT_A, 'out_of_scope');
      const decision = await s.guard.authorize(CTX, 'project:read', {
        kind: 'project',
        projectId: PROJECT_A,
      });
      expect(errorOf(decision).code).toBe('FORBIDDEN');
      expect(s.evaluateProjectAccess).not.toHaveBeenCalled();
      expect(s.recordScopeDenied).not.toHaveBeenCalled();
    });

    it('authorize は閲覧範囲が変わった直後の次の判定で拒否になる', async () => {
      const target: ParentRef = { kind: 'project', projectId: PROJECT_A };
      expect(await s.guard.authorize(CTX, 'project:read', target)).toEqual({
        allowed: true,
        projectId: PROJECT_A,
      });
      s.fixture.access.set(PROJECT_A, 'out_of_scope');
      expect(await s.guard.authorize(CTX, 'project:read', target)).toEqual(notFoundResponse);
    });
  });

  describe('表示を絞るための権限の有無（2.7。2026-11-28 の利用者の判断）', () => {
    it('権限の有無を呼び出しごとに返し、無くても記録も観測もしない', async () => {
      expect(await s.guard.hasPermission(CTX, 'estimate_request:read')).toBe(true);
      s.fixture.permissions.delete('estimate_request:read');
      expect(await s.guard.hasPermission(CTX, 'estimate_request:read')).toBe(false);
      expect(s.hasPermission).toHaveBeenCalledTimes(2);
      expect(s.hasPermission).toHaveBeenLastCalledWith(USER_ID, 'estimate_request:read');
      expect(s.recordPermissionDenied).not.toHaveBeenCalled();
      expect(s.observe).not.toHaveBeenCalled();
    });
  });

  describe('案件の閲覧範囲（2.4, 3.4）', () => {
    it('不在の案件は NOT_FOUND にし、記録しない', () => {
      expect(errorOf(notFoundResponse).code).toBe('NOT_FOUND');
      expect(errorOf(notFoundResponse).retryable).toBe(false);
    });

    it('範囲外の案件は不在と同じ応答にし、外部アプリつきで範囲外を記録する', async () => {
      s.fixture.access.set(PROJECT_A, 'out_of_scope');
      const decision = await s.guard.authorize(CTX, 'project:read', {
        kind: 'project',
        projectId: PROJECT_A,
      });
      expect(decision).toEqual(notFoundResponse);
      expect(s.recordScopeDenied).toHaveBeenCalledTimes(1);
      expect(s.recordScopeDenied).toHaveBeenCalledWith(EXPECTED_DENIAL_CONTEXT, USER_ID, PROJECT_A);
      // 範囲外の観測は recordProjectScopeDenied の中で流れる。権限の拒否の観測は流さない
      expect(s.observe).not.toHaveBeenCalled();
      expect(s.recordPermissionDenied).not.toHaveBeenCalled();
    });

    it('範囲内の案件は案件 ID つきで許し、記録しない', async () => {
      const decision = await s.guard.authorize(CTX, 'project:read', {
        kind: 'project',
        projectId: PROJECT_A,
      });
      expect(decision).toEqual({ allowed: true, projectId: PROJECT_A });
      expect(s.recordScopeDenied).not.toHaveBeenCalled();
    });

    it('一覧の絞り込みの条件を利用者の閲覧範囲で返す（全案件の閲覧なら null）', async () => {
      expect(await s.guard.projectScopeWhere(CTX)).toEqual({ OR: [{ salesPersonId: USER_ID }] });
      s.fixture.scopeWhere = null;
      expect(await s.guard.projectScopeWhere(CTX)).toBeNull();
    });
  });

  describe('現場調査（2.4, 2.5）', () => {
    const target: ParentRef = { kind: 'siteSurvey', projectId: PROJECT_A, siteSurveyId: SURVEY_ID };

    it('指定の案件に属し範囲内なら案件 ID つきで許す', async () => {
      s.fixture.surveys.set(SURVEY_ID, { projectId: PROJECT_A, deletedAt: null });
      expect(await s.guard.authorize(CTX, 'site_survey:read', target)).toEqual({
        allowed: true,
        projectId: PROJECT_A,
      });
    });

    it('不在の現場調査は NOT_FOUND にし、記録しない', async () => {
      expect(await s.guard.authorize(CTX, 'site_survey:read', target)).toEqual(notFoundResponse);
      expect(s.recordScopeDenied).not.toHaveBeenCalled();
    });

    it('実際の案件が指定と食い違い、範囲内なら NOT_FOUND にし、記録しない', async () => {
      s.fixture.surveys.set(SURVEY_ID, { projectId: PROJECT_B, deletedAt: null });
      expect(await s.guard.authorize(CTX, 'site_survey:read', target)).toEqual(notFoundResponse);
      expect(s.recordScopeDenied).not.toHaveBeenCalled();
    });

    it('実際の案件が指定と食い違い、範囲外なら NOT_FOUND にし、実際の案件で記録する', async () => {
      s.fixture.surveys.set(SURVEY_ID, { projectId: PROJECT_B, deletedAt: null });
      s.fixture.access.set(PROJECT_B, 'out_of_scope');
      expect(await s.guard.authorize(CTX, 'site_survey:read', target)).toEqual(notFoundResponse);
      expect(s.recordScopeDenied).toHaveBeenCalledTimes(1);
      expect(s.recordScopeDenied).toHaveBeenCalledWith(EXPECTED_DENIAL_CONTEXT, USER_ID, PROJECT_B);
    });

    it('案件が範囲外なら NOT_FOUND にし、記録する', async () => {
      s.fixture.surveys.set(SURVEY_ID, { projectId: PROJECT_A, deletedAt: null });
      s.fixture.access.set(PROJECT_A, 'out_of_scope');
      expect(await s.guard.authorize(CTX, 'site_survey:read', target)).toEqual(notFoundResponse);
      expect(s.recordScopeDenied).toHaveBeenCalledWith(EXPECTED_DENIAL_CONTEXT, USER_ID, PROJECT_A);
    });

    it('論理削除された現場調査は範囲内でも NOT_FOUND にし、記録しない', async () => {
      s.fixture.surveys.set(SURVEY_ID, {
        projectId: PROJECT_A,
        deletedAt: new Date('2026-11-01T00:00:00.000Z'),
      });
      expect(await s.guard.authorize(CTX, 'site_survey:read', target)).toEqual(notFoundResponse);
      expect(s.recordScopeDenied).not.toHaveBeenCalled();
    });

    it('論理削除された案件の現場調査は NOT_FOUND にし、記録しない', async () => {
      s.fixture.surveys.set(SURVEY_ID, { projectId: PROJECT_A, deletedAt: null });
      s.fixture.access.set(PROJECT_A, 'not_found');
      expect(await s.guard.authorize(CTX, 'site_survey:read', target)).toEqual(notFoundResponse);
      expect(s.recordScopeDenied).not.toHaveBeenCalled();
    });
  });

  describe('写真（2.4, 2.5）', () => {
    const target: ParentRef = { kind: 'surveyImage', siteSurveyId: SURVEY_ID, imageId: IMAGE_ID };

    it('指定の現場調査に属し範囲内なら、写真の案件 ID つきで許す', async () => {
      s.fixture.images.set(IMAGE_ID, {
        surveyId: SURVEY_ID,
        survey: { projectId: PROJECT_A, deletedAt: null },
      });
      expect(await s.guard.authorize(CTX, 'site_survey:read', target)).toEqual({
        allowed: true,
        projectId: PROJECT_A,
      });
    });

    it('不在の写真は NOT_FOUND にし、記録しない', async () => {
      expect(await s.guard.authorize(CTX, 'site_survey:read', target)).toEqual(notFoundResponse);
      expect(s.recordScopeDenied).not.toHaveBeenCalled();
    });

    it('別の現場調査の写真は範囲内でも NOT_FOUND にし、記録しない', async () => {
      s.fixture.images.set(IMAGE_ID, {
        surveyId: OTHER_SURVEY_ID,
        survey: { projectId: PROJECT_A, deletedAt: null },
      });
      expect(await s.guard.authorize(CTX, 'site_survey:read', target)).toEqual(notFoundResponse);
      expect(s.recordScopeDenied).not.toHaveBeenCalled();
    });

    it('範囲外の案件の別の現場調査の写真は NOT_FOUND にし、写真の案件で記録する', async () => {
      s.fixture.images.set(IMAGE_ID, {
        surveyId: OTHER_SURVEY_ID,
        survey: { projectId: PROJECT_B, deletedAt: null },
      });
      s.fixture.access.set(PROJECT_B, 'out_of_scope');
      expect(await s.guard.authorize(CTX, 'site_survey:read', target)).toEqual(notFoundResponse);
      expect(s.recordScopeDenied).toHaveBeenCalledTimes(1);
      expect(s.recordScopeDenied).toHaveBeenCalledWith(EXPECTED_DENIAL_CONTEXT, USER_ID, PROJECT_B);
    });

    it('写真の案件が範囲外なら NOT_FOUND にし、記録する', async () => {
      s.fixture.images.set(IMAGE_ID, {
        surveyId: SURVEY_ID,
        survey: { projectId: PROJECT_A, deletedAt: null },
      });
      s.fixture.access.set(PROJECT_A, 'out_of_scope');
      expect(await s.guard.authorize(CTX, 'site_survey:read', target)).toEqual(notFoundResponse);
      expect(s.recordScopeDenied).toHaveBeenCalledWith(EXPECTED_DENIAL_CONTEXT, USER_ID, PROJECT_A);
    });

    it('論理削除された現場調査の写真は NOT_FOUND にし、記録しない', async () => {
      s.fixture.images.set(IMAGE_ID, {
        surveyId: SURVEY_ID,
        survey: { projectId: PROJECT_A, deletedAt: new Date('2026-11-01T00:00:00.000Z') },
      });
      expect(await s.guard.authorize(CTX, 'site_survey:read', target)).toEqual(notFoundResponse);
      expect(s.recordScopeDenied).not.toHaveBeenCalled();
    });
  });

  describe('見積依頼（2.4, 2.5）', () => {
    const target: ParentRef = {
      kind: 'estimateRequest',
      projectId: PROJECT_A,
      estimateRequestId: ESTIMATE_REQUEST_ID,
    };

    it('指定の案件に属し範囲内なら許す', async () => {
      s.fixture.estimateRequests.set(ESTIMATE_REQUEST_ID, { projectId: PROJECT_A });
      expect(await s.guard.authorize(CTX, 'estimate_request:update', target)).toEqual({
        allowed: true,
        projectId: PROJECT_A,
      });
    });

    it('不在の見積依頼は NOT_FOUND', async () => {
      expect(await s.guard.authorize(CTX, 'estimate_request:update', target)).toEqual(
        notFoundResponse
      );
      expect(s.recordScopeDenied).not.toHaveBeenCalled();
    });

    it('食い違いは範囲内なら記録せず、範囲外なら実際の案件で記録し、どちらも NOT_FOUND', async () => {
      s.fixture.estimateRequests.set(ESTIMATE_REQUEST_ID, { projectId: PROJECT_B });
      expect(await s.guard.authorize(CTX, 'estimate_request:update', target)).toEqual(
        notFoundResponse
      );
      expect(s.recordScopeDenied).not.toHaveBeenCalled();

      s.fixture.access.set(PROJECT_B, 'out_of_scope');
      expect(await s.guard.authorize(CTX, 'estimate_request:update', target)).toEqual(
        notFoundResponse
      );
      expect(s.recordScopeDenied).toHaveBeenCalledTimes(1);
      expect(s.recordScopeDenied).toHaveBeenCalledWith(EXPECTED_DENIAL_CONTEXT, USER_ID, PROJECT_B);
    });

    it('案件が範囲外なら NOT_FOUND にし、記録する', async () => {
      s.fixture.estimateRequests.set(ESTIMATE_REQUEST_ID, { projectId: PROJECT_A });
      s.fixture.access.set(PROJECT_A, 'out_of_scope');
      expect(await s.guard.authorize(CTX, 'estimate_request:update', target)).toEqual(
        notFoundResponse
      );
      expect(s.recordScopeDenied).toHaveBeenCalledWith(EXPECTED_DENIAL_CONTEXT, USER_ID, PROJECT_A);
    });
  });

  describe('受領見積書（2.4, 2.5）', () => {
    const target: ParentRef = {
      kind: 'receivedQuotation',
      projectId: PROJECT_A,
      receivedQuotationId: QUOTATION_ID,
    };

    it('指定の案件に属し範囲内なら許す', async () => {
      s.fixture.quotations.set(QUOTATION_ID, {
        projectId: PROJECT_A,
        deletedAt: null,
        estimateRequest: null,
      });
      expect(await s.guard.authorize(CTX, 'estimate_request:read', target)).toEqual({
        allowed: true,
        projectId: PROJECT_A,
      });
    });

    it('論理削除された受領見積書と、論理削除された見積依頼の配下は NOT_FOUND', async () => {
      s.fixture.quotations.set(QUOTATION_ID, {
        projectId: PROJECT_A,
        deletedAt: new Date('2026-11-01T00:00:00.000Z'),
        estimateRequest: null,
      });
      expect(await s.guard.authorize(CTX, 'estimate_request:read', target)).toEqual(
        notFoundResponse
      );
      s.fixture.quotations.set(QUOTATION_ID, {
        projectId: PROJECT_A,
        deletedAt: null,
        estimateRequest: { projectId: PROJECT_A, deletedAt: new Date('2026-11-01T00:00:00.000Z') },
      });
      expect(await s.guard.authorize(CTX, 'estimate_request:read', target)).toEqual(
        notFoundResponse
      );
      expect(s.recordScopeDenied).not.toHaveBeenCalled();
    });

    it('食い違いは範囲内なら記録せず、範囲外なら実際の案件で記録し、どちらも NOT_FOUND', async () => {
      s.fixture.quotations.set(QUOTATION_ID, {
        projectId: PROJECT_B,
        deletedAt: null,
        estimateRequest: null,
      });
      expect(await s.guard.authorize(CTX, 'estimate_request:read', target)).toEqual(
        notFoundResponse
      );
      expect(s.recordScopeDenied).not.toHaveBeenCalled();

      s.fixture.access.set(PROJECT_B, 'out_of_scope');
      expect(await s.guard.authorize(CTX, 'estimate_request:read', target)).toEqual(
        notFoundResponse
      );
      expect(s.recordScopeDenied).toHaveBeenCalledTimes(1);
      expect(s.recordScopeDenied).toHaveBeenCalledWith(EXPECTED_DENIAL_CONTEXT, USER_ID, PROJECT_B);
    });

    it('案件が範囲外なら NOT_FOUND にし、記録する', async () => {
      s.fixture.quotations.set(QUOTATION_ID, {
        projectId: null,
        deletedAt: null,
        estimateRequest: { projectId: PROJECT_A, deletedAt: null },
      });
      s.fixture.access.set(PROJECT_A, 'out_of_scope');
      expect(await s.guard.authorize(CTX, 'estimate_request:read', target)).toEqual(
        notFoundResponse
      );
      expect(s.recordScopeDenied).toHaveBeenCalledWith(EXPECTED_DENIAL_CONTEXT, USER_ID, PROJECT_A);
    });
  });

  describe('NOT_FOUND の同一性（2.4, 2.5）', () => {
    it('範囲外・食い違い・論理削除・不在の応答はすべて同じ', async () => {
      s.fixture.surveys.set(SURVEY_ID, { projectId: PROJECT_B, deletedAt: null });
      s.fixture.surveys.set(OTHER_SURVEY_ID, {
        projectId: PROJECT_A,
        deletedAt: new Date('2026-11-01T00:00:00.000Z'),
      });
      s.fixture.access.set(PROJECT_B, 'out_of_scope');
      const outOfScope = await s.guard.authorize(CTX, 'project:read', {
        kind: 'project',
        projectId: PROJECT_B,
      });
      const mismatch = await s.guard.authorize(CTX, 'site_survey:read', {
        kind: 'siteSurvey',
        projectId: PROJECT_A,
        siteSurveyId: SURVEY_ID,
      });
      const deleted = await s.guard.authorize(CTX, 'site_survey:read', {
        kind: 'siteSurvey',
        projectId: PROJECT_A,
        siteSurveyId: OTHER_SURVEY_ID,
      });
      const missing = await s.guard.authorize(CTX, 'site_survey:read', {
        kind: 'siteSurvey',
        projectId: PROJECT_A,
        siteSurveyId: MISSING_ID,
      });
      for (const decision of [outOfScope, mismatch, deleted, missing]) {
        expect(decision).toEqual(notFoundResponse);
        expect(JSON.stringify(decision)).toBe(JSON.stringify(notFoundResponse));
      }
      // 応答に案件や対象の ID を含めない
      const text = JSON.stringify(notFoundResponse);
      for (const id of [PROJECT_A, PROJECT_B, SURVEY_ID, OTHER_SURVEY_ID, MISSING_ID]) {
        expect(text).not.toContain(id);
      }
    });
  });
});
