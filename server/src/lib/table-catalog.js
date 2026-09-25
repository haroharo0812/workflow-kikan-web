/**
 * テーブルと機能の対応。
 *
 * 画面には<b>機能名</b>で出す。テーブル名を並べても、
 * どの業務が重いのかが読み取れないため。
 *
 * C# 版の Models/DbStat.cs (TableCatalog) から機械的に起こしている。
 * 手で書き換えない。食い違うと、片方の画面だけ機能名が出なくなる。
 * テスト tests/db-stat.test.js が、両方のファイルを読んで突き合わせている。
 *   生成元 : src/ExpenseAccounting.Core/Models/DbStat.cs
 */

export const CommonMaster = 'common.master';
export const CommonSystem = 'common.system';
export const CommonEvidence = 'common.evidence';

/** 機能に結びつけられないテーブルのための区分。m_feature には入れていない。 */
export const COMMON_GROUPS = [
  { key: 'common.master', name: '共通マスタ', category: '管理' },
  { key: 'common.system', name: 'システム共通', category: 'システム' },
  { key: 'common.evidence', name: '証憑', category: '申請' },
];

/** テーブルの全量。データベースの全テーブルと一致していること。 */
export const TABLES = [
  /*--- 共通マスタ ---*/
  { table: 'm_system_config', featureKey: 'common.master', role: 'システム設定' },
  { table: 'm_department', featureKey: 'common.master', role: '部門' },
  { table: 'm_user', featureKey: 'common.master', role: '利用者' },
  { table: 'm_fiscal_year', featureKey: 'common.master', role: '会計年度' },
  { table: 'm_fiscal_period', featureKey: 'common.master', role: '会計期間 (月次)' },
  { table: 'm_account', featureKey: 'common.master', role: '勘定科目' },
  { table: 'm_partner', featureKey: 'common.master', role: '取引先' },
  { table: 'm_tax_class', featureKey: 'common.master', role: '税区分' },
  { table: 'm_invoice_transition', featureKey: 'common.master', role: 'インボイス経過措置の控除割合' },
  { table: 'm_expense_category', featureKey: 'common.master', role: '経費費目' },
  { table: 'm_approval_rule', featureKey: 'common.master', role: '承認ルート' },
  { table: 'm_feature', featureKey: 'common.master', role: '機能 (メニューの単位)' },
  { table: 'm_user_feature', featureKey: 'common.master', role: '利用者ごとの機能表示' },
  { table: 'm_request_type', featureKey: 'common.master', role: '申請種別' },
  { table: 'm_request_field', featureKey: 'common.master', role: '申請種別ごとの入力項目' },
  /*--- システム共通 ---*/
  { table: 't_number_sequence', featureKey: 'common.system', role: '伝票番号の採番' },
  { table: 't_db_snapshot', featureKey: 'sys.dbusage', role: '使用状況の記録' },
  { table: 't_db_snapshot_table', featureKey: 'sys.dbusage', role: '記録したテーブルごとの値' },
  /*--- 証憑 ---*/
  { table: 't_evidence', featureKey: 'common.evidence', role: '証憑の登録とハッシュ' },
  /*--- 経費精算 ---*/
  { table: 't_expense_request', featureKey: 'expense.list', role: '経費申請' },
  { table: 't_expense_line', featureKey: 'expense.list', role: '経費申請の明細' },
  /*--- 申請 (稟議など) ---*/
  { table: 't_general_request', featureKey: 'general.list', role: '汎用申請' },
  { table: 't_general_request_value', featureKey: 'general.list', role: '汎用申請の入力値' },
  /*--- 承認 ---*/
  { table: 't_approval_task', featureKey: 'approval', role: '承認待ち (経費)' },
  { table: 't_approval_history', featureKey: 'approval', role: '承認の履歴 (経費)' },
  { table: 't_general_approval_task', featureKey: 'approval', role: '承認待ち (汎用申請)' },
  { table: 't_general_approval_history', featureKey: 'approval', role: '承認の履歴 (汎用申請)' },
  /*--- 作業依頼 ---*/
  { table: 't_task', featureKey: 'task', role: '作業依頼' },
  { table: 't_task_comment', featureKey: 'task', role: '対応履歴' },
  { table: 't_task_watcher', featureKey: 'task', role: 'ウォッチャー' },
  /*--- 掲示板 ---*/
  { table: 't_bulletin', featureKey: 'board', role: '掲示' },
  { table: 't_bulletin_target', featureKey: 'board', role: '掲示の宛先' },
  { table: 't_bulletin_read', featureKey: 'board', role: '既読' },
  /*--- 購買 ---*/
  { table: 't_quotation', featureKey: 'proc.quotation', role: '相見積' },
  { table: 't_quotation_line', featureKey: 'proc.quotation', role: '相見積の明細' },
  { table: 't_purchase_order', featureKey: 'proc.order', role: '発注' },
  { table: 't_purchase_order_line', featureKey: 'proc.order', role: '発注の明細' },
  { table: 't_fax_log', featureKey: 'proc.order', role: 'FAX 送信の記録' },
  { table: 'm_edi_interface', featureKey: 'proc.edi', role: 'EDI のインターフェース定義' },
  { table: 'm_edi_field', featureKey: 'proc.edi', role: 'EDI のファイルレイアウト' },
  { table: 't_edi_job_log', featureKey: 'proc.edi', role: 'EDI ジョブの実行記録' },
  { table: 't_edi_file_log', featureKey: 'proc.edi', role: 'EDI ファイルの取込記録' },
  { table: 't_edi_error', featureKey: 'proc.edi', role: 'EDI 明細のエラー' },
  { table: 't_edi_notification', featureKey: 'proc.edi', role: 'EDI 失敗の通知' },
  /*--- 販売 ---*/
  { table: 'm_product', featureKey: 'sales.product', role: '商品' },
  { table: 'm_product_supplier', featureKey: 'sales.product', role: '商品の仕入先' },
  { table: 'm_product_component', featureKey: 'sales.product', role: 'セット品・加工品の構成' },
  { table: 't_sales_quotation', featureKey: 'sales.quotation', role: '販売見積' },
  { table: 't_sales_quotation_line', featureKey: 'sales.quotation', role: '販売見積の明細' },
  { table: 't_invoice', featureKey: 'ar.invoice', role: '請求書' },
  { table: 't_invoice_line', featureKey: 'ar.invoice', role: '請求の明細' },
  { table: 't_receipt', featureKey: 'ar.receipt', role: '入金' },
  { table: 't_receipt_detail', featureKey: 'ar.receipt', role: '入金の消込明細' },
  { table: 'm_partner_account', featureKey: 'ar.ebimport', role: '取引先の振込依頼人名・口座' },
  { table: 't_eb_import', featureKey: 'ar.ebimport', role: 'EB 取込 1 回ぶん' },
  { table: 't_eb_line', featureKey: 'ar.ebimport', role: 'EB 明細と突合の結果' },
  { table: 'm_eb_format', featureKey: 'ar.ebformat', role: 'EB の取込形式' },
  { table: 'm_eb_field', featureKey: 'ar.ebformat', role: 'EB 項目の割り付け' },
  /*--- 会計 ---*/
  { table: 't_journal', featureKey: 'acc.journal', role: '仕訳' },
  { table: 't_journal_line', featureKey: 'acc.journal', role: '仕訳の明細' },
  { table: 't_payable', featureKey: 'acc.payable', role: '債務 (未払金)' },
  { table: 't_payment', featureKey: 'acc.payable', role: '支払' },
  { table: 't_payment_detail', featureKey: 'acc.payable', role: '支払の消込明細' },
  { table: 't_note', featureKey: 'fin.note', role: '手形・でんさい・ファクタリングの証書' },
  { table: 't_note_event', featureKey: 'fin.note', role: '証書に起きたこと' },
  { table: 't_note_application', featureKey: 'fin.note', role: '証書と請求書 / 債務の消し込み' },
  { table: 't_opening_balance', featureKey: 'closing', role: '期首残高' },
  { table: 't_audit_log', featureKey: 'audit', role: '操作の記録' },
  /*--- 税務 ---*/
  { table: 'm_tax_adjust_item', featureKey: 'tax.return', role: '別表四の加算・減算項目' },
  { table: 't_tax_adjustment', featureKey: 'tax.return', role: '別表四の加算・減算額' },
  { table: 't_tax_return', featureKey: 'tax.return', role: '申告書' },
  { table: 't_tax_return_line', featureKey: 'tax.return', role: '申告書の明細' },
  /*--- 工事 ---*/
  { table: 'm_project', featureKey: 'const.project', role: '工事' },
  { table: 'm_project_jv', featureKey: 'const.project', role: 'JV の構成員' },
  { table: 't_project_budget', featureKey: 'const.project', role: '実行予算 (版)' },
  { table: 't_project_budget_line', featureKey: 'const.project', role: '実行予算の明細' },
  { table: 't_project_labor', featureKey: 'const.labor', role: '工数' },
  { table: 't_project_progress', featureKey: 'const.progress', role: '出来高査定' },
  { table: 't_project_revenue', featureKey: 'const.progress', role: '工事進行基準の収益計上' },
  { table: 'm_allocation_rule', featureKey: 'const.cost', role: '配賦基準' },
  { table: 't_allocation', featureKey: 'const.cost', role: '配賦の実行' },
  { table: 't_allocation_line', featureKey: 'const.cost', role: '配賦の明細' },
  { table: 'm_cost_item', featureKey: 'const.estimate', role: '積算科目' },
  { table: 'm_unit_price', featureKey: 'const.estimate', role: '単価' },
  { table: 'm_composite_price', featureKey: 'const.estimate', role: '複合単価 (歩掛)' },
  { table: 'm_composite_line', featureKey: 'const.estimate', role: '複合単価の構成' },
  { table: 't_estimate', featureKey: 'const.estimate', role: '積算書' },
  { table: 't_estimate_line', featureKey: 'const.estimate', role: '積算の明細' },
  { table: 'm_construction_type', featureKey: 'const.keishin', role: '建設業の許可業種' },
  { table: 'm_engineer', featureKey: 'const.keishin', role: '技術職員名簿' },
  { table: 'm_keishin_score_rule', featureKey: 'const.keishin', role: '評点の換算表' },
  { table: 't_keishin', featureKey: 'const.keishin', role: '経審の申請' },
  { table: 't_keishin_work', featureKey: 'const.keishin', role: '業種別・年度別の完成工事高' },
  { table: 't_keishin_engineer', featureKey: 'const.keishin', role: '技術職員の区分別人数' },
  { table: 't_order_acceptance', featureKey: 'const.acceptance', role: '発注書・請書の受領状況' },
  /*--- 製造 ---*/
  { table: 'm_process', featureKey: 'mfg.process', role: '工程' },
  { table: 'm_product_process', featureKey: 'mfg.process', role: '製品ごとの標準工順' },
  { table: 't_lot', featureKey: 'mfg.lot', role: '製造ロット' },
  { table: 't_lot_process', featureKey: 'mfg.lot', role: 'ロットの工程実績' },
  { table: 't_lot_material', featureKey: 'mfg.lot', role: 'ロットへの材料投入' },
  { table: 't_inventory', featureKey: 'mfg.inventory', role: '在庫' },
  { table: 't_inventory_move', featureKey: 'mfg.inventory', role: '入出庫' },
  { table: 't_production_plan', featureKey: 'mfg.plan', role: '生産計画' },
  { table: 't_production_plan_line', featureKey: 'mfg.plan', role: '生産計画の明細' },
  { table: 't_mrp_run', featureKey: 'mfg.mrp', role: '所要量計算の実行' },
  { table: 't_mrp_result', featureKey: 'mfg.mrp', role: '所要量計算の結果' },
  { table: 'm_workcenter', featureKey: 'mfg.load', role: '作業区 (設備・ライン)' },
  { table: 't_workcenter_load', featureKey: 'mfg.load', role: '作業区の負荷 (山積み)' },
  { table: 't_subcontract_order', featureKey: 'mfg.subcontract', role: '外注加工の委託' },
  { table: 't_subcontract_line', featureKey: 'mfg.subcontract', role: '外注加工の支給明細' },
  /*--- 人事 ---*/
  { table: 'm_position', featureKey: 'hr.employee', role: '役職' },
  { table: 'm_employee', featureKey: 'hr.employee', role: '社員' },
  { table: 't_employee_history', featureKey: 'hr.employee', role: '人事異動の履歴' },
  { table: 'm_pay_item', featureKey: 'hr.payroll', role: '支給控除項目' },
  { table: 'm_employee_pay', featureKey: 'hr.payroll', role: '社員ごとの固定支給控除' },
  { table: 'm_insurance_grade', featureKey: 'hr.payroll', role: '標準報酬月額の等級' },
  { table: 't_payroll', featureKey: 'hr.payroll', role: '給与計算 (年月)' },
  { table: 't_payroll_detail', featureKey: 'hr.payroll', role: '社員ごとの計算結果' },
  { table: 't_payroll_line', featureKey: 'hr.payroll', role: '支給控除の明細' },
  { table: 't_withholding_slip', featureKey: 'hr.withholding', role: '源泉徴収票' },
  { table: 't_assignment', featureKey: 'hr.assignment', role: '人員手配' },
  /*--- BI・帳票 ---*/
  { table: 't_budget', featureKey: 'bi.budget', role: '予算' },
  { table: 't_budget_line', featureKey: 'bi.budget', role: '予算の明細' },
  { table: 't_bi_snapshot', featureKey: 'bi.export', role: '分析用データのコピー' },
  { table: 't_bi_snapshot_table', featureKey: 'bi.export', role: 'コピーしたテーブルごとの記録' },
  { table: 'm_bi_layout', featureKey: 'bi.dashboard', role: 'BI 画面の表示設定' },
  { table: 'm_bi_layout_card', featureKey: 'bi.dashboard', role: 'BI 画面のカード' },
  { table: 'm_report_layout', featureKey: 'rep.layout', role: '帳票レイアウト' },
  { table: 'm_report_layout_column', featureKey: 'rep.layout', role: '帳票の列' },
  /*--- グループ・連結 ---*/
  { table: 'm_consol_account', featureKey: 'consol.package', role: '連結の勘定科目' },
  { table: 'm_consol_mapping', featureKey: 'consol.package', role: '各社科目 → 連結科目の対応' },
  { table: 't_consolidation', featureKey: 'consol.package', role: '連結決算 1 回ぶん' },
  { table: 't_consol_company', featureKey: 'consol.package', role: '連結の対象会社' },
  { table: 't_consol_balance', featureKey: 'consol.package', role: '取り込んだ各社の残高' },
  { table: 't_consol_elimination', featureKey: 'consol.worksheet', role: '消去仕訳' },
  { table: 't_consol_elim_line', featureKey: 'consol.worksheet', role: '消去仕訳の明細' },
  { table: 't_consol_interco', featureKey: 'consol.package', role: '内部取引の照合' },

  /*--- 製造小売 (SPA) ---*/
  { table: 'm_store', featureKey: 'spa.store', role: '店舗' },
  { table: 't_store_stock', featureKey: 'spa.store', role: '店舗ごとの在庫と投入数・販売数' },
  { table: 't_store_move', featureKey: 'spa.store', role: '店舗在庫の動き (出荷・移動・売上・返品・調整)' },
  { table: 't_sales_plan', featureKey: 'spa.salesplan', role: '販売計画' },
  { table: 't_sales_plan_line', featureKey: 'spa.salesplan', role: '販売計画の明細 (店舗 × 商品 × 月)' },
  { table: 't_product_cost', featureKey: 'spa.sellthrough', role: '製造ロット原価を商品原価へ引き継いだ記録' },

  /*--- 導入残高 ---*/
  { table: 't_opening_batch', featureKey: 'acc.opening', role: '導入残高の登録 1 回ぶん' },
  { table: 't_opening_account', featureKey: 'acc.opening', role: '科目 × 部門の残高' },
  { table: 't_opening_ar', featureKey: 'acc.opening', role: '売掛金の取引先別明細' },
  { table: 't_opening_ap', featureKey: 'acc.opening', role: '買掛金の取引先別明細' },
  { table: 't_opening_stock', featureKey: 'acc.opening', role: '在庫の品目別明細' },
  { table: 't_opening_note', featureKey: 'acc.opening', role: '手形・でんさいの証書別明細' },
  { table: 't_opening_project', featureKey: 'acc.opening', role: '進行中の工事' },
  { table: 't_opening_lot', featureKey: 'acc.opening', role: '仕掛の製造ロット' },

  /*--- デモデータ ---*/
  { table: 't_demo_history', featureKey: 'sys.demodata', role: 'デモデータを切り替えた記録' },
];

const byTable = new Map(TABLES.map((t) => [t.table.toLowerCase(), t]));
const byCommon = new Map(COMMON_GROUPS.map((g) => [g.key, g]));

/** テーブル名から探す。大文字小文字は区別しない。 */
export function findTable(name) {
  return byTable.get(String(name ?? '').toLowerCase()) ?? null;
}

export function findCommon(key) {
  return byCommon.get(key) ?? null;
}

/** m_feature に載せない共通のキーかどうか。 */
export function isCommon(featureKey) {
  return byCommon.has(featureKey);
}
