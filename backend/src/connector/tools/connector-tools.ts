/**
 * @fileoverview connector の操作の表（claude-connector タスク 7）
 *
 * 操作の群ごとの作り（4.1〜4.6・5.2・6.x）を 1 つの表にまとめ、/mcp の要求ごとのサーバー（3.2）に渡す。
 * 表に入るのは次の 11 件だけ（design §McpServerFactory の TOOL_DEFINITIONS）。
 * - 読み取り（9 件）：list_projects, get_project, list_site_surveys, get_site_survey, get_survey_photos,
 *   get_survey_photo_original_urls, search_similar_prices, list_received_quotations, get_received_quotation
 * - 書き込み（2 件）：create_upload_slot, register_received_quotation
 *
 * 受領見積書の更新・削除・読取の確認の戻しの操作は置かない（10.13）。範囲の示し方（説明の末尾と
 * readOnlyHint）と書き込みの step-up は、各操作の定義と /mcp への登録（3.2）がそのまま持つ。
 *
 * 依存の部品はアプリの組み立て（app.ts）が既存の部品で作って渡す。アップロード先のサービスは
 * 発行（create_upload_slot）・受け口・登録（register_received_quotation）で同じインスタンスを使う（6.3）。
 *
 * Requirements (claude-connector): 1.5, 2.2, 3.1, 10.13
 * Design: McpServerFactory、Connector / Tools
 */

import type { ReceivedQuotationService } from '../../services/received-quotation.service.js';
import type { ConnectorGuard } from '../connector-guard.js';
import type { RegisteredTool } from '../connector.types.js';
import type { UploadSlotService } from '../upload/upload-slot.service.js';
import { createProjectTools, type ProjectToolDeps } from './project-tools.js';
import {
  createReceivedQuotationTools,
  type ReceivedQuotationToolDeps,
} from './received-quotation-tools.js';
import { createSimilarPriceTools, type SimilarPriceToolDeps } from './similar-price-tools.js';
import { createSiteSurveyTools, type SiteSurveyToolDeps } from './site-survey-tools.js';
import { createUploadTools } from './upload-tools.js';

/** 操作の表の依存（各群の依存を合わせたもの。判定の部品は全ての群で同じものを使う） */
export interface ConnectorToolDeps {
  readonly guard: ConnectorGuard;
  readonly projectService: ProjectToolDeps['projectService'];
  readonly siteSurveyService: SiteSurveyToolDeps['siteSurveyService'];
  readonly annotationService: SiteSurveyToolDeps['annotationService'];
  readonly photoRenderer: SiteSurveyToolDeps['photoRenderer'];
  readonly signedUrlService: SiteSurveyToolDeps['signedUrlService'];
  readonly similarPriceService: SimilarPriceToolDeps['similarPriceService'];
  readonly receivedQuotationService: ReceivedQuotationToolDeps['receivedQuotationService'];
  /** 発行・取り出し・戻し・使用済み。受け口に渡すものと同じインスタンスを渡す（6.3） */
  readonly uploadSlotService: Pick<UploadSlotService, 'issue' | 'claim' | 'release' | 'consume'>;
}

/**
 * 操作の表を作る（11 件。読み取りの 9 件の後に書き込みの 2 件）
 *
 * @param deps - 依存の部品
 * @returns /mcp に登録する操作の一覧
 */
export function createConnectorTools(deps: ConnectorToolDeps): readonly RegisteredTool[] {
  const receivedQuotationTools = createReceivedQuotationTools(deps);
  const readReceivedQuotationTools = receivedQuotationTools.filter((tool) => tool.scope === 'read');
  const writeReceivedQuotationTools = receivedQuotationTools.filter(
    (tool) => tool.scope === 'write'
  );
  return [
    ...createProjectTools(deps),
    ...createSiteSurveyTools(deps),
    ...createSimilarPriceTools(deps),
    ...readReceivedQuotationTools,
    ...createUploadTools(deps),
    ...writeReceivedQuotationTools,
  ];
}

/**
 * 呼ぶたびに受領見積書のサービスを解決する包みを作る。
 * アプリの起動の時点でファイルの保存先が未設定でも経路を載せられるようにする（画面の経路の遅延の初期化と同じ）。
 * 保存先が無ければ呼び出しの時点で例外になり、共通の手順が内部の失敗にする
 *
 * @param resolve - 受領見積書のサービスを返す関数（保存先が無ければ投げる）
 */
export function createLazyReceivedQuotationService(
  resolve: () => ReceivedQuotationService
): ConnectorToolDeps['receivedQuotationService'] {
  return {
    findByProjectId: (...args) => resolve().findByProjectId(...args),
    findById: (...args) => resolve().findById(...args),
    countSharedOriginals: (...args) => resolve().countSharedOriginals(...args),
    create: (...args) => resolve().create(...args),
  };
}
