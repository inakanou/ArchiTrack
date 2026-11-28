/**
 * @fileoverview 受領見積書の登録の入力のスキーマの単体の試験（claude-connector タスク 6.1）
 *
 * - 操作の一覧に出す JSON Schema へ変換できる（`z.toJSONSchema(schema, { io: 'input' })`）
 * - 画面の登録の検査（`createReceivedQuotationSchema`・`lineItemSchema`）と同じ上限で同じ入力が拒まれる。
 *   境界の値と、上限を 1 つ超える値を、画面のスキーマとこのスキーマの両方に通して結果を比べる
 * - 誤りの文は日本語で、SDK の誤りの文（`<path>: <message>`）で欄の名前が分かる
 * - 画面と違う所（JSON の値で受けるため、FormData の文字の前処理を持たない・知らない欄を拒む）は、
 *   connector が拒む・受けるで固める
 * - 読取の確認の状態（readingStatus）は入力に持たず、確認済みかどうかは readingConfirmation の有無と日時で受ける
 *
 * Requirements (claude-connector): 10.1, 10.9
 */

import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import {
  boundOf,
  registerReceivedQuotationInputSchema,
} from '../../../connector/tools/received-quotation-tools.schemas.js';
import { projectIdParamSchema as siteSurveyProjectIdParamSchema } from '../../../schemas/site-survey.schema.js';
import {
  createReceivedQuotationSchema,
  estimateRequestIdForQuotationSchema,
  LINE_ITEM_FIELD_LIMITS,
  LINE_ITEM_VALIDATION_MESSAGES,
  lineItemSchema,
  RECEIVED_QUOTATION_FIELD_LIMITS,
} from '../../../schemas/received-quotation.schema.js';

const PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const SLOT_ID = '00000000-0000-4000-8000-000000000002';

/** 画面の登録の本文（FormData を検査した後と同じ値の形）の土台 */
const screenBase = {
  name: '内装工事の見積',
  submittedAt: '2026-11-01T00:00:00.000Z',
  netAmount: null,
};

/** 画面の明細行の土台 */
const lineBase = { name: '床の張り替え', sortOrder: 0 };

/** connector の登録の入力の土台（明細行 1 行） */
function connectorInput(
  overrides: Record<string, unknown> = {},
  line: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    projectId: PROJECT_ID,
    ...screenBase,
    lineItems: [{ ...lineBase, ...line }],
    ...overrides,
  };
}

/** SDK（@modelcontextprotocol/server の validateStandardSchema）と同じ形で誤りの文を作る */
async function sdkErrorText(input: unknown): Promise<string | null> {
  const result = await registerReceivedQuotationInputSchema['~standard'].validate(input);
  if (!('issues' in result) || !result.issues || result.issues.length === 0) {
    return null;
  }
  return result.issues
    .map((issue) => {
      const path = (issue.path ?? []).map((p) =>
        String(typeof p === 'object' && p !== null && 'key' in p ? p.key : p)
      );
      return path.length > 0 ? `${path.join('.')}: ${issue.message}` : issue.message;
    })
    .join(', ');
}

const MAX_YEN = 999_999_999_999_999;
const MAX_CONVERSION_QUANTITY = 99_999_999_999.9999;
const MAX_CONVERSION_UNIT_PRICE = 9_999_999_999_999.99;

const fullConversion = { quantity: 2, unit: '㎡', unitPrice: 1000, basis: '1 箇所 2 ㎡' };

