/**
 * @fileoverview 案件の一覧と詳細の操作（claude-connector タスク 4.1）
 *
 * - list_projects：画面の案件の一覧と同じ取得（`ProjectService.getProjects`）に、同じ検索・状態と
 *   ConnectorGuard の閲覧範囲の絞り込みの条件を渡し、1 回 50 件を返す（5.1）。
 *   並びは画面の一覧の既定（更新日時の新しい順。同点は ID の昇順で、ProjectService.buildOrderBy が決める）。続きは `encodeCursor(offset + 50)`（`paging: 'list'`）で、
 *   手掛かりの鍵には検索と状態（並べ替えて重複を除いたもの）を入れる。概要は一覧に入れない
 * - get_project：権限と閲覧範囲を判定した後に、詳細画面と同じ `getProject` と `getRelatedCounts` を呼び、
 *   基本の情報と、現場調査と受領見積書の件数を返す（5.2）。工期は返さない（要件 5.2 の見直し）
 * - 受領見積書の件数は、画面の案件の詳細（detail-summary の sections.receivedQuotations。
 *   project-management 43.1・43.4）と同じく、見積依頼の閲覧の権限（estimate_request:read）があるときだけ返し、
 *   無ければ counts から欄を省く（2.7。2026-11-28 の利用者の判断）。拒否ではなく表示を絞るだけなので、
 *   `guard.hasPermission` で問い、権限の拒否（PERMISSION_CHECK_FAILED）を記録しない。確かめが失敗したときは
 *   画面と同じく出さない側に倒す
 * - 論理削除された案件は、一覧は `getProjects` の条件で、詳細は閲覧範囲の判定（不在）で出さない。
 *   判定の後に消された案件の `ProjectNotFoundError` も NOT_FOUND に替える（5.3。替えないと INTERNAL になる）
 * - 出力の記録は、実際に返した案件の ID と件数で返す（一覧は案件なしの種別。3.1）
 * - 操作の表（TOOL_DEFINITIONS）への登録はタスク 7 が行う
 *
 * Requirements (claude-connector): 2.7, 5.1, 5.2, 5.3
 * Design: ProjectTools（Connector / Tools）、ResultBudget（ページ送り）
 */

import { ProjectNotFoundError } from '../../errors/projectError.js';
import type { ProjectService } from '../../services/project.service.js';
import type { ProjectStatus } from '../../types/project.types.js';
import logger from '../../utils/logger.js';
import { CONNECTOR_TOOL_PERMISSIONS, type ConnectorGuard } from '../connector-guard.js';
import type {
  ConnectorCallContext,
  RegisteredTool,
  ToolAnnotations,
  ToolDefinition,
  ToolOutcome,
} from '../connector.types.js';
import { createResultBudget, RESULT_LIST_PAGE_SIZE } from '../result-budget.js';
import { defineTool } from '../run-tool.js';
import { createToolError } from '../tool-errors.js';
import {
  getProjectInputSchema,
  listProjectsInputSchema,
  type GetProjectInput,
  type ListProjectsInput,
} from './project-tools.schemas.js';

export const LIST_PROJECTS_TOOL_NAME = 'list_projects';
export const GET_PROJECT_TOOL_NAME = 'get_project';

/** 受領見積書の件数を返すのに要る権限（画面の案件の詳細の受領見積書の欄と同じ。2.7） */
const RECEIVED_QUOTATION_COUNT_PERMISSION = 'estimate_request:read';

/** 画面の案件の一覧の既定の並び（更新日時の新しい順） */
const DEFAULT_PROJECT_SORT = { sort: 'updatedAt', order: 'desc' } as const;

const READ_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

export interface ProjectToolDeps {
  readonly guard: ConnectorGuard;
  readonly projectService: Pick<ProjectService, 'getProjects' | 'getProject' | 'getRelatedCounts'>;
}

export interface PersonSummary {
  readonly id: string;
  readonly displayName: string;
}

/** 一覧の 1 件（概要は入れない） */
export interface ProjectListItem {
  readonly id: string;
  readonly name: string;
  readonly customer: { readonly id: string; readonly name: string } | null;
  readonly status: ProjectStatus;
  readonly statusLabel: string;
  readonly siteAddress: string | null;
  readonly salesPerson: PersonSummary;
  readonly constructionPerson: PersonSummary | null;
  readonly updatedAt: string;
}

