/**
 * @fileoverview 受領見積書の操作の入力のスキーマ（claude-connector タスク 4.6・6.1）
 *
 * - connector 専用の JSON 向けのスキーマ。文は日本語で、知らない欄は欄の名前を示す
 * - `z.preprocess` は使わない（操作の一覧の JSON Schema への変換を崩さないため）
 *
 * Requirements (claude-connector): 10.1, 10.9, 11.1, 11.2
 * Design: ReceivedQuotationTools, ToolErrors（入力の検査）
 */

import { z } from 'zod';
import {
  createReceivedQuotationSchema,
  LINE_ITEM_CATEGORIES,
  LINE_ITEM_FIELD_LIMITS,
  LINE_ITEM_VALIDATION_MESSAGES,
  lineItemSchema,
  RECEIVED_QUOTATION_ADOPTIONS,
  RECEIVED_QUOTATION_CONSTRUCTION_KINDS,
  RECEIVED_QUOTATION_FIELD_LIMITS,
  RECEIVED_QUOTATION_VALIDATION_MESSAGES,
  receivedQuotationLedgerFieldsShape,
} from '../../schemas/received-quotation.schema.js';

/** 続きの手掛かりの文字の上限（正しい手掛かりは 200 字に満たない） */
const CURSOR_MAX_LENGTH = 1_000;

/**
 * 入力の全体（オブジェクト）の誤りの文。知らない欄は欄の名前を示す（zod の英語の既定の文を出さない）
 */
const inputObjectError: z.core.$ZodErrorMap = (issue) =>
  issue.code === 'unrecognized_keys'
    ? `知らない欄があります（${issue.keys.join(', ')}）。この操作が受ける欄だけを渡してください`
    : '入力はオブジェクトで渡してください';

const projectIdField = z.uuid('案件の ID の形が正しくありません').describe('案件の ID');

const receivedQuotationIdField = z
  .uuid('受領見積書の ID の形が正しくありません')
  .describe('受領見積書の ID（list_received_quotations の結果の id）');

function cursorField(description: string) {
  return z
    .string('続きの手掛かりは文字で指定してください')
    .min(1, '続きの手掛かりが空です')
    .max(CURSOR_MAX_LENGTH, '続きの手掛かりが長すぎます')
    .optional()
    .describe(description);
}

export const listReceivedQuotationsInputSchema = z.strictObject(
  {
    projectId: projectIdField,
    cursor: cursorField('前の結果の nextCursor。同じ projectId で渡す'),
  },
  { error: inputObjectError }
);

export type ListReceivedQuotationsInput = z.infer<typeof listReceivedQuotationsInputSchema>;

export const getReceivedQuotationInputSchema = z.strictObject(
  {
    projectId: projectIdField,
    receivedQuotationId: receivedQuotationIdField,
    cursor: cursorField('前の結果の nextCursor。同じ projectId と receivedQuotationId で渡す'),
  },
  { error: inputObjectError }
);

export type GetReceivedQuotationInput = z.infer<typeof getReceivedQuotationInputSchema>;

