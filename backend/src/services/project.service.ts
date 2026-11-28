/**
 * @fileoverview プロジェクトサービス
 *
 * プロジェクトのCRUD操作とビジネスロジックを担当します。
 *
 * Requirements:
 * - 1.7, 1.8, 1.14: プロジェクト作成（初期ステータス履歴含む）
 * - 1.15, 1.16: プロジェクト名の一意性チェック（作成時）
 * - 2.1, 2.2, 2.6: プロジェクト一覧表示
 * - 3.1, 3.2, 3.3, 3.4, 3.5: ページネーション
 * - 4.1, 4.1a, 4.1b: 検索（プロジェクト名・顧客名・営業担当者・工事担当者の部分一致）
 * - 5.1, 5.2, 5.3, 5.4: フィルタリング（ステータス、作成日範囲）
 * - 6.1, 6.2, 6.5: ソート
 * - 7.1: プロジェクト詳細取得
 * - 8.2, 8.3, 8.6: プロジェクト更新（楽観的排他制御）
 * - 8.7, 8.8: プロジェクト名の一意性チェック（更新時、自身を除外）
 * - 9.2, 9.6: プロジェクト論理削除
 * - 9.5: 関連データの種類ごとの件数取得（タスク80.1）
 * - 12.4, 12.6: 監査ログ連携（PROJECT_CREATED, PROJECT_UPDATED, PROJECT_DELETED）
 * - 13.4, 13.6: 担当者IDバリデーション（admin以外の有効ユーザー確認）
 * - 16.3, 22.5: フリガナ検索でひらがな・カタカナ両対応（kana-converter使用）
 *
 * @module services/project
 */

import type { PrismaClient, Prisma } from '../generated/prisma/client.js';
import type { IAuditLogService } from '../types/audit-log.types.js';
import type {
  CreateProjectInput,
  UpdateProjectInput,
  SortableField,
  SortOrder,
} from '../schemas/project.schema.js';
import type { ProjectStatus } from '../types/project.types.js';
import { PROJECT_STATUS_LABELS } from '../types/project.types.js';
import { projectQuotationWhere } from './received-quotation.service.js';
import {
  ProjectNotFoundError,
  ProjectValidationError,
  ProjectConflictError,
  DuplicateProjectNameError,
} from '../errors/projectError.js';
import { toKatakana, toHiragana } from '../utils/kana-converter.js';

/**
 * 終端ステータスの定義
 * Requirements: 2.7, 2.8 - デフォルト表示時に除外するステータス
 */
const TERMINAL_STATUSES: ProjectStatus[] = ['COMPLETED', 'CANCELLED', 'LOST'];

/**
 * ProjectService依存関係
 */
export interface ProjectServiceDependencies {
  prisma: PrismaClient;
  auditLogService: IAuditLogService;
}

/**
 * ユーザー情報（表示用）
 */
export interface UserSummary {
  id: string;
  displayName: string;
}

/**
 * 取引先情報（表示用）
 */
export interface TradingPartnerSummary {
  id: string;
  name: string;
  nameKana: string;
}

/**
 * プロジェクト情報（一覧・作成・更新用）
 */
export interface ProjectInfo {
  id: string;
  name: string;
  tradingPartnerId: string | null;
  tradingPartner: TradingPartnerSummary | null;
  salesPerson: UserSummary;
  constructionPerson?: UserSummary;
  siteAddress?: string;
  description?: string;
  status: ProjectStatus;
  statusLabel: string;
  createdAt: Date;
  updatedAt: Date;
  createdById: string;
}

/**
 * プロジェクト詳細（詳細取得用）
 */
export interface ProjectDetail extends ProjectInfo {
  createdBy: UserSummary;
}

/**
 * フィルター条件
 */
export interface ProjectFilter {
  search?: string;
  status?: ProjectStatus[];
  createdFrom?: string;
  createdTo?: string;
  tradingPartnerId?: string;
  /**
   * 終端ステータス（完了・中止・失注）を除外するフラグ
   * ステータスフィルタが未指定の場合のみ有効
   * Requirements: 2.7, 2.8
   */
  excludeTerminalStatuses?: boolean;
}

