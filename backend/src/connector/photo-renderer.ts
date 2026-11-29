/**
 * @fileoverview 返す写真の画像の選択と縮小（claude-connector タスク 2.5）
 *
 * - 画像の選択：注釈付きの縮小画像（`annotatedThumbnailPath`）があればそれを使い（`annotated: true`）、
 *   無ければ原画像を使う（`annotated: false`）
 * - 縮小：sharp で長辺 768px・JPEG 品質 75 にする。1 枚の base64 が 60,000 文字を超えれば、
 *   長辺 512px・品質 65、384px・品質 55 の順に縮める。384px でも超えれば画像を外し `too_large` にする
 * - 保存先から取り出せない、または画像として読めないときは画像を外し `unavailable` にする
 * - まとめて返すとき：指定の順に 1 枚ずつ、文字の欄（`toPhotoTextEntry`）と画像の base64 を測って詰める。
 *   予算に入らなくなったら止め、その写真と残りの写真は `remainingImageIds` で返す（残りは取り出さない）
 * - 画像を外した写真も、コメントと注釈を返すので結果に含める
 *
 * Requirements (claude-connector): 6.3, 6.5, 6.6, 6.7
 * Design: PhotoRenderer
 */

import sharp from 'sharp';
import type { AnnotationSummary } from './annotation-summary.js';
import type { ToolImage } from './connector.types.js';
import { measureResult } from './result-budget.js';
import type { StorageProvider } from '../storage/storage-provider.interface.js';
import logger from '../utils/logger.js';

/** 1 枚の画像の base64 の上限（文字） */
export const PHOTO_IMAGE_MAX_CHARS = 60_000;

/** 縮小の段（長辺の px と JPEG の品質）。前から順に試す */
export const PHOTO_RESIZE_STEPS: ReadonlyArray<{
  readonly longEdge: number;
  readonly quality: number;
}> = [
  { longEdge: 768, quality: 75 },
  { longEdge: 512, quality: 65 },
  { longEdge: 384, quality: 55 },
];

/** JPEG は透過を持てないため、透過のある画像（注釈付きの PNG 等）は白で埋める */
const FLATTEN_BACKGROUND = { r: 255, g: 255, b: 255 } as const;

/** PhotoRenderer が使う保存先の機能（StorageProvider の取り出しだけ） */
export type PhotoStorage = Pick<StorageProvider, 'get'>;

/** 返す写真 1 枚の元の情報（SurveyImage の行と、要約済みの注釈） */
export interface SurveyImageRecord {
  readonly id: string;
  readonly originalPath: string;
  readonly annotatedThumbnailPath: string | null;
  /** 写真のコメント（2,000 字で切った後のもの） */
  readonly comment: string | null;
  /** summarizeAnnotations の結果 */
  readonly annotations: AnnotationSummary;
}

export type PhotoOmittedReason = 'too_large' | 'unavailable';

export type RenderedPhoto =
  | {
      readonly image: ToolImage;
      readonly annotated: boolean;
      readonly width: number;
      readonly height: number;
    }
  | { readonly image: null; readonly annotated: boolean; readonly omitted: PhotoOmittedReason };

/** 写真 1 枚の文字の欄。結果の文字にこの形で入れ、予算もこの形で測る */
export type PhotoTextEntry =
  | {
      readonly imageId: string;
      readonly annotated: boolean;
      readonly comment: string | null;
      readonly annotations: AnnotationSummary;
      readonly width: number;
      readonly height: number;
    }
  | {
      readonly imageId: string;
      readonly annotated: boolean;
      readonly comment: string | null;
      readonly annotations: AnnotationSummary;
      readonly imageOmitted: PhotoOmittedReason;
    };

export interface PhotoBatchResult {
  readonly rendered: ReadonlyArray<{ readonly imageId: string; readonly photo: RenderedPhoto }>;
  readonly remainingImageIds: readonly string[];
}

export interface PhotoRenderer {
  render(image: SurveyImageRecord): Promise<RenderedPhoto>;
  renderBatch(images: readonly SurveyImageRecord[], budgetChars: number): Promise<PhotoBatchResult>;
}