// ---------------------------------------------------------------------------
// register_received_quotation（claude-connector タスク 6.1）
//
// - 画面の登録（`createReceivedQuotationSchema`・`lineItemSchema`）と同じ欄を JSON の値で受ける（10.1）。
//   上限の値と誤りの文は画面の検査の定数（`RECEIVED_QUOTATION_FIELD_LIMITS`・`LINE_ITEM_FIELD_LIMITS`・
//   各検証の文言）を使う。画面のスキーマが export していない上限（受領見積書名・整数円・距離・換算の数量と単価）は、
//   画面のスキーマの定義の中（`maxLength`・`maxValue`・`minValue`）を読んで取る（`boundOf`）。
//   単価台帳の取り込みの ledger-card-parser も受領見積書名の上限を `createReceivedQuotationSchema.shape.name.maxLength`
//   から取るが、あちらは値を画面のスキーマの safeParse に通して検査する。こちらは定義から上限だけを読み、
//   connector の検査は自分のスキーマで行う（画面と同じ結果になることは単体の試験で比べる）
// - ID（案件・見積依頼・取引先・アップロード先）は、画面の検査と同じ UUID の版 1〜5 の正規表現
//   （`SCREEN_UUID_REGEX`。画面のスキーマは export していないので同じ式を置き、単体の試験で画面と比べる）で受ける。
//   `z.uuid()` は版 6〜8・すべて 0・すべて f も受けて画面より緩いため、そろえた
//   （案件の配下の登録の経路の引数だけは estimate.schema の `z.string().uuid()` で緩いが、ID は Prisma の uuid()
//   〔版 4〕で作るので、版 1〜5 にそろえても実在の ID は拒まない。4.6 の一覧・詳細の ID の欄は変えていない）
// - `z.preprocess` と変換を使わない（操作の一覧の JSON Schema への変換を崩さないため）。
//   画面の検査の後の変換は、実行（タスク 6.2）が画面と同じ規則で行う。行うものは次のとおり
//   - 明細行
//     - condition・classificationKey・quantityRowKey の '' を null にする
//     - referenceReason が空白だけ（または ''）なら null にする
//     - conversion は、4 つ（数量・単位・単価・根拠）が揃ったときだけ {quantity, unit, unitPrice, basis} にし、
//       それ以外（null・省略・すべて無し）は null にする
//     - workType・specification・unit・remarks・customCategory の '' は、画面でも '' のまま残る（変えない）
//   - 台帳の欄
//     - quoteNumber・overallConditions・siteLocation・useType・workConditions の '' を null にする
//     - 省かれた netAmount を null にする
//   - 6.2 で変えなくてよいもの
//     - vendorName の trim（このスキーマの `.trim()` で済んでいる）
//     - category と isReference の既定（このスキーマの `.default()` が入れる）
//   - 勧め：6.2 では、検査を通った各行を画面の `lineItemSchema.parse` に通し、変換だけを借りるのが一番ずれにくい
//     （このスキーマが画面と同じ規則で検査済みなので、parse は失敗しない）
// - 画面と違う所（どれも単体の試験で固める）
//   - connector は JSON の値で受け、FormData の文字の前処理を持たない。そのため次を拒む（画面は受ける）
//     - tradingPartnerId・constructionKind の ''（画面は null にする）
//     - netAmount・constructionPrice・confirmedAmount・distanceKm の '' と、数を表す文字（画面は null や数に直す）
//   - 知らない欄を拒む（画面は捨てる）。全体・明細行・換算・読取の確認のどの段でも、欄の名前を示して拒む
//   - 確認の日時（readingConfirmation.confirmedAt）は時差つきの日時も受ける（画面に同じ欄は無い）
// - 数量表の行のキーは解かず、正規化もせず、受け取った文字のまま 1000 字まで受ける（10.9）。
//   zod 4.6 の上限は文字（符号位置）で数え、画面の検査・DB の列（VarChar(1000)）と同じ（2026-11-28 の利用者の判断）
// - 読取の確認の状態（readingStatus）は入力に持たない。確認済みは `readingConfirmation.confirmedAt` の有無で
//   決める（二重の指定を作らない）。未来の日時の拒否は実行（サービス）が受け付けた時刻で行う（10.6）
// - SDK は誤りを `<path>: <message>` で返すので、どの欄の誤りも日本語の文にする
// ---------------------------------------------------------------------------

/**
 * 画面の検査の定義から読んだ上限を確かめて返す。定義から上限が消えたら、起動時に気付けるように投げる
 *
 * zod 4.6 では、上限の無い文字の欄の `maxLength` は null、上限の無い数の欄の `maxValue` は Infinity
 * （`minValue` は -Infinity）、`.int()` だけの欄は ±MAX_SAFE_INTEGER になる。どれも上限が無いとみる
 */
export function boundOf(value: number | null, label: string): number {
  if (value === null || !Number.isFinite(value) || Math.abs(value) >= Number.MAX_SAFE_INTEGER) {
    throw new Error(`${label}の上限が画面の検査の定義にありません`);
  }
  return value;
}

