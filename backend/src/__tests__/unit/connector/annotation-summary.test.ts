/**
 * @fileoverview 保存された注釈の要約の確かめ（claude-connector タスク 2.4）
 *
 * Requirements (claude-connector): 6.4（写真の注釈の内容（注釈の種類・文字・寸法の値）を文字で返す）
 * Design: AnnotationSummary
 */

import { describe, expect, it } from 'vitest';
import {
  ANNOTATION_FIELD_MAX_CHARS,
  ANNOTATION_MAX_ITEMS,
  ANNOTATION_TOTAL_MAX_CHARS,
  summarizeAnnotations,
} from '../../../connector/annotation-summary.js';

/** 画像編集画面（frontend の各ツールの toObject）が保存する形に合わせた 8 種と知らない種類 */
const ALL_KINDS_DATA = {
  version: '1.0',
  imageRotation: 0,
  objects: [
    {
      type: 'textAnnotation',
      text: '既存の梁に亀裂あり',
      position: { x: 10, y: 20 },
      fontSize: 16,
      fontFamily: 'Noto Sans JP',
      fill: '#000000',
      backgroundColor: 'transparent',
      balloonStyle: 'none',
    },
    {
      type: 'dimensionLine',
      startPoint: { x: 0, y: 0 },
      endPoint: { x: 100, y: 0 },
      stroke: '#ff0000',
      strokeWidth: 3,
      capLength: 10,
      customData: { dimensionValue: '1820', dimensionUnit: 'mm' },
    },
    { type: 'arrow', startPoint: { x: 0, y: 0 }, endPoint: { x: 5, y: 5 } },
    { type: 'rectangleShape', left: 1, top: 1, width: 10, height: 10 },
    { type: 'circleShape', left: 1, top: 1, radius: 5 },
    { type: 'polygonShape', points: [{ x: 0, y: 0 }] },
    { type: 'polylineShape', points: [{ x: 0, y: 0 }] },
    { type: 'freehand', path: [['M', 0, 0]] },
    { type: 'image', src: 'data:...' },
  ],
};