/** 受領見積書の欄の境界の組（欄・値・期待：受けるか） */
const quotationCases: ReadonlyArray<{ field: string; value: unknown; accepted: boolean }> = [
  { field: 'name', value: 'あ'.repeat(200), accepted: true },
  { field: 'name', value: 'あ'.repeat(201), accepted: false },
  { field: 'name', value: '   ', accepted: false },
  { field: 'name', value: '', accepted: false },
  { field: 'submittedAt', value: 'not-a-date', accepted: false },
  { field: 'netAmount', value: 12345, accepted: true },
  {
    field: 'vendorName',
    value: 'あ'.repeat(RECEIVED_QUOTATION_FIELD_LIMITS.vendorName),
    accepted: true,
  },
  {
    field: 'vendorName',
    value: 'あ'.repeat(RECEIVED_QUOTATION_FIELD_LIMITS.vendorName + 1),
    accepted: false,
  },
  { field: 'vendorName', value: ' ', accepted: false },
  {
    field: 'quoteNumber',
    value: 'a'.repeat(RECEIVED_QUOTATION_FIELD_LIMITS.quoteNumber),
    accepted: true,
  },
  {
    field: 'quoteNumber',
    value: 'a'.repeat(RECEIVED_QUOTATION_FIELD_LIMITS.quoteNumber + 1),
    accepted: false,
  },
  {
    field: 'overallConditions',
    value: 'あ'.repeat(RECEIVED_QUOTATION_FIELD_LIMITS.overallConditions),
    accepted: true,
  },
  {
    field: 'overallConditions',
    value: 'あ'.repeat(RECEIVED_QUOTATION_FIELD_LIMITS.overallConditions + 1),
    accepted: false,
  },
  {
    field: 'siteLocation',
    value: 'あ'.repeat(RECEIVED_QUOTATION_FIELD_LIMITS.siteLocation),
    accepted: true,
  },
  {
    field: 'siteLocation',
    value: 'あ'.repeat(RECEIVED_QUOTATION_FIELD_LIMITS.siteLocation + 1),
    accepted: false,
  },
  { field: 'useType', value: 'あ'.repeat(RECEIVED_QUOTATION_FIELD_LIMITS.useType), accepted: true },
  {
    field: 'useType',
    value: 'あ'.repeat(RECEIVED_QUOTATION_FIELD_LIMITS.useType + 1),
    accepted: false,
  },
  {
    field: 'workConditions',
    value: 'あ'.repeat(RECEIVED_QUOTATION_FIELD_LIMITS.workConditions),
    accepted: true,
  },
  {
    field: 'workConditions',
    value: 'あ'.repeat(RECEIVED_QUOTATION_FIELD_LIMITS.workConditions + 1),
    accepted: false,
  },
  {
    field: 'quoteDiscriminator',
    value: 'a'.repeat(RECEIVED_QUOTATION_FIELD_LIMITS.quoteDiscriminator),
    accepted: true,
  },
  {
    field: 'quoteDiscriminator',
    value: 'a'.repeat(RECEIVED_QUOTATION_FIELD_LIMITS.quoteDiscriminator + 1),
    accepted: false,
  },
  { field: 'quoteDiscriminator', value: ' 別紙', accepted: false },
  { field: 'constructionKind', value: 'RENOVATION', accepted: true },
  { field: 'constructionKind', value: 'OTHER', accepted: false },
  { field: 'adoption', value: 'ADOPTED', accepted: true },
  { field: 'adoption', value: 'MAYBE', accepted: false },
  { field: 'constructionPrice', value: MAX_YEN, accepted: true },
  { field: 'constructionPrice', value: MAX_YEN + 1, accepted: false },
  { field: 'constructionPrice', value: 0, accepted: true },
  { field: 'constructionPrice', value: -1, accepted: false },
  { field: 'constructionPrice', value: 1.5, accepted: false },
  { field: 'confirmedAmount', value: MAX_YEN, accepted: true },
  { field: 'confirmedAmount', value: MAX_YEN + 1, accepted: false },
  { field: 'confirmedAmount', value: -1, accepted: false },
  { field: 'distanceKm', value: 99_999.9, accepted: true },
  { field: 'distanceKm', value: 100_000, accepted: false },
  { field: 'distanceKm', value: 0, accepted: true },
  { field: 'distanceKm', value: -0.1, accepted: false },
  { field: 'distanceKm', value: 1.25, accepted: false },
  { field: 'tradingPartnerId', value: 'not-a-uuid', accepted: false },
];