export interface PhotoRendererDeps {
  readonly storage: PhotoStorage;
}

/** 写真 1 枚の文字の欄を作る（画像の塊は含めない） */
export function toPhotoTextEntry(record: SurveyImageRecord, photo: RenderedPhoto): PhotoTextEntry {
  const base = {
    imageId: record.id,
    annotated: photo.annotated,
    comment: record.comment,
    annotations: record.annotations,
  };
  return photo.image === null
    ? { ...base, imageOmitted: photo.omitted }
    : { ...base, width: photo.width, height: photo.height };
}

/** 写真 1 枚が結果に占める文字（文字の欄の JSON と画像の base64） */
export function measurePhoto(record: SurveyImageRecord, photo: RenderedPhoto): number {
  return measureResult(
    JSON.stringify(toPhotoTextEntry(record, photo)),
    photo.image === null ? [] : [photo.image]
  );
}

function errorType(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

async function fetchSource(
  storage: PhotoStorage,
  record: SurveyImageRecord,
  key: string
): Promise<Buffer | null> {
  try {
    const buffer = await storage.get(key);
    if (buffer === null) {
      logger.warn(
        { imageId: record.id, reason: 'not_found' },
        'connector photo source is not found in storage'
      );
    }
    return buffer;
  } catch (error) {
    // 保存先のキーや例外の文は残さない
    logger.warn(
      { imageId: record.id, reason: 'storage_error', errorType: errorType(error) },
      'connector photo source could not be read from storage'
    );
    return null;
  }
}

type ShrinkResult =
  | {
      readonly kind: 'ok';
      readonly base64: string;
      readonly width: number;
      readonly height: number;
    }
  | { readonly kind: 'too_large' };

async function shrink(source: Buffer): Promise<ShrinkResult> {
  for (const step of PHOTO_RESIZE_STEPS) {
    const { data, info } = await sharp(source)
      .rotate()
      .resize(step.longEdge, step.longEdge, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: FLATTEN_BACKGROUND })
      .jpeg({ quality: step.quality })
      .toBuffer({ resolveWithObject: true });
    const base64 = data.toString('base64');
    if (base64.length <= PHOTO_IMAGE_MAX_CHARS) {
      return { kind: 'ok', base64, width: info.width, height: info.height };
    }
  }
  return { kind: 'too_large' };
}

export function createPhotoRenderer(deps: PhotoRendererDeps): PhotoRenderer {
  const render = async (record: SurveyImageRecord): Promise<RenderedPhoto> => {
    const annotated = record.annotatedThumbnailPath !== null;
    const key = record.annotatedThumbnailPath ?? record.originalPath;

    const source = await fetchSource(deps.storage, record, key);
    if (source === null) {
      return { image: null, annotated, omitted: 'unavailable' };
    }

    let shrunk: ShrinkResult;
    try {
      shrunk = await shrink(source);
    } catch (error) {
      logger.warn(
        { imageId: record.id, reason: 'decode_error', errorType: errorType(error) },
        'connector photo source could not be decoded as an image'
      );
      return { image: null, annotated, omitted: 'unavailable' };
    }
    if (shrunk.kind === 'too_large') {
      return { image: null, annotated, omitted: 'too_large' };
    }
    return {
      image: { mimeType: 'image/jpeg', base64: shrunk.base64 },
      annotated,
      width: shrunk.width,
      height: shrunk.height,
    };
  };

  const renderBatch = async (
    images: readonly SurveyImageRecord[],
    budgetChars: number
  ): Promise<PhotoBatchResult> => {
    const rendered: Array<{ readonly imageId: string; readonly photo: RenderedPhoto }> = [];
    let used = 0;
    for (const [index, record] of images.entries()) {
      const photo = await render(record);
      const size = measurePhoto(record, photo);
      if (used + size > budgetChars) {
        return { rendered, remainingImageIds: images.slice(index).map((image) => image.id) };
      }
      used += size;
      rendered.push({ imageId: record.id, photo });
    }
    return { rendered, remainingImageIds: [] };
  };

  return { render, renderBatch };
}
