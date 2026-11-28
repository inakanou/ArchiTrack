/**
 * @fileoverview connector の経路を Express へ載せる（claude-connector タスク 3.1・3.2）
 *
 * app.ts が、外部アプリの設定が有効なとき（`mountExternalAppOAuth` の戻り値があるとき）だけ、
 * 全体の本文の解析（`express.json`）より前に呼ぶ。設定が無効な環境では呼ばれず、何も載らない（1.6）。
 *
 * 載せる経路：
 * - `GET /.well-known/oauth-protected-resource/mcp`：保護されたリソースの情報（認証なし。1.2）
 * - `/mcp`：MCP の窓口（1.1）。前段の順序は次のとおり（design §mountConnector と ConnectorConfig）
 *   1. Host の検査（公開のホスト名だけ）
 *   2. Origin の検査（公開のホスト名・claude.ai・claude.com。Origin の無い要求は通る）
 *   3. 経路だけの本文の解析（4 MiB、strict）
 *   4. 既存の認証と利用者ごとの回数制限（`protect('read')`。401・429 と主体。1.3, 1.4）
 *   5. 認証の情報の受け渡し（`req.auth`）
 *   6. 要求ごとのサーバー（`createMcpHandler` の `legacy: 'stateless'`）。GET と DELETE は SDK の既定で 405
 *
 * - `PUT /connector-uploads/:slotId`：アップロードの受け口（タスク 5.3。送信元 IP ごとの回数制限の後、本文を読む前に照合する。
 *   9.4-9.7）。全体の本文の解析より前に載るので、経路だけで本文を読む
 *
 * 設定の解決（`resolveConnectorConfig`）が失敗すれば例外を投げ、何も載せずに起動を止める（9.3, 9.11）。
 *
 * Requirements (claude-connector): 1.1, 1.2, 1.3, 1.4, 1.6, 1.7, 2.2, 4.4, 9.4, 9.5, 9.6, 9.7
 * Design: mountConnector と ConnectorConfig、McpServerFactory、UploadRoutes
 */

import { hostHeaderValidation, originValidation } from '@modelcontextprotocol/express';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler } from '@modelcontextprotocol/server';
import express, {
  type ErrorRequestHandler,
  type Express,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from 'express';
import type { PrismaClient } from '../generated/prisma/client.js';
import { recordPermissionCheckFailure } from '../middleware/authorize.middleware.js';
import { getClientIp } from '../middleware/client-ip.js';
import {
  getExternalAppPrincipal,
  protectedResourceMetadataUrl,
} from '../middleware/external-app-auth.middleware.js';
import type { MountedExternalAppOAuth } from '../oauth/provider.js';
import { AuditLogService } from '../services/audit-log.service.js';
import { ExportAuditService } from '../services/export-audit.service.js';
import { getSharedProjectScopeService } from '../services/project-scope.service.js';
import logger from '../utils/logger.js';
import { mountUploadRoutes, type UploadRouteDeps } from './upload/upload.routes.js';
import { resolveConnectorConfig } from './connector-config.js';
import type { ConnectorRequestInfo, RegisteredTool } from './connector.types.js';
import { createConnectorAuthInfo, createConnectorServerFactory } from './mcp-server-factory.js';
import {
  buildProtectedResourceMetadata,
  createProtectedResourceMetadataHandler,
  PROTECTED_RESOURCE_METADATA_PATH,
} from './protected-resource-metadata.js';

export const MCP_PATH = '/mcp';

/** /mcp の本文の上限（4 MiB。nginx の `client_max_body_size 4m` と同じ） */
export const MCP_MAX_REQUEST_BODY_BYTES = 4 * 1024 * 1024;

/** Origin の検査で、公開のホスト名に足して許すホスト名（Claude の web と desktop） */
const CLAUDE_ORIGIN_HOSTS: readonly string[] = ['claude.ai', 'claude.com'];

/** 範囲の不足で記録する、求めた権限の名前 */
const WRITE_SCOPE_PERMISSION = 'scope:write';

const UNKNOWN_REQUEST_VALUE = 'unknown';

/**
 * connector の載せ方の依存
 */
export interface ConnectorDeps {
  /** 実行環境（`NODE_ENV`）。development と test 以外（未設定を含む）は公開の origin に https を求める */
  readonly nodeEnv: string | undefined;
  /** /mcp の要求ごとのサーバーに登録する操作の一覧（本番は操作の表。タスク 7） */
  readonly tools: readonly RegisteredTool[];
  /** 出力の記録と範囲の拒否の記録に使う */
  readonly prisma: PrismaClient;
  /**
   * アップロードの受け口の部品（5.3）：受け取りのサービス（ファイルの保存先を持つ）と、
   * 送信元 IP ごとの回数制限の保存先・無効化の判定
   */
  readonly upload: Pick<UploadRouteDeps, 'uploadSlotService' | 'rateLimit'>;
}

/** pino-http が付ける要求の識別子 */
function requestIdOf(req: Request): string | null {
  const id = (req as Request & { id?: unknown }).id;
  return typeof id === 'string' || typeof id === 'number' ? String(id) : null;
}

function toRequestInfo(req: Request): ConnectorRequestInfo {
  return {
    requestId: requestIdOf(req),
    method: req.method,
    path: MCP_PATH,
    ipAddress: getClientIp(req),
    userAgent: req.get('user-agent') ?? null,
  };
}

/** Bearer のトークンを読む（`protect` が形を検証した後にだけ呼ぶ） */
function bearerTokenOf(req: Request): string {
  const header = req.headers.authorization ?? '';
  return header.slice(header.indexOf(' ') + 1);
}

/** 経路だけの本文の解析の失敗を、要求の値を返さない固定の応答にする */
const handleBodyError: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  const parserError = error as { type?: unknown; status?: unknown };
  if (typeof parserError.type !== 'string' || typeof parserError.status !== 'number') {
    next(error);
    return;
  }
  if (parserError.type === 'entity.too.large') {
    res.status(413).json({ error: 'payload_too_large' });
    return;
  }
  res.status(400).json({ error: 'invalid_request' });
};

