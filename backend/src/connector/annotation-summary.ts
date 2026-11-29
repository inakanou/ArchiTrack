/**
 * @fileoverview 保存された注釈の要約（claude-connector タスク 2.4）
 *
 * 画像編集画面が保存した注釈の JSON（Fabric の `{version, objects}`）を、種類・文字・寸法の一覧に替える。
 *
 * - `textAnnotation` → 文字、`dimensionLine` → `customData.dimensionValue` と `dimensionUnit`
 * - `arrow`・`rectangleShape`・`circleShape`・`polygonShape`・`polylineShape`・`freehand` → 図形の種類
 * - 知らない type → `other`
 * - 文字の欄（`text`、`value`、`unit`、`type`）は 1 欄 500 字、1 枚の写真は 50 件・合計 5,000 字までで切る。
 *   切ったときは `truncated: true` にし、元の件数を `originalCount` で示す
 * - 字は符号位置で数え、サロゲートペアを分けない
 * - 保存データは壊れていることがあるため、例外を投げない。読めないデータは空の一覧、読めない要素は `other` にする
 *
 * Requirements (claude-connector): 6.4
 * Design: AnnotationSummary
 */

/** 1 欄の文字の上限（符号位置） */
export const ANNOTATION_FIELD_MAX_CHARS = 500;
/** 1 枚の写真の注釈の件数の上限 */
export const ANNOTATION_MAX_ITEMS = 50;
/** 1 枚の写真の注釈の文字の合計の上限（符号位置） */
export const ANNOTATION_TOTAL_MAX_CHARS = 5_000;

export type AnnotationShape =
  'arrow' | 'rectangle' | 'circle' | 'polygon' | 'polyline' | 'freehand';

export type AnnotationItem =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'dimension'; readonly value: string; readonly unit: string }
  | { readonly kind: 'shape'; readonly shape: AnnotationShape }
  | { readonly kind: 'other'; readonly type: string };

/** 1 枚の写真の注釈の要約 */
export interface AnnotationSummary {
  readonly items: readonly AnnotationItem[];
  /** 欄・件数・合計のいずれかの上限で切ったとき true */
  readonly truncated: boolean;
  /** 切る前の注釈の件数 */
  readonly originalCount: number;
}

const SHAPE_TYPES: Readonly<Record<string, AnnotationShape>> = {
  arrow: 'arrow',
  rectangleShape: 'rectangle',
  circleShape: 'circle',
  polygonShape: 'polygon',
  polylineShape: 'polyline',
  freehand: 'freehand',
};

const EMPTY_SUMMARY: AnnotationSummary = { items: [], truncated: false, originalCount: 0 };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function toAnnotationItem(object: unknown): AnnotationItem {
  if (!isRecord(object)) {
    return { kind: 'other', type: '' };
  }
  const type = asString(object['type']);
  if (type === 'textAnnotation') {
    return { kind: 'text', text: asString(object['text']) };
  }
  if (type === 'dimensionLine') {
    const customData = object['customData'];
    const data = isRecord(customData) ? customData : {};
    return {
      kind: 'dimension',
      value: asString(data['dimensionValue']),
      unit: asString(data['dimensionUnit']),
    };
  }
  const shape = Object.prototype.hasOwnProperty.call(SHAPE_TYPES, type)
    ? SHAPE_TYPES[type]
    : undefined;
  if (shape !== undefined) {
    return { kind: 'shape', shape };
  }
  return { kind: 'other', type };
}

/** 文字の欄を 1 欄の上限と合計の残りで切る */
class FieldCutter {
  private remaining = ANNOTATION_TOTAL_MAX_CHARS;
  truncated = false;

  get exhausted(): boolean {
    return this.remaining <= 0;
  }

  cut(value: string): string {
    const codePoints = Array.from(value);
    const limit = Math.min(ANNOTATION_FIELD_MAX_CHARS, this.remaining);
    if (codePoints.length > limit) {
      this.truncated = true;
      this.remaining -= limit;
      return codePoints.slice(0, limit).join('');
    }
    this.remaining -= codePoints.length;
    return value;
  }
}

function hasText(item: AnnotationItem): boolean {
  switch (item.kind) {
    case 'text':
      return item.text.length > 0;
    case 'dimension':
      return item.value.length > 0 || item.unit.length > 0;
    case 'other':
      return item.type.length > 0;
    case 'shape':
      return false;
  }
}

function cutItem(item: AnnotationItem, cutter: FieldCutter): AnnotationItem {
  switch (item.kind) {
    case 'text':
      return { kind: 'text', text: cutter.cut(item.text) };
    case 'dimension': {
      const value = cutter.cut(item.value);
      const unit = cutter.cut(item.unit);
      return { kind: 'dimension', value, unit };
    }
    case 'other':
      return { kind: 'other', type: cutter.cut(item.type) };
    case 'shape':
      return item;
  }
}

/**
 * 保存された注釈の JSON を、種類・文字・寸法の一覧に替える
 *
 * 引数は DB の JSON の列の値（`AnnotationData` か null）をそのまま受ける。壊れた値でも例外を投げない。
 * 合計の字数が尽きたら、文字を持つ注釈を残りの字数まで詰めたところで止め、以降の注釈は返さない。
 *
 * @param data - 注釈データ（無いときは null）
 * @returns 注釈の一覧と、切ったか、元の件数
 */
export function summarizeAnnotations(data: unknown): AnnotationSummary {
  if (!isRecord(data)) {
    return EMPTY_SUMMARY;
  }
  const objects: unknown = data['objects'];
  if (!Array.isArray(objects)) {
    return EMPTY_SUMMARY;
  }

  const cutter = new FieldCutter();
  const items: AnnotationItem[] = [];
  let truncated = objects.length > ANNOTATION_MAX_ITEMS;

  for (const object of objects.slice(0, ANNOTATION_MAX_ITEMS)) {
    const raw = toAnnotationItem(object);
    if (cutter.exhausted && hasText(raw)) {
      truncated = true;
      break;
    }
    items.push(cutItem(raw, cutter));
  }

  return { items, truncated: truncated || cutter.truncated, originalCount: objects.length };
}
