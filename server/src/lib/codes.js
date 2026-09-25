/**
 * コード値の定義。
 *
 * C# 版の Models/Enums.cs から機械的に生成している。
 * DB の CHECK 制約と一致させること。手で書き換えない。
 *   生成元 : src/ExpenseAccounting.Core/Models/Enums.cs
 */


/* ロール */
export const RoleEmployee = 'EMPLOYEE';
export const RoleManager = 'MANAGER';
export const RoleAccounting = 'ACCOUNTING';
export const RoleExecutive = 'EXECUTIVE';
export const RoleAdmin = 'ADMIN';

/* 経費申請ステータス */
export const ReqDraft = 'DRAFT';
export const ReqPending = 'PENDING';
export const ReqReturned = 'RETURNED';
export const ReqRejected = 'REJECTED';
export const ReqCanceled = 'CANCELED';
export const ReqApproved = 'APPROVED';
export const ReqJournalized = 'JOURNALIZED';
export const ReqPaid = 'PAID';

/* 支払方法 */
export const PayReimburse = 'REIMBURSE';
export const PayAdvance = 'ADVANCE';
export const PayCard = 'CARD';

/* 承認タスク */
export const TaskWaiting = 'WAITING';
export const TaskApproved = 'APPROVED';
export const TaskRejected = 'REJECTED';
export const TaskReturned = 'RETURNED';
export const TaskSkipped = 'SKIPPED';
export const ApproverDeptManager = 'DEPT_MANAGER';
export const ApproverRole = 'ROLE';
export const ApproverUser = 'USER';

/* 承認履歴アクション */
export const ActSubmit = 'SUBMIT';
export const ActApprove = 'APPROVE';
export const ActReject = 'REJECT';
export const ActReturn = 'RETURN';
export const ActCancel = 'CANCEL';
export const ActJournal = 'JOURNAL';
export const ActPay = 'PAY';

/* 仕訳 */
export const JnlNormal = 'NORMAL';
export const JnlExpense = 'EXPENSE';
export const JnlPayment = 'PAYMENT';
export const JnlAdjust = 'ADJUST';
export const JnlTransfer = 'TRANSFER';
export const JnlCarry = 'CARRY';
export const JnlDraft = 'DRAFT';
export const JnlPosted = 'POSTED';
export const JnlReversed = 'REVERSED';
export const Debit = 'D';
export const Credit = 'C';

/* 債務・支払 */
export const PayableOpen = 'OPEN';
export const PayablePartial = 'PARTIAL';
export const PayablePaid = 'PAID';
export const PayableCanceled = 'CANCELED';
export const PayeeEmployee = 'EMPLOYEE';
export const PayeePartner = 'PARTNER';
export const PaymentDraft = 'DRAFT';
export const PaymentConfirmed = 'CONFIRMED';
export const PaymentCanceled = 'CANCELED';

/* 見積 */
export const QuoDraft = 'DRAFT';
export const QuoReceived = 'RECEIVED';
export const QuoAdopted = 'ADOPTED';
export const QuoRejected = 'REJECTED';

/* 発注 */
export const PoDraft = 'DRAFT';
export const PoOrdered = 'ORDERED';
export const PoReceived = 'RECEIVED';
export const PoCanceled = 'CANCELED';

/* 請求 */
export const InvDraft = 'DRAFT';
export const InvIssued = 'ISSUED';
export const InvPartial = 'PARTIAL';
export const InvPaid = 'PAID';
export const InvCanceled = 'CANCELED';

/* 入金 */
export const RcpDraft = 'DRAFT';
export const RcpConfirmed = 'CONFIRMED';
export const RcpCanceled = 'CANCELED';

/* 商品 (物販) */
export const ProductSingle = 'SINGLE';
export const ProductSet = 'SET';
export const ProductProcessed = 'PROCESSED';

/* 販売見積 (物販) */
export const SqDraft = 'DRAFT';
export const SqSubmitted = 'SUBMITTED';
export const SqAccepted = 'ACCEPTED';
export const SqLost = 'LOST';
export const SqExpired = 'EXPIRED';
export const SqCanceled = 'CANCELED';

/* 業態 */
export const BizRetail = 'RETAIL';
export const BizConstruction = 'CONSTRUCTION';
export const BizManufacturing = 'MANUFACTURING';

/* 工事 */
export const PjPlanned = 'PLANNED';
export const PjOrdered = 'ORDERED';
export const PjActive = 'ACTIVE';
export const PjDone = 'DONE';
export const PjClosed = 'CLOSED';
export const PjCanceled = 'CANCELED';
export const RecogCompleted = 'COMPLETED';
export const RecogPercentage = 'PERCENTAGE';

/* 原価区分 */
export const CostMaterial = 'MATERIAL';
export const CostLabor = 'LABOR';
export const CostSubcon = 'SUBCON';
export const CostMachine = 'MACHINE';
export const CostExpense = 'EXPENSE';

/* 実行予算・出来高 */
export const BudgetDraft = 'DRAFT';
export const BudgetFixed = 'FIXED';

/* 配賦 */
export const BasisCost = 'COST';
export const BasisLabor = 'LABOR';
export const BasisBudget = 'BUDGET';
export const BasisEqual = 'EQUAL';
export const AllocDraft = 'DRAFT';
export const AllocPosted = 'POSTED';
export const AllocCanceled = 'CANCELED';

/* 製造ロット */
export const LotPlanned = 'PLANNED';
export const LotReleased = 'RELEASED';
export const LotWip = 'WIP';
export const LotSemi = 'SEMI';
export const LotFinished = 'FINISHED';
export const LotCanceled = 'CANCELED';

/* 工程実績 */
export const ProcWaiting = 'WAITING';
export const ProcRunning = 'RUNNING';
export const ProcDone = 'DONE';
export const ProcSkipped = 'SKIPPED';

/* 在庫の状態 */
export const StockMaterial = 'MATERIAL';
export const StockWip = 'WIP';
export const StockSemi = 'SEMI';
export const StockFinished = 'FINISHED';
export const MoveIn = 'IN';
export const MoveOut = 'OUT';
export const MoveAdjust = 'ADJUST';

