/**
 * @fileoverview 返す写真の画像の選択と縮小の確かめ（claude-connector タスク 2.5）
 *
 * 保存先は偽物（Map）を渡し、画像は実物の sharp で作って縮める（ネットワークを使わない）。
 *
 * Requirements (claude-connector):
 * - 6.3（注釈付きの縮小画像を返し、無ければ原画像を縮小した画像を返す）
 * - 6.5（返した画像が注釈付きか注釈なしかを示す）
 * - 6.6（保存先から取り出せないときは画像を外して理由を示す）
 * - 6.7（縮小しても上限に収まらない画像は外して理由を示す）
 * Design: PhotoRenderer
 *
 * @requirement claude-connector/REQ-6.6
 * @requirement claude-connector/REQ-6.7
 */

import { describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import {
  PHOTO_IMAGE_MAX_CHARS,
  PHOTO_RESIZE_STEPS,
  createPhotoRenderer,
  toPhotoTextEntry,
  type PhotoStorage,
  type SurveyImageRecord,
} from '../../../connector/photo-renderer.js';
import { RESULT_TARGET_CHARS, measureResult } from '../../../connector/result-budget.js';
import type { AnnotationSummary } from '../../../connector/annotation-summary.js';

const EMPTY_ANNOTATIONS: AnnotationSummary = { items: [], truncated: false, originalCount: 0 };

/** 決まった種から作る雑音の画像（JPEG で縮みにくい） */
async function noisePng(width: number, height: number, seed = 7): Promise<Buffer> {
  let state = seed;
  const raw = Buffer.alloc(width * height * 3);
  for (let i = 0; i < raw.length; i++) {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    raw[i] = (state >> 16) & 255;
  }
  return sharp(raw, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer();
}

/** 一色の画像（JPEG でよく縮む） */
async function flatPng(width: number, height: number, alpha = false): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: alpha ? 4 : 3,
      background: alpha ? { r: 200, g: 50, b: 50, alpha: 0.5 } : { r: 120, g: 160, b: 200 },
    },
  })
    .png()
    .toBuffer();
}

function fakeStorage(
  objects: Record<string, Buffer>
): PhotoStorage & { get: ReturnType<typeof vi.fn> } {
  const get = vi.fn(async (key: string): Promise<Buffer | null> => objects[key] ?? null);
  return { get };
}

function record(id: string, overrides: Partial<SurveyImageRecord> = {}): SurveyImageRecord {
  return {
    id,
    originalPath: `surveys/s1/${id}/original.jpg`,
    annotatedThumbnailPath: null,
    comment: `写真 ${id} のコメント`,
    annotations: EMPTY_ANNOTATIONS,
    ...overrides,
  };
}

async function decodeSize(
  base64: string
): Promise<{ width: number; height: number; format: string }> {
  const meta = await sharp(Buffer.from(base64, 'base64')).metadata();
  return { width: meta.width ?? 0, height: meta.height ?? 0, format: meta.format ?? '' };
}