export interface ListProjectsResult {
  readonly projects: readonly ProjectListItem[];
  /** 絞り込みに合う案件の総数 */
  readonly total: number;
  /** 続きがあるときだけ */
  readonly nextCursor?: string;
  /** 取得の時刻。ページの間でデータが変わったときの重なりと抜けの目安 */
  readonly asOf: string;
}

/** 詳細画面の基本の情報 */
export interface ProjectDetailItem {
  readonly id: string;
  readonly name: string;
  readonly customer: {
    readonly id: string;
    readonly name: string;
    readonly nameKana: string;
  } | null;
  readonly salesPerson: PersonSummary;
  readonly constructionPerson: PersonSummary | null;
  readonly siteAddress: string | null;
  readonly status: ProjectStatus;
  readonly statusLabel: string;
  readonly description: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface GetProjectResult {
  readonly project: ProjectDetailItem;
  /** 受領見積書の件数は、見積依頼の閲覧の権限があるときだけ入る（2.7） */
  readonly counts: { readonly siteSurveys: number; readonly receivedQuotations?: number };
}

export interface ProjectToolDefinitions {
  readonly listProjects: ToolDefinition<ListProjectsInput, ListProjectsResult>;
  readonly getProject: ToolDefinition<GetProjectInput, GetProjectResult>;
}

function personOrNull(person: PersonSummary | undefined): PersonSummary | null {
  return person === undefined ? null : { id: person.id, displayName: person.displayName };
}

/** 状態の絞り込みを並べ替え、重複を除く（手掛かりの鍵を指定の順に依らなくする） */
function normalizeStatuses(
  status: readonly ProjectStatus[] | undefined
): ProjectStatus[] | undefined {
  return status === undefined ? undefined : [...new Set(status)].sort();
}

/** 案件の一覧と詳細の操作の定義を作る（execute を直に呼ぶ試験と、表への登録の両方に使う） */
export function createProjectToolDefinitions(deps: ProjectToolDeps): ProjectToolDefinitions {
  const listProjects: ToolDefinition<ListProjectsInput, ListProjectsResult> = {
    name: LIST_PROJECTS_TOOL_NAME,
    title: '案件の一覧',
    description:
      '閲覧できる案件を、画面の案件の一覧と同じ検索（案件名・取引先・担当者）と状態で絞り込み、更新日時の新しい順に 1 回 50 件返す。続きは nextCursor を cursor に渡して取る。概要は get_project で読む（範囲：読み取り）',
    scope: 'read',
    inputSchema: listProjectsInputSchema,
    annotations: READ_ANNOTATIONS,

    async execute(
      input: ListProjectsInput,
      ctx: ConnectorCallContext
    ): Promise<ToolOutcome<ListProjectsResult>> {
      const permission = await deps.guard.requirePermission(
        ctx,
        CONNECTOR_TOOL_PERMISSIONS.list_projects
      );
      if (!permission.allowed) {
        return { ok: false, error: permission.error };
      }

      const status = normalizeStatuses(input.status);
      const budget = createResultBudget({
        tool: LIST_PROJECTS_TOOL_NAME,
        target: { search: input.search, status },
        paging: 'list',
      });
      const decoded = budget.decodeCursor(input.cursor);
      if (!decoded.ok) {
        return { ok: false, error: decoded.error };
      }
      const offset = decoded.value;

      const scopeWhere = await deps.guard.projectScopeWhere(ctx);
      const result = await deps.projectService.getProjects(
        { search: input.search, status },
        { page: offset / RESULT_LIST_PAGE_SIZE + 1, limit: RESULT_LIST_PAGE_SIZE },
        DEFAULT_PROJECT_SORT,
        scopeWhere
      );

      const projects = result.data.map((project): ProjectListItem => ({
        id: project.id,
        name: project.name,
        customer:
          project.tradingPartner === null
            ? null
            : { id: project.tradingPartner.id, name: project.tradingPartner.name },
        status: project.status,
        statusLabel: project.statusLabel,
        siteAddress: project.siteAddress ?? null,
        salesPerson: { id: project.salesPerson.id, displayName: project.salesPerson.displayName },
        constructionPerson: personOrNull(project.constructionPerson),
        updatedAt: project.updatedAt.toISOString(),
      }));
      const hasMore = offset + RESULT_LIST_PAGE_SIZE < result.pagination.total;
      const ids = projects.map((project) => project.id);

      return {
        ok: true,
        data: {
          projects,
          total: result.pagination.total,
          ...(hasMore ? { nextCursor: budget.encodeCursor(offset + RESULT_LIST_PAGE_SIZE) } : {}),
          asOf: ctx.now.toISOString(),
        },
        export: {
          kind: 'connector_project_list',
          projectId: null,
          targetIds: ids,
          itemCount: ids.length,
        },
      };
    },
  };

  /**
   * 受領見積書の件数を返してよいか（画面の canReadEstimateRequests と同じ扱い）。
   * 表示を絞るだけなので記録を残さない `guard.hasPermission` で問い、失敗したときは出さない側に倒す
   */
  async function canReadReceivedQuotations(ctx: ConnectorCallContext): Promise<boolean> {
    try {
      return await deps.guard.hasPermission(ctx, RECEIVED_QUOTATION_COUNT_PERMISSION);
    } catch (error) {
      logger.warn(
        { userId: ctx.principal.userId, clientId: ctx.principal.clientId, error },
        'Failed to check estimate_request:read for get_project'
      );
      return false;
    }
  }

  const getProject: ToolDefinition<GetProjectInput, GetProjectResult> = {
    name: GET_PROJECT_TOOL_NAME,
    title: '案件の詳細',
    description:
      '案件の詳細画面と同じ基本の情報（名称・顧客・営業担当・工事担当・現場住所・状態・概要）と、現場調査と受領見積書の件数を返す。受領見積書の件数は、画面と同じく見積依頼の閲覧の権限があるときだけ返し、無ければ counts に receivedQuotations の欄を入れない（範囲：読み取り）',
    scope: 'read',
    inputSchema: getProjectInputSchema,
    annotations: READ_ANNOTATIONS,

    async execute(
      input: GetProjectInput,
      ctx: ConnectorCallContext
    ): Promise<ToolOutcome<GetProjectResult>> {
      const decision = await deps.guard.authorize(ctx, CONNECTOR_TOOL_PERMISSIONS.get_project, {
        kind: 'project',
        projectId: input.projectId,
      });
      if (!decision.allowed) {
        return { ok: false, error: decision.error };
      }

      let detail: Awaited<ReturnType<ProjectToolDeps['projectService']['getProject']>>;
      let counts: Awaited<ReturnType<ProjectToolDeps['projectService']['getRelatedCounts']>>;
      let includeReceivedQuotations: boolean;
      try {
        [detail, counts, includeReceivedQuotations] = await Promise.all([
          deps.projectService.getProject(input.projectId),
          deps.projectService.getRelatedCounts(input.projectId),
          canReadReceivedQuotations(ctx),
        ]);
      } catch (error) {
        // 判定の後に論理削除された案件も、不在として扱う（5.3）
        if (error instanceof ProjectNotFoundError) {
          return { ok: false, error: createToolError('NOT_FOUND') };
        }
        throw error;
      }

      return {
        ok: true,
        data: {
          project: {
            id: detail.id,
            name: detail.name,
            customer:
              detail.tradingPartner === null
                ? null
                : {
                    id: detail.tradingPartner.id,
                    name: detail.tradingPartner.name,
                    nameKana: detail.tradingPartner.nameKana,
                  },
            salesPerson: { id: detail.salesPerson.id, displayName: detail.salesPerson.displayName },
            constructionPerson: personOrNull(detail.constructionPerson),
            siteAddress: detail.siteAddress ?? null,
            status: detail.status,
            statusLabel: detail.statusLabel,
            description: detail.description ?? null,
            createdAt: detail.createdAt.toISOString(),
            updatedAt: detail.updatedAt.toISOString(),
          },
          counts: {
            siteSurveys: counts.siteSurveys,
            ...(includeReceivedQuotations ? { receivedQuotations: counts.receivedQuotations } : {}),
          },
        },
        export: {
          kind: 'connector_project_detail',
          projectId: detail.id,
          targetIds: [detail.id],
          itemCount: 1,
        },
      };
    },
  };

  return { listProjects, getProject };
}

/** 操作の表（タスク 7）に収める形にした案件の操作。並びは list_projects, get_project */
export function createProjectTools(deps: ProjectToolDeps): readonly RegisteredTool[] {
  const definitions = createProjectToolDefinitions(deps);
  return [defineTool(definitions.listProjects), defineTool(definitions.getProject)];
}