/* FAX 送信 */
export const FaxQueued = 'QUEUED';
export const FaxSent = 'SENT';
export const FaxFailed = 'FAILED';

/* 掲示板 */
export const BoardNotice = 'NOTICE';
export const BoardRule = 'RULE';
export const BoardSystem = 'SYSTEM';
export const BoardEvent = 'EVENT';
export const BoardOther = 'OTHER';
export const ImpNormal = 'NORMAL';
export const ImpHigh = 'HIGH';
export const ImpUrgent = 'URGENT';
export const BoardDraft = 'DRAFT';
export const BoardPublished = 'PUBLISHED';
export const BoardClosed = 'CLOSED';
export const TargetAll = 'ALL';
export const TargetDept = 'DEPT';
export const TargetRole = 'ROLE';
export const TargetUser = 'USER';

/* 作業依頼 (承認タスクとは別物なので Work 接頭辞にする) */
export const WorkNew = 'NEW';
export const WorkAssigned = 'ASSIGNED';
export const WorkInProgress = 'IN_PROGRESS';
export const WorkReview = 'REVIEW';
export const WorkDone = 'DONE';
export const WorkClosed = 'CLOSED';
export const WorkCanceled = 'CANCELED';
export const PrioLow = 'LOW';
export const PrioNormal = 'NORMAL';
export const PrioHigh = 'HIGH';
export const PrioUrgent = 'URGENT';

/* 人事 */
export const EmpRegular = 'REGULAR';
export const EmpContract = 'CONTRACT';
export const EmpPart = 'PART';
export const EmpOfficer = 'OFFICER';
export const EmpActive = 'ACTIVE';
export const EmpLeave = 'LEAVE';
export const EmpRetired = 'RETIRED';
export const GenderMale = 'MALE';
export const GenderFemale = 'FEMALE';
export const GenderOther = 'OTHER';

/* 人事異動の種別 */
export const HrHire = 'HIRE';
export const HrTransfer = 'TRANSFER';
export const HrPromote = 'PROMOTE';
export const HrDemote = 'DEMOTE';
export const HrLeave = 'LEAVE';
export const HrReturn = 'RETURN';
export const HrRetire = 'RETIRE';
export const HrSalary = 'SALARY';

/* 給与 */
export const PayEarning = 'EARNING';
export const PayDeduction = 'DEDUCTION';
export const PayFixed = 'FIXED';
export const PayManual = 'MANUAL';
export const PayAuto = 'AUTO';
export const PayrollDraft = 'DRAFT';
export const PayrollFixed = 'FIXED';
export const SlipDraft = 'DRAFT';
export const SlipFixed = 'FIXED';

/* 支給控除項目コード (計算で使う既定の項目) */
export const ItemBasic = 'BASIC';
export const ItemPosition = 'POSITION';
export const ItemOvertime = 'OVERTIME';
export const ItemCommute = 'COMMUTE';
export const ItemHealth = 'HEALTH';
export const ItemPension = 'PENSION';
export const ItemEmpIns = 'EMPINS';
export const ItemIncomeTax = 'INCOMETAX';
export const ItemResTax = 'RESTAX';

/* 人員手配 */
export const AsgProject = 'PROJECT';
export const AsgLot = 'LOT';
export const AsgTask = 'TASK';
export const AsgPlanned = 'PLANNED';
export const AsgConfirmed = 'CONFIRMED';
export const AsgDone = 'DONE';
export const AsgCanceled = 'CANCELED';

/* BI (予算・管理会計・分析用データ) */
export const CostVariable = 'VARIABLE';
export const CostFixed = 'FIXED';
export const CostNone = 'NONE';
export const SnapRunning = 'RUNNING';
export const SnapSuccess = 'SUCCESS';
export const SnapFailed = 'FAILED';

/* 期間・年度 */
export const PeriodOpen = 'OPEN';
export const PeriodClosed = 'CLOSED';
export const YearOpen = 'OPEN';
export const YearClosing = 'CLOSING';
export const YearClosed = 'CLOSED';

/* 勘定科目 */
export const TypeAsset = 1;
export const TypeLiability = 2;
export const TypeEquity = 3;
export const TypeRevenue = 4;
export const TypeExpense = 5;

export const StBs = 'BS';
export const StPl = 'PL';

/* システム設定キー */
export const CfgCompanyName = 'COMPANY_NAME';
export const CfgCurrentFiscalYear = 'CURRENT_FISCAL_YEAR';
export const CfgExpenseDeadline = 'EXPENSE_DEADLINE_DAYS';
export const CfgTaxRounding = 'TAX_ROUNDING';
export const CfgAccCash = 'ACC_CASH';
export const CfgAccBank = 'ACC_BANK';
export const CfgAccAdvance = 'ACC_ADVANCE';
export const CfgAccReceivableOther = 'ACC_RECEIVABLE_OTHER';
export const CfgAccInputTax = 'ACC_INPUT_TAX';
export const CfgAccPayableOther = 'ACC_PAYABLE_OTHER';
export const CfgAccIncomeSummary = 'ACC_INCOME_SUMMARY';
export const CfgAccRetainedEarn = 'ACC_RETAINED_EARNINGS';
export const CfgOrderRequestRequired = 'ORDER_REQUEST_REQUIRED_AMOUNT';
export const CfgAccReceivable = 'ACC_RECEIVABLE';
export const CfgAccSales = 'ACC_SALES';
export const CfgAccOutputTax = 'ACC_OUTPUT_TAX';
export const CfgAccBankFee = 'ACC_BANK_FEE';
export const CfgAccSuspenseReceipt = 'ACC_SUSPENSE_RECEIPT';
export const CfgAccCogs = 'ACC_COGS';
export const CfgProductSalesTax = 'PRODUCT_SALES_TAX';
export const CfgProductPurchaseTax = 'PRODUCT_PURCHASE_TAX';
export const CfgTargetMarginRate = 'SALES_TARGET_MARGIN_RATE';
export const CfgBusinessTypes = 'BUSINESS_TYPES';
export const CfgAccProjectWip = 'ACC_PROJECT_WIP';
export const CfgAccProjectSales = 'ACC_PROJECT_SALES';
export const CfgAccProjectCogs = 'ACC_PROJECT_COGS';
export const CfgAccProjectAdvance = 'ACC_PROJECT_ADVANCE';
export const CfgAccLaborTransfer = 'ACC_LABOR_TRANSFER';
export const CfgProjectDefaultRate = 'PROJECT_DEFAULT_RATE';
export const CfgAccMaterial = 'ACC_MATERIAL';
export const CfgAccWip = 'ACC_WIP';
export const CfgAccSemi = 'ACC_SEMI';
export const CfgAccFinished = 'ACC_FINISHED';

