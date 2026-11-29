/**
 * @fileoverview 要求ごとに新しい McpServer を作り、渡された操作を登録する（claude-connector タスク 3.2）
 *
 * - factory は要求ごとに呼ばれ、その要求の主体と要求の情報を閉じ込めた新しいサーバーを返す。
 *   別の利用者の要求の状態を持ち越さない（1.7。GHSA-jm63-cq47-j5jp の対策）
 * - 主体と要求の情報は、mountConnector が認証の後に作る `AuthInfo`（`req.auth`）に結び付けて渡す
 *   （`createConnectorAuthInfo`）。SDK は `req.auth` をそのまま factory と範囲の挑戦へ渡す
 * - 操作の一覧は引数で受ける（試験は試験の中だけの操作、本番は操作の表。タスク 7）
 * - 書き込みの操作だけに `scopeChallenge` を付ける。範囲の不足では、範囲の拒否を記録してから
 *   HTTP 403 `insufficient_scope` の挑戦を返し、操作を呼ばない（2.2, 3.4）。挑戦の範囲は
 *   `read write`（完全な範囲）にする。同意では読み取りが必須なので、`write` だけの再同意は通らないため
 * - 一覧に出す範囲（1.5）：description の末尾の「（範囲：読み取り）」「（範囲：書き込み）」と
 *   `annotations.readOnlyHint`（読み取りで true）。どちらも操作の範囲から決める
 *
 * Requirements (claude-connector): 1.5, 1.7, 2.2
 * Design: McpServerFactory
 */

import {
  McpServer,
  requireScopes,
  type AuthInfo,
  type McpServerFactory,
  type ScopeChallengeHandler,
} from '@modelcontextprotocol/server';
import type { ExternalAppPrincipal, ExternalAppScope } from '../oauth/oauth.types.js';
import type {
  ConnectorCallContext,
  ConnectorRequestInfo,
  RegisteredTool,
  RunToolDeps,
} from './connector.types.js';
import { createResultBudget } from './result-budget.js';

/** 一覧と initialize に示すサーバーの名前 */
export const CONNECTOR_SERVER_INFO = { name: 'architrack', version: '1.0.0' } as const;

/** 範囲の不足の挑戦で示す範囲（同意の画面で選べる完全な範囲） */
const STEP_UP_SCOPES: readonly ['read', 'write'] = ['read', 'write'];

const SCOPE_NOTES: Record<ExternalAppScope, string> = {
  read: '（範囲：読み取り）',
  write: '（範囲：書き込み）',
};

/** 認証の後に作る、要求の主体と要求の情報 */
interface ConnectorAuthScope {
  readonly principal: ExternalAppPrincipal;
  readonly request: ConnectorRequestInfo;
}

const authScopes = new WeakMap<AuthInfo, ConnectorAuthScope>();

/**
 * 認証の済んだ要求の `AuthInfo`（`req.auth`）を作り、主体と要求の情報を結び付ける
 *
 * @param token - 検証の済んだアクセストークン（SDK の型が求める。ログや結果には出さない）
 * @param principal - 外部アプリの主体
 * @param request - 要求の情報
 * @param resourceMetadataUrl - 保護されたリソースの情報の URL（範囲の挑戦の `resource_metadata`）
 */
export function createConnectorAuthInfo(
  token: string,
  principal: ExternalAppPrincipal,
  request: ConnectorRequestInfo,
  resourceMetadataUrl: string
): AuthInfo {
  const authInfo: AuthInfo = {
    token,
    clientId: principal.clientId,
    scopes: [...principal.scopes],
    resourceMetadataUrl,
    extra: { userId: principal.userId, connectionId: principal.connectionId },
  };
  authScopes.set(authInfo, { principal, request });
  return authInfo;
}

function scopeOf(authInfo: AuthInfo | undefined): ConnectorAuthScope | null {
  return authInfo === undefined ? null : (authScopes.get(authInfo) ?? null);
}

/** 要求ごとのサーバーの依存 */
export interface McpServerFactoryDeps {
  /** 登録する操作の一覧 */
  readonly tools: readonly RegisteredTool[];
  /** 出力の記録とログ（大きさの予算は操作ごとに作る） */
  readonly exportAudit: RunToolDeps['exportAudit'];
  readonly logger: RunToolDeps['logger'];
  /** 書き込みの範囲の不足を記録する（外部アプリつき） */
  recordScopeDenied(principal: ExternalAppPrincipal, request: ConnectorRequestInfo): Promise<void>;
  /** 呼び出しの時刻（省略時は現在の時刻） */
  readonly now?: () => Date;
}

/**
 * description の末尾に範囲の注記を置く（既にあれば足さない）
 */
export function withScopeNote(description: string, scope: ExternalAppScope): string {
  const note = SCOPE_NOTES[scope];
  return description.endsWith(note) ? description : `${description}${note}`;
}

function createWriteScopeChallenge(deps: McpServerFactoryDeps): ScopeChallengeHandler {
  const requireWrite = requireScopes('write');
  return async (context) => {
    // 認証の無い要求は mountConnector の前段で止まる。ここでは範囲だけを判定する
    if ((await requireWrite(context)) === undefined) {
      return undefined;
    }
    const scope = scopeOf(context.authInfo);
    if (scope !== null) {
      await deps.recordScopeDenied(scope.principal, scope.request);
    }
    return { scopes: STEP_UP_SCOPES };
  };
}

/**
 * 要求ごとに新しいサーバーを作る factory を組み立てる
 *
 * @throws {Error} 操作の名前が重なるとき（組み立ての誤り。起動を止める）
 */
export function createConnectorServerFactory(deps: McpServerFactoryDeps): McpServerFactory {
  const names = new Set<string>();
  for (const tool of deps.tools) {
    if (names.has(tool.name)) {
      throw new Error(`connector tool is registered twice: ${tool.name}`);
    }
    names.add(tool.name);
  }
  const now = deps.now ?? (() => new Date());
  const writeScopeChallenge = createWriteScopeChallenge(deps);

  return ({ authInfo }) => {
    const scope = scopeOf(authInfo);
    if (scope === null) {
      // mountConnector が認証の後に必ず置く。無ければ経路の組み立ての誤り
      throw new Error(
        'connector request reached the MCP server without an authenticated principal'
      );
    }
    const server = new McpServer(CONNECTOR_SERVER_INFO);

    for (const tool of deps.tools) {
      server.registerTool(
        tool.name,
        {
          title: tool.meta.title,
          description: withScopeNote(tool.meta.description, tool.scope),
          inputSchema: tool.inputSchema,
          annotations: { ...tool.meta.annotations, readOnlyHint: tool.scope === 'read' },
          ...(tool.scope === 'write' && { scopeChallenge: writeScopeChallenge }),
        },
        async (args: unknown) => {
          const ctx: ConnectorCallContext = {
            principal: scope.principal,
            request: scope.request,
            now: now(),
          };
          return tool.run(args, ctx, {
            exportAudit: deps.exportAudit,
            logger: deps.logger,
            budget: createResultBudget({ tool: tool.name, target: {}, paging: 'packed' }),
          });
        }
      );
    }
    return server;
  };
}