/**
 * ステータス別件数レスポンス
 * Requirements: 23.1-23.6
 */
export interface StatusCountsResponse {
  /** ステータス別件数（全12ステータス） */
  counts: Record<ProjectStatus, number>;
  /** 全ステータス合計件数 */
  total: number;
}

/**
 * ページネーション入力
 */
export interface PaginationInput {
  page: number;
  limit: number;
}

/**
 * ソート入力
 */
export interface SortInput {
  sort: SortableField;
  order: SortOrder;
}

/**
 * ページネーション情報
 */
export interface PaginationInfo {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

/**
 * ページネーション付きプロジェクト一覧
 */
export interface PaginatedProjects {
  data: ProjectInfo[];
  pagination: PaginationInfo;
}

/**
 * 関連データの種類ごとの件数（9.5。論理削除されていないものだけを数える）
 */
export interface RelatedCounts {
  siteSurveys: number;
  quantityTables: number;
  itemizedStatements: number;
  estimateRequests: number;
  receivedQuotations: number;
  estimates: number;
  contracts: number;
  schedules: number;
  executionBudgets: number;
  constructionPhotos: number;
}

/**
 * Prismaトランザクションクライアント型
 */
type PrismaTransactionClient = Omit<
  PrismaClient,
  '$connect' | '$disconnect' | '$on' | '$transaction' | '$use' | '$extends'
>;

/**
 * プロジェクトサービス
 *
 * プロジェクトのCRUD操作とビジネスロジックを担当します。
 */
export class ProjectService {
  private readonly prisma: PrismaClient;
  private readonly auditLogService: IAuditLogService;

  constructor(deps: ProjectServiceDependencies) {
    this.prisma = deps.prisma;
    this.auditLogService = deps.auditLogService;
  }

  /**
   * プロジェクト作成
   *
   * トランザクション内で以下を実行:
   * 1. プロジェクト名の一意性チェック (Requirements: 1.15, 1.16)
   * 2. 担当者IDのバリデーション（admin以外の有効ユーザー確認）
   * 2b. 取引先IDの実在検証（指定された場合のみ。要件13 の 3）
   * 3. プロジェクト作成
   * 4. 初期ステータス履歴の記録（transitionType='initial'）
   * 5. 監査ログの記録
   *
   * @param input - 作成入力
   * @param actorId - 実行者ID
   * @returns 作成されたプロジェクト情報
   * @throws DuplicateProjectNameError プロジェクト名が重複する場合
   * @throws ProjectValidationError 担当者IDまたは取引先IDが無効な場合
   */
  async createProject(input: CreateProjectInput, actorId: string): Promise<ProjectInfo> {
    return await this.prisma.$transaction(async (tx) => {
      // 1. プロジェクト名の一意性チェック (Requirements: 1.15, 1.16)
      await this.checkProjectNameUniqueness(tx, input.name);

      // 2. 担当者IDのバリデーション
      await this.validateAssignableUser(tx, input.salesPersonId, 'salesPersonId');

      if (input.constructionPersonId) {
        await this.validateAssignableUser(tx, input.constructionPersonId, 'constructionPersonId');
      }

      // 2b. 取引先IDの実在検証（要件13 の 3）
      if (input.tradingPartnerId) {
        await this.validateTradingPartner(tx, input.tradingPartnerId);
      }

      // 3. プロジェクト作成
      const project = await tx.project.create({
        data: {
          name: input.name,
          tradingPartnerId: input.tradingPartnerId || null,
          salesPersonId: input.salesPersonId,
          constructionPersonId: input.constructionPersonId || null,
          siteAddress: input.siteAddress || null,
          description: input.description || null,
          status: 'PREPARING',
          createdById: actorId,
        },
        include: {
          tradingPartner: {
            select: {
              id: true,
              name: true,
              nameKana: true,
            },
          },
          salesPerson: {
            select: {
              id: true,
              displayName: true,
            },
          },
          constructionPerson: {
            select: {
              id: true,
              displayName: true,
            },
          },
          createdBy: {
            select: {
              id: true,
              displayName: true,
            },
          },
        },
      });

      // 4. 初期ステータス履歴の記録
      await tx.projectStatusHistory.create({
        data: {
          projectId: project.id,
          fromStatus: null,
          toStatus: 'PREPARING',
          transitionType: 'initial',
          reason: null,
          changedById: actorId,
        },
      });

      // 5. 監査ログの記録
      await this.auditLogService.createLog({
        action: 'PROJECT_CREATED',
        actorId,
        targetType: 'Project',
        targetId: project.id,
        before: null,
        after: {
          name: project.name,
          tradingPartnerId: project.tradingPartnerId,
          salesPersonId: project.salesPersonId,
          constructionPersonId: project.constructionPersonId,
          siteAddress: project.siteAddress,
          description: project.description,
          status: project.status,
        },
      });

      return this.toProjectInfo(project);
    });
  }

