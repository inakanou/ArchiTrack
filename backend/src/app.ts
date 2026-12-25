import express, { Request, Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import swaggerUi from 'swagger-ui-express';
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import getPrismaClient from './db.js';
import redis from './redis.js';
import { httpLogger } from './middleware/logger.middleware.js';
import logger from './utils/logger.js';
import {
  apiLimiter,
  healthCheckLimiter,
  mountAuthRateLimitPolicy,
  rateLimiters,
} from './middleware/rateLimit.middleware.js';
import { validateEnv } from './config/env.js';
import { runtimeMode } from './config/runtime-mode.js';
import { configureTrustProxy } from './middleware/client-ip.js';
import {
  errorHandler,
  notFoundHandler,
  observeServerErrorResponses,
} from './middleware/errorHandler.middleware.js';
import { httpsRedirect, hsts } from './middleware/httpsRedirect.middleware.js';
import { generateCsrfToken } from './middleware/csrf.middleware.js';
import { mountExternalAppOAuth } from './oauth/provider.js';
import { mountConnector } from './connector/mount-connector.js';
import { resolveConnectorConfig } from './connector/connector-config.js';
import {
  UploadSlotService,
  createLazyUploadSlotStorage,
} from './connector/upload/upload-slot.service.js';
import { getSharedConnectorGuard } from './connector/connector-guard.js';
import { createPhotoRenderer } from './connector/photo-renderer.js';
import {
  createConnectorTools,
  createLazyReceivedQuotationService,
} from './connector/tools/connector-tools.js';
import { getStorageProvider, getStorageType } from './storage/index.js';
import adminRoutes from './routes/admin.routes.js';
import adminSettingsRoutes from './routes/admin-settings.routes.js';
import authRoutes from './routes/auth.routes.js';
import { createInvitationRoutes } from './routes/invitation.routes.js';
import rolesRoutes from './routes/roles.routes.js';
import permissionsRoutes from './routes/permissions.routes.js';
import userRolesRoutes from './routes/user-roles.routes.js';
import userInventoryRoutes from './routes/user-inventory.routes.js';
import { createAuditLogRoutes, createExternalAppNameResolver } from './routes/audit-log.routes.js';
import sessionRoutes from './routes/session.routes.js';
import jwksRoutes from './routes/jwks.routes.js';
import usersRoutes from './routes/users.routes.js';
import projectsRoutes from './routes/projects.routes.js';
import tradingPartnersRoutes from './routes/trading-partners.routes.js';
import siteSurveysRoutes, { projectSurveyImagesRouter } from './routes/site-surveys.routes.js';
import constructionPhotosRoutes from './routes/construction-photos.routes.js';
import constructionPhotoImagesRoutes from './routes/construction-photo-images.routes.js';
import constructionSignboardsRoutes from './routes/construction-signboards.routes.js';
import surveyImagesRoutes from './routes/survey-images.routes.js';
import annotationRoutes from './routes/annotation.routes.js';
import quantityTablesRoutes from './routes/quantity-tables.routes.js';
import quantityGroupsRoutes from './routes/quantity-groups.routes.js';
import quantityItemsRoutes from './routes/quantity-items.routes.js';
import autocompleteRoutes from './routes/autocomplete.routes.js';
import itemizedStatementsRoutes from './routes/itemized-statements.routes.js';
import estimateRequestsRoutes from './routes/estimate-requests.routes.js';
import receivedQuotationRoutes from './routes/received-quotation.routes.js';
import estimateRequestStatusRoutes from './routes/estimate-request-status.routes.js';
import companyInfoRoutes from './routes/company-info.routes.js';
import estimatesRoutes from './routes/estimates.routes.js';
import projectQuotationsRoutes from './routes/project-quotations.routes.js';
import unitPriceLedgerRoutes from './routes/unit-price-ledger.routes.js';
import claudeVisionRoutes from './routes/claude-vision.routes.js';
import contractsRoutes from './routes/contracts.routes.js';
import schedulesRoutes from './routes/schedules.routes.js';
import executionBudgetRoutes from './routes/execution-budget.routes.js';
import orderRoutes from './routes/order.routes.js';
import progressRoutes from './routes/progress.routes.js';
import costMonthlyCloseRoutes from './routes/cost-monthly-close.routes.js';
import exportRoutes from './routes/export.routes.js';
import {
  mountExternalAppConnectionRoutes,
  mountExternalAppConsentRoutes,
  mountExternalAppResourceRoutes,
} from './routes/external-app.routes.js';
import { AuditLogService } from './services/audit-log.service.js';
import { ExternalAppConnectionService } from './services/external-app-connection.service.js';
import { AnnotationService } from './services/annotation.service.js';
import { ProjectService } from './services/project.service.js';
import { ReceivedQuotationService } from './services/received-quotation.service.js';
import { SignedUrlService } from './services/signed-url.service.js';
import { SiteSurveyService } from './services/site-survey.service.js';
import { SimilarPriceService } from './services/unit-price-ledger/similar-price.service.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

const app = express();

// Validate and retrieve environment variables
const env = validateEnv();

// 信頼する中継の段数だけ X-Forwarded-* を読む（全面的な信頼にしない。要件35.1、35.2）
configureTrustProxy(app, env.TRUST_PROXY_HOPS);

// Middleware
// Force HTTPS (production only)
app.use(httpsRedirect);
app.use(hsts);

// Apply HTTP logging
app.use(httpLogger);

// 5xx の応答を異常の検知へ送る（user-authentication 要件43.3）
app.use(observeServerErrorResponses);

// Configure security headers
app.use(
  helmet({
    // Content Security Policy
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        scriptSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'https:'],
      },
    },
    // Cross-Origin-Embedder-Policy
    crossOriginEmbedderPolicy: false, // フロントエンドとの連携のため無効化
    // Cross-Origin-Resource-Policy
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);