/** 明細行の欄の境界の組 */
const lineCases: ReadonlyArray<{ line: Record<string, unknown>; accepted: boolean }> = [
  { line: { name: '' }, accepted: false },
  { line: { sortOrder: -1 }, accepted: false },
  { line: { sortOrder: 1.5 }, accepted: false },
  { line: { condition: 'あ'.repeat(LINE_ITEM_FIELD_LIMITS.condition) }, accepted: true },
  { line: { condition: 'あ'.repeat(LINE_ITEM_FIELD_LIMITS.condition + 1) }, accepted: false },
  {
    line: { classificationKey: 'a'.repeat(LINE_ITEM_FIELD_LIMITS.classificationKey) },
    accepted: true,
  },
  {
    line: { classificationKey: 'a'.repeat(LINE_ITEM_FIELD_LIMITS.classificationKey + 1) },
    accepted: false,
  },
  { line: { quantityRowKey: 'k'.repeat(LINE_ITEM_FIELD_LIMITS.quantityRowKey) }, accepted: true },
  {
    line: { quantityRowKey: 'k'.repeat(LINE_ITEM_FIELD_LIMITS.quantityRowKey + 1) },
    accepted: false,
  },
  // 10.9：UTF-16 の単位で 1000 まで（サロゲートの組 500 個）は受ける。zod 4.6 の上限は符号位置で数えるため、
  // 画面の検査と DB の列（VarChar(1000)。PostgreSQL も文字で数える）と同じく、符号位置で 1000 まで受け、1001 で拒む
  {
    line: { quantityRowKey: '𠮷'.repeat(LINE_ITEM_FIELD_LIMITS.quantityRowKey / 2) },
    accepted: true,
  },
  { line: { quantityRowKey: '𠮷'.repeat(LINE_ITEM_FIELD_LIMITS.quantityRowKey) }, accepted: true },
  {
    line: { quantityRowKey: '𠮷'.repeat(LINE_ITEM_FIELD_LIMITS.quantityRowKey + 1) },
    accepted: false,
  },
  {
    line: {
      isReference: true,
      referenceReason: 'あ'.repeat(LINE_ITEM_FIELD_LIMITS.referenceReason),
    },
    accepted: true,
  },
  {
    line: {
      isReference: true,
      referenceReason: 'あ'.repeat(LINE_ITEM_FIELD_LIMITS.referenceReason + 1),
    },
    accepted: false,
  },
  { line: { isReference: false, referenceReason: '参考' }, accepted: false },
  { line: { isReference: 'yes' }, accepted: false },
  { line: { category: 'ROUNDING', amount: -3 }, accepted: true },
  { line: { category: 'ROUNDING', amount: 0 }, accepted: true },
  { line: { category: 'ROUNDING', amount: 4 }, accepted: true },
  { line: { category: 'DISCOUNT', amount: 0 }, accepted: true },
  { line: { category: 'DISCOUNT', amount: 1 }, accepted: false },
  { line: { category: 'DISCOUNT', quantity: 1, unitPrice: 10 }, accepted: false },
  { line: { category: 'UNKNOWN' }, accepted: false },
  { line: { quantity: 2, unitPrice: 100, amount: 999 }, accepted: true },
  { line: { quantity: 'many' }, accepted: false },
  { line: { conversion: fullConversion }, accepted: true },
  { line: { conversion: { ...fullConversion, basis: null } }, accepted: false },
  { line: { conversion: { ...fullConversion, quantity: 0 } }, accepted: false },
  {
    line: { conversion: { quantity: null, unit: null, unitPrice: null, basis: null } },
    accepted: true,
  },
  {
    line: { conversion: { ...fullConversion, quantity: MAX_CONVERSION_QUANTITY } },
    accepted: true,
  },
  {
    line: { conversion: { ...fullConversion, quantity: MAX_CONVERSION_QUANTITY + 0.0001 } },
    accepted: false,
  },
  {
    line: { conversion: { ...fullConversion, unitPrice: MAX_CONVERSION_UNIT_PRICE } },
    accepted: true,
  },
  {
    line: { conversion: { ...fullConversion, unitPrice: MAX_CONVERSION_UNIT_PRICE + 0.01 } },
    accepted: false,
  },
  {
    line: { conversion: { ...fullConversion, unitPrice: -MAX_CONVERSION_UNIT_PRICE } },
    accepted: true,
  },
  {
    line: { conversion: { ...fullConversion, unitPrice: -MAX_CONVERSION_UNIT_PRICE - 0.01 } },
    accepted: false,
  },
  {
    line: {
      conversion: { ...fullConversion, unit: 'a'.repeat(LINE_ITEM_FIELD_LIMITS.conversionUnit) },
    },
    accepted: true,
  },
  {
    line: {
      conversion: {
        ...fullConversion,
        unit: 'a'.repeat(LINE_ITEM_FIELD_LIMITS.conversionUnit + 1),
      },
    },
    accepted: false,
  },
  {
    line: {
      conversion: {
        ...fullConversion,
        basis: 'あ'.repeat(LINE_ITEM_FIELD_LIMITS.conversionBasis),
      },
    },
    accepted: true,
  },
  {
    line: {
      conversion: {
        ...fullConversion,
        basis: 'あ'.repeat(LINE_ITEM_FIELD_LIMITS.conversionBasis + 1),
      },
    },
    accepted: false,
  },
];

