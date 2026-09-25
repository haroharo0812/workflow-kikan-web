/**
 * 導入残高の画面が使う、画面だけの計算。
 *
 * .jsx はテスト (node --test) から読み込めないので、
 * 素の JavaScript として確かめたいものはここに置く。
 */

/** タブの並び。C# 版 (WinForms / Razor) と揃える。 */
export const OPENING_TABS = [
  { key: 'ACCOUNT', label: '科目残高' },
  { key: 'AR', label: '売掛金' },
  { key: 'AP', label: '買掛金' },
  { key: 'STOCK', label: '在庫' },
  { key: 'NOTE', label: '手形・でんさい' },
  { key: 'PROJECT', label: '工事' },
  { key: 'LOT', label: '製造ロット' },
];

/** タブごとの明細を、まとめて読んだ結果から取り出す。 */
export function linesOf(detail, tab) {
  if (!detail) return [];
  switch (tab) {
    case 'ACCOUNT': return detail.accounts ?? [];
    case 'AR': return detail.receivables ?? [];
    case 'AP': return detail.payables ?? [];
    case 'STOCK': return detail.stocks ?? [];
    case 'NOTE': return detail.notes ?? [];
    case 'PROJECT': return detail.projects ?? [];
    case 'LOT': return detail.lots ?? [];
    default: return [];
  }
}

/** タブごとの保存先 (PUT の末尾)。 */
export function savePathOf(tab) {
  switch (tab) {
    case 'ACCOUNT': return 'accounts';
    case 'AR': return 'receivables';
    case 'AP': return 'payables';
    case 'STOCK': return 'stocks';
    case 'NOTE': return 'notes';
    case 'PROJECT': return 'projects';
    case 'LOT': return 'lots';
    default: return null;
  }
}

/** タブごとの空行。新しい行を足すときの初期値。 */
export function blankLine(tab, batch) {
  switch (tab) {
    case 'ACCOUNT':
      return { accountCode: '', deptCode: '', debitAmount: 0, creditAmount: 0, remarks: '' };
    case 'AR':
      return {
        partnerCode: '', accountCode: '1140', deptCode: '',
        documentNo: '', documentDate: null, dueDate: null, amount: 0, remarks: '',
      };
    case 'AP':
      return {
        partnerCode: '', accountCode: '2110', deptCode: '',
        documentNo: '', documentDate: null, dueDate: null, amount: 0, remarks: '',
      };
    case 'STOCK':
      return {
        productCode: '', stockState: 'FINISHED', storeCode: '', accountCode: '1350', deptCode: '',
        quantity: 0, unitCost: 0, amount: 0, remarks: '',
      };
    case 'NOTE':
      return {
        noteDirection: 'RECEIVE', noteType: 'PROMISSORY', noteNo: '', partnerCode: '',
        accountCode: '1145', deptCode: '', issueDate: null,
        dueDate: batch?.openingDate ?? null, bankName: '', amount: 0, remarks: '',
      };
    case 'PROJECT':
      return {
        projectCode: '', projectName: '', partnerCode: '', constTypeCode: '', deptCode: '',
        startDate: null, endDate: null, contractAmount: 0, budgetAmount: 0,
        costToDate: 0, progressAmount: 0, billedAmount: 0, accountCode: '1310', remarks: '',
      };
    case 'LOT':
      return {
        lotNo: '', productCode: '', deptCode: '', plannedQty: 0, completedQty: 0,
        materialCost: 0, laborCost: 0, overheadCost: 0, startDate: null,
        accountCode: '1330', remarks: '',
      };
    default:
      return {};
  }
}

/** 仕掛ロットの原価の合計。入力しながら見せる。 */
export function lotTotal(line) {
  return Number(line?.materialCost ?? 0) + Number(line?.laborCost ?? 0) + Number(line?.overheadCost ?? 0);
}

/**
 * 工事の 4 つの数字から、読みかたを 1 行添える。
 * 原価の進みが出来高の進みより大きいと、このままなら赤字になる。
 */
export function projectJudge(line) {
  if (!line) return { text: '', warn: false };

  const contract = Number(line.contractAmount ?? 0);
  const budget = Number(line.budgetAmount ?? 0);
  const costRate = budget ? Math.round((Number(line.costToDate ?? 0) * 1000) / budget) / 10 : 0;
  const progressRate = contract ? Math.round((Number(line.progressAmount ?? 0) * 1000) / contract) / 10 : 0;
  const unbilled = Number(line.progressAmount ?? 0) - Number(line.billedAmount ?? 0);
  const warn = budget > 0 && contract > 0 && costRate > progressRate + 10;

  let text = warn
    ? `原価 ${costRate.toFixed(1)}% > 出来高 ${progressRate.toFixed(1)}%`
    : `原価 ${costRate.toFixed(1)}% / 出来高 ${progressRate.toFixed(1)}%`;

  if (unbilled > 0) text += ` / 未請求 ${unbilled.toLocaleString('ja-JP')}`;

  return { text, warn, costRate, progressRate, unbilled };
}

/** 検算の結果を 1 行で説明する。 */
export function checkSummary(check) {
  if (!check) return '';

  const base = check.summary ?? '';
  return check.tolerance > 0
    ? `${base} (許容差 ${Number(check.tolerance).toLocaleString('ja-JP')} 円)`
    : base;
}