// 外部アプリの認可サーバー（要件46〜48）。本文の解析と CORS より前に載せ、担当の経路だけを扱う。
// 許可するアプリが無ければ何も載せない。構築の失敗は例外で起動を止める
const externalAppOAuth = mountExternalAppOAuth(app, getPrismaClient());

app.use(
  cors({
    origin: env.FRONTEND_URL,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token'],
    // X-Request-Id はサーバーで生成した要求識別子（logger.middleware の REQUEST_ID_HEADER。要件42.5）
    exposedHeaders: ['Content-Length', 'X-Request-Id'],
    maxAge: 86400, // 24 hours - preflight cache
  })
);

// Compression middleware (reduce response size)
app.use(
  compression({
    // Compress only responses larger than 1KB
    threshold: 1024,
    // Compression level (0-9, default is 6)
    level: 6,
  })
);

// 同意の API（要件46・47）。認証と CSRF の検証の後に小さな上限で本文を読むので、全体の本文の解析より前に載せる。
// 認可サーバーが載っていない環境では載せない（404 のまま）
if (externalAppOAuth) {
  mountExternalAppConsentRoutes(app, externalAppOAuth, getPrismaClient());
  // 外部アプリ用の窓口の確認用の経路（要件51.2。業務データを返さない）。設定が無ければ載せない（404 のまま）
  mountExternalAppResourceRoutes(app, externalAppOAuth);
  // Claude のコネクタ（claude-connector 要件1.1、1.2、1.6）。経路ごとに本文を読むので、全体の本文の解析より前に載せる。
  // 本番で資源の URL が https でなければ設定のエラーで起動を止める（要件9.3、9.11）。
  const connectorConfig = resolveConnectorConfig(
    externalAppOAuth.resourceUrl,
    externalAppOAuth.issuer,
    process.env.NODE_ENV ?? ''
  );
  const connectorPrisma = getPrismaClient();
  const connectorAuditLogService = new AuditLogService({ prisma: connectorPrisma });
  // ファイルの保存先は要求のたびに解決する（未設定なら、使う操作と受け取りが失敗する）
  const connectorStorage = createLazyUploadSlotStorage(getStorageProvider);
  // アップロード先のサービスは、発行（create_upload_slot）・受け口・登録（register_received_quotation）で
  // 同じインスタンス（同じ prisma と保存先）を使う（claude-connector タスク 6.3）
  const connectorUploadSlotService = new UploadSlotService({
    prisma: connectorPrisma,
    storage: connectorStorage,
    auditLogService: connectorAuditLogService,
    publicOrigin: connectorConfig.publicOrigin,
  });
  mountConnector(app, externalAppOAuth, {
    nodeEnv: process.env.NODE_ENV,
    // 操作の表（11 件。claude-connector 要件1.5、2.2、3.1、10.13）。判定は画面と同じ権限のキャッシュと閲覧範囲を使う
    tools: createConnectorTools({
      guard: getSharedConnectorGuard(),
      projectService: new ProjectService({
        prisma: connectorPrisma,
        auditLogService: connectorAuditLogService,
      }),
      siteSurveyService: new SiteSurveyService({
        prisma: connectorPrisma,
        auditLogService: connectorAuditLogService,
      }),
      annotationService: new AnnotationService({ prisma: connectorPrisma }),
      photoRenderer: createPhotoRenderer({ storage: connectorStorage }),
      signedUrlService: new SignedUrlService({ prisma: connectorPrisma }),
      similarPriceService: new SimilarPriceService({ prisma: connectorPrisma }),
      receivedQuotationService: createLazyReceivedQuotationService(() => {
        const storageProvider = getStorageProvider();
        if (!storageProvider) {
          throw new Error('Storage provider is not configured. Check environment settings.');
        }
        return new ReceivedQuotationService({
          prisma: connectorPrisma,
          storageProvider,
          auditLogService: connectorAuditLogService,
        });
      }),
      uploadSlotService: connectorUploadSlotService,
    }),
    prisma: connectorPrisma,
    // アップロードの受け口（claude-connector 要件9.4〜9.7）。
    // 送信元 IP ごとの回数制限は既存の制限と同じ Redis と無効化の判定（本番では無効にできない）を使う
    upload: {
      uploadSlotService: connectorUploadSlotService,
      rateLimit: { runtimeMode, getRedisClient: () => redis.getClient() },
    },
  });
}