  /**
   * プロジェクト一覧取得
   *
   * ページネーション、検索、フィルタリング、ソートに対応。
   * 論理削除されたプロジェクトは除外される。
   *
   * @param filter - フィルター条件
   * @param pagination - ページネーション入力
   * @param sort - ソート入力
   * @param scopeWhere - 閲覧範囲の絞り込み条件（user-authentication 要件39.3）。
   *   null・省略のときは絞り込まない（全案件閲覧の権限を持つ利用者）
   * @returns ページネーション付きプロジェクト一覧
   */
  async getProjects(
    filter: ProjectFilter,
    pagination: PaginationInput,
    sort: SortInput,
    scopeWhere: Prisma.ProjectWhereInput | null = null
  ): Promise<PaginatedProjects> {
    // WHERE条件の構築
    const where: Prisma.ProjectWhereInput = {
      deletedAt: null,
    };

    // 閲覧範囲（関係者の OR 条件）は検索の OR と混ざらないよう AND で結ぶ
    if (scopeWhere) {
      where.AND = [scopeWhere];
    }

    // 検索キーワード（プロジェクト名・取引先名・営業担当者・工事担当者の部分一致）
    // Requirements: 4.1a, 4.1b - 検索対象に営業担当者・工事担当者を追加
    // Requirements: 16.3, 22.5 - ひらがな・カタカナ両対応検索
    // - ひらがな入力: カタカナに変換してnameKana/name検索、元のひらがなでname検索
    // - カタカナ入力: ひらがなに変換してname検索、元のカタカナでnameKana検索
    // Note: 取引先管理機能（trading-partner.service.ts）と同一パターンを採用
    if (filter.search) {
      const searchKatakana = toKatakana(filter.search);
      const searchHiragana = toHiragana(filter.search);

      where.OR = [
        // プロジェクト名（元の検索キーワード）
        { name: { contains: filter.search, mode: 'insensitive' as const } },
        // 取引先名（カタカナ変換後）
        { tradingPartner: { name: { contains: searchKatakana, mode: 'insensitive' as const } } },
        // 取引先名（ひらがな変換後）
        { tradingPartner: { name: { contains: searchHiragana, mode: 'insensitive' as const } } },
        // 取引先フリガナ（カタカナ変換後）
        {
          tradingPartner: { nameKana: { contains: searchKatakana, mode: 'insensitive' as const } },
        },
        // 営業担当者（元の検索キーワード）
        { salesPerson: { displayName: { contains: filter.search, mode: 'insensitive' as const } } },
        // 工事担当者（元の検索キーワード）
        {
          constructionPerson: {
            displayName: { contains: filter.search, mode: 'insensitive' as const },
          },
        },
      ];
    }

    // ステータスフィルター
    // Requirements: 2.7, 2.8 - ステータスフィルタ指定時はそちらを優先、
    // 未指定かつexcludeTerminalStatuses=trueの場合は終端ステータスを除外
    if (filter.status && filter.status.length > 0) {
      where.status = { in: filter.status };
    } else if (filter.excludeTerminalStatuses) {
      where.status = { notIn: TERMINAL_STATUSES };
    }

    // 作成日範囲フィルター
    if (filter.createdFrom || filter.createdTo) {
      where.createdAt = {};
      if (filter.createdFrom) {
        where.createdAt.gte = new Date(filter.createdFrom);
      }
      if (filter.createdTo) {
        where.createdAt.lte = new Date(filter.createdTo);
      }
    }

    // 取引先IDフィルター
    if (filter.tradingPartnerId) {
      where.tradingPartnerId = filter.tradingPartnerId;
    }

    // 総件数取得
    const total = await this.prisma.project.count({ where });

    // プロジェクト一覧取得
    const projects = await this.prisma.project.findMany({
      where,
      include: {
        tradingPartner: {
          select: {
            id: true,
            name: true,
            nameKana: true,
          },
        },
        salesPerson: {
          select: {
            id: true,
            displayName: true,
          },
        },
        constructionPerson: {
          select: {
            id: true,
            displayName: true,
          },
        },
      },
      orderBy: this.buildOrderBy(sort),
      skip: (pagination.page - 1) * pagination.limit,
      take: pagination.limit,
    });

    return {
      data: projects.map((p) => this.toProjectInfo(p)),
      pagination: {
        page: pagination.page,
        limit: pagination.limit,
        total,
        totalPages: Math.ceil(total / pagination.limit),
      },
    };
  }

