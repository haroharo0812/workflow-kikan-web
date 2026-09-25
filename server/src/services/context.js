/**
 * 1 回のリクエストで使うサービス一式。
 *
 * C# 版の Session に対応する。会社を切り替えると接続先が変わるため、
 * 会社ごとにここで組み直す。会社をまたぐもの (統制データベース) は
 * 会社が変わっても作り直さない。
 */

import { dbFor } from '../db/companies.js';
import { AuditService } from './audit.js';
import { AuthService } from './auth.js';
import { FeatureService } from './features.js';
import { MasterService } from './master.js';
import { ExpenseService } from './expense.js';
import { GeneralRequestService } from './general-request.js';
import { JournalService } from './journal.js';
import { ExpenseJournalService } from './expense-journal.js';
import { PaymentService } from './payment.js';
import { ReportService } from './report.js';
import { ClosingService } from './closing.js';
import { QuotationService } from './quotation.js';
import { PurchaseOrderService } from './purchase-order.js';
import { EdiService } from './edi.js';
import { ProductService } from './product.js';
import { SalesQuotationService } from './sales-quotation.js';
import { InvoiceService } from './invoice.js';
import { ReceiptService } from './receipt.js';
import { ProjectService } from './project.js';
import { ProjectLaborService } from './project-labor.js';
import { ProjectBudgetService } from './project-budget.js';
import { AllocationService } from './allocation.js';
import { EstimateService } from './estimate.js';
import { KeishinService } from './keishin.js';
import { OrderAcceptanceService } from './acceptance.js';
import { InventoryService } from './inventory.js';
import { ManufacturingService } from './manufacturing.js';
import { ProductionService } from './production.js';
import { EmployeeService } from './employee.js';
import { PayrollService } from './payroll.js';
import { AssignmentService } from './assignment.js';
import { BudgetService } from './budget.js';
import { ManagementService } from './management.js';
import { LayoutService } from './layout.js';
import { EbImportService } from './eb-import.js';
import { DbStatService } from './db-stat.js';
import { SpaService } from './spa.js';
import { OpeningService } from './opening.js';
import { DemoDataService } from './demo-data.js';
import { BiExportService } from './bi-export.js';
import { TaxReturnService } from './tax-return.js';
import { BulletinService } from './bulletin.js';
import { TaskService } from './task.js';
import { CompanyService } from './company.js';
import { ConsolidationService } from './consolidation.js';
import { GroupBiService } from './group-bi.js';
import { ClusterService } from './cluster.js';
import { NoteService } from './note.js';
import { DueScheduleService } from './due-schedule.js';
import { DetailSearchService } from './detail-search.js';
import { JobRunner } from './job-runner.js';
import { config } from '../config.js';

/** 会社ごとのサービスの入れ物。会社コードで使い回す。 */
const cache = new Map();

export function servicesFor(company) {
  const key = `${company.serverName ?? ''}|${company.databaseName}`;
  let s = cache.get(key);
  if (s) return s;

  const db = dbFor(company);
  const audit = new AuditService(db);
  const master = new MasterService(db, audit);
  const expense = new ExpenseService(db, audit, master);
  const report = new ReportService(db, master);
  const quotation = new QuotationService(db, audit, master);
  const order = new PurchaseOrderService(db, audit, master, quotation);
  const product = new ProductService(db, audit, master);
  const invoice = new InvoiceService(db, audit, master);
  const salesQuotation = new SalesQuotationService(db, audit, master, product);
  const inventory = new InventoryService(db, audit);
  const employee = new EmployeeService(db, audit);
  const receipt = new ReceiptService(db, audit, master, invoice);
  const cluster = new ClusterService();

  // 会社そのもの (m_company の 1 行) はここに入れない。
  // req.ctx へ展開したときに req.ctx.company を上書きしてしまうため
  // (グループ会社マスタのサービスは companyMaster という別の名前にしてある)。
  s = {
    db,
    audit,
    master,
    auth: new AuthService(db, audit),
    features: new FeatureService(db, audit),
    expense,
    general: new GeneralRequestService(db, audit, master),
    journal: new JournalService(db, audit, master),
    expenseJournal: new ExpenseJournalService(db, audit, expense, master),
    payment: new PaymentService(db, audit, master, config),
    report,
    closing: new ClosingService(db, audit, master, report),
    quotation,
    order,
    edi: new EdiService(db, audit, master, order, config.smtp),
    product,
    salesQuotation,
    invoice,
    receipt,
    project: new ProjectService(db, audit, master),
    projectLabor: new ProjectLaborService(db, audit, master),
    projectBudget: new ProjectBudgetService(db, audit, master),
    allocation: new AllocationService(db, audit, master),
    estimate: new EstimateService(db, audit, master),
    keishin: new KeishinService(db, audit, master),
    acceptance: new OrderAcceptanceService(db, audit, master),
    inventory,
    manufacturing: new ManufacturingService(db, audit, master, product),
    production: new ProductionService(db, audit, master, product, inventory),
    employee,
    payroll: new PayrollService(db, audit, master, employee),
    assignment: new AssignmentService(db, audit, master),
    budget: new BudgetService(db, audit, master),
    management: new ManagementService(db, master),
    layout: new LayoutService(db, audit),
    ebImport: new EbImportService(db, audit, master, invoice, receipt),
    dbStat: new DbStatService(db, audit, master),
    biExport: new BiExportService(db, audit, master),
    taxReturn: new TaxReturnService(db, audit, master, report),
    bulletin: new BulletinService(db, audit),
    task: new TaskService(db, audit),
    note: new NoteService(db, audit, master),
    dueSchedule: new DueScheduleService(db, master),
    detailSearch: new DetailSearchService(db, master),
    companyMaster: new CompanyService(audit),
    consolidation: new ConsolidationService(db, audit, master),
    groupBi: new GroupBiService(),
    cluster,
    jobRunner: new JobRunner(cluster),

    /*--- 製造小売 (SPA)・導入残高 ---*/
    spa: new SpaService(db, audit),
    opening: new OpeningService(db, audit),
  };

  /* デモデータの切替は、建設業のデモを作るのに工事・実行予算・仕訳を使う。
     ここで渡さないと、消すことはできても入れ直すことができない */
  s.demoData = new DemoDataService(db, audit, {
    project: s.project,
    projectBudget: s.projectBudget,
    journal: s.journal,
  });

  cache.set(key, s);
  return s;
}

/** 会社の定義が変わったとき (保守画面での編集後) に作り直させる。 */
export function forgetServices() {
  cache.clear();
}
