/**
 * @fileoverview 現場調査の一覧・詳細・写真・原寸の URL の操作（claude-connector タスク 4.2, 4.3, 4.4）
 *
 * - list_site_surveys：案件の権限と閲覧範囲を判定した後に、画面の一覧と同じ
 *   `SiteSurveyService.findByProjectId` を調査日の新しい順で呼び、現場調査ごとの名称・調査日・写真の枚数を
 *   1 回 50 件返す（6.1）。続きは `encodeCursor(offset + 50)`（`paging: 'list'`）で、手掛かりの鍵は案件の ID。
 *   自由記述のメモは一覧に入れない（欄の大きさを限る）
 * - get_site_survey：親の一致と現場調査の論理削除を ConnectorGuard で判定した後に、
 *   `SiteSurveyService.findById`（写真は並び順・作成日時・ID の順）を呼び、調査の情報と、
 *   写真ごとの識別子・並び順・コメント・注釈の要約を返す（画像は返さない。6.2, 6.4）。
 *   1 回は位置 offset から 50 枚までを取り、写真ごとに測って 145,000 字に入る所まで詰める。
 *   続きは `encodeCursor(次の位置)`（`paging: 'packed'`）で、手掛かりの鍵は案件と現場調査の ID
 * - 注釈は返す範囲の写真の分だけを `AnnotationService.findByImageIds` で 1 回でまとめて読み、
 *   `summarizeAnnotations` で要約する。コメントなどの文字の欄は 2,000 字で切り、`truncatedFields` で示す
 * - get_survey_photos：写真の ID（1〜10 個）ごとに、指定の現場調査を親として ConnectorGuard で判定する。
 *   どれかが拒まれれば、全体をその誤り（属さない・不在・範囲外は NOT_FOUND）にし、画像を作らない（2.5）。
 *   判定の後に `SiteSurveyService.findById` で写真の行を読み、注釈を 1 回でまとめて読んで要約し、
 *   コメントを 2,000 字で切って PhotoRenderer に指定の順で渡す。PhotoRenderer は注釈付きの縮小画像を優先して
 *   縮め、取り出せない・縮めても入らない画像は外して理由を示し、予算に入らない写真は `remainingImageIds` で返す
 *   （6.3〜6.7）。写真ごとの文字の欄は `toPhotoTextEntry` の形で、画像の塊は画像を外さなかった写真の順に並ぶ
 * - 判定の後に現場調査が論理削除され `findById` が null を返したとき（写真が消えたときも）は NOT_FOUND にする
 *   （替えないと INTERNAL になる）
 * - 出力の記録は、実際に返した ID と件数で返す（3.1）
 *   - 一覧：返した現場調査の ID と件数
 *   - 詳細・写真：現場調査の ID とその回に返した写真の ID、件数は返した写真の枚数。
 *     写真は画像を外した写真も数え、予算に入らず残した写真は数えない
 * - get_survey_photo_original_urls：写真の原寸を取り出せる 900 秒の期限付き URL を、画面と同じ
 *   `SignedUrlService.getSignedUrlWithValidation(imageId, userId, 'original', 900)` で写真ごとに発行する（7.1, 7.2）
 *   - 写真の ID（1〜50 個）を指定したときは、get_survey_photos と同じく ID ごとに指定の現場調査を親として判定し、
 *     どれかが拒まれれば全体をその誤りにして発行しない（7.4, 2.5）。結果は指定の順
 *   - ID を省いたときは、現場調査を読んでその実際の案件で判定し（範囲外の記録と論理削除は ConnectorGuard）、
 *     全写真を並び順（SURVEY_IMAGE_ORDER_BY）に 1 回 50 枚で返す。続きは `encodeCursor(offset + 50)`
 *     （`paging: 'list'`）で、手掛かりの鍵は現場調査の ID。現場調査が無いときも権限を先に確かめる
 *     （権限の無い利用者に、在るか無いかを見せない）
 *   - 発行の検証で不在・範囲外になれば NOT_FOUND、発行に失敗すれば INTERNAL（再試行可）にし、
 *     一部の写真だけを返すことはしない。発行の失敗の例外の文には URL を入れない（3.6）
 *   - R2 の署名付き URL は利用者のトークンなしで取り出せ、期限の後は R2 が拒む（7.3, 7.5）
 *   - 出力の記録は `connector_original_image_urls`（期限 900 秒の発行だけに使い、種別で期限が決まる。3.3）。
 *     URL は記録しない
 * - 操作の表（TOOL_DEFINITIONS）への登録はタスク 7 が行う
 *
 * Requirements (claude-connector): 3.3, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 7.1, 7.2, 7.3, 7.4, 7.5
 * Design: SiteSurveyTools（Connector / Tools）、ResultBudget（ページ送りと詰め方）、AnnotationSummary、
 *   PhotoRenderer、ExportAudit
 */