  /**
   * プロジェクト詳細取得
   *
   * @param id - プロジェクトID
   * @returns プロジェクト詳細
   * @throws ProjectNotFoundError プロジェクトが存在しない、または論理削除済みの場合
   */
  async getProject(id: string): Promise<ProjectDetail> {
    const project = await this.prisma.project.findUnique({
      where: { id },
      include: {
        tradingPartner: {
          select: {
            id: true,
            name: true,
            nameKana: true,
          },
        },
        salesPerson: {
          select: {
            id: true,
            displayName: true,
          },
        },
        constructionPerson: {
          select: {
            id: true,
            displayName: true,
          },
        },
        createdBy: {
          select: {
            id: true,
            displayName: true,
          },
        },
      },
    });

    if (!project || project.deletedAt !== null) {
      throw new ProjectNotFoundError(id);
    }

    return this.toProjectDetail(project);
  }

  /**
   * プロジェクト更新
   *
   * 楽観的排他制御を実装。expectedUpdatedAtと実際のupdatedAtが一致しない場合は
   * ProjectConflictErrorをスロー。
   *
   * トランザクション内で以下を実行:
   * 1. プロジェクトの存在確認・楽観的排他制御
   * 2. プロジェクト名の一意性チェック（名前変更時のみ）(Requirements: 8.7, 8.8)
   * 3. 担当者IDのバリデーション（更新対象の場合のみ）
   * 3b. 取引先IDの実在検証（設定・変更の場合のみ。要件13 の 3）
   * 4. プロジェクト更新
   * 5. 監査ログの記録
   *
   * @param id - プロジェクトID
   * @param input - 更新入力
   * @param actorId - 実行者ID
   * @param expectedUpdatedAt - 期待される更新日時（楽観的排他制御用）
   * @returns 更新されたプロジェクト情報
   * @throws ProjectNotFoundError プロジェクトが存在しない場合
   * @throws ProjectConflictError 楽観的排他制御エラー
   * @throws DuplicateProjectNameError プロジェクト名が重複する場合
   * @throws ProjectValidationError 担当者IDまたは取引先IDが無効な場合
   */
  async updateProject(
    id: string,
    input: UpdateProjectInput,
    actorId: string,
    expectedUpdatedAt: Date
  ): Promise<ProjectInfo> {
    return await this.prisma.$transaction(async (tx) => {
      // 1. プロジェクトの存在確認
      const project = await tx.project.findUnique({
        where: { id },
        include: {
          tradingPartner: {
            select: {
              id: true,
              name: true,
              nameKana: true,
            },
          },
          salesPerson: {
            select: {
              id: true,
              displayName: true,
            },
          },
          constructionPerson: {
            select: {
              id: true,
              displayName: true,
            },
          },
        },
      });

      if (!project || project.deletedAt !== null) {
        throw new ProjectNotFoundError(id);
      }

      // 楽観的排他制御: updatedAtの比較
      if (project.updatedAt.getTime() !== expectedUpdatedAt.getTime()) {
        throw new ProjectConflictError(
          'プロジェクトは他のユーザーによって更新されました。最新データを確認してください。',
          {
            expectedUpdatedAt: expectedUpdatedAt.toISOString(),
            actualUpdatedAt: project.updatedAt.toISOString(),
          }
        );
      }

      // 2. プロジェクト名の一意性チェック（名前が変更される場合のみ）(Requirements: 8.7, 8.8)
      if (input.name !== undefined && input.name !== project.name) {
        await this.checkProjectNameUniqueness(tx, input.name, id);
      }

      // 3. 担当者IDのバリデーション（更新対象の場合のみ）
      if (input.salesPersonId) {
        await this.validateAssignableUser(tx, input.salesPersonId, 'salesPersonId');
      }

      if (input.constructionPersonId) {
        await this.validateAssignableUser(tx, input.constructionPersonId, 'constructionPersonId');
      }

      // 3b. 取引先IDの実在検証（設定・変更の場合のみ。null は解除であり照会しない。要件13 の 3）
      if (input.tradingPartnerId) {
        await this.validateTradingPartner(tx, input.tradingPartnerId);
      }

      // 4. プロジェクト更新
      const updateData: Prisma.ProjectUpdateInput = {};

      if (input.name !== undefined) {
        updateData.name = input.name;
      }
      if (input.tradingPartnerId !== undefined) {
        if (input.tradingPartnerId === null) {
          updateData.tradingPartner = { disconnect: true };
        } else {
          updateData.tradingPartner = { connect: { id: input.tradingPartnerId } };
        }
      }
      if (input.salesPersonId !== undefined) {
        updateData.salesPerson = { connect: { id: input.salesPersonId } };
      }
      if (input.constructionPersonId !== undefined) {
        if (input.constructionPersonId === null) {
          updateData.constructionPerson = { disconnect: true };
        } else {
          updateData.constructionPerson = { connect: { id: input.constructionPersonId } };
        }
      }
      if (input.siteAddress !== undefined) {
        updateData.siteAddress = input.siteAddress;
      }
      if (input.description !== undefined) {
        updateData.description = input.description;
      }

      const updatedProject = await tx.project.update({
        where: { id },
        data: updateData,
        include: {
          tradingPartner: {
            select: {
              id: true,
              name: true,
              nameKana: true,
            },
          },
          salesPerson: {
            select: {
              id: true,
              displayName: true,
            },
          },
          constructionPerson: {
            select: {
              id: true,
              displayName: true,
            },
          },
        },
      });

      // 5. 監査ログの記録
      await this.auditLogService.createLog({
        action: 'PROJECT_UPDATED',
        actorId,
        targetType: 'Project',
        targetId: id,
        before: {
          name: project.name,
          tradingPartnerId: project.tradingPartnerId,
          salesPersonId: project.salesPersonId,
          constructionPersonId: project.constructionPersonId,
          siteAddress: project.siteAddress,
          description: project.description,
        },
        after: {
          name: updatedProject.name,
          tradingPartnerId: updatedProject.tradingPartnerId,
          salesPersonId: updatedProject.salesPersonId,
          constructionPersonId: updatedProject.constructionPersonId,
          siteAddress: updatedProject.siteAddress,
          description: updatedProject.description,
        },
      });

      return this.toProjectInfo(updatedProject);
    });
  }

