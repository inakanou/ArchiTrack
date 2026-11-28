/**
 * @fileoverview 監査ログの一覧の応答に外部アプリの名称を添えること（claude-connector タスク 8。要件3.7）
 *
 * Claude 経由の 6 種の記録（出力・受領見積書の登録・接続の出来事・権限の拒否・閲覧範囲の外・
 * アップロード先の発行）の metadata の外部アプリの識別子から、許可の一覧の表示名を
 * `metadata.externalAppName` として添える。
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import express, { type Request, type Response, type NextFunction, type Router } from 'express';

const mockAuditLogService = vi.hoisted(() => ({
  createLog: vi.fn(),
  getLogs: vi.fn(),
  exportLogs: vi.fn(),
}));

vi.mock('../../../db', () => ({
  default: vi.fn(() => ({})),
}));

vi.mock('../../../services/audit-log.service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../services/audit-log.service.js')>()),
  AuditLogService: class {
    constructor() {
      return mockAuditLogService;
    }
  },
}));

vi.mock('../../../middleware/authenticate.middleware', () => ({
  authenticate: (req: Request, _res: Response, next: NextFunction) => {
    req.user = {
      userId: 'admin-user-id',
      email: 'admin@example.com',
      roles: ['system-admin'],
    };
    next();
  },
}));

vi.mock('../../../middleware/authorize.middleware', () => ({
  requirePermission: () => (_req: Request, _res: Response, next: NextFunction) => next(),
}));

import auditLogRouter, {
  createAuditLogRoutes,
  createExternalAppNameResolver,
} from '../../../routes/audit-log.routes.js';
import { errorHandler } from '../../../middleware/errorHandler.middleware.js';
import type { AllowedExternalApp } from '../../../oauth/client-registry.js';

const CLIENT_ID = 'claude-connector';
const APP_NAME = 'Claude';

const base = {
  actorId: 'admin-user-id',
  before: null,
  after: null,
  createdAt: new Date('2026-11-28T00:00:00Z'),
};

/** Claude 経由の 6 種の記録（metadata の形は各サービスが書く形に合わせる） */
const connectorLogs = [
  {
    ...base,
    id: 'export',
    action: 'DATA_EXPORTED',
    targetType: 'DataExport',
    targetId: 'project-1',
    metadata: {
      kind: 'connector_project_detail',
      projectId: 'project-1',
      externalClientId: CLIENT_ID,
    },
  },
  {
    ...base,
    id: 'received-quotation',
    action: 'RECEIVED_QUOTATION_CREATED',
    targetType: 'ReceivedQuotation',
    targetId: 'rq-1',
    metadata: { source: 'claude_connector', externalClientId: CLIENT_ID },
  },
  {
    ...base,
    id: 'connection',
    action: 'CONSENT_GRANTED',
    targetType: 'ExternalAppConnection',
    targetId: 'connection-1',
    metadata: { clientId: CLIENT_ID, scopes: ['read'], reason: null },
  },
  {
    ...base,
    id: 'permission-denied',
    action: 'PERMISSION_CHECK_FAILED',
    targetType: 'Permission',
    targetId: 'project:read',
    metadata: { ipAddress: '192.0.2.1', externalClientId: CLIENT_ID },
  },
  {
    ...base,
    id: 'scope-denied',
    action: 'PROJECT_SCOPE_DENIED',
    targetType: 'Project',
    targetId: 'project-2',
    metadata: { projectId: 'project-2', externalClientId: CLIENT_ID },
  },
  {
    ...base,
    id: 'upload-issued',
    action: 'CONNECTOR_UPLOAD_ISSUED',
    targetType: 'Project',
    targetId: 'project-1',
    metadata: { externalClientId: CLIENT_ID, projectId: 'project-1', slotId: 'slot-1' },
  },
];

function buildApp(router: Router): express.Application {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/audit-logs', router);
  app.use(errorHandler);
  return app;
}

type ListedLog = { id: string; metadata: Record<string, unknown> | null };