import type { AnnotationService } from '../../services/annotation.service.js';
import type { SignedUrlService } from '../../services/signed-url.service.js';
import type { SiteSurveyService, SurveyImageInfo } from '../../services/site-survey.service.js';
import { summarizeAnnotations, type AnnotationSummary } from '../annotation-summary.js';
import { CONNECTOR_TOOL_PERMISSIONS, type ConnectorGuard } from '../connector-guard.js';
import type {
  ConnectorCallContext,
  RegisteredTool,
  ToolAnnotations,
  ToolDefinition,
  ToolImage,
  ToolOutcome,
} from '../connector.types.js';
import {
  toPhotoTextEntry,
  type PhotoRenderer,
  type PhotoTextEntry,
  type SurveyImageRecord,
} from '../photo-renderer.js';
import {
  createResultBudget,
  RESULT_LIST_PAGE_SIZE,
  RESULT_TARGET_CHARS,
  truncateLongTextFields,
} from '../result-budget.js';
import { defineTool } from '../run-tool.js';
import { createToolError } from '../tool-errors.js';
import {
  getSiteSurveyInputSchema,
  getSurveyPhotoOriginalUrlsInputSchema,
  getSurveyPhotosInputSchema,
  listSiteSurveysInputSchema,
  SURVEY_PHOTO_ORIGINAL_URLS_MAX_IDS,
  type GetSiteSurveyInput,
  type GetSurveyPhotoOriginalUrlsInput,
  type GetSurveyPhotosInput,
  type ListSiteSurveysInput,
} from './site-survey-tools.schemas.js';

export const LIST_SITE_SURVEYS_TOOL_NAME = 'list_site_surveys';
export const GET_SITE_SURVEY_TOOL_NAME = 'get_site_survey';
export const GET_SURVEY_PHOTOS_TOOL_NAME = 'get_survey_photos';
export const GET_SURVEY_PHOTO_ORIGINAL_URLS_TOOL_NAME = 'get_survey_photo_original_urls';

/** 原寸の期限付き URL の期限（秒）。画面の写真の URL と同じ 900 秒（7.2） */
export const ORIGINAL_URL_EXPIRES_IN_SECONDS = 900;

/** 現場調査の一覧の並び（調査日の新しい順） */
const SITE_SURVEY_LIST_SORT = { sort: 'surveyDate', order: 'desc' } as const;

/** 現場調査の詳細で 1 回に返す写真の上限 */
export const SITE_SURVEY_DETAIL_PAGE_SIZE = 50;

/**
 * 写真 1 枚の文字の欄のうち、PhotoRenderer の測り（`measurePhoto`）に入らない分の上限。
 * 配列の区切りの ',' と、コメントを切ったときの `"truncatedFields":["comment"]` とその前の ','
 */
const PHOTO_ENTRY_EXTRA_CHARS = 1 + JSON.stringify({ truncatedFields: ['comment'] }).length;

const READ_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