/** 画面の検査の UUID の形（版 1〜5・RFC の変種。received-quotation.schema.ts の UUID_REGEX と同じ式） */
const SCREEN_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** 画面と同じ形の ID の欄 */
function screenUuid(message: string) {
  return z.string(message).regex(SCREEN_UUID_REGEX, message);
}

const ledgerShape = receivedQuotationLedgerFieldsShape;
const screenConversionShape = lineItemSchema.in.shape.conversion.unwrap().unwrap().shape;

/** 受領見積書名の上限（画面の登録の検査の定義から取る） */
const QUOTATION_NAME_MAX = boundOf(
  createReceivedQuotationSchema.shape.name.maxLength,
  '受領見積書名'
);
/** 整数円の上限（`Decimal(15,0)`。工事価格・確定金額） */
const MAX_YEN_AMOUNT = boundOf(
  ledgerShape.constructionPrice.out.unwrap().unwrap().maxValue,
  '工事価格'
);
/** 距離の上限（`Decimal(6,1)`） */
const MAX_DISTANCE_KM = boundOf(ledgerShape.distanceKm.out.unwrap().unwrap().maxValue, '距離');
/** 換算の数量の上限（`Decimal(15,4)`） */
const MAX_CONVERSION_QUANTITY = boundOf(
  screenConversionShape.quantity.unwrap().unwrap().maxValue,
  '換算の数量'
);
/** 換算の単価の上限と下限（`Decimal(15,2)`） */
const MAX_CONVERSION_UNIT_PRICE = boundOf(
  screenConversionShape.unitPrice.unwrap().unwrap().maxValue,
  '換算の単価'
);
const MIN_CONVERSION_UNIT_PRICE = boundOf(
  screenConversionShape.unitPrice.unwrap().unwrap().minValue,
  '換算の単価の下限'
);

/** 入れ子のオブジェクト（明細行・換算・読取の確認）の誤りの文。知らない欄は欄の名前を示す */
function nestedObjectError(label: string): z.core.$ZodErrorMap {
  return (issue) =>
    issue.code === 'unrecognized_keys'
      ? `知らない欄があります（${issue.keys.join(', ')}）。${label}が受ける欄だけを渡してください`
      : `${label}はオブジェクトで渡してください`;
}

/**
 * 登録の入力の全体の誤りの文。readingStatus を直に渡したときは、readingConfirmation を案内する
 */
const registerInputObjectError: z.core.$ZodErrorMap = (issue) => {
  if (issue.code !== 'unrecognized_keys') {
    return '入力はオブジェクトで渡してください';
  }
  const base = `知らない欄があります（${issue.keys.join(', ')}）。この操作が受ける欄だけを渡してください`;
  return issue.keys.includes('readingStatus')
    ? `${base}。読取の確認は readingStatus ではなく readingConfirmation（confirmedAt に確認の日時）で渡してください`
    : base;
};

/** 任意の文字の欄（null は無し）。上限は画面と同じ値と文 */
function optionalLimitedText(label: string, max: number, tooLong: string, description: string) {
  return z
    .string(`${label}は文字で指定してください`)
    .max(max, tooLong)
    .nullish()
    .describe(description);
}

/** 任意の文字の欄で、画面にも上限の無いもの（明細行の工種・規格・単位・備考・分類） */
function optionalFreeText(label: string, description: string) {
  return z.string(`${label}は文字で指定してください`).nullish().describe(description);
}

/** 任意の整数円（0 以上・15 桁まで。null は無し） */
function optionalYenAmount(message: string, description: string) {
  return z
    .number(message)
    .int(message)
    .min(0, message)
    .max(MAX_YEN_AMOUNT, message)
    .nullish()
    .describe(description);
}

const isFilledText = (val: string | null | undefined): val is string =>
  typeof val === 'string' && val.trim() !== '';