describe('register_received_quotation の入力のスキーマ', () => {
  describe('操作の一覧に出す JSON Schema', () => {
    it('io: input で JSON Schema に変換でき、根は object で知らない欄を受けない', () => {
      const jsonSchema = z.toJSONSchema(registerReceivedQuotationInputSchema, { io: 'input' });
      expect(jsonSchema.type).toBe('object');
      expect(jsonSchema.additionalProperties).toBe(false);
      expect(jsonSchema.required).toEqual(
        expect.arrayContaining(['projectId', 'name', 'submittedAt'])
      );
      expect(Object.keys(jsonSchema.properties ?? {})).toEqual(
        expect.arrayContaining([
          'projectId',
          'estimateRequestId',
          'name',
          'submittedAt',
          'netAmount',
          'vendorName',
          'tradingPartnerId',
          'quoteNumber',
          'overallConditions',
          'siteLocation',
          'constructionKind',
          'useType',
          'constructionPrice',
          'workConditions',
          'distanceKm',
          'adoption',
          'confirmedAmount',
          'quoteDiscriminator',
          'lineItems',
          'uploadSlotId',
          'readingConfirmation',
        ])
      );
    });

    it('SDK が使う ~standard.jsonSchema でも input の JSON Schema を作れる', () => {
      const std = registerReceivedQuotationInputSchema['~standard'];
      expect(std.jsonSchema).toBeDefined();
      const jsonSchema = std.jsonSchema?.input({ target: 'draft-2020-12' });
      expect(jsonSchema?.type).toBe('object');
    });

    it('JSON Schema に上限と欄の説明が出る（数量表の行のキーは 1000 字）', () => {
      const jsonSchema = z.toJSONSchema(registerReceivedQuotationInputSchema, {
        io: 'input',
      }) as {
        properties: Record<string, { description?: string; items?: unknown }>;
      };
      const text = JSON.stringify(jsonSchema.properties.lineItems);
      expect(text).toContain(`"maxLength":${LINE_ITEM_FIELD_LIMITS.quantityRowKey}`);
      for (const [key, prop] of Object.entries(jsonSchema.properties)) {
        expect(prop.description, `${key} の説明`).toBeTruthy();
      }
    });

    it('読取の確認の状態（readingStatus）は欄に持たず、確認は readingConfirmation の日時だけを受ける', () => {
      const jsonSchema = z.toJSONSchema(registerReceivedQuotationInputSchema, {
        io: 'input',
      }) as {
        properties: Record<string, unknown>;
      };
      expect(jsonSchema.properties).not.toHaveProperty('readingStatus');
      expect(jsonSchema.properties.readingConfirmation).toMatchObject({
        type: 'object',
        required: ['confirmedAt'],
        additionalProperties: false,
      });
    });
  });

  describe('画面の登録の検査と同じ上限', () => {
    it.each(quotationCases)(
      '受領見積書の欄 $field の値で、画面と同じ結果になる（受ける: $accepted）',
      ({ field, value, accepted }) => {
        const screen = createReceivedQuotationSchema.safeParse({ ...screenBase, [field]: value });
        const connector = registerReceivedQuotationInputSchema.safeParse(
          connectorInput({ [field]: value })
        );
        expect(screen.success).toBe(accepted);
        expect(connector.success).toBe(accepted);
        if (!accepted) {
          // 拒むときは同じ欄を、画面と同じ文で示す
          expect(connector.error?.issues[0]?.path).toEqual([field]);
          const screenMessage = screen.error?.issues[0]?.message;
          if (screenMessage && !/[a-zA-Z]{4,}/.test(screenMessage)) {
            expect(connector.error?.issues[0]?.message).toBe(screenMessage);
          }
        }
      }
    );

    it.each(lineCases)(
      '明細行 $line で、画面と同じ結果になる（受ける: $accepted）',
      ({ line, accepted }) => {
        const screen = lineItemSchema.safeParse({ ...lineBase, ...line });
        const connector = registerReceivedQuotationInputSchema.safeParse(connectorInput({}, line));
        expect(screen.success).toBe(accepted);
        expect(connector.success).toBe(accepted);
        if (!accepted) {
          const screenIssue = screen.error?.issues[0];
          const connectorIssue = connector.error?.issues[0];
          expect(connectorIssue?.path).toEqual(['lineItems', 0, ...(screenIssue?.path ?? [])]);
          if (screenIssue && !/[a-zA-Z]{4,}/.test(screenIssue.message)) {
            expect(connectorIssue?.message).toBe(screenIssue.message);
          }
        }
      }
    );

    it('上限の値は画面の検査の定義と同じ定数から来る（数量表の行のキーは 1000 字、受領見積書名は 200 字）', () => {
      expect(LINE_ITEM_FIELD_LIMITS.quantityRowKey).toBe(1000);
      expect(createReceivedQuotationSchema.shape.name.maxLength).toBe(200);
      const lineItems = registerReceivedQuotationInputSchema.shape.lineItems.unwrap();
      expect(lineItems.element.shape.quantityRowKey.unwrap().unwrap().maxLength).toBe(
        LINE_ITEM_FIELD_LIMITS.quantityRowKey
      );
      expect(registerReceivedQuotationInputSchema.shape.name.maxLength).toBe(
        createReceivedQuotationSchema.shape.name.maxLength
      );
    });

    it('数量表の行のキーは解かず、正規化もせず、受け取った文字のまま通す（10.9）', () => {
      const key = '  {"sheet":"内訳","row":12}　ｶﾞ ';
      const parsed = registerReceivedQuotationInputSchema.safeParse(
        connectorInput({}, { quantityRowKey: key })
      );
      expect(parsed.success).toBe(true);
      expect(parsed.data?.lineItems?.[0]?.quantityRowKey).toBe(key);
    });

    it('原本も明細行も無い登録は、画面の登録と同じ文で拒む', () => {
      const parsed = registerReceivedQuotationInputSchema.safeParse(
        connectorInput({ lineItems: [] })
      );
      expect(parsed.success).toBe(false);
      expect(parsed.error?.issues[0]?.message).toContain(
        LINE_ITEM_VALIDATION_MESSAGES.FILE_OR_LINE_ITEMS_REQUIRED
      );

      const withSlot = registerReceivedQuotationInputSchema.safeParse(
        connectorInput({ lineItems: undefined, uploadSlotId: SLOT_ID })
      );
      expect(withSlot.success).toBe(true);
    });
  });

  describe('ID の形（画面と同じ UUID の版 1〜5 だけを受ける）', () => {
    const uuidCases: ReadonlyArray<{ value: string; accepted: boolean }> = [
      { value: '00000000-0000-1000-8000-000000000001', accepted: true },
      { value: '00000000-0000-4000-b000-000000000001', accepted: true },
      { value: '00000000-0000-5000-9000-000000000001', accepted: true },
      { value: '00000000-0000-6000-8000-000000000001', accepted: false },
      { value: '01890a5d-ac96-774b-bcce-b302099a8057', accepted: false },
      { value: '00000000-0000-8000-8000-000000000001', accepted: false },
      { value: '00000000-0000-0000-0000-000000000000', accepted: false },
      { value: 'ffffffff-ffff-ffff-ffff-ffffffffffff', accepted: false },
      { value: '00000000-0000-4000-c000-000000000001', accepted: false },
    ];

    it.each(uuidCases)(
      '取引先の ID $value は画面と同じ結果になる（受ける: $accepted）',
      ({ value, accepted }) => {
        const screen = createReceivedQuotationSchema.safeParse({
          ...screenBase,
          tradingPartnerId: value,
        });
        const connector = registerReceivedQuotationInputSchema.safeParse(
          connectorInput({ tradingPartnerId: value })
        );
        expect(screen.success).toBe(accepted);
        expect(connector.success).toBe(accepted);
      }
    );

    it.each(uuidCases)(
      '見積依頼の ID $value は画面の経路の引数と同じ結果になる（受ける: $accepted）',
      ({ value, accepted }) => {
        const screen = estimateRequestIdForQuotationSchema.safeParse({ id: value });
        const connector = registerReceivedQuotationInputSchema.safeParse(
          connectorInput({ estimateRequestId: value })
        );
        expect(screen.success).toBe(accepted);
        expect(connector.success).toBe(accepted);
      }
    );

    // 案件の配下の画面の経路の引数（現場調査など）と比べる。案件の配下の受領見積書の登録の経路だけは
    // estimate.schema の z.string().uuid() で緩いが、案件の ID は Prisma の uuid()（版 4）で作るので、
    // 版 1〜5 にそろえても実在の案件は拒まない
    it.each(uuidCases)(
      '案件の ID $value は案件の配下の画面の経路の引数と同じ結果になる（受ける: $accepted）',
      ({ value, accepted }) => {
        const screen = siteSurveyProjectIdParamSchema.safeParse({ projectId: value });
        const connector = registerReceivedQuotationInputSchema.safeParse(
          connectorInput({ projectId: value })
        );
        expect(screen.success).toBe(accepted);
        expect(connector.success).toBe(accepted);
      }
    );

    it.each(uuidCases)(
      'アップロード先の ID $value も同じ形だけを受ける（受ける: $accepted）',
      ({ value, accepted }) => {
        const connector = registerReceivedQuotationInputSchema.safeParse(
          connectorInput({ uploadSlotId: value })
        );
        expect(connector.success).toBe(accepted);
      }
    );
  });

  describe('画面と違う所（connector は JSON の値で受け、知らない欄を拒む）', () => {
    it.each([
      ['tradingPartnerId', ''],
      ['constructionKind', ''],
      ['netAmount', ''],
      ['netAmount', '1000'],
      ['constructionPrice', ''],
      ['constructionPrice', '1000'],
      ['confirmedAmount', ''],
      ['distanceKm', ''],
      ['distanceKm', '1.5'],
      ['unknownField', 'x'],
    ])('受領見積書の欄 %s の値 %o は、画面は受けるが connector は拒む', (field, value) => {
      const screen = createReceivedQuotationSchema.safeParse({ ...screenBase, [field]: value });
      const connector = registerReceivedQuotationInputSchema.safeParse(
        connectorInput({ [field]: value })
      );
      expect(screen.success).toBe(true);
      expect(connector.success).toBe(false);
      expect(connector.error?.issues[0]?.path).toEqual(field === 'unknownField' ? [] : [field]);
    });

    it.each([
      [{ extra: 1 }, ['lineItems', 0]],
      [{ conversion: { ...fullConversion, note: 'x' } }, ['lineItems', 0, 'conversion']],
    ])('明細行 %o は、画面は受けるが connector は知らない欄として拒む', (line, path) => {
      const screen = lineItemSchema.safeParse({ ...lineBase, ...line });
      const connector = registerReceivedQuotationInputSchema.safeParse(connectorInput({}, line));
      expect(screen.success).toBe(true);
      expect(connector.success).toBe(false);
      expect(connector.error?.issues[0]?.path).toEqual(path);
      expect(connector.error?.issues[0]?.message).toContain('知らない欄があります');
    });

    it('時差つきの確認の日時を受ける（画面に同じ欄は無い）', () => {
      const parsed = registerReceivedQuotationInputSchema.safeParse(
        connectorInput({ readingConfirmation: { confirmedAt: '2026-11-28T09:00:00+09:00' } })
      );
      expect(parsed.success).toBe(true);
    });

    it('画面の検査の後の変換をせず、受けた値のまま返す（変換は実行〔6.2〕が行う）', () => {
      const parsed = registerReceivedQuotationInputSchema.safeParse(
        connectorInput(
          { quoteNumber: '' },
          { condition: '', referenceReason: ' ', isReference: true, conversion: { quantity: null } }
        )
      );
      expect(parsed.success).toBe(true);
      expect(parsed.data?.quoteNumber).toBe('');
      expect(parsed.data?.netAmount).toBeNull();
      expect(parsed.data?.lineItems?.[0]).toMatchObject({
        condition: '',
        referenceReason: ' ',
        conversion: { quantity: null },
      });
    });
  });

  describe('画面の検査の定義から上限を読む boundOf', () => {
    it('有限の上限はそのまま返す', () => {
      expect(boundOf(200, '名前')).toBe(200);
      expect(boundOf(-9_999_999_999_999.99, '下限')).toBe(-9_999_999_999_999.99);
    });

    it.each<[number | null, string]>([
      [null, 'null（文字の上限なし）'],
      [Infinity, 'Infinity（数の上限なし）'],
      [-Infinity, '-Infinity（数の下限なし）'],
      [Number.MAX_SAFE_INTEGER, 'MAX_SAFE_INTEGER（.int() だけで上限なし）'],
      [Number.MIN_SAFE_INTEGER, 'MIN_SAFE_INTEGER（.int() だけで下限なし）'],
    ])('%s は上限が無いとみて投げる（%s）', (value) => {
      expect(() => boundOf(value, '試験の欄')).toThrow(
        '試験の欄の上限が画面の検査の定義にありません'
      );
    });
  });

  describe('読取の確認', () => {
    it('確認済みは確認の日時を添えて受ける', () => {
      const parsed = registerReceivedQuotationInputSchema.safeParse(
        connectorInput({ readingConfirmation: { confirmedAt: '2026-11-28T09:00:00+09:00' } })
      );
      expect(parsed.success).toBe(true);
      expect(parsed.data?.readingConfirmation?.confirmedAt).toBe('2026-11-28T09:00:00+09:00');
    });

    it('確認済みの指定に日時が無ければ、日時の欄を示して拒む（10.6）', async () => {
      const text = await sdkErrorText(connectorInput({ readingConfirmation: {} }));
      expect(text).toMatch(/^readingConfirmation\.confirmedAt: .*確認の日時/);
    });

    it('読取の確認の状態を直に渡すと、知らない欄として拒み、readingConfirmation を案内する', async () => {
      const text = await sdkErrorText(connectorInput({ readingStatus: 'CONFIRMED' }));
      expect(text).toContain('readingStatus');
      expect(text).toContain('readingConfirmation');
    });
  });

  describe('誤りの文', () => {
    it.each([
      [{ projectId: 'x' }, /^projectId: 案件の ID/],
      [{ estimateRequestId: 'x' }, /^estimateRequestId: 見積依頼の ID/],
      [{ uploadSlotId: 'x' }, /^uploadSlotId: アップロード先の ID/],
      [{ name: 1 }, /^name: 受領見積書名/],
      [{ submittedAt: 1 }, /^submittedAt: 提出日/],
      [{ netAmount: 'a' }, /^netAmount: .*NET 金額/],
      [{ vendorName: 1 }, /^vendorName: 業者名/],
      [{ lineItems: 'x' }, /^lineItems: 明細行/],
      [{ lineItems: ['x'] }, /^lineItems\.0: 明細行/],
    ])('欄 %o の誤りは、欄の場所と日本語の文で示す', async (overrides, pattern) => {
      const text = await sdkErrorText(connectorInput(overrides));
      expect(text).toMatch(pattern);
    });

    it.each([
      [{ name: 1 }, /^lineItems\.0\.name: 明細行の名称/],
      [{ sortOrder: 'a' }, /^lineItems\.0\.sortOrder: 表示順序/],
      [{ workType: 1 }, /^lineItems\.0\.workType: 工種/],
      [{ specification: 1 }, /^lineItems\.0\.specification: 規格/],
      [{ unit: 1 }, /^lineItems\.0\.unit: 単位/],
      [{ remarks: 1 }, /^lineItems\.0\.remarks: 備考/],
      [{ customCategory: 1 }, /^lineItems\.0\.customCategory: 分類/],
      [{ condition: 1 }, /^lineItems\.0\.condition: 条件/],
      [{ classificationKey: 1 }, /^lineItems\.0\.classificationKey: 分類キー/],
      [{ quantityRowKey: 1 }, /^lineItems\.0\.quantityRowKey: 数量表の行のキー/],
      [{ referenceReason: 1 }, /^lineItems\.0\.referenceReason: 参考の理由/],
      [{ conversion: 'x' }, /^lineItems\.0\.conversion: 換算/],
      [
        { conversion: { ...fullConversion, unit: 1 } },
        /^lineItems\.0\.conversion\.unit: 換算の単位/,
      ],
      [
        { conversion: { ...fullConversion, basis: 1 } },
        /^lineItems\.0\.conversion\.basis: 換算の根拠/,
      ],
      [{ amount: 'a' }, /^lineItems\.0\.amount: 金額/],
      [{ extra: 1 }, /^lineItems\.0: 知らない欄があります（extra）/],
    ])('明細行 %o の誤りは、欄の場所と日本語の文で示す', async (line, pattern) => {
      const text = await sdkErrorText(connectorInput({}, line));
      expect(text).toMatch(pattern);
    });

    it('知らない欄は欄の名前を示す', async () => {
      const text = await sdkErrorText(connectorInput({ vendor: 'x' }));
      expect(text).toContain('知らない欄があります（vendor）');
    });

    it('どの誤りの文にも zod の英語の既定の文が出ない', async () => {
      const inputs: unknown[] = [
        null,
        'x',
        {},
        connectorInput({ readingConfirmation: 'x' }),
        connectorInput({ readingConfirmation: { confirmedAt: 1 } }),
        connectorInput({ constructionKind: 1 }),
        connectorInput({ adoption: 1 }),
        connectorInput({ distanceKm: 'a' }),
        connectorInput({ quoteDiscriminator: 1 }),
        connectorInput({ tradingPartnerId: 1 }),
        connectorInput({}, { category: 1, isReference: 1, quantity: 'a', unitPrice: 'a' }),
        connectorInput({}, { conversion: { quantity: 'a', unitPrice: 'a' } }),
      ];
      for (const input of inputs) {
        const text = await sdkErrorText(input);
        expect(text, JSON.stringify(input)).not.toBeNull();
        expect(text, JSON.stringify(input)).not.toMatch(/Invalid|expected|received/i);
      }
    });
  });
});