export interface SiteSurveyToolDeps {
  readonly guard: ConnectorGuard;
  readonly siteSurveyService: Pick<SiteSurveyService, 'findByProjectId' | 'findById'>;
  readonly annotationService: Pick<AnnotationService, 'findByImageIds'>;
  /** 写真の画像の選択と縮小（get_survey_photos） */
  readonly photoRenderer: Pick<PhotoRenderer, 'renderBatch'>;
  /** 原寸の期限付き URL の発行（get_survey_photo_original_urls。画面と同じ検証つき） */
  readonly signedUrlService: Pick<SignedUrlService, 'getSignedUrlWithValidation'>;
}

/** 一覧の 1 件（メモは入れない） */
export interface SiteSurveyListItem {
  readonly id: string;
  readonly name: string;
  /** 調査日（YYYY-MM-DD） */
  readonly surveyDate: string;
  readonly imageCount: number;
}

export interface ListSiteSurveysResult {
  readonly siteSurveys: readonly SiteSurveyListItem[];
  /** 案件の現場調査（論理削除を除く）の総数 */
  readonly total: number;
  /** 続きがあるときだけ */
  readonly nextCursor?: string;
  /** 取得の時刻。ページの間でデータが変わったときの重なりと抜けの目安 */
  readonly asOf: string;
}

/** 詳細の調査の情報 */
export interface SiteSurveyDetailItem {
  readonly id: string;
  readonly projectId: string;
  readonly name: string;
  /** 調査日（YYYY-MM-DD） */
  readonly surveyDate: string;
  readonly memo: string | null;
  /** 調査の写真の総数 */
  readonly imageCount: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** 2,000 字で切った欄の名前（切ったときだけ） */
  readonly truncatedFields?: readonly string[];
}

/** 詳細の写真 1 枚（画像は入れない） */
export interface SiteSurveyPhotoEntry {
  readonly imageId: string;
  readonly displayOrder: number;
  readonly comment: string | null;
  readonly annotations: AnnotationSummary;
  /** 2,000 字で切った欄の名前（切ったときだけ） */
  readonly truncatedFields?: readonly string[];
}

export interface GetSiteSurveyResult {
  readonly siteSurvey: SiteSurveyDetailItem;
  /** この回に返す写真（並び順） */
  readonly photos: readonly SiteSurveyPhotoEntry[];
  /** 続きがあるときだけ */
  readonly nextCursor?: string;
  readonly asOf: string;
}

/** 写真 1 枚の文字の欄（`toPhotoTextEntry` の形）。コメントを 2,000 字で切ったときだけ欄の名前を足す */
export type SurveyPhotoEntry = PhotoTextEntry & { readonly truncatedFields?: readonly string[] };

export interface GetSurveyPhotosResult {
  readonly siteSurveyId: string;
  /** この回に返す写真（指定の順）。画像の塊は、このうち imageOmitted の無い写真の順に並ぶ */
  readonly photos: readonly SurveyPhotoEntry[];
  /** 予算に入らず返さなかった写真の ID（指定の順）。次の呼び出しの imageIds に渡す */
  readonly remainingImageIds: readonly string[];
  readonly asOf: string;
}

/** 原寸の期限付き URL 1 枚 */
export interface SurveyPhotoOriginalUrl {
  readonly imageId: string;
  readonly displayOrder: number;
  /** 原画像を取り出せる期限付きの URL（利用者のトークンは要らない） */
  readonly url: string;
}

export interface GetSurveyPhotoOriginalUrlsResult {
  readonly siteSurveyId: string;
  /** この回に発行した URL（ID の指定があれば指定の順、無ければ並び順） */
  readonly photos: readonly SurveyPhotoOriginalUrl[];
  /** URL の期限（秒） */
  readonly expiresInSeconds: typeof ORIGINAL_URL_EXPIRES_IN_SECONDS;
  /** 調査の写真の総数（ID を省いたときだけ） */
  readonly total?: number;
  /** 続きがあるときだけ（ID を省いたときだけ） */
  readonly nextCursor?: string;
  readonly asOf: string;
}