/* 給与計算のパラメータ */
export const CfgPayHealthRate = 'PAY_HEALTH_RATE';
export const CfgPayCareRate = 'PAY_CARE_RATE';
export const CfgPayCareAge = 'PAY_CARE_AGE';
export const CfgPayPensionRate = 'PAY_PENSION_RATE';
export const CfgPayEmpInsRate = 'PAY_EMPLOYMENT_RATE';
export const CfgPayOvertimeRate = 'PAY_OVERTIME_RATE';
export const CfgPayMonthlyHours = 'PAY_MONTHLY_HOURS';
export const CfgPayBasicDeduction = 'PAY_BASIC_DEDUCTION';
export const CfgPayDependentDed = 'PAY_DEPENDENT_DEDUCTION';
export const CfgAccSalary = 'ACC_SALARY';
export const CfgAccOfficerSalary = 'ACC_OFFICER_SALARY';
export const CfgAccLegalWelfare = 'ACC_LEGAL_WELFARE';
export const CfgAccDeposit = 'ACC_DEPOSIT';
export const CfgAssignMaxRate = 'ASSIGN_MAX_RATE';

/* BI */
export const CfgBiTargetServer = 'BI_TARGET_SERVER';
export const CfgBiTargetDatabase = 'BI_TARGET_DATABASE';
export const CfgBiTargetAuth = 'BI_TARGET_AUTH';
export const CfgBiTargetUser = 'BI_TARGET_USER';
export const CfgBiTargetPassword = 'BI_TARGET_PASSWORD';
export const CfgBiTargetTables = 'BI_TARGET_TABLES';
export const CfgBiMarginRate = 'BI_TARGET_MARGIN_RATE';
export const DeptCommon = '*';

/* 機能キー (m_feature.FeatureKey) */
export const Dashboard = 'dashboard';
export const ExpenseList = 'expense.list';
export const ExpenseNew = 'expense.new';
export const GeneralList = 'general.list';
export const GeneralNew = 'general.new';
export const Approval = 'approval';
export const AccJournalize = 'acc.journalize';
export const AccVoucher = 'acc.voucher';
export const AccJournal = 'acc.journal';
export const AccPayable = 'acc.payable';
export const RepTrial = 'rep.trial';
export const RepLedger = 'rep.ledger';
export const RepStatement = 'rep.statement';
export const RepExpense = 'rep.expense';
export const RepLayout = 'rep.layout';
export const Closing = 'closing';
export const ProcQuotation = 'proc.quotation';
export const ProcOrder = 'proc.order';
export const ArInvoice = 'ar.invoice';
export const ArReceipt = 'ar.receipt';
export const ArEbImport = 'ar.ebimport';
export const ArEbFormat = 'ar.ebformat';
export const SysDbLoad = 'sys.dbload';
export const SysDbUsage = 'sys.dbusage';
export const ProcEdi = 'proc.edi';
export const TaxReturn = 'tax.return';
export const SalesProduct = 'sales.product';
export const SalesQuote = 'sales.quotation';
export const SalesProfit = 'sales.profit';
export const ConstProject = 'const.project';
export const ConstLabor = 'const.labor';
export const ConstProgress = 'const.progress';
export const ConstCost = 'const.cost';
export const MfgLot = 'mfg.lot';
export const MfgInventory = 'mfg.inventory';
export const MfgProcess = 'mfg.process';
export const Board = 'board';
export const Task = 'task';
export const HrEmployee = 'hr.employee';
export const HrPayroll = 'hr.payroll';
export const HrWithholding = 'hr.withholding';
export const HrAssignment = 'hr.assignment';
export const BiBudget = 'bi.budget';
export const BiVariance = 'bi.variance';
export const BiManagement = 'bi.management';
export const BiDashboard = 'bi.dashboard';
export const BiExport = 'bi.export';
export const Master = 'master';
export const Audit = 'audit';

/* グループ会社・連結 (親会社だけ) */
export const GroupCompany = 'group.company';
export const ConsolPackage = 'consol.package';
export const ConsolWorksheet = 'consol.worksheet';
export const ConsolBi = 'consol.bi';
export const ConsolTax = 'consol.tax';

/* 分散処理 */
export const ClusterMonitor = 'cluster.monitor';

/* 工事 */
export const ConstEstimate = 'const.estimate';
export const ConstKeishin = 'const.keishin';
export const ConstAcceptance = 'const.acceptance';

/* 製造 */
export const MfgPlan = 'mfg.plan';
export const MfgMrp = 'mfg.mrp';
export const MfgLoad = 'mfg.load';
export const MfgSubcontract = 'mfg.subcontract';

/* 表示名 */

const RequestStatusNameTable = {
  [ReqDraft]: '下書き',
  [ReqPending]: '承認待ち',
  [ReqReturned]: '差戻し',
  [ReqRejected]: '却下',
  [ReqCanceled]: '取下げ',
  [ReqApproved]: '承認済',
  [ReqJournalized]: '仕訳起票済',
  [ReqPaid]: '支払済',
};
export function RequestStatusName(s) {
  return RequestStatusNameTable[s] ?? String(s ?? '');
}

const PaymentMethodNameTable = {
  [PayReimburse]: '立替精算',
  [PayAdvance]: '仮払精算',
  [PayCard]: '法人カード',
};
export function PaymentMethodName(s) {
  return PaymentMethodNameTable[s] ?? String(s ?? '');
}