/**
 * connector の経路を載せる
 *
 * @param app - Express のアプリ
 * @param mounted - 載せた外部アプリの認可サーバー
 * @param deps - 依存
 * @throws {ConnectorConfigError} 本番と staging で資源の URL が https でないときなど、設定が不正なとき（起動を止める）
 */
export function mountConnector(
  app: Express,
  mounted: MountedExternalAppOAuth,
  deps: ConnectorDeps
): void {
  // 経路を載せる前に解決し、設定の誤りでは何も載せない
  const config = resolveConnectorConfig(mounted.resourceUrl, mounted.issuer, deps.nodeEnv ?? '');
  const resourceMetadataUrl = protectedResourceMetadataUrl(mounted.resourceUrl);

  const exportAudit = new ExportAuditService({
    auditLogService: new AuditLogService({ prisma: deps.prisma }),
    // 共有のインスタンスは要求のたびに取り直す（PrismaClient・RBACService の作り直しに追従する）
    scopeService: {
      evaluateProjectAccess: (userId, projectId) =>
        getSharedProjectScopeService().evaluateProjectAccess(userId, projectId),
    },
  });
  const factory = createConnectorServerFactory({
    tools: deps.tools,
    exportAudit,
    logger,
    recordScopeDenied: (principal, request) =>
      recordPermissionCheckFailure(
        principal.userId,
        WRITE_SCOPE_PERMISSION,
        request.ipAddress ?? UNKNOWN_REQUEST_VALUE,
        request.userAgent ?? UNKNOWN_REQUEST_VALUE,
        deps.prisma,
        { externalClientId: principal.clientId }
      ),
  });
  const onerror = (error: Error): void => {
    logger.error({ errorName: error.name }, 'connector MCP handler failed');
  };
  const mcpHandler = toNodeHandler(
    createMcpHandler(factory, {
      legacy: 'stateless',
      responseMode: 'json',
      maxRequestBodySize: MCP_MAX_REQUEST_BODY_BYTES,
      onerror,
    }),
    { onerror, maxRequestBodySize: MCP_MAX_REQUEST_BODY_BYTES }
  );

  const attachAuthInfo: RequestHandler = (req, _res, next) => {
    const principal = getExternalAppPrincipal(req);
    (req as Request & { auth?: unknown }).auth = createConnectorAuthInfo(
      bearerTokenOf(req),
      principal,
      toRequestInfo(req),
      resourceMetadataUrl
    );
    next();
  };
  const handleMcp = (req: Request, res: Response, next: NextFunction): void => {
    mcpHandler(req, res, req.body).catch(next);
  };

  // `resource` は URL の正規化を挟まず、OAUTH_RESOURCE_URL の文字のまま返す（想定利用者との完全一致）
  const metadata = buildProtectedResourceMetadata(mounted.resourceUrl, config.authorizationServer);
  app.get(PROTECTED_RESOURCE_METADATA_PATH, createProtectedResourceMetadataHandler(metadata));

  app.all(
    MCP_PATH,
    hostHeaderValidation([...config.allowedHosts]),
    originValidation([...config.allowedHosts, ...CLAUDE_ORIGIN_HOSTS]),
    express.json({ limit: MCP_MAX_REQUEST_BODY_BYTES, strict: true }),
    handleBodyError,
    ...mounted.externalAppAuth.protect('read'),
    attachAuthInfo,
    handleMcp
  );

  // アップロードの受け口（9.4-9.7）。読み出しの経路は置かない
  mountUploadRoutes(app, deps.upload);
}