const registerConversionSchema = z
  .strictObject(
    {
      quantity: z
        .number(LINE_ITEM_VALIDATION_MESSAGES.CONVERSION_QUANTITY_INVALID)
        .max(
          MAX_CONVERSION_QUANTITY,
          LINE_ITEM_VALIDATION_MESSAGES.CONVERSION_QUANTITY_OUT_OF_RANGE
        )
        .nullish()
        .describe('換算の数量（0 より大きい数）'),
      unit: z
        .string('換算の単位は文字で指定してください')
        .max(
          LINE_ITEM_FIELD_LIMITS.conversionUnit,
          LINE_ITEM_VALIDATION_MESSAGES.CONVERSION_UNIT_TOO_LONG
        )
        .nullish()
        .describe(`換算の単位（${LINE_ITEM_FIELD_LIMITS.conversionUnit} 文字以内）`),
      unitPrice: z
        .number(LINE_ITEM_VALIDATION_MESSAGES.CONVERSION_UNIT_PRICE_INVALID)
        .min(
          MIN_CONVERSION_UNIT_PRICE,
          LINE_ITEM_VALIDATION_MESSAGES.CONVERSION_UNIT_PRICE_OUT_OF_RANGE
        )
        .max(
          MAX_CONVERSION_UNIT_PRICE,
          LINE_ITEM_VALIDATION_MESSAGES.CONVERSION_UNIT_PRICE_OUT_OF_RANGE
        )
        .nullish()
        .describe('換算の単価'),
      basis: z
        .string('換算の根拠は文字で指定してください')
        .max(
          LINE_ITEM_FIELD_LIMITS.conversionBasis,
          LINE_ITEM_VALIDATION_MESSAGES.CONVERSION_BASIS_TOO_LONG
        )
        .nullish()
        .describe(`換算の根拠（${LINE_ITEM_FIELD_LIMITS.conversionBasis} 文字以内）`),
    },
    { error: nestedObjectError('換算') }
  )
  .nullish()
  .describe('換算（数量・単位・単価・根拠）。4 つすべてを入れるか、すべて無しにする');

/** 換算の入力された欄の数（0〜4。画面の検査と同じ数え方） */
function countConversionParts(
  conversion: NonNullable<z.infer<typeof registerConversionSchema>>
): number {
  return [
    conversion.quantity != null,
    isFilledText(conversion.unit),
    conversion.unitPrice != null,
    isFilledText(conversion.basis),
  ].filter(Boolean).length;
}