  /**
   * プロジェクト削除（論理削除）
   *
   * deletedAtフィールドに現在日時を設定して論理削除を行う。
   *
   * @param id - プロジェクトID
   * @param actorId - 実行者ID
   * @throws ProjectNotFoundError プロジェクトが存在しない、または既に削除済みの場合
   */
  async deleteProject(id: string, actorId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      // プロジェクトの存在確認
      const project = await tx.project.findUnique({
        where: { id },
        select: {
          id: true,
          name: true,
          tradingPartnerId: true,
          status: true,
          deletedAt: true,
        },
      });

      if (!project || project.deletedAt !== null) {
        throw new ProjectNotFoundError(id);
      }

      // 論理削除
      await tx.project.update({
        where: { id },
        data: { deletedAt: new Date() },
      });

      // 監査ログの記録
      await this.auditLogService.createLog({
        action: 'PROJECT_DELETED',
        actorId,
        targetType: 'Project',
        targetId: id,
        before: {
          name: project.name,
          tradingPartnerId: project.tradingPartnerId,
          status: project.status,
        },
        after: null,
      });
    });
  }

  /**
   * 関連データの種類ごとの件数取得（9.5。タスク80.1）
   *
   * 論理削除されていない関連データを種類ごとに数える。
   * 受領見積書は一覧（include: 'all'）と同じ条件、工事写真は論理削除されていないアルバムのもの。
   *
   * @param id - プロジェクトID
   * @returns 関連データの種類ごとの件数
   * @throws ProjectNotFoundError プロジェクトが存在しない場合
   */
  async getRelatedCounts(id: string): Promise<RelatedCounts> {
    // プロジェクトの存在確認
    const project = await this.prisma.project.findUnique({
      where: { id },
      select: { id: true, deletedAt: true },
    });

    if (!project || project.deletedAt !== null) {
      throw new ProjectNotFoundError(id);
    }

    const live = { where: { projectId: id, deletedAt: null } };
    const [
      siteSurveys,
      quantityTables,
      itemizedStatements,
      estimateRequests,
      receivedQuotations,
      estimates,
      contracts,
      schedules,
      executionBudgets,
      constructionPhotos,
    ] = await Promise.all([
      this.prisma.siteSurvey.count(live),
      this.prisma.quantityTable.count(live),
      this.prisma.itemizedStatement.count(live),
      this.prisma.estimateRequest.count(live),
      this.prisma.receivedQuotation.count({ where: projectQuotationWhere(id, 'all') }),
      this.prisma.estimate.count(live),
      this.prisma.contract.count(live),
      this.prisma.constructionSchedule.count(live),
      this.prisma.executionBudget.count(live),
      this.prisma.constructionPhoto.count({
        where: { album: { projectId: id, deletedAt: null } },
      }),
    ]);

    return {
      siteSurveys,
      quantityTables,
      itemizedStatements,
      estimateRequests,
      receivedQuotations,
      estimates,
      contracts,
      schedules,
      executionBudgets,
      constructionPhotos,
    };
  }

  /**
   * 取引先IDの実在検証
   *
   * 要件13 の 3（取引先が指定された場合、取引先IDが有効な取引先マスタのIDである
   * ことを検証する）
   *
   * 外部キー制約では条文を満たさない。タスク 115.311 が実測した現況は次のとおりである
   * （2026-09-07、コミット 7b0b156a の作業ツリー、backend/prisma/migrations を適用した
   * PostgreSQL に対して本番の ProjectService を直接呼び出して観測）。
   *
   * - 作成経路で実在しない取引先IDを渡すと Prisma が P2003 を投げ、
   *   errorHandler.middleware.ts の「その他の Prisma エラー」分岐が汎用の
   *   400 Database Error（detail は Database operation failed）へ落とす。
   *   どのフィールドが不正かはレスポンスに現れない。
   * - 更新経路は nested connect のため P2025 になり、404 Not Found へ落ちる。
   *   同じ入力の誤りが経路によって 400 と 404 に分かれる。
   * - 論理削除済みの取引先IDは、作成・更新のいずれでも素通りして書き込まれた。
   *   外部キー制約は行の存在しか見ず deletedAt を見ないためである。
   *
   * よって実在確認はアプリケーション層で行い、担当者の検証と同じ
   * ProjectValidationError（ルータが 400 とフィールド名つきの詳細へ写す）で返す。
   *
   * @param tx - Prismaトランザクションクライアント
   * @param tradingPartnerId - 検証する取引先ID
   * @throws ProjectValidationError 取引先が存在しない、または論理削除済みの場合
   */
  private async validateTradingPartner(
    tx: PrismaTransactionClient,
    tradingPartnerId: string
  ): Promise<void> {
    const tradingPartner = await tx.tradingPartner.findUnique({
      where: { id: tradingPartnerId },
      select: { id: true, deletedAt: true },
    });

    if (!tradingPartner || tradingPartner.deletedAt !== null) {
      throw new ProjectValidationError({
        tradingPartnerId: '指定された取引先が存在しません',
      });
    }
  }

  /**
   * 担当者IDのバリデーション
   *
   * 指定されたユーザーIDが以下の条件を満たすことを確認:
   * - ユーザーが存在する
   * - ユーザーがadminロールを持っていない
   *
   * @param tx - Prismaトランザクションクライアント
   * @param userId - 検証するユーザーID
   * @param fieldName - エラーメッセージ用のフィールド名
   * @throws ProjectValidationError ユーザーが存在しない、またはadminの場合
   */
  private async validateAssignableUser(
    tx: PrismaTransactionClient,
    userId: string,
    fieldName: string
  ): Promise<void> {
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        isLocked: true,
        userRoles: {
          select: {
            role: {
              select: {
                name: true,
              },
            },
          },
        },
      },
    });

    if (!user) {
      throw new ProjectValidationError({
        [fieldName]: '指定されたユーザーが存在しません',
      });
    }

    // adminロールを持っているかチェック
    const isAdmin = user.userRoles.some((ur) => ur.role.name === 'admin');

    if (isAdmin) {
      throw new ProjectValidationError({
        [fieldName]: '管理者ユーザーは担当者として指定できません',
      });
    }
  }

  /**
   * ソートフィールドに基づいてPrisma orderByオブジェクトを構築
   *
   * リレーションフィールドへのエイリアスを解決:
   * - customerName -> tradingPartner.name
   * - salesPersonName -> salesPerson.displayName
   * - constructionPersonName -> constructionPerson.displayName
   *
   * Requirements:
   * - 6.5: ソート可能フィールドに営業担当者・工事担当者を追加
   * - Task 21.5: buildOrderByメソッドにリレーションソートケースを追加
   *
   * どの並びでも二番目に ID の昇順を置き、主の並びの同点の順を決める。
   * 主の並びは変えないため画面の並びは変わらない。offset でページを送る一覧
   * （claude-connector の list_projects の続きの手掛かり）で、ページの間の重なりと抜けを防ぐ
   *
   * @param sort - ソート入力（フィールドとオーダー）
   * @returns Prisma orderByの配列（主の並び、ID の昇順）
   */
  private buildOrderBy(sort: SortInput): Prisma.ProjectOrderByWithRelationInput[] {
    return [this.buildPrimaryOrderBy(sort), { id: 'asc' }];
  }

  /**
   * 主の並び（ソートフィールドとリレーションのエイリアス）
   */
  private buildPrimaryOrderBy(sort: SortInput): Prisma.ProjectOrderByWithRelationInput {
    const { sort: field, order } = sort;

    switch (field) {
      case 'customerName':
        return { tradingPartner: { name: order } };
      case 'salesPersonName':
        return { salesPerson: { displayName: order } };
      case 'constructionPersonName':
        return { constructionPerson: { displayName: order } };
      default:
        return { [field]: order };
    }
  }

  /**
   * プロジェクト名の一意性チェック
   *
   * 論理削除されていないプロジェクトの中に同名のプロジェクトが存在しないことを確認する。
   * 更新時は自身のプロジェクトを除外してチェックする。
   *
   * Requirements:
   * - 1.15, 1.16: プロジェクト作成時にプロジェクト名の重複チェックを実行
   * - 8.7, 8.8: プロジェクト更新時にプロジェクト名の重複チェックを実行（自身を除外）
   *
   * @param tx - Prismaトランザクションクライアント
   * @param name - チェックするプロジェクト名
   * @param excludeId - 除外するプロジェクトID（更新時に自身を除外）
   * @throws DuplicateProjectNameError 同名のプロジェクトが存在する場合
   */
  private async checkProjectNameUniqueness(
    tx: PrismaTransactionClient,
    name: string,
    excludeId?: string
  ): Promise<void> {
    const existingProject = await tx.project.findFirst({
      where: {
        name: name,
        deletedAt: null,
        ...(excludeId ? { NOT: { id: excludeId } } : {}),
      },
      select: { id: true },
    });

    if (existingProject) {
      throw new DuplicateProjectNameError(name);
    }
  }

  /**
   * データベースの結果をProjectInfoに変換
   */
  private toProjectInfo(project: {
    id: string;
    name: string;
    tradingPartnerId: string | null;
    tradingPartner: { id: string; name: string; nameKana: string } | null;
    salesPersonId: string;
    constructionPersonId: string | null;
    siteAddress: string | null;
    description: string | null;
    status: string;
    createdAt: Date;
    updatedAt: Date;
    createdById: string;
    salesPerson: { id: string; displayName: string };
    constructionPerson: { id: string; displayName: string } | null;
  }): ProjectInfo {
    const result: ProjectInfo = {
      id: project.id,
      name: project.name,
      tradingPartnerId: project.tradingPartnerId,
      tradingPartner: project.tradingPartner
        ? {
            id: project.tradingPartner.id,
            name: project.tradingPartner.name,
            nameKana: project.tradingPartner.nameKana,
          }
        : null,
      salesPerson: {
        id: project.salesPerson.id,
        displayName: project.salesPerson.displayName,
      },
      status: project.status as ProjectStatus,
      statusLabel: PROJECT_STATUS_LABELS[project.status as ProjectStatus],
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
      createdById: project.createdById,
    };

    if (project.constructionPerson) {
      result.constructionPerson = {
        id: project.constructionPerson.id,
        displayName: project.constructionPerson.displayName,
      };
    }

    if (project.siteAddress) {
      result.siteAddress = project.siteAddress;
    }

    if (project.description) {
      result.description = project.description;
    }

    return result;
  }

  /**
   * ステータス別プロジェクト件数を取得
   *
   * 閲覧範囲内の全プロジェクト（論理削除を除く）のステータス別件数を集計する。
   * 検索条件・フィルタ条件は一切適用しない。
   *
   * Requirements:
   * - 23.2: カウント対象は閲覧範囲（user-authentication 要件39）内の全プロジェクト（論理削除を除く）
   * - 23.3: 検索条件やフィルタ条件を適用せず、常に閲覧範囲内の全プロジェクトの件数を表示
   * - 23.4: 全12ステータスごとの件数を表示
   * - 23.5: 0件のステータスも「0」と表示
   * - 23.6: 全ステータスの合計件数も併せて表示
   *
   * 閲覧範囲の絞り込み条件（user-authentication 要件39.3）を与えたときは、範囲内の案件だけを数える。
   *
   * @param scopeWhere - 閲覧範囲の絞り込み条件。null・省略のときは絞り込まない
   * @returns ステータス別件数と合計件数
   */
  async getStatusCounts(
    scopeWhere: Prisma.ProjectWhereInput | null = null
  ): Promise<StatusCountsResponse> {
    // Prisma groupByでステータス別にカウント
    const groupedCounts = await this.prisma.project.groupBy({
      by: ['status'],
      _count: {
        _all: true,
      },
      where: scopeWhere ? { deletedAt: null, AND: [scopeWhere] } : { deletedAt: null },
    });

    // 全12ステータスの初期値を0で設定 (23.5)
    const counts: Record<ProjectStatus, number> = {
      PREPARING: 0,
      SURVEYING: 0,
      ESTIMATING: 0,
      APPROVING: 0,
      CONTRACTING: 0,
      CONSTRUCTING: 0,
      DELIVERING: 0,
      BILLING: 0,
      AWAITING: 0,
      COMPLETED: 0,
      CANCELLED: 0,
      LOST: 0,
    };

    // groupBy結果をマッピング
    let total = 0;
    for (const group of groupedCounts) {
      counts[group.status as ProjectStatus] = group._count._all;
      total += group._count._all;
    }

    return { counts, total };
  }

  /**
   * データベースの結果をProjectDetailに変換
   */
  private toProjectDetail(project: {
    id: string;
    name: string;
    tradingPartnerId: string | null;
    tradingPartner: { id: string; name: string; nameKana: string } | null;
    salesPersonId: string;
    constructionPersonId: string | null;
    siteAddress: string | null;
    description: string | null;
    status: string;
    createdAt: Date;
    updatedAt: Date;
    createdById: string;
    salesPerson: { id: string; displayName: string };
    constructionPerson: { id: string; displayName: string } | null;
    createdBy: { id: string; displayName: string };
  }): ProjectDetail {
    const projectInfo = this.toProjectInfo(project);

    return {
      ...projectInfo,
      createdBy: {
        id: project.createdBy.id,
        displayName: project.createdBy.displayName,
      },
    };
  }
}