export interface SiteSurveyToolDefinitions {
  readonly listSiteSurveys: ToolDefinition<ListSiteSurveysInput, ListSiteSurveysResult>;
  readonly getSiteSurvey: ToolDefinition<GetSiteSurveyInput, GetSiteSurveyResult>;
  readonly getSurveyPhotos: ToolDefinition<GetSurveyPhotosInput, GetSurveyPhotosResult>;
  readonly getSurveyPhotoOriginalUrls: ToolDefinition<
    GetSurveyPhotoOriginalUrlsInput,
    GetSurveyPhotoOriginalUrlsResult
  >;
}

/** @db.Date の調査日を YYYY-MM-DD にする */
function toDateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** 文字の欄を 2,000 字で切り、切った欄の名前があるときだけ `truncatedFields` を足す */
function withTruncation<T extends object>(item: T): T & { truncatedFields?: readonly string[] } {
  const { item: cut, truncatedFields } = truncateLongTextFields(item);
  return truncatedFields.length > 0 ? { ...cut, truncatedFields } : cut;
}

/** 現場調査の一覧と詳細の操作の定義を作る（execute を直に呼ぶ試験と、表への登録の両方に使う） */
export function createSiteSurveyToolDefinitions(
  deps: SiteSurveyToolDeps
): SiteSurveyToolDefinitions {
  const listSiteSurveys: ToolDefinition<ListSiteSurveysInput, ListSiteSurveysResult> = {
    name: LIST_SITE_SURVEYS_TOOL_NAME,
    title: '現場調査の一覧',
    description:
      '案件の現場調査を、調査日の新しい順に 1 回 50 件返す（名称・調査日・写真の枚数）。続きは nextCursor を cursor に渡して取る。写真のコメントと注釈は get_site_survey で読む（範囲：読み取り）',
    scope: 'read',
    inputSchema: listSiteSurveysInputSchema,
    annotations: READ_ANNOTATIONS,

    async execute(
      input: ListSiteSurveysInput,
      ctx: ConnectorCallContext
    ): Promise<ToolOutcome<ListSiteSurveysResult>> {
      const decision = await deps.guard.authorize(
        ctx,
        CONNECTOR_TOOL_PERMISSIONS.list_site_surveys,
        { kind: 'project', projectId: input.projectId }
      );
      if (!decision.allowed) {
        return { ok: false, error: decision.error };
      }

      const budget = createResultBudget({
        tool: LIST_SITE_SURVEYS_TOOL_NAME,
        target: { projectId: input.projectId },
        paging: 'list',
      });
      const decoded = budget.decodeCursor(input.cursor);
      if (!decoded.ok) {
        return { ok: false, error: decoded.error };
      }
      const offset = decoded.value;

      const result = await deps.siteSurveyService.findByProjectId(
        input.projectId,
        {},
        { page: offset / RESULT_LIST_PAGE_SIZE + 1, limit: RESULT_LIST_PAGE_SIZE },
        SITE_SURVEY_LIST_SORT
      );

      const siteSurveys = result.data.map((survey): SiteSurveyListItem => ({
        id: survey.id,
        name: survey.name,
        surveyDate: toDateString(survey.surveyDate),
        imageCount: survey.imageCount,
      }));
      const hasMore = offset + RESULT_LIST_PAGE_SIZE < result.pagination.total;
      const ids = siteSurveys.map((survey) => survey.id);

      return {
        ok: true,
        data: {
          siteSurveys,
          total: result.pagination.total,
          ...(hasMore ? { nextCursor: budget.encodeCursor(offset + RESULT_LIST_PAGE_SIZE) } : {}),
          asOf: ctx.now.toISOString(),
        },
        export: {
          kind: 'connector_site_survey_list',
          projectId: input.projectId,
          targetIds: ids,
          itemCount: ids.length,
        },
      };
    },
  };

  const getSiteSurvey: ToolDefinition<GetSiteSurveyInput, GetSiteSurveyResult> = {
    name: GET_SITE_SURVEY_TOOL_NAME,
    title: '現場調査の詳細',
    description:
      '現場調査の情報と、写真ごとの ID・並び順・コメント・注釈の要約（種類・文字・寸法の値）を並び順に返す。画像は返さない（get_survey_photos で取る）。1 回は 50 枚までを結果の上限に収まるだけ返し、続きは nextCursor を cursor に渡して取る（範囲：読み取り）',
    scope: 'read',
    inputSchema: getSiteSurveyInputSchema,
    annotations: READ_ANNOTATIONS,

    async execute(
      input: GetSiteSurveyInput,
      ctx: ConnectorCallContext
    ): Promise<ToolOutcome<GetSiteSurveyResult>> {
      const decision = await deps.guard.authorize(ctx, CONNECTOR_TOOL_PERMISSIONS.get_site_survey, {
        kind: 'siteSurvey',
        projectId: input.projectId,
        siteSurveyId: input.siteSurveyId,
      });
      if (!decision.allowed) {
        return { ok: false, error: decision.error };
      }

      const budget = createResultBudget({
        tool: GET_SITE_SURVEY_TOOL_NAME,
        target: { projectId: input.projectId, siteSurveyId: input.siteSurveyId },
        paging: 'packed',
      });
      const decoded = budget.decodeCursor(input.cursor);
      if (!decoded.ok) {
        return { ok: false, error: decoded.error };
      }
      const offset = decoded.value;

      const detail = await deps.siteSurveyService.findById(input.siteSurveyId);
      // 判定の後に論理削除された現場調査も、不在として扱う
      if (detail === null) {
        return { ok: false, error: createToolError('NOT_FOUND') };
      }

      const siteSurvey: SiteSurveyDetailItem = withTruncation({
        id: detail.id,
        projectId: detail.projectId,
        name: detail.name,
        surveyDate: toDateString(detail.surveyDate),
        memo: detail.memo,
        imageCount: detail.images.length,
        createdAt: detail.createdAt.toISOString(),
        updatedAt: detail.updatedAt.toISOString(),
      });

      // 位置 offset から 50 枚までを候補にし、その分の注釈だけを 1 回で読む
      const window = detail.images.slice(offset, offset + SITE_SURVEY_DETAIL_PAGE_SIZE);
      const annotations =
        window.length === 0
          ? {}
          : await deps.annotationService.findByImageIds(
              window.map((image) => image.id),
              detail.id
            );
      const entries = window.map((image): SiteSurveyPhotoEntry =>
        withTruncation({
          imageId: image.id,
          displayOrder: image.displayOrder,
          comment: image.comment,
          annotations: summarizeAnnotations(annotations[image.id]?.data ?? null),
        })
      );

      // 写真の外の文字（調査の情報・続きの手掛かり・時刻）。手掛かりは最も長くなる位置で見積もる
      const fixedChars = JSON.stringify({
        siteSurvey,
        photos: [],
        nextCursor: budget.encodeCursor(detail.images.length),
        asOf: ctx.now.toISOString(),
      }).length;
      // 配列の区切りの ',' の分を 1 字足す
      const packed = budget.pack(
        entries,
        0,
        (entry) => JSON.stringify(entry).length + 1,
        fixedChars
      );

      const nextOffset = offset + packed.taken.length;
      const hasMore = nextOffset < detail.images.length;
      const photoIds = packed.taken.map((entry) => entry.imageId);

      return {
        ok: true,
        data: {
          siteSurvey,
          photos: packed.taken,
          ...(hasMore ? { nextCursor: budget.encodeCursor(nextOffset) } : {}),
          asOf: ctx.now.toISOString(),
        },
        export: {
          kind: 'connector_site_survey_detail',
          projectId: detail.projectId,
          targetIds: [detail.id, ...photoIds],
          itemCount: photoIds.length,
        },
      };
    },
  };

  const getSurveyPhotos: ToolDefinition<GetSurveyPhotosInput, GetSurveyPhotosResult> = {
    name: GET_SURVEY_PHOTOS_TOOL_NAME,
    title: '現場調査の写真',
    description:
      '現場調査の写真を 1 回に 1〜10 枚、指定の順に返す。写真ごとに縮小画像（注釈付きの縮小画像があればそれ。annotated で示す）・注釈の要約（種類・文字・寸法の値）・コメントを返す。画像の塊は photos のうち imageOmitted の無い写真の順に並ぶ。画像を取り出せない・縮めても入らない写真は imageOmitted に理由を示し、文字だけを返す。結果の上限に入らなかった写真の ID は remainingImageIds で返すので、それを imageIds に渡して続きを取る。写真の ID は get_site_survey で得る（範囲：読み取り）',
    scope: 'read',
    inputSchema: getSurveyPhotosInputSchema,
    annotations: READ_ANNOTATIONS,

    async execute(
      input: GetSurveyPhotosInput,
      ctx: ConnectorCallContext
    ): Promise<ToolOutcome<GetSurveyPhotosResult>> {
      // 写真ごとに親の一致を判定し、1 枚でも拒まれれば全体を拒む（2.5）
      for (const imageId of input.imageIds) {
        const decision = await deps.guard.authorize(
          ctx,
          CONNECTOR_TOOL_PERMISSIONS.get_survey_photos,
          { kind: 'surveyImage', siteSurveyId: input.siteSurveyId, imageId }
        );
        if (!decision.allowed) {
          return { ok: false, error: decision.error };
        }
      }

      const detail = await deps.siteSurveyService.findById(input.siteSurveyId);
      // 判定の後に論理削除された現場調査や、消えた写真も、不在として扱う
      if (detail === null) {
        return { ok: false, error: createToolError('NOT_FOUND') };
      }
      const imagesById = new Map(detail.images.map((image) => [image.id, image]));
      const images: SurveyImageInfo[] = [];
      for (const imageId of input.imageIds) {
        const image = imagesById.get(imageId);
        if (image === undefined) {
          return { ok: false, error: createToolError('NOT_FOUND') };
        }
        images.push(image);
      }

      const annotations = await deps.annotationService.findByImageIds(
        [...input.imageIds],
        detail.id
      );
      const truncatedById = new Map<string, readonly string[]>();
      const records = images.map((image): SurveyImageRecord => {
        const { item: cut, truncatedFields } = truncateLongTextFields({ comment: image.comment });
        if (truncatedFields.length > 0) {
          truncatedById.set(image.id, truncatedFields);
        }
        return {
          id: image.id,
          originalPath: image.originalPath,
          annotatedThumbnailPath: image.annotatedThumbnailPath,
          comment: cut.comment,
          annotations: summarizeAnnotations(annotations[image.id]?.data ?? null),
        };
      });

      // 写真の外の文字（現場調査の ID・残りの ID・時刻）は、残りの ID が全件のときで見積もる
      const fixedChars =
        JSON.stringify({
          siteSurveyId: detail.id,
          photos: [],
          remainingImageIds: input.imageIds,
          asOf: ctx.now.toISOString(),
        }).length +
        records.length * PHOTO_ENTRY_EXTRA_CHARS;
      const batch = await deps.photoRenderer.renderBatch(records, RESULT_TARGET_CHARS - fixedChars);

      const recordsById = new Map(records.map((record) => [record.id, record]));
      const photos: SurveyPhotoEntry[] = [];
      const imageBlocks: ToolImage[] = [];
      for (const { imageId, photo } of batch.rendered) {
        const record = recordsById.get(imageId);
        if (record === undefined) {
          continue;
        }
        const entry = toPhotoTextEntry(record, photo);
        const truncatedFields = truncatedById.get(imageId);
        photos.push(truncatedFields === undefined ? entry : { ...entry, truncatedFields });
        if (photo.image !== null) {
          imageBlocks.push(photo.image);
        }
      }
      const photoIds = photos.map((photo) => photo.imageId);

      return {
        ok: true,
        data: {
          siteSurveyId: detail.id,
          photos,
          remainingImageIds: [...batch.remainingImageIds],
          asOf: ctx.now.toISOString(),
        },
        images: imageBlocks,
        export: {
          kind: 'connector_survey_images',
          projectId: detail.projectId,
          targetIds: [detail.id, ...photoIds],
          itemCount: photoIds.length,
        },
      };
    },
  };

  /**
   * 写真の原寸の期限付き URL を、指定の順に発行する。検証で不在・範囲外になれば null（NOT_FOUND）、
   * 発行に失敗すれば例外（共通の手順が INTERNAL にする）。一部の写真だけを返さない
   */
  async function issueOriginalUrls(
    images: readonly SurveyImageInfo[],
    ctx: ConnectorCallContext
  ): Promise<readonly SurveyPhotoOriginalUrl[] | null> {
    const photos: SurveyPhotoOriginalUrl[] = [];
    for (const image of images) {
      const issued = await deps.signedUrlService.getSignedUrlWithValidation(
        image.id,
        ctx.principal.userId,
        'original',
        ORIGINAL_URL_EXPIRES_IN_SECONDS
      );
      if (!issued.success) {
        if (issued.error === 'GENERATION_FAILED') {
          // 文に URL・格納先を入れない（3.6）
          throw new Error('Failed to issue a signed URL for a survey photo original');
        }
        // 判定の後に消えた写真や、閲覧範囲から外れた写真は、不在として扱う
        return null;
      }
      photos.push({ imageId: image.id, displayOrder: image.displayOrder, url: issued.url });
    }
    return photos;
  }

  const getSurveyPhotoOriginalUrls: ToolDefinition<
    GetSurveyPhotoOriginalUrlsInput,
    GetSurveyPhotoOriginalUrlsResult
  > = {
    name: GET_SURVEY_PHOTO_ORIGINAL_URLS_TOOL_NAME,
    title: '現場調査の写真の原寸の URL',
    description: `現場調査の写真の原画像を取り出せる期限付きの URL を、1 回に ${SURVEY_PHOTO_ORIGINAL_URLS_MAX_IDS} 枚までまとめて返す。URL の期限は ${ORIGINAL_URL_EXPIRES_IN_SECONDS} 秒（expiresInSeconds）で、取り出しにトークンは要らない。PC の側の手順で取り出すためのもので、画像は会話に返さない。imageIds（get_site_survey の結果の imageId、1〜${SURVEY_PHOTO_ORIGINAL_URLS_MAX_IDS} 個）を指定すればその順に、省けば調査の全写真を並び順に返し、続きは nextCursor を cursor に渡して取る（範囲：読み取り）`,
    scope: 'read',
    inputSchema: getSurveyPhotoOriginalUrlsInputSchema,
    annotations: READ_ANNOTATIONS,

    async execute(
      input: GetSurveyPhotoOriginalUrlsInput,
      ctx: ConnectorCallContext
    ): Promise<ToolOutcome<GetSurveyPhotoOriginalUrlsResult>> {
      const permission = CONNECTOR_TOOL_PERMISSIONS.get_survey_photo_original_urls;
      let images: readonly SurveyImageInfo[];
      let projectId: string;
      let total: number | undefined;
      let nextCursor: string | undefined;

      if (input.imageIds !== undefined) {
        // 写真ごとに親の一致を判定し、1 枚でも拒まれれば全体を拒む（7.4, 2.5）
        for (const imageId of input.imageIds) {
          const decision = await deps.guard.authorize(ctx, permission, {
            kind: 'surveyImage',
            siteSurveyId: input.siteSurveyId,
            imageId,
          });
          if (!decision.allowed) {
            return { ok: false, error: decision.error };
          }
        }
        const detail = await deps.siteSurveyService.findById(input.siteSurveyId);
        // 判定の後に論理削除された現場調査や、消えた写真も、不在として扱う
        if (detail === null) {
          return { ok: false, error: createToolError('NOT_FOUND') };
        }
        const imagesById = new Map(detail.images.map((image) => [image.id, image]));
        const picked: SurveyImageInfo[] = [];
        for (const imageId of input.imageIds) {
          const image = imagesById.get(imageId);
          if (image === undefined) {
            return { ok: false, error: createToolError('NOT_FOUND') };
          }
          picked.push(image);
        }
        images = picked;
        projectId = detail.projectId;
      } else {
        const detail = await deps.siteSurveyService.findById(input.siteSurveyId);
        if (detail === null) {
          // 権限の無い利用者には、現場調査が在るか無いかを見せない
          const decision = await deps.guard.requirePermission(ctx, permission);
          return {
            ok: false,
            error: decision.allowed ? createToolError('NOT_FOUND') : decision.error,
          };
        }
        // 現場調査をその実際の案件で判定する（範囲外の記録と論理削除の確認は ConnectorGuard）
        const decision = await deps.guard.authorize(ctx, permission, {
          kind: 'siteSurvey',
          projectId: detail.projectId,
          siteSurveyId: detail.id,
        });
        if (!decision.allowed) {
          return { ok: false, error: decision.error };
        }

        const budget = createResultBudget({
          tool: GET_SURVEY_PHOTO_ORIGINAL_URLS_TOOL_NAME,
          target: { siteSurveyId: input.siteSurveyId },
          paging: 'list',
        });
        const decoded = budget.decodeCursor(input.cursor);
        if (!decoded.ok) {
          return { ok: false, error: decoded.error };
        }
        const offset = decoded.value;
        // 写真は並び順（SURVEY_IMAGE_ORDER_BY）で読まれている
        images = detail.images.slice(offset, offset + SURVEY_PHOTO_ORIGINAL_URLS_MAX_IDS);
        projectId = detail.projectId;
        total = detail.images.length;
        if (offset + SURVEY_PHOTO_ORIGINAL_URLS_MAX_IDS < total) {
          nextCursor = budget.encodeCursor(offset + SURVEY_PHOTO_ORIGINAL_URLS_MAX_IDS);
        }
      }

      const issued = await issueOriginalUrls(images, ctx);
      if (issued === null) {
        return { ok: false, error: createToolError('NOT_FOUND') };
      }
      const photoIds = issued.map((photo) => photo.imageId);

      return {
        ok: true,
        data: {
          siteSurveyId: input.siteSurveyId,
          photos: issued,
          expiresInSeconds: ORIGINAL_URL_EXPIRES_IN_SECONDS,
          ...(total !== undefined ? { total } : {}),
          ...(nextCursor !== undefined ? { nextCursor } : {}),
          asOf: ctx.now.toISOString(),
        },
        // 期限は記録の種別で決まる（3.3）。URL は記録しない
        export: {
          kind: 'connector_original_image_urls',
          projectId,
          targetIds: [input.siteSurveyId, ...photoIds],
          itemCount: photoIds.length,
        },
      };
    },
  };

  return { listSiteSurveys, getSiteSurvey, getSurveyPhotos, getSurveyPhotoOriginalUrls };
}

/**
 * 操作の表（タスク 7）に収める形にした現場調査の操作。
 * 並びは list_site_surveys, get_site_survey, get_survey_photos, get_survey_photo_original_urls
 */
export function createSiteSurveyTools(deps: SiteSurveyToolDeps): readonly RegisteredTool[] {
  const definitions = createSiteSurveyToolDefinitions(deps);
  return [
    defineTool(definitions.listSiteSurveys),
    defineTool(definitions.getSiteSurvey),
    defineTool(definitions.getSurveyPhotos),
    defineTool(definitions.getSurveyPhotoOriginalUrls),
  ];
}