// Claude Vision API routes (registered BEFORE global body-parser to use route-level 50MB limit)
// Requirements: 21.1 - ルートレベルで独自のexpress.json({ limit: '50mb' })を持つ
app.use('/api/claude-vision', claudeVisionRoutes);

app.use(express.json({ limit: '5mb' })); // サムネイル更新のBase64画像データ用に制限を増加
app.use(cookieParser());

// Swagger UI setup（開発用の機能。実行環境が development / test と明示されたときだけ有効。要件42.9）
if (runtimeMode.isDevelopmentFeatureEnabled()) {
  try {
    const swaggerSpec = JSON.parse(readFileSync(join(__dirname, '../docs/api-spec.json'), 'utf-8'));
    app.use(
      '/docs',
      swaggerUi.serve,
      swaggerUi.setup(swaggerSpec, {
        customCss: '.swagger-ui .topbar { display: none }',
        customSiteTitle: 'ArchiTrack API Documentation',
        swaggerOptions: {
          persistAuthorization: true,
          displayOperationId: false,
        },
      })
    );

    // Swagger JSON spec endpoint
    app.get('/docs/json', (_req: Request, res: Response) => {
      res.setHeader('Content-Type', 'application/json');
      res.send(swaggerSpec);
    });
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error));
    logger.warn({ err }, 'Swagger spec not available');
  }
}

/**
 * @swagger
 * /health:
 *   get:
 *     summary: Health check
 *     description: Check the health status of the API and its dependencies (Database, Redis)
 *     tags:
 *       - Health
 *     responses:
 *       200:
 *         description: Server is healthy
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: ok
 *                 timestamp:
 *                   type: string
 *                   format: date-time
 *                 services:
 *                   type: object
 *                   properties:
 *                     database:
 *                       type: string
 *                       enum: [connected, disconnected]
 *                     redis:
 *                       type: string
 *                       enum: [connected, disconnected]
 */
// Health check endpoint with timeout
app.get('/health', healthCheckLimiter, async (req: Request, res: Response) => {
  const services: Record<string, string> = {};
  const CHECK_TIMEOUT = 2000; // 2秒でタイムアウト

  // Helper function to add timeout to promises
  const withTimeout = <T>(promise: Promise<T>, timeoutMs: number): Promise<T> => {
    return Promise.race([
      promise,
      new Promise<T>((_, reject) => setTimeout(() => reject(new Error('Timeout')), timeoutMs)),
    ]);
  };

  // PostgreSQL check (optional)
  try {
    const prisma = getPrismaClient();
    await withTimeout(prisma.$queryRaw`SELECT 1`, CHECK_TIMEOUT);
    services.database = 'connected';
  } catch (error) {
    req.log.warn({ err: error }, 'PostgreSQL not available');
    services.database = 'disconnected';
    // Server can run even without DB connection
  }

  // Redis check (optional)
  try {
    await withTimeout(redis.ping(), CHECK_TIMEOUT);
    services.redis = 'connected';
  } catch (error) {
    req.log.warn({ err: error }, 'Redis not available');
    services.redis = 'disconnected';
    // Server can run even without Redis connection
  }

  // Server is OK if it's running
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    services,
  });
});

// Favicon handler - respond to browser favicon requests
app.get('/favicon.ico', (_req: Request, res: Response) => {
  res.status(204).end(); // No Content
});