describe('PhotoRenderer.render', () => {
  it('縮小の段は長辺 768px・品質 75、512px・品質 65、384px・品質 55 の順で、1 枚の上限は 60,000 文字', () => {
    expect(PHOTO_RESIZE_STEPS).toEqual([
      { longEdge: 768, quality: 75 },
      { longEdge: 512, quality: 65 },
      { longEdge: 384, quality: 55 },
    ]);
    expect(PHOTO_IMAGE_MAX_CHARS).toBe(60_000);
  });

  it('注釈付きの縮小画像があればそれを使い、annotated: true を示す（6.3, 6.5）', async () => {
    const img = record('a', { annotatedThumbnailPath: 'surveys/s1/a/annotated.png' });
    const storage = fakeStorage({
      [img.originalPath]: await flatPng(2000, 1000),
      'surveys/s1/a/annotated.png': await flatPng(300, 200, true),
    });

    const photo = await createPhotoRenderer({ storage }).render(img);

    expect(storage.get).toHaveBeenCalledTimes(1);
    expect(storage.get).toHaveBeenCalledWith('surveys/s1/a/annotated.png');
    expect(photo.annotated).toBe(true);
    if (photo.image === null) throw new Error('画像が外された');
    expect(photo.image.mimeType).toBe('image/jpeg');
    // 小さい注釈付きの縮小画像は拡大しない
    expect({ width: photo.width, height: photo.height }).toEqual({ width: 300, height: 200 });
    expect(await decodeSize(photo.image.base64)).toEqual({
      width: 300,
      height: 200,
      format: 'jpeg',
    });
  });

  it('注釈付きの縮小画像が無ければ原画像を長辺 768px に縮め、annotated: false を示す（6.3, 6.5）', async () => {
    const img = record('b');
    const storage = fakeStorage({ [img.originalPath]: await flatPng(2000, 1000) });

    const photo = await createPhotoRenderer({ storage }).render(img);

    expect(storage.get).toHaveBeenCalledWith(img.originalPath);
    expect(photo.annotated).toBe(false);
    if (photo.image === null) throw new Error('画像が外された');
    expect({ width: photo.width, height: photo.height }).toEqual({ width: 768, height: 384 });
    expect(await decodeSize(photo.image.base64)).toEqual({
      width: 768,
      height: 384,
      format: 'jpeg',
    });
    expect(photo.image.base64.length).toBeLessThanOrEqual(PHOTO_IMAGE_MAX_CHARS);
  });

  it('768px で 60,000 文字を超えれば 512px に縮める', async () => {
    const img = record('c');
    const source = await noisePng(1600, 1200);
    const storage = fakeStorage({ [img.originalPath]: source });
    // 前提：この画像は 768px・品質 75 では上限を超える
    const at768 = await sharp(source)
      .resize(768, 768, { fit: 'inside' })
      .jpeg({ quality: 75 })
      .toBuffer();
    expect(at768.toString('base64').length).toBeGreaterThan(PHOTO_IMAGE_MAX_CHARS);

    const photo = await createPhotoRenderer({ storage }).render(img);

    if (photo.image === null) throw new Error('画像が外された');
    expect({ width: photo.width, height: photo.height }).toEqual({ width: 512, height: 384 });
    expect(photo.image.base64.length).toBeLessThanOrEqual(PHOTO_IMAGE_MAX_CHARS);
  });

  it('512px でも 60,000 文字を超えれば 384px に縮める', async () => {
    const img = record('d');
    const source = await noisePng(768, 768);
    const storage = fakeStorage({ [img.originalPath]: source });
    const at512 = await sharp(source)
      .resize(512, 512, { fit: 'inside' })
      .jpeg({ quality: 65 })
      .toBuffer();
    expect(at512.toString('base64').length).toBeGreaterThan(PHOTO_IMAGE_MAX_CHARS);

    const photo = await createPhotoRenderer({ storage }).render(img);

    if (photo.image === null) throw new Error('画像が外された');
    expect({ width: photo.width, height: photo.height }).toEqual({ width: 384, height: 384 });
    expect(photo.image.base64.length).toBeLessThanOrEqual(PHOTO_IMAGE_MAX_CHARS);
  });

  it('384px でも 60,000 文字を超えれば画像を外し、too_large を示す（6.7）', async () => {
    const img = record('e', { annotatedThumbnailPath: 'surveys/s1/e/annotated.png' });
    const storage = fakeStorage({ 'surveys/s1/e/annotated.png': await noisePng(384, 384) });

    const photo = await createPhotoRenderer({ storage }).render(img);

    expect(photo).toEqual({ image: null, annotated: true, omitted: 'too_large' });
  });

  it('保存先に無い画像は外し、unavailable を示す（6.6）', async () => {
    const img = record('f');
    const photo = await createPhotoRenderer({ storage: fakeStorage({}) }).render(img);
    expect(photo).toEqual({ image: null, annotated: false, omitted: 'unavailable' });
  });

  it('保存先の取り出しが例外を投げても外し、unavailable を示す（6.6）', async () => {
    const storage: PhotoStorage = {
      get: vi.fn(async () => {
        throw new Error('R2 timeout');
      }),
    };
    const photo = await createPhotoRenderer({ storage }).render(
      record('g', { annotatedThumbnailPath: 'surveys/s1/g/annotated.png' })
    );
    expect(photo).toEqual({ image: null, annotated: true, omitted: 'unavailable' });
  });

  it('画像として読めないデータは外し、unavailable を示す（6.6）', async () => {
    const img = record('h');
    const storage = fakeStorage({ [img.originalPath]: Buffer.from('これは画像ではない') });
    const photo = await createPhotoRenderer({ storage }).render(img);
    expect(photo).toEqual({ image: null, annotated: false, omitted: 'unavailable' });
  });
});

