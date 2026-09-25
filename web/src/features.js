/**
 * 機能キーと画面の対応。
 *
 * メニューの並びと表示可否はサーバー (m_feature) が決める。
 * ここは「そのキーをどの画面で開くか」だけを持つ。
 * キーは C# 版と同じものを使っているため、両方の版で機能が 1 対 1 に対応する。
 */

import { lazy } from 'react';

const P = (loader) => lazy(loader);

export const featureRoutes = {
  /*--- ホーム ---*/
  'dashboard': { path: '/dashboard', view: P(() => import('./views/DashboardView.jsx')) },
  'board': { path: '/board', view: P(() => import('./views/BoardView.jsx')) },

  /*--- 経費精算 ---*/
  'expense.list': { path: '/expense', view: P(() => import('./views/ExpenseListView.jsx')) },
  'expense.new': { path: '/expense/new', view: P(() => import('./views/ExpenseEditView.jsx')) },

  /*--- 申請 ---*/
  'general.list': { path: '/general', view: P(() => import('./views/GeneralListView.jsx')) },
  'general.new': { path: '/general/new', view: P(() => import('./views/GeneralEditView.jsx')) },
  'task': { path: '/task', view: P(() => import('./views/TaskView.jsx')) },

  /*--- 承認 ---*/
  'approval': { path: '/approval', view: P(() => import('./views/ApprovalView.jsx')) },

  /*--- 購買 ---*/
  'proc.quotation': { path: '/procurement/quotation', view: P(() => import('./views/QuotationView.jsx')) },
  'proc.order': { path: '/procurement/order', view: P(() => import('./views/PurchaseOrderView.jsx')) },
  'proc.edi': { path: '/procurement/edi', view: P(() => import('./views/EdiView.jsx')) },

  /*--- 販売 ---*/
  'sales.product': { path: '/sales/product', view: P(() => import('./views/ProductView.jsx')) },
  'sales.quotation': { path: '/sales/quotation', view: P(() => import('./views/SalesQuotationView.jsx')) },
  'ar.invoice': { path: '/sales/invoice', view: P(() => import('./views/InvoiceView.jsx')) },
  'ar.receipt': { path: '/sales/receipt', view: P(() => import('./views/ReceiptView.jsx')) },
  'ar.ebimport': { path: '/sales/eb', view: P(() => import('./views/EbImportView.jsx')) },
  'ar.ebformat': { path: '/sales/eb/format', view: P(() => import('./views/EbFormatView.jsx')) },
  'sales.profit': { path: '/sales/profit', view: P(() => import('./views/SalesProfitView.jsx')) },

  /*--- 工事 ---*/
  'const.project': { path: '/construction/project', view: P(() => import('./views/ProjectView.jsx')) },
  'const.labor': { path: '/construction/labor', view: P(() => import('./views/ProjectLaborView.jsx')) },
  'const.progress': { path: '/construction/progress', view: P(() => import('./views/ProjectProgressView.jsx')) },
  'const.cost': { path: '/construction/cost', view: P(() => import('./views/ProjectCostView.jsx')) },
  'const.estimate': { path: '/construction/estimate', view: P(() => import('./views/EstimateView.jsx')) },
  'const.keishin': { path: '/construction/keishin', view: P(() => import('./views/KeishinView.jsx')) },
  'const.acceptance': { path: '/construction/acceptance', view: P(() => import('./views/AcceptanceView.jsx')) },

  /*--- 会計 ---*/
  'acc.journalize': { path: '/accounting/journalize', view: P(() => import('./views/JournalizeView.jsx')) },
  'acc.voucher': { path: '/accounting/voucher', view: P(() => import('./views/VoucherView.jsx')) },
  'acc.journal': { path: '/accounting/journal', view: P(() => import('./views/JournalView.jsx')) },
  'acc.payable': { path: '/accounting/payable', view: P(() => import('./views/PayableView.jsx')) },
  'acc.opening': { path: '/accounting/opening', view: P(() => import('./views/OpeningView.jsx')) },
  'fin.note': { path: '/finance/note', view: P(() => import('./views/NoteView.jsx')) },
  'fin.duesched': { path: '/finance/due', view: P(() => import('./views/DueScheduleView.jsx')) },

  /*--- 製造 ---*/
  'mfg.lot': { path: '/manufacturing/lot', view: P(() => import('./views/LotView.jsx')) },
  'mfg.inventory': { path: '/manufacturing/inventory', view: P(() => import('./views/InventoryView.jsx')) },
  'mfg.process': { path: '/manufacturing/process', view: P(() => import('./views/ProcessView.jsx')) },
  'mfg.plan': { path: '/manufacturing/plan', view: P(() => import('./views/ProductionPlanView.jsx')) },
  'mfg.mrp': { path: '/manufacturing/mrp', view: P(() => import('./views/MrpView.jsx')) },
  'mfg.load': { path: '/manufacturing/load', view: P(() => import('./views/WorkcenterLoadView.jsx')) },
  'mfg.subcontract': { path: '/manufacturing/subcontract', view: P(() => import('./views/SubcontractView.jsx')) },

  /*--- 人事 ---*/
  'hr.employee': { path: '/hr/employee', view: P(() => import('./views/EmployeeView.jsx')) },
  'hr.payroll': { path: '/hr/payroll', view: P(() => import('./views/PayrollView.jsx')) },
  'hr.withholding': { path: '/hr/withholding', view: P(() => import('./views/WithholdingView.jsx')) },
  'hr.assignment': { path: '/hr/assignment', view: P(() => import('./views/AssignmentView.jsx')) },

  /*--- 帳票 ---*/
  'rep.trial': { path: '/report/trial', view: P(() => import('./views/TrialBalanceView.jsx')) },
  'rep.ledger': { path: '/report/ledger', view: P(() => import('./views/LedgerView.jsx')) },
  'rep.statement': { path: '/report/statement', view: P(() => import('./views/StatementView.jsx')) },
  'rep.expense': { path: '/report/expense', view: P(() => import('./views/ExpenseReportView.jsx')) },
  'rep.detail': { path: '/report/detail', view: P(() => import('./views/DetailSearchView.jsx')) },
  'rep.layout': { path: '/report/layout', view: P(() => import('./views/ReportLayoutView.jsx')) },

  /*--- BI ---*/
  'bi.budget': { path: '/bi/budget', view: P(() => import('./views/BudgetView.jsx')) },
  'bi.variance': { path: '/bi/variance', view: P(() => import('./views/VarianceView.jsx')) },
  'bi.management': { path: '/bi/management', view: P(() => import('./views/ManagementView.jsx')) },
  'bi.dashboard': { path: '/bi/dashboard', view: P(() => import('./views/BiDashboardView.jsx')) },
  'bi.export': { path: '/bi/export', view: P(() => import('./views/BiExportView.jsx')) },

  /*--- 決算 ---*/
  'closing': { path: '/closing', view: P(() => import('./views/ClosingView.jsx')) },
  'tax.return': { path: '/tax', view: P(() => import('./views/TaxReturnView.jsx')) },

  /*--- グループ (親会社のみ) ---*/
  'group.company': { path: '/group/company', view: P(() => import('./views/GroupCompanyView.jsx')) },
  'consol.package': { path: '/group/consolidation', view: P(() => import('./views/ConsolidationView.jsx')) },
  'consol.worksheet': { path: '/group/worksheet', view: P(() => import('./views/ConsolWorksheetView.jsx')) },
  'consol.bi': { path: '/group/bi', view: P(() => import('./views/GroupBiView.jsx')) },
  'consol.tax': { path: '/group/tax', view: P(() => import('./views/GroupTaxView.jsx')) },

  /*--- 製造小売 (SPA) ---*/
  'spa.store': { path: '/spa/stores', view: P(() => import('./views/StoreView.jsx')) },
  'spa.salesplan': { path: '/spa/sales-plan', view: P(() => import('./views/SalesPlanView.jsx')) },
  'spa.sellthrough': { path: '/spa/sell-through', view: P(() => import('./views/SellThroughView.jsx')) },

  /*--- システム ---*/
  'cluster.monitor': { path: '/system/cluster', view: P(() => import('./views/ClusterMonitorView.jsx')) },
  'sys.dbload': { path: '/system/db-load', view: P(() => import('./views/DbLoadView.jsx')) },
  'sys.dbusage': { path: '/system/db-usage', view: P(() => import('./views/DbUsageView.jsx')) },
  'sys.demodata': { path: '/system/demo-data', view: P(() => import('./views/DemoDataView.jsx')) },
  'master': { path: '/system/master', view: P(() => import('./views/MasterView.jsx')) },
  'audit': { path: '/system/audit', view: P(() => import('./views/AuditView.jsx')) },
};

/** 機能キーから画面のパス。 */
export function pathOf(featureKey) {
  return featureRoutes[featureKey]?.path ?? null;
}
