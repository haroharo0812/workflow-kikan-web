/**
 * EDI 連携で使うコード値。C# 版の EdiCodes に対応する。
 *
 * 実装済みのものと、設定だけできる拡張枠を分けて持つ。
 */

/*--- 方向 ---*/
export const Inbound = 'INBOUND';
export const Outbound = 'OUTBOUND';

/*--- データ種別 ---*/
export const DataPurchaseOrder = 'PURCHASE_ORDER';
export const DataOrderReceipt = 'ORDER_RECEIPT';

/*--- ファイル形式 ---*/
export const FormatCsv = 'CSV';
export const FormatTsv = 'TSV';
export const FormatFixed = 'FIXED';

/*--- 文字コード ---*/
export const EncodingUtf8 = 'UTF-8';
export const EncodingShiftJis = 'SHIFT_JIS';

/*--- 取得方法 ---*/
export const SourceLocalFolder = 'LOCAL_FOLDER';
export const SourceFtp = 'FTP';
export const SourceSftp = 'SFTP';
export const SourceHttps = 'HTTPS';

/*--- 取得後の処理 ---*/
export const AfterMove = 'MOVE';
export const AfterDelete = 'DELETE';
export const AfterNone = 'NONE';

/*--- スケジュール ---*/
export const ScheduleManual = 'MANUAL';
export const ScheduleInterval = 'INTERVAL';
export const ScheduleDaily = 'DAILY';

/*--- 項目の型 ---*/
export const TypeString = 'STRING';
export const TypeNumber = 'NUMBER';
export const TypeAmount = 'AMOUNT';
export const TypeDate = 'DATE';

/*--- 実行状態 ---*/
export const StatusRunning = 'RUNNING';
export const StatusSuccess = 'SUCCESS';
export const StatusPartial = 'PARTIAL';
export const StatusFailed = 'FAILED';

/*--- 実行の契機 ---*/
export const TriggerSchedule = 'SCHEDULE';
export const TriggerManual = 'MANUAL';

/*--- 通知の状態 ---*/
export const NotifySent = 'SENT';
export const NotifyFailed = 'FAILED';
export const NotifySkipped = 'SKIPPED';

/*--- 取り込み先の論理項目 (レイアウトの TargetField) ---*/
export const Target = {
  /* 共通 */
  ExternalNo: 'EXTERNAL_NO',
  PartnerCode: 'PARTNER_CODE',
  DeptCode: 'DEPT_CODE',
  Remarks: 'REMARKS',

  /* 発注データ */
  OrderDate: 'ORDER_DATE',
  DeliveryDate: 'DELIVERY_DATE',
  DeliveryPlace: 'DELIVERY_PLACE',
  Title: 'TITLE',
  ItemName: 'ITEM_NAME',
  Spec: 'SPEC',
  Quantity: 'QUANTITY',
  UnitName: 'UNIT_NAME',
  UnitPrice: 'UNIT_PRICE',
  AccountCode: 'ACCOUNT_CODE',
  TaxCode: 'TAX_CODE',

  /* 検収データ */
  OrderNo: 'ORDER_NO',
  ReceivedDate: 'RECEIVED_DATE',
  ReceiptNote: 'RECEIPT_NOTE',
};

/** データ種別ごとに使える論理項目 (必須のものを先頭に置く)。 */
export function targetsFor(dataType) {
  if (dataType === DataPurchaseOrder) {
    return [
      { field: Target.ExternalNo, name: '先方伝票番号 (行のまとめキー)', required: true },
      { field: Target.PartnerCode, name: '取引先コード', required: true },
      { field: Target.OrderDate, name: '発注日', required: true },
      { field: Target.ItemName, name: '品名', required: true },
      { field: Target.Quantity, name: '数量', required: true },
      { field: Target.UnitPrice, name: '単価 (税込)', required: true },
      { field: Target.Title, name: '件名', required: false },
      { field: Target.DeptCode, name: '負担部門コード', required: false },
      { field: Target.DeliveryDate, name: '納期', required: false },
      { field: Target.DeliveryPlace, name: '納入場所', required: false },
      { field: Target.Spec, name: '仕様・型番', required: false },
      { field: Target.UnitName, name: '単位', required: false },
      { field: Target.AccountCode, name: '計上科目コード', required: false },
      { field: Target.TaxCode, name: '税区分コード', required: false },
      { field: Target.Remarks, name: '備考', required: false },
    ];
  }
  if (dataType === DataOrderReceipt) {
    return [
      { field: Target.OrderNo, name: '発注番号 (当社)', required: true },
      { field: Target.ReceivedDate, name: '検収日', required: true },
      { field: Target.ReceiptNote, name: '検収メモ', required: false },
    ];
  }
  return [];
}

/*--- 表示名 ---*/

export function DataTypeName(s) {
  return { [DataPurchaseOrder]: '発注データの取込', [DataOrderReceipt]: '検収データの取込' }[s] ?? s;
}

export function SourceTypeName(s) {
  return {
    [SourceLocalFolder]: 'フォルダ (ローカル / 共有)',
    [SourceFtp]: 'FTP (未実装)',
    [SourceSftp]: 'SFTP (未実装)',
    [SourceHttps]: 'HTTPS (未実装)',
  }[s] ?? s;
}

export function ScheduleTypeName(s) {
  return {
    [ScheduleManual]: '手動のみ', [ScheduleInterval]: '一定間隔', [ScheduleDaily]: '毎日',
  }[s] ?? s;
}

export function StatusName(s) {
  return {
    [StatusRunning]: '実行中', [StatusSuccess]: '成功',
    [StatusPartial]: '一部エラー', [StatusFailed]: '失敗',
  }[s] ?? s;
}

export function TriggerName(s) {
  return { [TriggerSchedule]: 'スケジュール', [TriggerManual]: '手動' }[s] ?? s;
}

export function AfterActionName(s) {
  return { [AfterMove]: '処理済みフォルダへ移動', [AfterDelete]: '削除', [AfterNone]: 'そのまま残す' }[s] ?? s;
}

export function FieldTypeName(s) {
  return { [TypeString]: '文字', [TypeNumber]: '数値', [TypeAmount]: '金額', [TypeDate]: '日付' }[s] ?? s;
}

export function NotifyStatusName(s) {
  return { [NotifySent]: '送信済', [NotifyFailed]: '送信失敗', [NotifySkipped]: '送信せず' }[s] ?? s;
}

/*--- 実装済みかどうか ---*/

export function isSourceImplemented(s) {
  return s === SourceLocalFolder;
}

export function isDataTypeImplemented(s) {
  return s === DataPurchaseOrder || s === DataOrderReceipt;
}

/** この設定で実際に実行できるか。できない場合は理由を返す。 */
export function unsupportedReason(def) {
  if (def.direction !== Inbound) return '送信 (OUTBOUND) は拡張枠のため、まだ実行できません。';
  if (!isSourceImplemented(def.sourceType)) {
    return `取得方法 '${SourceTypeName(def.sourceType)}' は拡張枠のため、まだ実行できません。`;
  }
  if (!isDataTypeImplemented(def.dataType)) {
    return `データ種別 '${def.dataType}' に対応する取込処理がありません。`;
  }
  return null;
}