const registerLineItemSchema = z
  .strictObject(
    {
      name: z
        .string('明細行の名称は文字で指定してください')
        .min(1, LINE_ITEM_VALIDATION_MESSAGES.NAME_REQUIRED)
        .describe('名称（必須）'),
      sortOrder: z
        .number(LINE_ITEM_VALIDATION_MESSAGES.SORT_ORDER_MIN)
        .int(LINE_ITEM_VALIDATION_MESSAGES.SORT_ORDER_MIN)
        .min(0, LINE_ITEM_VALIDATION_MESSAGES.SORT_ORDER_MIN)
        .describe('表示順序（0 以上の整数。必須）'),
      customCategory: optionalFreeText('分類', '分類（自由記述）'),
      workType: optionalFreeText('工種', '工種'),
      specification: optionalFreeText('規格', '規格'),
      unit: optionalFreeText('単位', '単位'),
      quantity: z.number(LINE_ITEM_VALIDATION_MESSAGES.QUANTITY_INVALID).nullish().describe('数量'),
      unitPrice: z
        .number(LINE_ITEM_VALIDATION_MESSAGES.UNIT_PRICE_INVALID)
        .nullish()
        .describe('単価'),
      amount: z
        .number(LINE_ITEM_VALIDATION_MESSAGES.AMOUNT_INVALID)
        .nullish()
        .describe('金額。数量×単価と合わなくても送った値のまま保存する。省くと数量×単価で求める'),
      remarks: optionalFreeText('備考', '備考'),
      category: z
        .enum(LINE_ITEM_CATEGORIES, LINE_ITEM_VALIDATION_MESSAGES.CATEGORY_INVALID)
        .default('DIRECT')
        .describe(
          '区分（DIRECT：直接工事、OVERHEAD：諸経費、TRAVEL：交通費、WASTE：産廃、DISCOUNT：値引き〔金額は 0 以下〕、LEGAL_WELFARE：法定福利費、EXCLUDED：別途、ROUNDING：端数調整〔正・負・0 のどれでも〕）。省くと DIRECT'
        ),
      condition: optionalLimitedText(
        '条件',
        LINE_ITEM_FIELD_LIMITS.condition,
        LINE_ITEM_VALIDATION_MESSAGES.CONDITION_TOO_LONG,
        `条件（${LINE_ITEM_FIELD_LIMITS.condition} 文字以内）`
      ),
      conversion: registerConversionSchema,
      classificationKey: optionalLimitedText(
        '分類キー',
        LINE_ITEM_FIELD_LIMITS.classificationKey,
        LINE_ITEM_VALIDATION_MESSAGES.CLASSIFICATION_KEY_TOO_LONG,
        `分類キー（${LINE_ITEM_FIELD_LIMITS.classificationKey} 文字以内）`
      ),
      quantityRowKey: optionalLimitedText(
        '数量表の行のキー',
        LINE_ITEM_FIELD_LIMITS.quantityRowKey,
        LINE_ITEM_VALIDATION_MESSAGES.QUANTITY_ROW_KEY_TOO_LONG,
        `数量表の行のキー（${LINE_ITEM_FIELD_LIMITS.quantityRowKey} 文字以内。解かず、正規化もせず、受け取った文字のまま保存する）`
      ),
      isReference: z
        .boolean(LINE_ITEM_VALIDATION_MESSAGES.IS_REFERENCE_INVALID)
        .default(false)
        .describe('参考の印（true：有）。省くと無'),
      referenceReason: optionalLimitedText(
        '参考の理由',
        LINE_ITEM_FIELD_LIMITS.referenceReason,
        LINE_ITEM_VALIDATION_MESSAGES.REFERENCE_REASON_TOO_LONG,
        `参考の理由（${LINE_ITEM_FIELD_LIMITS.referenceReason} 文字以内。参考の印が有の行だけ）`
      ),
    },
    { error: nestedObjectError('明細行') }
  )
  .superRefine((item, ctx) => {
    // 45.4: 値引きの行の金額は 0 以下。金額が無く数量と単価があれば、サーバーが求める数量×単価で判定する（画面と同じ）
    if (item.category === 'DISCOUNT') {
      const effectiveAmount =
        item.amount ??
        (item.quantity != null && item.unitPrice != null ? item.quantity * item.unitPrice : null);
      if (effectiveAmount !== null && effectiveAmount > 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['amount'],
          message: LINE_ITEM_VALIDATION_MESSAGES.DISCOUNT_AMOUNT_POSITIVE,
        });
      }
    }
    // 45.9: 換算は 4 つすべてあるかすべて無い。数量は 0 より大きい（画面と同じ）
    if (item.conversion) {
      const parts = countConversionParts(item.conversion);
      if (parts > 0 && (parts < 4 || (item.conversion.quantity ?? 0) <= 0)) {
        ctx.addIssue({
          code: 'custom',
          path: ['conversion'],
          message: LINE_ITEM_VALIDATION_MESSAGES.CONVERSION_INCOMPLETE,
        });
      }
    }
    // 46.5: 参考の理由は参考の印が有の行だけ（画面と同じ）
    if (!item.isReference && isFilledText(item.referenceReason)) {
      ctx.addIssue({
        code: 'custom',
        path: ['referenceReason'],
        message: LINE_ITEM_VALIDATION_MESSAGES.REFERENCE_REASON_WITHOUT_REFERENCE,
      });
    }
  });