// JWKS endpoint (RFC 7517) - JWT public key distribution
app.use('/.well-known', jwksRoutes);

/**
 * @swagger
 * /csrf-token:
 *   get:
 *     summary: Get CSRF Token
 *     description: Generate and return a CSRF token for subsequent state-changing requests
 *     tags:
 *       - Security
 *     responses:
 *       200:
 *         description: CSRF token generated successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 csrfToken:
 *                   type: string
 *                   example: a1b2c3d4e5f6...
 */
// CSRF token endpoint
app.get('/csrf-token', (_req: Request, res: Response) => {
  const token = generateCsrfToken();

  // Send as cookie (HttpOnly, Secure, SameSite=Strict)
  res.cookie('csrf-token', token, {
    httpOnly: false, // Accessible from JavaScript (to set X-CSRF-Token header)
    secure: process.env.NODE_ENV === 'production', // HTTPS only in production
    sameSite: 'strict', // CSRF attack protection
    maxAge: 24 * 60 * 60 * 1000, // 24 hours
  });

  // Also send in response body
  res.json({ csrfToken: token });
});

/**
 * @swagger
 * /api:
 *   get:
 *     summary: API Information
 *     description: Returns API version and basic information
 *     tags:
 *       - Health
 *     responses:
 *       200:
 *         description: API information
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *                   example: ArchiTrack API
 *                 version:
 *                   type: string
 *                   example: 1.0.0
 */
// API routes
// Apply rate limiting to all API endpoints
app.use('/api', apiLimiter);

app.get('/api', (_req: Request, res: Response) => {
  res.json({
    message: 'ArchiTrack API',
    version: '1.0.0',
  });
});

// 認証系の専用の制限（2FA の検証・リセットの実行と検証・登録と招待の検証）。認証・招待のルーターより前に掛ける
mountAuthRateLimitPolicy(app, rateLimiters);

// Authentication routes
app.use('/api/v1/auth', authRoutes);

// Invitation routes
const prisma = getPrismaClient();
app.use('/api/v1/invitations', createInvitationRoutes(prisma));

// RBAC routes
app.use('/api/v1/roles', rolesRoutes);
app.use('/api/v1/permissions', permissionsRoutes);
// 管理者向けの利用者の操作（棚卸し・2FA の再設定など）は user-roles.routes.ts より前に置く。
// 後に置くと user-roles.routes.ts の `/:id` 系の経路が固定の経路（inventory など）を ID として拾う
app.use('/api/v1/users', userInventoryRoutes);
app.use('/api/v1/users', userRolesRoutes);

// Audit log routes
// 外部アプリの設定が有効なら、一覧で外部アプリの名称を許可の一覧から引いて添える。無効なら引かない（claude-connector 要件3.7）
app.use(
  '/api/v1/audit-logs',
  createAuditLogRoutes(
    externalAppOAuth
      ? { resolveExternalAppName: createExternalAppNameResolver(externalAppOAuth.clientRegistry) }
      : {}
  )
);

// 外部アプリの接続の一覧と取り消し（要件49）。本人用と管理者用（ロール admin）の経路。既にある接続を確かめて
// 止める経路なので、認可サーバーが載っていない環境でも載せる（そのとき表示名は client ID になる）
mountExternalAppConnectionRoutes(
  app,
  externalAppOAuth?.connectionService ??
    new ExternalAppConnectionService({ prisma, auditLogService: new AuditLogService({ prisma }) })
);

// 運用設定（ログレベル）の管理。認証と ops:manage の権限を経路ごとに課す（認証の無い旧経路 /admin は設けない）
app.use('/api/v1/admin', adminRoutes);

// システムの設定（外部の AI での読み取りの停止・再開）の管理。認証と settings:update の権限を経路ごとに課す
app.use('/api/v1/admin/settings', adminSettingsRoutes);

// Session management routes
app.use('/api/v1/auth/sessions', sessionRoutes);

// User routes (担当者候補取得等)
app.use('/api/users', usersRoutes);

// Project management routes
app.use('/api/projects', projectsRoutes);

// Trading partner management routes
app.use('/api/trading-partners', tradingPartnersRoutes);

// Site survey management routes
app.use('/api/projects/:projectId/site-surveys', siteSurveysRoutes);
app.use('/api/site-surveys', siteSurveysRoutes);