const RoleNameTable = {
  [RoleEmployee]: '一般',
  [RoleManager]: '部門長',
  [RoleAccounting]: '経理',
  [RoleExecutive]: '役員',
  [RoleAdmin]: 'システム管理者',
};
export function RoleName(s) {
  return RoleNameTable[s] ?? String(s ?? '');
}

const JournalTypeNameTable = {
  [JnlNormal]: '通常仕訳',
  [JnlExpense]: '経費精算',
  [JnlPayment]: '支払',
  [JnlAdjust]: '決算整理',
  [JnlTransfer]: '損益振替',
  [JnlCarry]: '次期繰越',
};
export function JournalTypeName(s) {
  return JournalTypeNameTable[s] ?? String(s ?? '');
}

const JournalStatusNameTable = {
  [JnlDraft]: '未転記',
  [JnlPosted]: '転記済',
  [JnlReversed]: '取消済',
};
export function JournalStatusName(s) {
  return JournalStatusNameTable[s] ?? String(s ?? '');
}

const TaskStatusNameTable = {
  [TaskWaiting]: '承認待ち',
  [TaskApproved]: '承認',
  [TaskRejected]: '却下',
  [TaskReturned]: '差戻し',
  [TaskSkipped]: 'スキップ',
};
export function TaskStatusName(s) {
  return TaskStatusNameTable[s] ?? String(s ?? '');
}

const ActionNameTable = {
  [ActSubmit]: '申請',
  [ActApprove]: '承認',
  [ActReject]: '却下',
  [ActReturn]: '差戻し',
  [ActCancel]: '取下げ',
  [ActJournal]: '仕訳起票',
  [ActPay]: '支払',
};
export function ActionName(s) {
  return ActionNameTable[s] ?? String(s ?? '');
}

const InvoiceStatusNameTable = {
  [InvDraft]: '未発行',
  [InvIssued]: '発行済',
  [InvPartial]: '一部入金',
  [InvPaid]: '入金済',
  [InvCanceled]: '取消',
};
export function InvoiceStatusName(s) {
  return InvoiceStatusNameTable[s] ?? String(s ?? '');
}

const ReceiptStatusNameTable = {
  [RcpDraft]: '未確定',
  [RcpConfirmed]: '確定',
  [RcpCanceled]: '取消',
};
export function ReceiptStatusName(s) {
  return ReceiptStatusNameTable[s] ?? String(s ?? '');
}

const QuotationStatusNameTable = {
  [QuoDraft]: '下書き',
  [QuoReceived]: '入手済',
  [QuoAdopted]: '採用',
  [QuoRejected]: '不採用',
};
export function QuotationStatusName(s) {
  return QuotationStatusNameTable[s] ?? String(s ?? '');
}

const ProductTypeNameTable = {
  [ProductSingle]: '単品',
  [ProductSet]: 'セット品',
  [ProductProcessed]: '加工品',
};
export function ProductTypeName(s) {
  return ProductTypeNameTable[s] ?? String(s ?? '');
}

const SalesQuoteStatusNameTable = {
  [SqDraft]: '作成中',
  [SqSubmitted]: '提出済',
  [SqAccepted]: '受注',
  [SqLost]: '失注',
  [SqExpired]: '期限切れ',
  [SqCanceled]: '取消',
};
export function SalesQuoteStatusName(s) {
  return SalesQuoteStatusNameTable[s] ?? String(s ?? '');
}

const BoardCategoryNameTable = {
  [BoardNotice]: 'お知らせ',
  [BoardRule]: '規程・通達',
  [BoardSystem]: 'システム連絡',
  [BoardEvent]: '行事',
  [BoardOther]: 'その他',
};
export function BoardCategoryName(s) {
  return BoardCategoryNameTable[s] ?? String(s ?? '');
}

const ImportanceNameTable = {
  [ImpNormal]: '通常',
  [ImpHigh]: '重要',
  [ImpUrgent]: '緊急',
};
export function ImportanceName(s) {
  return ImportanceNameTable[s] ?? String(s ?? '');
}

const BoardStatusNameTable = {
  [BoardDraft]: '下書き',
  [BoardPublished]: '掲載中',
  [BoardClosed]: '掲載終了',
};
export function BoardStatusName(s) {
  return BoardStatusNameTable[s] ?? String(s ?? '');
}

const TargetTypeNameTable = {
  [TargetAll]: '全社',
  [TargetDept]: '部門',
  [TargetRole]: 'ロール',
  [TargetUser]: '個人',
};
export function TargetTypeName(s) {
  return TargetTypeNameTable[s] ?? String(s ?? '');
}

const WorkTaskStatusNameTable = {
  [WorkNew]: '新規',
  [WorkAssigned]: '担当割当',
  [WorkInProgress]: '対応中',
  [WorkReview]: '確認待ち',
  [WorkDone]: '完了',
  [WorkClosed]: '終了',
  [WorkCanceled]: '取消',
};
export function WorkTaskStatusName(s) {
  return WorkTaskStatusNameTable[s] ?? String(s ?? '');
}

const PriorityNameTable = {
  [PrioLow]: '低',
  [PrioNormal]: '通常',
  [PrioHigh]: '高',
  [PrioUrgent]: '緊急',
};
export function PriorityName(s) {
  return PriorityNameTable[s] ?? String(s ?? '');
}

const EmploymentTypeNameTable = {
  [EmpRegular]: '正社員',
  [EmpContract]: '契約社員',
  [EmpPart]: 'パート・アルバイト',
  [EmpOfficer]: '役員',
};
export function EmploymentTypeName(s) {
  return EmploymentTypeNameTable[s] ?? String(s ?? '');
}

const EmployeeStatusNameTable = {
  [EmpActive]: '在籍',
  [EmpLeave]: '休職',
  [EmpRetired]: '退職',
};
export function EmployeeStatusName(s) {
  return EmployeeStatusNameTable[s] ?? String(s ?? '');
}