export const registerReceivedQuotationInputSchema = z
  .strictObject(
    {
      projectId: screenUuid('案件の ID の形が正しくありません').describe('案件の ID'),
      estimateRequestId: screenUuid('見積依頼の ID の形が正しくありません')
        .optional()
        .describe(
          '見積依頼の ID。見積依頼に紐づけて登録するときだけ渡す（見積依頼の案件が projectId と一致すること。業者名は見積依頼から写す）'
        ),
      name: z
        .string(RECEIVED_QUOTATION_VALIDATION_MESSAGES.NAME_REQUIRED)
        .min(1, RECEIVED_QUOTATION_VALIDATION_MESSAGES.NAME_REQUIRED)
        .max(QUOTATION_NAME_MAX, RECEIVED_QUOTATION_VALIDATION_MESSAGES.NAME_TOO_LONG)
        .refine((val) => val.trim().length > 0, {
          message: RECEIVED_QUOTATION_VALIDATION_MESSAGES.NAME_REQUIRED,
        })
        .describe(`受領見積書名（必須。${QUOTATION_NAME_MAX} 文字以内）`),
      submittedAt: z.iso
        .datetime({ message: RECEIVED_QUOTATION_VALIDATION_MESSAGES.SUBMITTED_AT_INVALID })
        .describe('見積日（提出日。必須。ISO 8601 の UTC の日時。例 2026-11-01T00:00:00.000Z）'),
      netAmount: z
        .number('見積の NET 金額は数で指定してください')
        .nullish()
        .describe('見積の NET 金額'),
      vendorName: z
        .string('業者名は文字で指定してください')
        .trim()
        .min(1, RECEIVED_QUOTATION_VALIDATION_MESSAGES.VENDOR_NAME_REQUIRED)
        .max(
          RECEIVED_QUOTATION_FIELD_LIMITS.vendorName,
          RECEIVED_QUOTATION_VALIDATION_MESSAGES.VENDOR_NAME_TOO_LONG
        )
        .optional()
        .describe(
          `業者名（${RECEIVED_QUOTATION_FIELD_LIMITS.vendorName} 文字以内）。見積依頼の無い登録では必須、見積依頼のある登録では使わない`
        ),
      tradingPartnerId: screenUuid(
        RECEIVED_QUOTATION_VALIDATION_MESSAGES.TRADING_PARTNER_ID_INVALID
      )
        .nullish()
        .describe('協力業者の取引先の ID（任意。見積依頼の無い登録だけで使う）'),
      quoteNumber: optionalLimitedText(
        '見積番号',
        RECEIVED_QUOTATION_FIELD_LIMITS.quoteNumber,
        RECEIVED_QUOTATION_VALIDATION_MESSAGES.QUOTE_NUMBER_TOO_LONG,
        `見積番号（${RECEIVED_QUOTATION_FIELD_LIMITS.quoteNumber} 文字以内）`
      ),
      overallConditions: optionalLimitedText(
        '見積全体の条件',
        RECEIVED_QUOTATION_FIELD_LIMITS.overallConditions,
        RECEIVED_QUOTATION_VALIDATION_MESSAGES.OVERALL_CONDITIONS_TOO_LONG,
        `見積全体の条件（${RECEIVED_QUOTATION_FIELD_LIMITS.overallConditions} 文字以内）`
      ),
      siteLocation: optionalLimitedText(
        '場所',
        RECEIVED_QUOTATION_FIELD_LIMITS.siteLocation,
        RECEIVED_QUOTATION_VALIDATION_MESSAGES.SITE_LOCATION_TOO_LONG,
        `場所（${RECEIVED_QUOTATION_FIELD_LIMITS.siteLocation} 文字以内）`
      ),
      constructionKind: z
        .enum(
          RECEIVED_QUOTATION_CONSTRUCTION_KINDS,
          RECEIVED_QUOTATION_VALIDATION_MESSAGES.CONSTRUCTION_KIND_INVALID
        )
        .nullish()
        .describe('改修か新営か（RENOVATION：改修、NEW_CONSTRUCTION：新営）'),
      useType: optionalLimitedText(
        '用途',
        RECEIVED_QUOTATION_FIELD_LIMITS.useType,
        RECEIVED_QUOTATION_VALIDATION_MESSAGES.USE_TYPE_TOO_LONG,
        `用途（${RECEIVED_QUOTATION_FIELD_LIMITS.useType} 文字以内）`
      ),
      constructionPrice: optionalYenAmount(
        RECEIVED_QUOTATION_VALIDATION_MESSAGES.CONSTRUCTION_PRICE_INVALID,
        '工事価格（0 以上の整数の円）'
      ),
      workConditions: optionalLimitedText(
        '作業条件',
        RECEIVED_QUOTATION_FIELD_LIMITS.workConditions,
        RECEIVED_QUOTATION_VALIDATION_MESSAGES.WORK_CONDITIONS_TOO_LONG,
        `作業条件（${RECEIVED_QUOTATION_FIELD_LIMITS.workConditions} 文字以内）`
      ),
      distanceKm: z
        .number(RECEIVED_QUOTATION_VALIDATION_MESSAGES.DISTANCE_KM_INVALID)
        .min(0, RECEIVED_QUOTATION_VALIDATION_MESSAGES.DISTANCE_KM_INVALID)
        .max(MAX_DISTANCE_KM, RECEIVED_QUOTATION_VALIDATION_MESSAGES.DISTANCE_KM_INVALID)
        .refine((val) => Math.abs(val * 10 - Math.round(val * 10)) < 1e-9, {
          message: RECEIVED_QUOTATION_VALIDATION_MESSAGES.DISTANCE_KM_INVALID,
        })
        .nullish()
        .describe('距離（km。0 以上、小数第 1 位まで）'),
      adoption: z
        .enum(RECEIVED_QUOTATION_ADOPTIONS, RECEIVED_QUOTATION_VALIDATION_MESSAGES.ADOPTION_INVALID)
        .optional()
        .describe('採否（ADOPTED：採用、REJECTED：不採用、UNKNOWN：不明）。省くと UNKNOWN'),
      confirmedAmount: optionalYenAmount(
        RECEIVED_QUOTATION_VALIDATION_MESSAGES.CONFIRMED_AMOUNT_INVALID,
        '確定金額（0 以上の整数の円）'
      ),
      quoteDiscriminator: z
        .string('見積の区別は文字で指定してください')
        .max(
          RECEIVED_QUOTATION_FIELD_LIMITS.quoteDiscriminator,
          RECEIVED_QUOTATION_VALIDATION_MESSAGES.QUOTE_DISCRIMINATOR_TOO_LONG
        )
        .refine((val) => val === val.trim(), {
          message: RECEIVED_QUOTATION_VALIDATION_MESSAGES.QUOTE_DISCRIMINATOR_WHITESPACE,
        })
        .optional()
        .describe(
          `見積の区別（${RECEIVED_QUOTATION_FIELD_LIMITS.quoteDiscriminator} 文字以内。前後に空白を入れない）。同じ原本を別の見積として登録するときに分ける`
        ),
      lineItems: z
        .array(registerLineItemSchema, '明細行は配列で渡してください')
        .optional()
        .describe('明細行。原本（uploadSlotId）が無いときは 1 行以上が要る'),
      uploadSlotId: screenUuid('アップロード先の ID の形が正しくありません')
        .optional()
        .describe('原本を上げたアップロード先の ID（create_upload_slot の結果の slotId）'),
      readingConfirmation: z
        .strictObject(
          {
            confirmedAt: z.iso
              .datetime({
                offset: true,
                message:
                  '確認の日時は ISO 8601 の日時（例 2026-11-28T09:00:00+09:00）で指定してください',
              })
              .describe(
                '利用者が読み取りの結果を確かめた日時（ISO 8601。受け付けた時刻より後は拒む）'
              ),
          },
          { error: nestedObjectError('読取の確認') }
        )
        .optional()
        .describe(
          '読取の確認。利用者が読み取りの結果を確かめたときだけ渡し、確認済み（経路 ArchiBench）として登録する。省くと未確認'
        ),
    },
    { error: registerInputObjectError }
  )
  .superRefine((input, ctx) => {
    // 11.22・11.24: 原本も明細行も無い登録は拒む（画面の登録と同じ文。サービスも同じ規則で拒む）
    if (input.uploadSlotId === undefined && (input.lineItems?.length ?? 0) === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['lineItems'],
        message: `${LINE_ITEM_VALIDATION_MESSAGES.FILE_OR_LINE_ITEMS_REQUIRED}（uploadSlotId か 1 行以上の lineItems を渡してください）`,
      });
    }
  });

export type RegisterReceivedQuotationInput = z.infer<typeof registerReceivedQuotationInputSchema>;