// プロジェクト配下の注釈付き写真一覧（Requirements (quantity-table-generation): 49.9）
// 写真選択・変更ダイアログが現場調査ごとの個別リクエストを発生させないための入口。
app.use('/api/projects/:projectId/survey-images', projectSurveyImagesRouter);

// Survey images management routes
app.use('/api/site-surveys/:id/images', surveyImagesRoutes);
app.use('/api/site-surveys/images', surveyImagesRoutes);

// Annotation management routes
app.use('/api/site-surveys/images', annotationRoutes);
// Batch annotation routes (POST /api/site-surveys/annotations/batch)
app.use('/api/site-surveys', annotationRoutes);

// Construction photo album management routes (dual mount: nested + flat)
app.use('/api/projects/:projectId/construction-photos', constructionPhotosRoutes);
app.use('/api/construction-photos', constructionPhotosRoutes);

// Construction photo image management routes (dual mount: nested + flat)
app.use('/api/construction-photos/:id/images', constructionPhotoImagesRoutes);
app.use('/api/construction-photos/images', constructionPhotoImagesRoutes);

// Construction signboard master management routes (dual mount: nested + flat)
app.use('/api/projects/:projectId/construction-signboards', constructionSignboardsRoutes);
app.use('/api/construction-signboards', constructionSignboardsRoutes);

// Quantity table management routes
app.use('/api/projects/:projectId/quantity-tables', quantityTablesRoutes);
app.use('/api/quantity-tables', quantityTablesRoutes);

// Quantity group management routes
app.use('/api/quantity-tables/:quantityTableId/groups', quantityGroupsRoutes);
app.use('/api/quantity-groups', quantityGroupsRoutes);

// Quantity item management routes
app.use('/api/quantity-groups/:groupId/items', quantityItemsRoutes);
app.use('/api/quantity-items', quantityItemsRoutes);

// Autocomplete candidates bulk fetch route (Phase 3: project-scoped)
app.use('/api/projects/:projectId/quantity-items', autocompleteRoutes);

// Itemized statement management routes
app.use('/api/projects/:projectId/itemized-statements', itemizedStatementsRoutes);
app.use('/api/itemized-statements', itemizedStatementsRoutes);

// Estimate request management routes
app.use('/api/projects/:projectId/estimate-requests', estimateRequestsRoutes);
app.use('/api/estimate-requests', estimateRequestsRoutes);

// Received quotation management routes (nested under estimate-requests)
app.use('/api/estimate-requests/:id/quotations', receivedQuotationRoutes);
app.use('/api/quotations', receivedQuotationRoutes);

// Project-scoped received quotation routes (for estimate transfer feature, REQ-17.1, REQ-17.2)
app.use('/api/projects/:projectId/quotations', projectQuotationsRoutes);

// 単価台帳（unit-price-ledger。台帳の経路は unit_price_ledger:manage、似た単価は estimate:update で守る）
app.use('/api/unit-price-ledger', unitPriceLedgerRoutes);

// Estimate request status management routes
app.use('/api/estimate-requests', estimateRequestStatusRoutes);

// Company info management routes
app.use('/api/company-info', companyInfoRoutes);

// Estimate management routes
app.use('/api/projects/:projectId/estimates', estimatesRoutes);
app.use('/api/estimates', estimatesRoutes);

// Contract management routes
app.use('/api/projects/:projectId/contracts', contractsRoutes);
app.use('/api/contracts', contractsRoutes);

// Schedule management routes
app.use('/api/projects/:projectId/schedules', schedulesRoutes);
app.use('/api/schedules', schedulesRoutes);

// Execution Budget management routes
// 注意: エクスポートルートはprogressルートより先にマウントする
// （progress/monthly/exportがprogress/monthly/:yearMonthより先にマッチする必要がある）
app.use('/api/projects/:projectId/execution-budget', exportRoutes);
app.use('/api/projects/:projectId/execution-budget', executionBudgetRoutes);
app.use('/api/projects/:projectId/execution-budget/orders', orderRoutes);
app.use('/api/projects/:projectId/execution-budget/progress', progressRoutes);
app.use('/api/projects/:projectId/execution-budget', costMonthlyCloseRoutes);

// Local storage static file serving (development/test only)
if (getStorageType() === 'local' && process.env.LOCAL_STORAGE_PATH) {
  const storagePath = process.env.LOCAL_STORAGE_PATH;
  app.use(
    '/storage',
    express.static(storagePath, {
      maxAge: '1d', // Cache for 1 day
      immutable: true,
    })
  );
}

// 404 handler
app.use(notFoundHandler);

// Error handler (must be last)
app.use(errorHandler);

export default app;