const GenderNameTable = {
  [GenderMale]: '男性',
  [GenderFemale]: '女性',
  [GenderOther]: 'その他',
};
export function GenderName(s) {
  return GenderNameTable[s] ?? '';
}

const HrEventNameTable = {
  [HrHire]: '入社',
  [HrTransfer]: '異動',
  [HrPromote]: '昇格',
  [HrDemote]: '降格',
  [HrLeave]: '休職',
  [HrReturn]: '復職',
  [HrRetire]: '退職',
  [HrSalary]: '給与改定',
};
export function HrEventName(s) {
  return HrEventNameTable[s] ?? String(s ?? '');
}

const PayItemTypeNameTable = {
  [PayEarning]: '支給',
  [PayDeduction]: '控除',
};
export function PayItemTypeName(s) {
  return PayItemTypeNameTable[s] ?? String(s ?? '');
}

const PayCalcTypeNameTable = {
  [PayFixed]: '固定',
  [PayManual]: '毎月入力',
  [PayAuto]: '自動計算',
};
export function PayCalcTypeName(s) {
  return PayCalcTypeNameTable[s] ?? String(s ?? '');
}

const PayrollStatusNameTable = {
  [PayrollDraft]: '計算中',
  [PayrollFixed]: '確定',
};
export function PayrollStatusName(s) {
  return PayrollStatusNameTable[s] ?? String(s ?? '');
}

const AssignTargetNameTable = {
  [AsgProject]: '工事',
  [AsgLot]: '製造ロット',
  [AsgTask]: '作業依頼',
};
export function AssignTargetName(s) {
  return AssignTargetNameTable[s] ?? String(s ?? '');
}

const AssignStatusNameTable = {
  [AsgPlanned]: '予定',
  [AsgConfirmed]: '確定',
  [AsgDone]: '完了',
  [AsgCanceled]: '取消',
};
export function AssignStatusName(s) {
  return AssignStatusNameTable[s] ?? String(s ?? '');
}

const BudgetStatusNameTable = {
  [BudgetDraft]: '編集中',
  [BudgetFixed]: '確定',
};
export function BudgetStatusName(s) {
  return BudgetStatusNameTable[s] ?? String(s ?? '');
}

const CostBehaviorNameTable = {
  [CostVariable]: '変動費',
  [CostFixed]: '固定費',
  [CostNone]: '',
};
export function CostBehaviorName(s) {
  return CostBehaviorNameTable[s] ?? '';
}

const SnapshotStatusNameTable = {
  [SnapRunning]: '実行中',
  [SnapSuccess]: '成功',
  [SnapFailed]: '失敗',
};
export function SnapshotStatusName(s) {
  return SnapshotStatusNameTable[s] ?? String(s ?? '');
}

const BusinessTypeNameTable = {
  [BizRetail]: '物販',
  [BizConstruction]: '工事',
  [BizManufacturing]: '製造',
};
export function BusinessTypeName(s) {
  return BusinessTypeNameTable[s] ?? String(s ?? '');
}

const ProjectStatusNameTable = {
  [PjPlanned]: '計画',
  [PjOrdered]: '受注',
  [PjActive]: '施工中',
  [PjDone]: '完成',
  [PjClosed]: '精算済',
  [PjCanceled]: '中止',
};
export function ProjectStatusName(s) {
  return ProjectStatusNameTable[s] ?? String(s ?? '');
}

const RecognitionNameTable = {
  [RecogCompleted]: '工事完成基準',
  [RecogPercentage]: '工事進行基準',
};
export function RecognitionName(s) {
  return RecognitionNameTable[s] ?? String(s ?? '');
}

const CostCategoryNameTable = {
  [CostMaterial]: '材料費',
  [CostLabor]: '労務費',
  [CostSubcon]: '外注費',
  [CostMachine]: '機械経費',
  [CostExpense]: '経費',
};
export function CostCategoryName(s) {
  return CostCategoryNameTable[s] ?? String(s ?? '');
}

const BasisTypeNameTable = {
  [BasisCost]: '直接原価の比',
  [BasisLabor]: '工数の比',
  [BasisBudget]: '実行予算の比',
  [BasisEqual]: '均等',
};
/** 原価区分の表示名 (積算では「原価区分」と呼ぶため別名を用意している)。 */
export function CostTypeName(s) {
  return CostCategoryName(s);
}

export function BasisTypeName(s) {
  return BasisTypeNameTable[s] ?? String(s ?? '');
}

const LotStatusNameTable = {
  [LotPlanned]: '計画',
  [LotReleased]: '製造指示済',
  [LotWip]: '仕掛',
  [LotSemi]: '半製品',
  [LotFinished]: '製品',
  [LotCanceled]: '中止',
};
export function LotStatusName(s) {
  return LotStatusNameTable[s] ?? String(s ?? '');
}

const ProcessStatusNameTable = {
  [ProcWaiting]: '待機',
  [ProcRunning]: '作業中',
  [ProcDone]: '完了',
  [ProcSkipped]: '省略',
};
export function ProcessStatusName(s) {
  return ProcessStatusNameTable[s] ?? String(s ?? '');
}

const StockStateNameTable = {
  [StockMaterial]: '材料',
  [StockWip]: '仕掛品',
  [StockSemi]: '半製品',
  [StockFinished]: '製品',
};
export function StockStateName(s) {
  return StockStateNameTable[s] ?? String(s ?? '');
}

const MoveTypeNameTable = {
  [MoveIn]: '入庫',
  [MoveOut]: '出庫',
  [MoveAdjust]: '棚卸調整',
};
export function MoveTypeName(s) {
  return MoveTypeNameTable[s] ?? String(s ?? '');
}

const OrderStatusNameTable = {
  [PoDraft]: '未発注',
  [PoOrdered]: '発注済',
  [PoReceived]: '検収済',
  [PoCanceled]: '取消',
};
export function OrderStatusName(s) {
  return OrderStatusNameTable[s] ?? String(s ?? '');
}