describe('PhotoRenderer.renderBatch', () => {
  it('予算を超える枚数は、入るところまで詰めて残りの ID を remainingImageIds で返し、残りは取り出さない', async () => {
    // 1 枚が 384px でおよそ 4 万文字になる画像を 5 枚。145,000 文字には 3 枚まで入る
    const source = await noisePng(768, 768);
    const images = ['p1', 'p2', 'p3', 'p4', 'p5'].map((id) => record(id));
    const storage = fakeStorage(Object.fromEntries(images.map((i) => [i.originalPath, source])));

    const result = await createPhotoRenderer({ storage }).renderBatch(images, RESULT_TARGET_CHARS);

    expect(result.rendered.map((r) => r.imageId)).toEqual(['p1', 'p2', 'p3']);
    expect(result.remainingImageIds).toEqual(['p4', 'p5']);
    // 予算に入らないと分かった 4 枚目までしか取り出さない
    expect(storage.get).toHaveBeenCalledTimes(4);
    expect(storage.get).not.toHaveBeenCalledWith(images[4]!.originalPath);

    const total = result.rendered.reduce((sum, { photo }, index) => {
      const entry = toPhotoTextEntry(images[index]!, photo);
      return sum + measureResult(JSON.stringify(entry), photo.image === null ? [] : [photo.image]);
    }, 0);
    expect(total).toBeLessThanOrEqual(RESULT_TARGET_CHARS);
  });

  it('コメントと注釈の文字も予算に数える', async () => {
    const source = await flatPng(800, 600);
    const longComment = 'あ'.repeat(2_000);
    const images = ['q1', 'q2'].map((id) => record(id, { comment: longComment }));
    const storage = fakeStorage(Object.fromEntries(images.map((i) => [i.originalPath, source])));
    const renderer = createPhotoRenderer({ storage });

    const single = await renderer.render(images[0]!);
    if (single.image === null) throw new Error('画像が外された');
    const oneChars = measureResult(JSON.stringify(toPhotoTextEntry(images[0]!, single)), [
      single.image,
    ]);
    // 画像だけなら 2 枚入るが、コメントを数えると 2 枚目が入らない予算
    const budget = oneChars + single.image.base64.length + 10;

    const result = await renderer.renderBatch(images, budget);

    expect(result.rendered.map((r) => r.imageId)).toEqual(['q1']);
    expect(result.remainingImageIds).toEqual(['q2']);
  });

  it('画像を外した写真（取り出せない・大きすぎる）も結果に含め、指定の順を保つ（6.6, 6.7）', async () => {
    const images = [
      record('r1', { annotatedThumbnailPath: 'surveys/s1/r1/annotated.png' }),
      record('r2'),
      record('r3'),
    ];
    const storage = fakeStorage({
      'surveys/s1/r1/annotated.png': await flatPng(400, 300),
      // r2 は保存先に無い
      [images[2]!.originalPath]: await noisePng(384, 384),
    });

    const result = await createPhotoRenderer({ storage }).renderBatch(images, RESULT_TARGET_CHARS);

    expect(result.remainingImageIds).toEqual([]);
    expect(result.rendered.map((r) => r.imageId)).toEqual(['r1', 'r2', 'r3']);
    expect(result.rendered[0]!.photo).toMatchObject({ annotated: true, width: 400, height: 300 });
    expect(result.rendered[1]!.photo).toEqual({
      image: null,
      annotated: false,
      omitted: 'unavailable',
    });
    expect(result.rendered[2]!.photo).toEqual({
      image: null,
      annotated: false,
      omitted: 'too_large',
    });
  });

  it('空の一覧には空の結果を返す', async () => {
    const result = await createPhotoRenderer({ storage: fakeStorage({}) }).renderBatch(
      [],
      RESULT_TARGET_CHARS
    );
    expect(result).toEqual({ rendered: [], remainingImageIds: [] });
  });
});

describe('toPhotoTextEntry', () => {
  it('写真の ID・注釈付きか・コメント・注釈の要約と、外したときの理由を文字の欄にする', () => {
    const annotations: AnnotationSummary = {
      items: [{ kind: 'dimension', value: '1820', unit: 'mm' }],
      truncated: false,
      originalCount: 1,
    };
    const img = record('t1', { comment: '北側の外壁', annotations });

    expect(toPhotoTextEntry(img, { image: null, annotated: true, omitted: 'unavailable' })).toEqual(
      {
        imageId: 't1',
        annotated: true,
        comment: '北側の外壁',
        annotations,
        imageOmitted: 'unavailable',
      }
    );
    expect(
      toPhotoTextEntry(img, {
        image: { mimeType: 'image/jpeg', base64: 'AAAA' },
        annotated: false,
        width: 10,
        height: 20,
      })
    ).toEqual({
      imageId: 't1',
      annotated: false,
      comment: '北側の外壁',
      annotations,
      width: 10,
      height: 20,
    });
  });
});
