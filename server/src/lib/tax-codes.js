/** 税務申告と税区分で使うコード値。C# 版の TaxCodes に対応する。 */

/*--- 消費税の課税方式 ---*/
export const MethodGeneral = 'GENERAL';
export const MethodSimple = 'SIMPLE';

/*--- 申告書の種類 ---*/
export const ReturnConsumption = 'CONSUMPTION';
export const ReturnCorporate = 'CORPORATE';

/*--- 申告書の状態 ---*/
export const ReturnDraft = 'DRAFT';
export const ReturnFixed = 'FIXED';

/*--- 別表四の区分 ---*/
export const AdjustAdd = 'ADD';
export const AdjustSubtract = 'SUBTRACT';
export const DispositionReserve = 'RESERVE';
export const DispositionOutflow = 'OUTFLOW';

/*--- 仕訳の消費税の端数処理 ---*/
/** 明細ごとに端数処理する (既定)。 */
export const CalcLine = 'LINE';
/** 伝票 (仕訳) 単位で、税区分ごとに端数処理する。 */
export const CalcVoucher = 'VOUCHER';

/*--- 税区分の種別 (m_tax_class.TaxType) ---*/
export const TypeOutOfScope = 0;   // 対象外
export const TypePurchase = 1;     // 課税仕入
export const TypeSales = 2;        // 課税売上
export const TypeExempt = 3;       // 非課税
export const TypeExport = 4;       // 免税 (輸出)

export function MethodName(s) {
  return { [MethodGeneral]: '原則課税', [MethodSimple]: '簡易課税' }[s] ?? s;
}

export function ReturnTypeName(s) {
  return { [ReturnConsumption]: '消費税申告書', [ReturnCorporate]: '法人税申告書' }[s] ?? s;
}

export function ReturnStatusName(s) {
  return { [ReturnDraft]: '試算', [ReturnFixed]: '確定' }[s] ?? s;
}

export function CalcModeName(s) {
  return { [CalcLine]: '明細単位', [CalcVoucher]: '伝票単位' }[s] ?? s;
}

export function TaxTypeName(t) {
  return {
    [TypeOutOfScope]: '対象外', [TypePurchase]: '課税仕入', [TypeSales]: '課税売上',
    [TypeExempt]: '非課税', [TypeExport]: '免税',
  }[Number(t)] ?? '';
}

export function DispositionName(s) {
  return { [DispositionReserve]: '留保', [DispositionOutflow]: '社外流出' }[s] ?? s;
}

export function AdjustKindName(s) {
  return { [AdjustAdd]: '加算', [AdjustSubtract]: '減算' }[s] ?? s;
}

/** 簡易課税のみなし仕入率。 */
export function DeemedPurchaseRate(category) {
  return {
    1: 0.90,   // 卸売業
    2: 0.80,   // 小売業
    3: 0.70,   // 製造業・建設業
    4: 0.60,   // その他 (飲食店業 等)
    5: 0.50,   // サービス業
    6: 0.40,   // 不動産業
  }[Number(category)] ?? 0.50;
}

export function SimpleCategoryName(category) {
  return {
    1: '第1種 卸売業 (90%)',
    2: '第2種 小売業 (80%)',
    3: '第3種 製造業・建設業 (70%)',
    4: '第4種 その他 (60%)',
    5: '第5種 サービス業 (50%)',
    6: '第6種 不動産業 (40%)',
  }[Number(category)] ?? `第${category}種`;
}