const PayableStatusNameTable = {
  [PayableOpen]: '未払',
  [PayablePartial]: '一部支払',
  [PayablePaid]: '支払済',
  [PayableCanceled]: '取消',
};
export function PayableStatusName(s) {
  return PayableStatusNameTable[s] ?? String(s ?? '');
}

const PlCategoryNameTable = {
  'SALES': '売上高',
  'COGS': '売上原価',
  'SGA': '販売費及び一般管理費',
  'NOI': '営業外収益',
  'NOE': '営業外費用',
  'EXI': '特別利益',
  'EXE': '特別損失',
  'TAX': '法人税、住民税及び事業税',
  'SUMM': '決算振替',
};
export function PlCategoryName(s) {
  return PlCategoryNameTable[s] ?? String(s ?? '');
}

const BsCategoryNameTable = {
  'CA': '流動資産',
  'FA': '固定資産',
  'CL': '流動負債',
  'FL': '固定負債',
  'NA': '純資産',
};
export function BsCategoryName(s) {
  return BsCategoryNameTable[s] ?? String(s ?? '');
}

/* グループ会社・連結 */
export const ConsolFull = 'FULL';
export const ConsolEquity = 'EQUITY';
export const ConsolNone = 'NONE';

const ConsolScopeNameTable = {
  [ConsolFull]: '連結',
  [ConsolEquity]: '持分法',
  [ConsolNone]: '対象外',
};
export function ConsolScopeName(s) {
  return ConsolScopeNameTable[s] ?? String(s ?? '');
}

/* 連結パッケージの状態 */
export const CnsDraft = 'DRAFT';
export const CnsImported = 'IMPORTED';
export const CnsEliminated = 'ELIMINATED';
export const CnsFixed = 'FIXED';

const ConsolStatusNameTable = {
  [CnsDraft]: '作成中',
  [CnsImported]: '残高取込済',
  [CnsEliminated]: '消去入力済',
  [CnsFixed]: '確定',
};
export function ConsolStatusName(s) {
  return ConsolStatusNameTable[s] ?? String(s ?? '');
}

/* 消去仕訳の種類 */
export const ElimCapital = 'CAPITAL';
export const ElimInterco = 'INTERCO';
export const ElimReceivable = 'RECEIVABLE';
export const ElimUnrealized = 'UNREALIZED';
export const ElimDividend = 'DIVIDEND';
export const ElimOther = 'OTHER';

const ElimTypeNameTable = {
  [ElimCapital]: '投資と資本の消去',
  [ElimInterco]: '内部取引高の消去',
  [ElimReceivable]: '内部債権債務の消去',
  [ElimUnrealized]: '未実現利益の消去',
  [ElimDividend]: '受取配当金の消去',
  [ElimOther]: 'その他',
};
export function ElimTypeName(s) {
  return ElimTypeNameTable[s] ?? String(s ?? '');
}

/* 内部取引の種類 */
export const IcSales = 'SALES';
export const IcReceivable = 'RECEIVABLE';
export const IcDividend = 'DIVIDEND';

const IntercoTypeNameTable = {
  [IcSales]: '売上・仕入',
  [IcReceivable]: '債権・債務',
  [IcDividend]: '配当',
};
export function IntercoTypeName(s) {
  return IntercoTypeNameTable[s] ?? String(s ?? '');
}

/* 各社残高の取込状況 */
export const ImpPending = 'PENDING';
export const ImpImporting = 'IMPORTING';
export const ImpDone = 'DONE';
export const ImpFailed = 'FAILED';

const ImportStatusNameTable = {
  [ImpPending]: '未取込',
  [ImpImporting]: '取込中',
  [ImpDone]: '取込済',
  [ImpFailed]: '失敗',
};
export function ImportStatusName(s) {
  return ImportStatusNameTable[s] ?? String(s ?? '');
}

/* 連結固有の科目 */
export const ConsolGoodwill = 'C110';
export const ConsolNegativeGoodwill = 'C120';
export const ConsolMinority = 'C210';
export const ConsolGoodwillAmort = 'C310';
export const ConsolMinorityProfit = 'C320';
export const ConsolEquityProfit = 'C330';

/* 分散処理 */
export const NodeOnline = 'ONLINE';
export const NodeBusy = 'BUSY';
export const NodeOffline = 'OFFLINE';

const NodeStatusNameTable = {
  [NodeOnline]: '待機中',
  [NodeBusy]: '処理中',
  [NodeOffline]: '停止',
};
export function NodeStatusName(s) {
  return NodeStatusNameTable[s] ?? String(s ?? '');
}
export const JobQueued = 'QUEUED';
export const JobRunning = 'RUNNING';
export const JobDone = 'DONE';
export const JobFailed = 'FAILED';
export const JobCanceled = 'CANCELED';

const JobStatusNameTable = {
  [JobQueued]: '待機',
  [JobRunning]: '実行中',
  [JobDone]: '完了',
  [JobFailed]: '失敗あり',
  [JobCanceled]: '中止',
};
export function JobStatusName(s) {
  return JobStatusNameTable[s] ?? String(s ?? '');
}
export const ShardQueued = 'QUEUED';
export const ShardRunning = 'RUNNING';
export const ShardDone = 'DONE';
export const ShardFailed = 'FAILED';
export const ShardSkipped = 'SKIPPED';

const ShardStatusNameTable = {
  [ShardQueued]: '待機',
  [ShardRunning]: '処理中',
  [ShardDone]: '完了',
  [ShardFailed]: '失敗',
  [ShardSkipped]: '対象なし',
};
export function ShardStatusName(s) {
  return ShardStatusNameTable[s] ?? String(s ?? '');
}
export const SplitByCompany = 'COMPANY';
export const SplitByPeriod = 'PERIOD';
export const SplitByDept = 'DEPT';
export const SplitByTable = 'TABLE';
export const SplitByProduct = 'PRODUCT';

const SplitByNameTable = {
  [SplitByCompany]: '会社ごと',
  [SplitByPeriod]: '会計期ごと',
  [SplitByDept]: '部門ごと',
  [SplitByTable]: 'テーブルごと',
  [SplitByProduct]: '品目ごと',
};
export function SplitByName(s) {
  return SplitByNameTable[s] ?? String(s ?? '');
}