function metadataById(body: ListedLog[]): Record<string, Record<string, unknown> | null> {
  return Object.fromEntries(body.map((log) => [log.id, log.metadata]));
}

describe('監査ログの一覧の外部アプリの名称（claude-connector 要件3.7）', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuditLogService.getLogs.mockResolvedValue(connectorLogs);
  });

  /**
   * @requirement claude-connector/REQ-3.7
   */
  it('6 種の記録の外部アプリの識別子から名称を metadata.externalAppName として添える', async () => {
    const resolveExternalAppName = vi.fn((clientId: string) =>
      clientId === CLIENT_ID ? APP_NAME : null
    );
    const app = buildApp(createAuditLogRoutes({ resolveExternalAppName }));

    const response = await request(app).get('/api/v1/audit-logs');

    expect(response.status).toBe(200);
    const metadata = metadataById(response.body as ListedLog[]);
    for (const log of connectorLogs) {
      expect(metadata[log.id]).toEqual({ ...log.metadata, externalAppName: APP_NAME });
    }
    expect(resolveExternalAppName).toHaveBeenCalledWith(CLIENT_ID);
  });

  /**
   * @requirement claude-connector/REQ-3.7
   */
  it('許可の一覧に無いアプリと、外部アプリの無い記録には名称を添えない', async () => {
    mockAuditLogService.getLogs.mockResolvedValue([
      {
        ...base,
        id: 'removed-app',
        action: 'DATA_EXPORTED',
        targetType: 'DataExport',
        targetId: 'project-1',
        metadata: { kind: 'connector_project_detail', externalClientId: 'removed-app' },
      },
      {
        ...base,
        id: 'null-client',
        action: 'CONNECTION_ENDED',
        targetType: 'ExternalAppConnection',
        targetId: 'connection-1',
        metadata: { clientId: null },
      },
      {
        ...base,
        id: 'screen',
        action: 'ROLE_CREATED',
        targetType: 'Role',
        targetId: 'role-1',
        metadata: { ipAddress: '127.0.0.1' },
      },
      {
        ...base,
        id: 'no-metadata',
        action: 'ROLE_CREATED',
        targetType: 'Role',
        targetId: 'role-2',
        metadata: null,
      },
    ]);
    const app = buildApp(
      createAuditLogRoutes({
        resolveExternalAppName: (clientId) => (clientId === CLIENT_ID ? APP_NAME : null),
      })
    );

    const response = await request(app).get('/api/v1/audit-logs');

    expect(response.status).toBe(200);
    expect(metadataById(response.body as ListedLog[])).toEqual({
      'removed-app': { kind: 'connector_project_detail', externalClientId: 'removed-app' },
      'null-client': { clientId: null },
      screen: { ipAddress: '127.0.0.1' },
      'no-metadata': null,
    });
  });

  /**
   * @requirement claude-connector/REQ-3.7
   */
  it('名称を引く関数が無い経路（外部アプリの設定が無効）では名称を添えない', async () => {
    for (const router of [createAuditLogRoutes(), auditLogRouter]) {
      const response = await request(buildApp(router)).get('/api/v1/audit-logs');

      expect(response.status).toBe(200);
      const metadata = metadataById(response.body as ListedLog[]);
      for (const log of connectorLogs) {
        expect(metadata[log.id]).toEqual(log.metadata);
      }
    }
  });
});

describe('許可の一覧から外部アプリの名称を引く関数（claude-connector 要件3.7）', () => {
  const allowed: AllowedExternalApp = {
    clientId: CLIENT_ID,
    clientSecret: 'secret',
    displayName: APP_NAME,
    redirectUris: ['https://claude.ai/api/mcp/auth_callback'],
    tokenEndpointAuthMethod: 'client_secret_post',
  };

  /**
   * @requirement claude-connector/REQ-3.7
   */
  it('許可の一覧にあるアプリは表示名を、無いアプリは null を返す', () => {
    const resolve = createExternalAppNameResolver({ loadAllowedClients: () => [allowed] });

    expect(resolve(CLIENT_ID)).toBe(APP_NAME);
    expect(resolve('removed-app')).toBeNull();
  });
});