describe('summarizeAnnotations', () => {
  it('8 種の注釈と知らない種類を、種類・文字・寸法の一覧に替える', () => {
    const summary = summarizeAnnotations(ALL_KINDS_DATA);

    expect(summary).toEqual({
      items: [
        { kind: 'text', text: '既存の梁に亀裂あり' },
        { kind: 'dimension', value: '1820', unit: 'mm' },
        { kind: 'shape', shape: 'arrow' },
        { kind: 'shape', shape: 'rectangle' },
        { kind: 'shape', shape: 'circle' },
        { kind: 'shape', shape: 'polygon' },
        { kind: 'shape', shape: 'polyline' },
        { kind: 'shape', shape: 'freehand' },
        { kind: 'other', type: 'image' },
      ],
      truncated: false,
      originalCount: 9,
    });
  });

  it('寸法の値と単位が未入力なら空の文字で返す', () => {
    const summary = summarizeAnnotations({
      version: '1.0',
      objects: [
        { type: 'dimensionLine', customData: { dimensionValue: '', dimensionUnit: '' } },
        { type: 'dimensionLine' },
      ],
    });

    expect(summary.items).toEqual([
      { kind: 'dimension', value: '', unit: '' },
      { kind: 'dimension', value: '', unit: '' },
    ]);
  });

  it('null や注釈の無いデータは空の一覧を返す', () => {
    expect(summarizeAnnotations(null)).toEqual({ items: [], truncated: false, originalCount: 0 });
    expect(summarizeAnnotations({ version: '1.0', objects: [] })).toEqual({
      items: [],
      truncated: false,
      originalCount: 0,
    });
  });

  it('壊れた保存データでも例外を投げず、読めない要素は知らない種類として返す', () => {
    expect(summarizeAnnotations('broken')).toEqual({
      items: [],
      truncated: false,
      originalCount: 0,
    });
    expect(summarizeAnnotations({ version: '1.0', objects: 'x' })).toEqual({
      items: [],
      truncated: false,
      originalCount: 0,
    });

    const summary = summarizeAnnotations({
      version: '1.0',
      objects: [
        null,
        42,
        { type: 7 },
        { type: 'textAnnotation', text: 123 },
        { type: 'dimensionLine', customData: { dimensionValue: 1820, dimensionUnit: null } },
        { type: 'dimensionLine', customData: 'x' },
      ],
    });

    expect(summary).toEqual({
      items: [
        { kind: 'other', type: '' },
        { kind: 'other', type: '' },
        { kind: 'other', type: '' },
        { kind: 'text', text: '' },
        { kind: 'dimension', value: '', unit: '' },
        { kind: 'dimension', value: '', unit: '' },
      ],
      truncated: false,
      originalCount: 6,
    });
  });

  it('上限の値は 1 欄 500 字・50 件・合計 5,000 字', () => {
    expect(ANNOTATION_FIELD_MAX_CHARS).toBe(500);
    expect(ANNOTATION_MAX_ITEMS).toBe(50);
    expect(ANNOTATION_TOTAL_MAX_CHARS).toBe(5_000);
  });

  it('すべての文字の欄（文字・寸法の値・単位・知らない種類の名前）を 1 欄 500 字で切る', () => {
    const long = 'あ'.repeat(600);
    const summary = summarizeAnnotations({
      version: '1.0',
      objects: [
        { type: 'textAnnotation', text: long },
        { type: 'dimensionLine', customData: { dimensionValue: long, dimensionUnit: long } },
        { type: long },
      ],
    });

    expect(summary.truncated).toBe(true);
    expect(summary.originalCount).toBe(3);
    expect(summary.items).toEqual([
      { kind: 'text', text: 'あ'.repeat(500) },
      { kind: 'dimension', value: 'あ'.repeat(500), unit: 'あ'.repeat(500) },
      { kind: 'other', type: 'あ'.repeat(500) },
    ]);
  });

  it('500 字ちょうどの欄は切らない', () => {
    const summary = summarizeAnnotations({
      version: '1.0',
      objects: [{ type: 'textAnnotation', text: 'a'.repeat(500) }],
    });

    expect(summary.truncated).toBe(false);
    expect(summary.items).toEqual([{ kind: 'text', text: 'a'.repeat(500) }]);
  });

  it('字は符号位置で数え、サロゲートペアを分けない', () => {
    const emoji = '😀'; // UTF-16 で 2 単位
    const summary = summarizeAnnotations({
      version: '1.0',
      objects: [{ type: 'textAnnotation', text: emoji.repeat(501) }],
    });

    const item = summary.items[0];
    expect(item).toEqual({ kind: 'text', text: emoji.repeat(500) });
    expect(summary.truncated).toBe(true);
  });

  it('1 枚の注釈を 50 件で切り、切ったことと元の件数を示す', () => {
    const objects = Array.from({ length: 60 }, () => ({ type: 'arrow' }));
    const summary = summarizeAnnotations({ version: '1.0', objects });

    expect(summary.items).toHaveLength(50);
    expect(summary.truncated).toBe(true);
    expect(summary.originalCount).toBe(60);
  });

  it('50 件ちょうどなら切らない', () => {
    const objects = Array.from({ length: 50 }, () => ({ type: 'freehand' }));
    const summary = summarizeAnnotations({ version: '1.0', objects });

    expect(summary.items).toHaveLength(50);
    expect(summary.truncated).toBe(false);
    expect(summary.originalCount).toBe(50);
  });

  it('文字の合計を 5,000 字で切り、超えた注釈の文字は残りの字数まで詰めて止める', () => {
    // 500 字の文字の注釈 12 件 = 6,000 字。10 件で 5,000 字に達し、それ以降は返さない
    const objects = Array.from({ length: 12 }, (_, index) => ({
      type: 'textAnnotation',
      text: String(index % 10).repeat(500),
    }));
    const summary = summarizeAnnotations({ version: '1.0', objects });

    expect(summary.truncated).toBe(true);
    expect(summary.originalCount).toBe(12);
    expect(summary.items).toHaveLength(10);
    const total = summary.items.reduce(
      (sum, item) => sum + (item.kind === 'text' ? Array.from(item.text).length : 0),
      0
    );
    expect(total).toBe(5_000);
  });

  it('合計の残りが欄より短いとき、その注釈の文字を残りの字数で切る', () => {
    // 450 字 × 11 件 = 4,950 字、12 件目は 50 字だけ残る
    const objects = [
      ...Array.from({ length: 11 }, () => ({ type: 'textAnnotation', text: 'a'.repeat(450) })),
      {
        type: 'dimensionLine',
        customData: { dimensionValue: 'b'.repeat(40), dimensionUnit: 'c'.repeat(40) },
      },
      { type: 'textAnnotation', text: 'd' },
    ];
    const summary = summarizeAnnotations({ version: '1.0', objects });

    expect(summary.truncated).toBe(true);
    expect(summary.originalCount).toBe(13);
    expect(summary.items).toHaveLength(12);
    expect(summary.items[11]).toEqual({
      kind: 'dimension',
      value: 'b'.repeat(40),
      unit: 'c'.repeat(10),
    });
  });

  it('合計 5,000 字ちょうどなら切らない', () => {
    const objects = Array.from({ length: 10 }, () => ({
      type: 'textAnnotation',
      text: 'a'.repeat(500),
    }));
    const summary = summarizeAnnotations({ version: '1.0', objects });

    expect(summary.truncated).toBe(false);
    expect(summary.items).toHaveLength(10);
  });

  it('上限いっぱいの注釈でも、結果の文字は上限の範囲に収まる', () => {
    const long = 'x'.repeat(1_000);
    const objects = Array.from({ length: 80 }, (_, index) =>
      index % 2 === 0
        ? { type: 'textAnnotation', text: long }
        : { type: 'dimensionLine', customData: { dimensionValue: long, dimensionUnit: long } }
    );
    const summary = summarizeAnnotations({ version: '1.0', objects });

    expect(summary.items.length).toBeLessThanOrEqual(ANNOTATION_MAX_ITEMS);
    const total = summary.items.reduce((sum, item) => {
      switch (item.kind) {
        case 'text':
          return sum + item.text.length;
        case 'dimension':
          return sum + item.value.length + item.unit.length;
        case 'other':
          return sum + item.type.length;
        default:
          return sum;
      }
    }, 0);
    expect(total).toBeLessThanOrEqual(ANNOTATION_TOTAL_MAX_CHARS);
    expect(summary.truncated).toBe(true);
    expect(summary.originalCount).toBe(80);
  });
});