/* ジョブの種類 */
export const JobConsolImport = 'CONSOL_IMPORT';
export const JobConsolInterco = 'CONSOL_INTERCO';
export const JobBiExport = 'BI_EXPORT';
export const JobTrialBalance = 'TRIAL_BALANCE';
export const JobMrp = 'MRP';
export const JobProjectCost = 'PROJECT_COST';

/* 工事 : 経営事項審査 */
export const OrderPrime = 'PRIME';
export const OrderSub = 'SUB';

const OrderTypeNameTable = {
  [OrderPrime]: '元請',
  [OrderSub]: '下請',
};
export function OrderTypeName(s) {
  return OrderTypeNameTable[s] ?? String(s ?? '');
}
export const KsnDraft = 'DRAFT';
export const KsnCalculated = 'CALCULATED';
export const KsnSubmitted = 'SUBMITTED';

const KeishinStatusNameTable = {
  [KsnDraft]: '作成中',
  [KsnCalculated]: '試算済',
  [KsnSubmitted]: '提出済',
};
export function KeishinStatusName(s) {
  return KeishinStatusNameTable[s] ?? String(s ?? '');
}

/* 技術者の区分 */
export const GradeL1 = 'L1';
export const GradeL2 = 'L2';
export const GradeL3 = 'L3';
export const GradeL4 = 'L4';
export const GradeL5 = 'L5';
export const GradeL6 = 'L6';

const EngineerGradeNameTable = {
  [GradeL1]: '1級監理受講者',
  [GradeL2]: '1級技術者',
  [GradeL3]: '監理技術者補佐',
  [GradeL4]: '登録基幹技能者',
  [GradeL5]: '2級技術者',
  [GradeL6]: 'その他技術者',
};
export function EngineerGradeName(s) {
  return EngineerGradeNameTable[s] ?? String(s ?? '');
}

/* 評点換算表の種類 */
export const RuleX1Sales = 'X1_SALES';
export const RuleX2Capital = 'X2_CAPITAL';
export const RuleX2Profit = 'X2_PROFIT';
export const RuleYScore = 'Y_SCORE';
export const RuleZEngineer = 'Z_ENGINEER';
export const RuleZSales = 'Z_SALES';
export const RuleEngineer = 'ENGINEER';
export const RuleWItem = 'W_ITEM';

/* 工事 : 積算 */
export const EstDraft = 'DRAFT';
export const EstFixed = 'FIXED';
export const EstCanceled = 'CANCELED';

const EstimateStatusNameTable = {
  [EstDraft]: '作成中',
  [EstFixed]: '確定',
  [EstCanceled]: '取消',
};
export function EstimateStatusName(s) {
  return EstimateStatusNameTable[s] ?? String(s ?? '');
}

/* 発注書・請書 */
export const SendPrint = 'PRINT';
export const SendMail = 'MAIL';
export const SendEmail = 'EMAIL';
export const SendFax = 'FAX';
export const SendEdi = 'EDI';

const SendMethodNameTable = {
  [SendPrint]: '印刷して手渡し',
  [SendMail]: '郵送',
  [SendEmail]: 'メール',
  [SendFax]: 'FAX',
  [SendEdi]: 'EDI',
};
export function SendMethodName(s) {
  return SendMethodNameTable[s] ?? String(s ?? '');
}
export const AccWaiting = 'WAITING';
export const AccReceived = 'RECEIVED';
export const AccRejected = 'REJECTED';
export const AccWaived = 'WAIVED';

const AcceptanceStatusNameTable = {
  [AccWaiting]: '未受領',
  [AccReceived]: '受領済',
  [AccRejected]: '差戻し',
  [AccWaived]: '省略',
};
export function AcceptanceStatusName(s) {
  return AcceptanceStatusNameTable[s] ?? String(s ?? '');
}
export const RecvPaper = 'PAPER';
export const RecvEmail = 'EMAIL';
export const RecvFax = 'FAX';
export const RecvSeal = 'SEAL';

const ReceiveMethodNameTable = {
  [RecvPaper]: '紙',
  [RecvEmail]: 'メール',
  [RecvFax]: 'FAX',
  [RecvSeal]: '押印済PDF',
};
export function ReceiveMethodName(s) {
  return ReceiveMethodNameTable[s] ?? String(s ?? '');
}

/* 製造 : 生産管理 */
export const PlanDraft = 'DRAFT';
export const PlanFixed = 'FIXED';
export const PlanClosed = 'CLOSED';

const PlanStatusNameTable = {
  [PlanDraft]: '作成中',
  [PlanFixed]: '確定',
  [PlanClosed]: '完了',
};
export function PlanStatusName(s) {
  return PlanStatusNameTable[s] ?? String(s ?? '');
}
export const BucketDay = 'DAY';
export const BucketWeek = 'WEEK';
export const BucketMonth = 'MONTH';

const BucketNameTable = {
  [BucketDay]: '日次',
  [BucketWeek]: '週次',
  [BucketMonth]: '月次',
};
export function BucketName(s) {
  return BucketNameTable[s] ?? String(s ?? '');
}
export const DemandOrder = 'ORDER';
export const DemandForecast = 'FORECAST';
export const DemandSafety = 'SAFETY';

const DemandTypeNameTable = {
  [DemandOrder]: '受注',
  [DemandForecast]: '見込',
  [DemandSafety]: '安全在庫',
};
export function DemandTypeName(s) {
  return DemandTypeNameTable[s] ?? String(s ?? '');
}
export const SourceMake = 'MAKE';
export const SourceBuy = 'BUY';
export const SourceSubcon = 'SUBCON';

const SourceTypeNameTable = {
  [SourceMake]: '自社製造',
  [SourceBuy]: '購買',
  [SourceSubcon]: '外注加工',
};
export function SourceTypeName(s) {
  return SourceTypeNameTable[s] ?? String(s ?? '');
}
export const SupplyFree = 'FREE';
export const SupplyPaid = 'PAID';
export const SupplyNone = 'NONE';

const SupplyTypeNameTable = {
  [SupplyFree]: '無償支給',
  [SupplyPaid]: '有償支給',
  [SupplyNone]: '支給なし',
};
export function SupplyTypeName(s) {
  return SupplyTypeNameTable[s] ?? String(s ?? '');
}
export const SbcDraft = 'DRAFT';
export const SbcOrdered = 'ORDERED';
export const SbcSupplied = 'SUPPLIED';
export const SbcReceived = 'RECEIVED';
export const SbcClosed = 'CLOSED';
export const SbcCanceled = 'CANCELED';

const SubcontractStatusNameTable = {
  [SbcDraft]: '作成中',
  [SbcOrdered]: '発注済',
  [SbcSupplied]: '支給済',
  [SbcReceived]: '受入済',
  [SbcClosed]: '完了',
  [SbcCanceled]: '取消',
};
export function SubcontractStatusName(s) {
  return SubcontractStatusNameTable[s] ?? String(s ?? '');
}
export const MrpRunning = 'RUNNING';
export const MrpDone = 'DONE';
export const MrpFailed = 'FAILED';

/*============================================================
 * 製造小売 (SPA)
 *==========================================================*/

/*--- 店舗の種類 ---*/
export const StoreDirect = 'DIRECT';
export const StoreFc = 'FC';
export const StoreEc = 'EC';
export const StoreOutlet = 'OUTLET';

const StoreTypeNameTable = {
  [StoreDirect]: '直営',
  [StoreFc]: 'フランチャイズ',
  [StoreEc]: 'ネット',
  [StoreOutlet]: 'アウトレット',
};
export function StoreTypeName(s) {
  return StoreTypeNameTable[s] ?? String(s ?? '');
}
export const StoreTypes = [
  { value: StoreDirect, label: '直営' },
  { value: StoreFc, label: 'フランチャイズ' },
  { value: StoreEc, label: 'ネット' },
  { value: StoreOutlet, label: 'アウトレット' },
];

/*--- 店舗在庫の動き ---*/
export const SMoveShip = 'SHIP';
export const SMoveTransfer = 'TRANSFER';
export const SMoveSale = 'SALE';
export const SMoveReturn = 'RETURN';
export const SMoveAdjust = 'ADJUST';

const StoreMoveTypeNameTable = {
  [SMoveShip]: '本部出荷',
  [SMoveTransfer]: '店舗間移動',
  [SMoveSale]: '店頭売上',
  [SMoveReturn]: '本部返品',
  [SMoveAdjust]: '棚卸調整',
};
export function StoreMoveTypeName(s) {
  return StoreMoveTypeNameTable[s] ?? String(s ?? '');
}

/** 販売計画から生産計画へ渡したことを表す需要区分。 */
export const DemandSalesPlan = 'SALES_PLAN';

/*--- 製造原価を商品原価へ引き継ぐ方法 ---*/
export const CostMethodLatest = 'LATEST';
export const CostMethodAverage = 'AVERAGE';

const CostMethodNameTable = {
  [CostMethodLatest]: '直近ロット',
  [CostMethodAverage]: '加重平均',
};
export function CostMethodName(s) {
  return CostMethodNameTable[s] ?? String(s ?? '');
}

export const CfgSpaSellThroughWarn = 'SPA_SELLTHROUGH_WARN';
export const CfgSpaCostMethod = 'SPA_COST_METHOD';
export const CfgSpaPlanUseSafety = 'SPA_PLAN_USE_SAFETY';
export const CfgSpaStockAccount = 'SPA_STOCK_ACCOUNT';

/*============================================================
 * 導入残高
 *==========================================================*/

export const OpeningDraft = 'DRAFT';
export const OpeningFixed = 'FIXED';

const OpeningStatusNameTable = {
  [OpeningDraft]: '作成中',
  [OpeningFixed]: '確定',
};
export function OpeningStatusName(s) {
  return OpeningStatusNameTable[s] ?? String(s ?? '');
}

/*--- 補助明細の種類。画面のタブと検算の単位がこれで揃う ---*/
export const OpeningAccount = 'ACCOUNT';
export const OpeningAr = 'AR';
export const OpeningAp = 'AP';
export const OpeningStock = 'STOCK';
export const OpeningNote = 'NOTE';
export const OpeningProject = 'PROJECT';
export const OpeningLot = 'LOT';

const OpeningSectionNameTable = {
  [OpeningAccount]: '科目残高',
  [OpeningAr]: '売掛金',
  [OpeningAp]: '買掛金',
  [OpeningStock]: '在庫',
  [OpeningNote]: '手形・でんさい',
  [OpeningProject]: '工事',
  [OpeningLot]: '製造ロット',
};
export function OpeningSectionName(s) {
  return OpeningSectionNameTable[s] ?? String(s ?? '');
}

/*--- 手形の向き ---*/
export const NoteReceive = 'RECEIVE';
export const NotePay = 'PAY';

const NoteDirectionNameTable = {
  [NoteReceive]: '受取',
  [NotePay]: '支払',
};
export function NoteDirectionName(s) {
  return NoteDirectionNameTable[s] ?? String(s ?? '');
}

export const CfgOpeningTolerance = 'OPENING_TOLERANCE';
export const CfgOpeningStrict = 'OPENING_STRICT';

/*============================================================
 * デモデータの切替
 *==========================================================*/

export const DemoNone = 'NONE';
export const DemoStandard = 'STANDARD';
export const DemoConstruction = 'CONSTRUCTION';

const DemoModeNameTable = {
  [DemoNone]: 'データ無し (本番開始)',
  [DemoStandard]: '総合デモ',
  [DemoConstruction]: '建設業 (業種別)',
};
export function DemoModeName(s) {
  return DemoModeNameTable[s] ?? String(s ?? '');
}

export const DemoActionClear = 'CLEAR';
export const DemoActionApply = 'APPLY';

export const CfgDemoMode = 'DEMO_MODE';
export const CfgDemoConstType = 'DEMO_CONST_TYPE';
export const CfgDemoClearKeyword = 'DEMO_CLEAR_KEYWORD';
