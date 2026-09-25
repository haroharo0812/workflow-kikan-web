/**
 * 建設業 29 業種のデモの内容。
 *
 * 建設業法が定める許可業種は、一式 2 (土木一式・建築一式) と専門 27 の 29 業種。
 * 業種ごとに、その業種らしい工事名と実行予算の内訳を持たせてある。
 * 「とび・土工」で内装の予算が出てくるようなデモでは、
 * 見せられた側が中身を信用しない。
 *
 * C# 版の Models/DemoData.cs (ConstructionDemoPresets) から機械的に起こしている。
 * 手で書き換えない。食い違うと、2 つの版で違うデモが入る。
 * テスト tests/demo-data.test.js が、両方のファイルを読んで突き合わせている。
 *   生成元 : src/ExpenseAccounting.Core/Models/DemoData.cs
 */

/** 業種コード順に並べた 29 件。 */
export const CONSTRUCTION_PRESETS = [
  {
    constTypeCode: '01',
    constTypeName: '土木一式工事',
    projects: [
      {
        name: '市道〇〇線 道路改良工事',
        contract: 48300000,
        budget: [
          { category: 'MATERIAL', item: '再生砕石', quantity: 1800, unitName: 't', unitPrice: 2400 },
          { category: 'SUBCON', item: '土工・掘削一式', quantity: 1, unitName: '式', unitPrice: 18500000 },
          { category: 'LABOR', item: '土木作業員', quantity: 620, unitName: '人工', unitPrice: 24000 },
          { category: 'EXPENSE', item: '重機損料 (バックホウ)', quantity: 120, unitName: '日', unitPrice: 38000 },
        ],
      },
      {
        name: '〇〇川 護岸補修工事',
        contract: 42000000,
        budget: [
          { category: 'MATERIAL', item: 'コンクリートブロック', quantity: 950, unitName: '個', unitPrice: 8600 },
          { category: 'SUBCON', item: '護岸据付一式', quantity: 1, unitName: '式', unitPrice: 9800000 },
          { category: 'LABOR', item: '土木作業員', quantity: 280, unitName: '人工', unitPrice: 24000 },
          { category: 'EXPENSE', item: '仮設・交通誘導', quantity: 1, unitName: '式', unitPrice: 3200000 },
        ],
      },
      {
        name: '下水道管渠 布設工事',
        contract: 23400000,
        budget: [
          { category: 'MATERIAL', item: '塩ビ管 φ250', quantity: 820, unitName: 'm', unitPrice: 6800 },
          { category: 'SUBCON', item: '推進工事一式', quantity: 1, unitName: '式', unitPrice: 7600000 },
          { category: 'LABOR', item: '土木作業員', quantity: 210, unitName: '人工', unitPrice: 24000 },
          { category: 'EXPENSE', item: '路面復旧・残土処分', quantity: 1, unitName: '式', unitPrice: 2900000 },
        ],
      },
    ],
  },
  {
    constTypeCode: '02',
    constTypeName: '建築一式工事',
    projects: [
      {
        name: '〇〇マンション 新築工事',
        contract: 420000000,
        budget: [
          { category: 'SUBCON', item: '躯体工事一式', quantity: 1, unitName: '式', unitPrice: 148000000 },
          { category: 'SUBCON', item: '仕上工事一式', quantity: 1, unitName: '式', unitPrice: 96000000 },
          { category: 'MATERIAL', item: '建築資材一式', quantity: 1, unitName: '式', unitPrice: 62000000 },
          { category: 'EXPENSE', item: '現場経費・仮設', quantity: 1, unitName: '式', unitPrice: 34000000 },
        ],
      },
      {
        name: '〇〇工場 増築工事',
        contract: 168000000,
        budget: [
          { category: 'SUBCON', item: '鉄骨建方一式', quantity: 1, unitName: '式', unitPrice: 54000000 },
          { category: 'MATERIAL', item: '建築資材一式', quantity: 1, unitName: '式', unitPrice: 38000000 },
          { category: 'LABOR', item: '現場管理・職員', quantity: 340, unitName: '人工', unitPrice: 32000 },
          { category: 'EXPENSE', item: '現場経費・仮設', quantity: 1, unitName: '式', unitPrice: 14500000 },
        ],
      },
      {
        name: '〇〇店舗 改修工事',
        contract: 58000000,
        budget: [
          { category: 'SUBCON', item: '内外装改修一式', quantity: 1, unitName: '式', unitPrice: 22000000 },
          { category: 'MATERIAL', item: '建築資材一式', quantity: 1, unitName: '式', unitPrice: 12400000 },
          { category: 'LABOR', item: '現場管理・職員', quantity: 120, unitName: '人工', unitPrice: 32000 },
          { category: 'EXPENSE', item: '養生・廃材処分', quantity: 1, unitName: '式', unitPrice: 4100000 },
        ],
      },
    ],
  },
  {
    constTypeCode: '03',
    constTypeName: '大工工事',
    projects: [
      {
        name: '〇〇邸 木造住宅 建方工事',
        contract: 18600000,
        budget: [
          { category: 'MATERIAL', item: '構造材 (集成材)', quantity: 1, unitName: '式', unitPrice: 6800000 },
          { category: 'LABOR', item: '大工', quantity: 220, unitName: '人工', unitPrice: 26000 },
          { category: 'SUBCON', item: 'プレカット加工', quantity: 1, unitName: '式', unitPrice: 2400000 },
          { category: 'EXPENSE', item: '揚重・運搬', quantity: 1, unitName: '式', unitPrice: 680000 },
        ],
      },
      {
        name: '〇〇集会所 木造軸組工事',
        contract: 12400000,
        budget: [
          { category: 'MATERIAL', item: '構造材・羽柄材', quantity: 1, unitName: '式', unitPrice: 4200000 },
          { category: 'LABOR', item: '大工', quantity: 150, unitName: '人工', unitPrice: 26000 },
          { category: 'EXPENSE', item: '仮設足場', quantity: 1, unitName: '式', unitPrice: 620000 },
          { category: 'SUBCON', item: '金物取付', quantity: 1, unitName: '式', unitPrice: 480000 },
        ],
      },
      {
        name: '〇〇ビル 造作工事',
        contract: 8900000,
        budget: [
          { category: 'MATERIAL', item: '造作材・合板', quantity: 1, unitName: '式', unitPrice: 2600000 },
          { category: 'LABOR', item: '大工', quantity: 120, unitName: '人工', unitPrice: 26000 },
          { category: 'EXPENSE', item: '現場経費', quantity: 1, unitName: '式', unitPrice: 420000 },
          { category: 'SUBCON', item: '建具取付', quantity: 1, unitName: '式', unitPrice: 640000 },
        ],
      },
    ],
  },
  {
    constTypeCode: '04',
    constTypeName: '左官工事',
    projects: [
      {
        name: '〇〇ビル 外壁モルタル工事',
        contract: 14200000,
        budget: [
          { category: 'MATERIAL', item: 'セメント・砂・混和材', quantity: 1, unitName: '式', unitPrice: 3100000 },
          { category: 'LABOR', item: '左官工', quantity: 180, unitName: '人工', unitPrice: 25000 },
          { category: 'EXPENSE', item: '足場・養生', quantity: 1, unitName: '式', unitPrice: 1800000 },
          { category: 'SUBCON', item: '下地補修', quantity: 1, unitName: '式', unitPrice: 1200000 },
        ],
      },
      {
        name: '〇〇邸 珪藻土仕上工事',
        contract: 4600000,
        budget: [
          { category: 'MATERIAL', item: '珪藻土・下地材', quantity: 1, unitName: '式', unitPrice: 1150000 },
          { category: 'LABOR', item: '左官工', quantity: 62, unitName: '人工', unitPrice: 25000 },
          { category: 'EXPENSE', item: '養生・清掃', quantity: 1, unitName: '式', unitPrice: 280000 },
          { category: 'SUBCON', item: '下地処理', quantity: 1, unitName: '式', unitPrice: 320000 },
        ],
      },
      {
        name: '〇〇倉庫 土間コンクリート工事',
        contract: 12000000,
        budget: [
          { category: 'MATERIAL', item: '生コンクリート', quantity: 320, unitName: 'm3', unitPrice: 16800 },
          { category: 'LABOR', item: '左官工', quantity: 96, unitName: '人工', unitPrice: 25000 },
          { category: 'EXPENSE', item: 'ポンプ車・打設機械', quantity: 1, unitName: '式', unitPrice: 980000 },
          { category: 'SUBCON', item: '金ごて仕上', quantity: 1, unitName: '式', unitPrice: 620000 },
        ],
      },
    ],
  },
  {
    constTypeCode: '05',
    constTypeName: 'とび・土工・コンクリート工事',
    projects: [
      {
        name: '〇〇ビル 仮設足場工事',
        contract: 16400000,
        budget: [
          { category: 'MATERIAL', item: '枠組足場材 (リース)', quantity: 6, unitName: '月', unitPrice: 1180000 },
          { category: 'LABOR', item: 'とび工', quantity: 210, unitName: '人工', unitPrice: 27000 },
          { category: 'EXPENSE', item: '運搬・揚重', quantity: 1, unitName: '式', unitPrice: 1400000 },
          { category: 'SUBCON', item: '安全設備設置', quantity: 1, unitName: '式', unitPrice: 860000 },
        ],
      },
      {
        name: '〇〇工場 基礎コンクリート工事',
        contract: 34000000,
        budget: [
          { category: 'MATERIAL', item: '生コンクリート', quantity: 780, unitName: 'm3', unitPrice: 17200 },
          { category: 'LABOR', item: 'とび・土工', quantity: 320, unitName: '人工', unitPrice: 26000 },
          { category: 'SUBCON', item: '型枠工事一式', quantity: 1, unitName: '式', unitPrice: 5800000 },
          { category: 'EXPENSE', item: 'ポンプ車・機械損料', quantity: 1, unitName: '式', unitPrice: 2100000 },
        ],
      },
      {
        name: '〇〇造成地 土工事',
        contract: 22600000,
        budget: [
          { category: 'SUBCON', item: '掘削・埋戻し一式', quantity: 1, unitName: '式', unitPrice: 8400000 },
          { category: 'LABOR', item: '土工', quantity: 240, unitName: '人工', unitPrice: 24000 },
          { category: 'EXPENSE', item: '重機損料・残土処分', quantity: 1, unitName: '式', unitPrice: 4200000 },
          { category: 'MATERIAL', item: '路盤材', quantity: 620, unitName: 't', unitPrice: 2300 },
        ],
      },
    ],
  },
  {
    constTypeCode: '06',
    constTypeName: '石工事',
    projects: [
      {
        name: '〇〇庁舎 外構石張り工事',
        contract: 11800000,
        budget: [
          { category: 'MATERIAL', item: '御影石 (本磨き)', quantity: 380, unitName: 'm2', unitPrice: 14500 },
          { category: 'LABOR', item: '石工', quantity: 96, unitName: '人工', unitPrice: 27000 },
          { category: 'EXPENSE', item: '運搬・揚重', quantity: 1, unitName: '式', unitPrice: 620000 },
          { category: 'SUBCON', item: '下地モルタル', quantity: 1, unitName: '式', unitPrice: 480000 },
        ],
      },
      {
        name: '〇〇公園 石積み擁壁工事',
        contract: 10000000,
        budget: [
          { category: 'MATERIAL', item: '間知石', quantity: 420, unitName: '個', unitPrice: 9800 },
          { category: 'LABOR', item: '石工', quantity: 78, unitName: '人工', unitPrice: 27000 },
          { category: 'EXPENSE', item: '重機損料', quantity: 26, unitName: '日', unitPrice: 34000 },
          { category: 'SUBCON', item: '基礎コンクリート', quantity: 1, unitName: '式', unitPrice: 680000 },
        ],
      },
      {
        name: '〇〇寺 石碑据付工事',
        contract: 3200000,
        budget: [
          { category: 'MATERIAL', item: '墓石材・基礎材', quantity: 1, unitName: '式', unitPrice: 1180000 },
          { category: 'LABOR', item: '石工', quantity: 28, unitName: '人工', unitPrice: 27000 },
          { category: 'EXPENSE', item: 'クレーン運搬', quantity: 1, unitName: '式', unitPrice: 340000 },
          { category: 'SUBCON', item: '彫刻加工', quantity: 1, unitName: '式', unitPrice: 420000 },
        ],
      },
    ],
  },
  {
    constTypeCode: '07',
    constTypeName: '屋根工事',
    projects: [
      {
        name: '〇〇マンション 屋上防水改修工事',
        contract: 19600000,
        budget: [
          { category: 'MATERIAL', item: '塩ビシート防水材', quantity: 1420, unitName: 'm2', unitPrice: 4800 },
          { category: 'LABOR', item: '屋根工', quantity: 140, unitName: '人工', unitPrice: 25000 },
          { category: 'EXPENSE', item: '足場・揚重', quantity: 1, unitName: '式', unitPrice: 1600000 },
          { category: 'SUBCON', item: '既存撤去・下地調整', quantity: 1, unitName: '式', unitPrice: 2200000 },
        ],
      },
      {
        name: '〇〇邸 瓦葺替工事',
        contract: 5800000,
        budget: [
          { category: 'MATERIAL', item: '和瓦・葺材', quantity: 1, unitName: '式', unitPrice: 1900000 },
          { category: 'LABOR', item: '屋根工', quantity: 62, unitName: '人工', unitPrice: 25000 },
          { category: 'EXPENSE', item: '仮設足場・養生', quantity: 1, unitName: '式', unitPrice: 620000 },
          { category: 'SUBCON', item: '既存瓦撤去・処分', quantity: 1, unitName: '式', unitPrice: 540000 },
        ],
      },
      {
        name: '〇〇工場 折板屋根改修工事',
        contract: 13400000,
        budget: [
          { category: 'MATERIAL', item: 'ガルバリウム折板', quantity: 1860, unitName: 'm2', unitPrice: 3400 },
          { category: 'LABOR', item: '屋根工', quantity: 98, unitName: '人工', unitPrice: 25000 },
          { category: 'EXPENSE', item: '高所作業車', quantity: 32, unitName: '日', unitPrice: 42000 },
          { category: 'SUBCON', item: '断熱材施工', quantity: 1, unitName: '式', unitPrice: 1100000 },
        ],
      },
    ],
  },
  {
    constTypeCode: '08',
    constTypeName: '電気工事',
    projects: [
      {
        name: '〇〇ビル 受変電設備更新工事',
        contract: 62000000,
        budget: [
          { category: 'MATERIAL', item: 'キュービクル (6.6kV)', quantity: 2, unitName: '台', unitPrice: 9800000 },
          { category: 'MATERIAL', item: '高圧ケーブル・盤材', quantity: 1, unitName: '式', unitPrice: 8600000 },
          { category: 'LABOR', item: '電気工', quantity: 380, unitName: '人工', unitPrice: 28000 },
          { category: 'SUBCON', item: '試験・調整', quantity: 1, unitName: '式', unitPrice: 3200000 },
        ],
      },
      {
        name: '〇〇工場 動力幹線工事',
        contract: 28400000,
        budget: [
          { category: 'MATERIAL', item: '電線・ケーブル類', quantity: 1, unitName: '式', unitPrice: 7200000 },
          { category: 'MATERIAL', item: '配管・付属材', quantity: 1, unitName: '式', unitPrice: 3400000 },
          { category: 'LABOR', item: '電気工', quantity: 260, unitName: '人工', unitPrice: 28000 },
          { category: 'EXPENSE', item: '高所作業車・揚重', quantity: 1, unitName: '式', unitPrice: 1400000 },
        ],
      },
      {
        name: '〇〇店舗 照明LED化工事',
        contract: 9600000,
        budget: [
          { category: 'MATERIAL', item: 'LED照明器具', quantity: 420, unitName: '台', unitPrice: 12600 },
          { category: 'LABOR', item: '電気工', quantity: 76, unitName: '人工', unitPrice: 28000 },
          { category: 'SUBCON', item: '既存器具撤去・処分', quantity: 1, unitName: '式', unitPrice: 480000 },
          { category: 'EXPENSE', item: '高所作業車', quantity: 14, unitName: '日', unitPrice: 38000 },
        ],
      },
    ],
  },
  {
    constTypeCode: '09',
    constTypeName: '管工事',
    projects: [
      {
        name: '〇〇ビル 空調設備更新工事',
        contract: 96000000,
        budget: [
          { category: 'MATERIAL', item: '空調機器 (ビル用マルチ)', quantity: 24, unitName: '台', unitPrice: 1480000 },
          { category: 'MATERIAL', item: '冷媒配管・保温材', quantity: 1, unitName: '式', unitPrice: 9800000 },
          { category: 'LABOR', item: '配管工', quantity: 560, unitName: '人工', unitPrice: 27000 },
          { category: 'SUBCON', item: '試運転調整・搬入揚重', quantity: 1, unitName: '式', unitPrice: 6400000 },
        ],
      },
      {
        name: '〇〇病院 給排水衛生設備工事',
        contract: 54000000,
        budget: [
          { category: 'MATERIAL', item: '衛生器具・配管材', quantity: 1, unitName: '式', unitPrice: 18600000 },
          { category: 'LABOR', item: '配管工', quantity: 380, unitName: '人工', unitPrice: 27000 },
          { category: 'SUBCON', item: '保温・塗装', quantity: 1, unitName: '式', unitPrice: 3800000 },
          { category: 'EXPENSE', item: '仮設・揚重', quantity: 1, unitName: '式', unitPrice: 2400000 },
        ],
      },
      {
        name: '〇〇工場 換気設備工事',
        contract: 23800000,
        budget: [
          { category: 'MATERIAL', item: '送風機・ダクト材', quantity: 1, unitName: '式', unitPrice: 8200000 },
          { category: 'LABOR', item: '配管工', quantity: 180, unitName: '人工', unitPrice: 27000 },
          { category: 'SUBCON', item: 'ダクト製作加工', quantity: 1, unitName: '式', unitPrice: 2600000 },
          { category: 'EXPENSE', item: '高所作業車', quantity: 22, unitName: '日', unitPrice: 38000 },
        ],
      },
    ],
  },
  {
    constTypeCode: '10',
    constTypeName: 'タイル・れんが・ブロック工事',
    projects: [
      {
        name: '〇〇マンション 外壁タイル改修工事',
        contract: 26400000,
        budget: [
          { category: 'MATERIAL', item: '外装タイル・張付材', quantity: 1680, unitName: 'm2', unitPrice: 6200 },
          { category: 'LABOR', item: 'タイル工', quantity: 220, unitName: '人工', unitPrice: 26000 },
          { category: 'EXPENSE', item: '足場・養生', quantity: 1, unitName: '式', unitPrice: 3400000 },
          { category: 'SUBCON', item: '既存タイル打診・撤去', quantity: 1, unitName: '式', unitPrice: 2800000 },
        ],
      },
      {
        name: '〇〇施設 ブロック塀新設工事',
        contract: 6800000,
        budget: [
          { category: 'MATERIAL', item: 'コンクリートブロック・鉄筋', quantity: 1, unitName: '式', unitPrice: 2100000 },
          { category: 'LABOR', item: 'ブロック工', quantity: 62, unitName: '人工', unitPrice: 25000 },
          { category: 'SUBCON', item: '基礎工事', quantity: 1, unitName: '式', unitPrice: 980000 },
          { category: 'EXPENSE', item: '残土処分・運搬', quantity: 1, unitName: '式', unitPrice: 420000 },
        ],
      },
      {
        name: '〇〇店舗 内装タイル工事',
        contract: 4200000,
        budget: [
          { category: 'MATERIAL', item: '内装タイル・目地材', quantity: 380, unitName: 'm2', unitPrice: 5400 },
          { category: 'LABOR', item: 'タイル工', quantity: 42, unitName: '人工', unitPrice: 26000 },
          { category: 'EXPENSE', item: '養生・清掃', quantity: 1, unitName: '式', unitPrice: 180000 },
          { category: 'SUBCON', item: '下地調整', quantity: 1, unitName: '式', unitPrice: 260000 },
        ],
      },
    ],
  },
  {
    constTypeCode: '11',
    constTypeName: '鋼構造物工事',
    projects: [
      {
        name: '〇〇工場 鉄骨建方工事',
        contract: 148000000,
        budget: [
          { category: 'MATERIAL', item: '鉄骨材 (H形鋼ほか)', quantity: 620, unitName: 't', unitPrice: 128000 },
          { category: 'SUBCON', item: '製作・溶接一式', quantity: 1, unitName: '式', unitPrice: 28000000 },
          { category: 'LABOR', item: '鉄骨工', quantity: 320, unitName: '人工', unitPrice: 28000 },
          { category: 'EXPENSE', item: 'クレーン・揚重', quantity: 1, unitName: '式', unitPrice: 8600000 },
        ],
      },
      {
        name: '〇〇歩道橋 架設工事',
        contract: 62000000,
        budget: [
          { category: 'MATERIAL', item: '鋼材・支承', quantity: 1, unitName: '式', unitPrice: 22400000 },
          { category: 'SUBCON', item: '工場製作・塗装', quantity: 1, unitName: '式', unitPrice: 12800000 },
          { category: 'LABOR', item: '鉄骨工', quantity: 180, unitName: '人工', unitPrice: 28000 },
          { category: 'EXPENSE', item: '大型クレーン・交通規制', quantity: 1, unitName: '式', unitPrice: 6800000 },
        ],
      },
      {
        name: '〇〇倉庫 鉄骨階段設置工事',
        contract: 8600000,
        budget: [
          { category: 'MATERIAL', item: '鋼材・グレーチング', quantity: 1, unitName: '式', unitPrice: 2800000 },
          { category: 'SUBCON', item: '製作・亜鉛めっき', quantity: 1, unitName: '式', unitPrice: 1600000 },
          { category: 'LABOR', item: '鉄骨工', quantity: 46, unitName: '人工', unitPrice: 28000 },
          { category: 'EXPENSE', item: 'クレーン', quantity: 8, unitName: '日', unitPrice: 68000 },
        ],
      },
    ],
  },
  {
    constTypeCode: '12',
    constTypeName: '鉄筋工事',
    projects: [
      {
        name: '〇〇マンション 鉄筋組立工事',
        contract: 71800000,
        budget: [
          { category: 'MATERIAL', item: '異形棒鋼', quantity: 420, unitName: 't', unitPrice: 96000 },
          { category: 'LABOR', item: '鉄筋工', quantity: 480, unitName: '人工', unitPrice: 26000 },
          { category: 'SUBCON', item: '加工・運搬', quantity: 1, unitName: '式', unitPrice: 3200000 },
          { category: 'EXPENSE', item: '機械損料・結束材', quantity: 1, unitName: '式', unitPrice: 860000 },
        ],
      },
      {
        name: '〇〇橋梁 鉄筋工事',
        contract: 45300000,
        budget: [
          { category: 'MATERIAL', item: '異形棒鋼', quantity: 260, unitName: 't', unitPrice: 98000 },
          { category: 'LABOR', item: '鉄筋工', quantity: 310, unitName: '人工', unitPrice: 26000 },
          { category: 'SUBCON', item: '圧接・継手', quantity: 1, unitName: '式', unitPrice: 1800000 },
          { category: 'EXPENSE', item: '機械損料', quantity: 1, unitName: '式', unitPrice: 480000 },
        ],
      },
      {
        name: '〇〇工場 基礎鉄筋工事',
        contract: 22800000,
        budget: [
          { category: 'MATERIAL', item: '異形棒鋼', quantity: 132, unitName: 't', unitPrice: 96000 },
          { category: 'LABOR', item: '鉄筋工', quantity: 160, unitName: '人工', unitPrice: 26000 },
          { category: 'SUBCON', item: '加工・運搬', quantity: 1, unitName: '式', unitPrice: 980000 },
          { category: 'EXPENSE', item: '結束材・スペーサー', quantity: 1, unitName: '式', unitPrice: 240000 },
        ],
      },
    ],
  },
  {
    constTypeCode: '13',
    constTypeName: '舗装工事',
    projects: [
      {
        name: '市道〇〇線 舗装打換工事',
        contract: 46000000,
        budget: [
          { category: 'MATERIAL', item: 'アスファルト合材', quantity: 2600, unitName: 't', unitPrice: 9200 },
          { category: 'SUBCON', item: '切削・運搬一式', quantity: 1, unitName: '式', unitPrice: 8400000 },
          { category: 'LABOR', item: '舗装工', quantity: 210, unitName: '人工', unitPrice: 25000 },
          { category: 'EXPENSE', item: '機械損料・交通誘導', quantity: 1, unitName: '式', unitPrice: 4600000 },
        ],
      },
      {
        name: '〇〇工場 構内舗装工事',
        contract: 18400000,
        budget: [
          { category: 'MATERIAL', item: 'アスファルト合材', quantity: 980, unitName: 't', unitPrice: 9400 },
          { category: 'MATERIAL', item: '路盤材', quantity: 620, unitName: 't', unitPrice: 2400 },
          { category: 'LABOR', item: '舗装工', quantity: 96, unitName: '人工', unitPrice: 25000 },
          { category: 'EXPENSE', item: '機械損料', quantity: 28, unitName: '日', unitPrice: 46000 },
        ],
      },
      {
        name: '〇〇駐車場 インターロッキング工事',
        contract: 7200000,
        budget: [
          { category: 'MATERIAL', item: 'インターロッキングブロック', quantity: 1240, unitName: 'm2', unitPrice: 3100 },
          { category: 'LABOR', item: '舗装工', quantity: 58, unitName: '人工', unitPrice: 25000 },
          { category: 'SUBCON', item: '路盤整正', quantity: 1, unitName: '式', unitPrice: 620000 },
          { category: 'EXPENSE', item: '残土処分', quantity: 1, unitName: '式', unitPrice: 280000 },
        ],
      },
    ],
  },
  {
    constTypeCode: '14',
    constTypeName: 'しゅんせつ工事',
    projects: [
      {
        name: '〇〇漁港 航路しゅんせつ工事',
        contract: 78000000,
        budget: [
          { category: 'SUBCON', item: 'しゅんせつ船運用一式', quantity: 1, unitName: '式', unitPrice: 32000000 },
          { category: 'EXPENSE', item: '土運船・曳船', quantity: 96, unitName: '日', unitPrice: 180000 },
          { category: 'LABOR', item: '作業員', quantity: 210, unitName: '人工', unitPrice: 26000 },
          { category: 'EXPENSE', item: '測量・環境調査', quantity: 1, unitName: '式', unitPrice: 4200000 },
        ],
      },
      {
        name: '〇〇川 河道掘削工事',
        contract: 34000000,
        budget: [
          { category: 'SUBCON', item: '掘削・運搬一式', quantity: 1, unitName: '式', unitPrice: 13600000 },
          { category: 'EXPENSE', item: '重機損料 (水陸両用)', quantity: 62, unitName: '日', unitPrice: 140000 },
          { category: 'LABOR', item: '作業員', quantity: 120, unitName: '人工', unitPrice: 26000 },
          { category: 'EXPENSE', item: '仮締切・濁水処理', quantity: 1, unitName: '式', unitPrice: 3400000 },
        ],
      },
      {
        name: '〇〇港 泊地維持しゅんせつ工事',
        contract: 21600000,
        budget: [
          { category: 'SUBCON', item: 'しゅんせつ一式', quantity: 1, unitName: '式', unitPrice: 9200000 },
          { category: 'EXPENSE', item: '土砂処分場使用料', quantity: 1, unitName: '式', unitPrice: 3800000 },
          { category: 'LABOR', item: '作業員', quantity: 76, unitName: '人工', unitPrice: 26000 },
          { category: 'EXPENSE', item: '測深・出来形管理', quantity: 1, unitName: '式', unitPrice: 1200000 },
        ],
      },
    ],
  },
  {
    constTypeCode: '15',
    constTypeName: '板金工事',
    projects: [
      {
        name: '〇〇ビル 外装金属パネル工事',
        contract: 22800000,
        budget: [
          { category: 'MATERIAL', item: 'アルミ複合パネル', quantity: 980, unitName: 'm2', unitPrice: 12400 },
          { category: 'LABOR', item: '板金工', quantity: 140, unitName: '人工', unitPrice: 26000 },
          { category: 'EXPENSE', item: '足場・揚重', quantity: 1, unitName: '式', unitPrice: 1800000 },
          { category: 'SUBCON', item: '下地鉄骨取付', quantity: 1, unitName: '式', unitPrice: 2400000 },
        ],
      },
      {
        name: '〇〇邸 屋根・樋板金工事',
        contract: 3800000,
        budget: [
          { category: 'MATERIAL', item: 'ガルバリウム鋼板・樋材', quantity: 1, unitName: '式', unitPrice: 1240000 },
          { category: 'LABOR', item: '板金工', quantity: 38, unitName: '人工', unitPrice: 26000 },
          { category: 'EXPENSE', item: '仮設足場', quantity: 1, unitName: '式', unitPrice: 420000 },
          { category: 'SUBCON', item: '既存撤去・処分', quantity: 1, unitName: '式', unitPrice: 240000 },
        ],
      },
      {
        name: '〇〇工場 ダクト板金製作工事',
        contract: 9400000,
        budget: [
          { category: 'MATERIAL', item: '亜鉛鉄板・保温材', quantity: 1, unitName: '式', unitPrice: 2800000 },
          { category: 'SUBCON', item: '工場製作加工', quantity: 1, unitName: '式', unitPrice: 2200000 },
          { category: 'LABOR', item: '板金工', quantity: 82, unitName: '人工', unitPrice: 26000 },
          { category: 'EXPENSE', item: '運搬・揚重', quantity: 1, unitName: '式', unitPrice: 480000 },
        ],
      },
    ],
  },
  {
    constTypeCode: '16',
    constTypeName: 'ガラス工事',
    projects: [
      {
        name: '〇〇ビル サッシ・ガラス改修工事',
        contract: 28600000,
        budget: [
          { category: 'MATERIAL', item: '複層ガラス', quantity: 640, unitName: 'm2', unitPrice: 18400 },
          { category: 'MATERIAL', item: 'アルミサッシ', quantity: 1, unitName: '式', unitPrice: 6800000 },
          { category: 'LABOR', item: 'ガラス工', quantity: 120, unitName: '人工', unitPrice: 26000 },
          { category: 'EXPENSE', item: '揚重・養生', quantity: 1, unitName: '式', unitPrice: 1600000 },
        ],
      },
      {
        name: '〇〇店舗 ショーウィンドウ工事',
        contract: 4700000,
        budget: [
          { category: 'MATERIAL', item: '強化ガラス', quantity: 86, unitName: 'm2', unitPrice: 26000 },
          { category: 'LABOR', item: 'ガラス工', quantity: 32, unitName: '人工', unitPrice: 26000 },
          { category: 'EXPENSE', item: '吸着搬入機・養生', quantity: 1, unitName: '式', unitPrice: 620000 },
          { category: 'SUBCON', item: '枠取付', quantity: 1, unitName: '式', unitPrice: 380000 },
        ],
      },
      {
        name: '〇〇学校 ガラス飛散防止フィルム工事',
        contract: 3200000,
        budget: [
          { category: 'MATERIAL', item: '飛散防止フィルム', quantity: 1240, unitName: 'm2', unitPrice: 1400 },
          { category: 'LABOR', item: '施工技能者', quantity: 28, unitName: '人工', unitPrice: 24000 },
          { category: 'EXPENSE', item: '養生・清掃', quantity: 1, unitName: '式', unitPrice: 180000 },
          { category: 'SUBCON', item: '既存フィルム撤去', quantity: 1, unitName: '式', unitPrice: 240000 },
        ],
      },
    ],
  },
  {
    constTypeCode: '17',
    constTypeName: '塗装工事',
    projects: [
      {
        name: '〇〇マンション 外壁塗装改修工事',
        contract: 32000000,
        budget: [
          { category: 'MATERIAL', item: '塗料 (シリコン系)', quantity: 1, unitName: '式', unitPrice: 5600000 },
          { category: 'LABOR', item: '塗装工', quantity: 320, unitName: '人工', unitPrice: 25000 },
          { category: 'EXPENSE', item: '足場・養生', quantity: 1, unitName: '式', unitPrice: 6800000 },
          { category: 'SUBCON', item: '高圧洗浄・下地補修', quantity: 1, unitName: '式', unitPrice: 3400000 },
        ],
      },
      {
        name: '〇〇橋梁 塗替塗装工事',
        contract: 46000000,
        budget: [
          { category: 'MATERIAL', item: '重防食塗料', quantity: 1, unitName: '式', unitPrice: 9800000 },
          { category: 'SUBCON', item: '素地調整 (ブラスト)', quantity: 1, unitName: '式', unitPrice: 12400000 },
          { category: 'LABOR', item: '塗装工', quantity: 280, unitName: '人工', unitPrice: 26000 },
          { category: 'EXPENSE', item: '足場・防護工', quantity: 1, unitName: '式', unitPrice: 8200000 },
        ],
      },
      {
        name: '〇〇工場 床塗装工事',
        contract: 8600000,
        budget: [
          { category: 'MATERIAL', item: 'エポキシ塗床材', quantity: 1620, unitName: 'm2', unitPrice: 2600 },
          { category: 'LABOR', item: '塗装工', quantity: 62, unitName: '人工', unitPrice: 25000 },
          { category: 'SUBCON', item: '下地研削', quantity: 1, unitName: '式', unitPrice: 980000 },
          { category: 'EXPENSE', item: '換気・養生', quantity: 1, unitName: '式', unitPrice: 320000 },
        ],
      },
    ],
  },
  {
    constTypeCode: '18',
    constTypeName: '防水工事',
    projects: [
      {
        name: '〇〇マンション 屋上防水改修工事',
        contract: 24800000,
        budget: [
          { category: 'MATERIAL', item: 'ウレタン塗膜防水材', quantity: 1480, unitName: 'm2', unitPrice: 5800 },
          { category: 'LABOR', item: '防水工', quantity: 180, unitName: '人工', unitPrice: 26000 },
          { category: 'SUBCON', item: '既存撤去・下地調整', quantity: 1, unitName: '式', unitPrice: 2800000 },
          { category: 'EXPENSE', item: '仮設・揚重', quantity: 1, unitName: '式', unitPrice: 1400000 },
        ],
      },
      {
        name: '〇〇ビル 外壁シーリング改修工事',
        contract: 11400000,
        budget: [
          { category: 'MATERIAL', item: '変成シリコーンシーリング', quantity: 4200, unitName: 'm', unitPrice: 620 },
          { category: 'LABOR', item: '防水工', quantity: 98, unitName: '人工', unitPrice: 26000 },
          { category: 'EXPENSE', item: 'ゴンドラ・足場', quantity: 1, unitName: '式', unitPrice: 2800000 },
          { category: 'SUBCON', item: '既存目地撤去', quantity: 1, unitName: '式', unitPrice: 1200000 },
        ],
      },
      {
        name: '〇〇地下駐車場 止水工事',
        contract: 6200000,
        budget: [
          { category: 'MATERIAL', item: '注入止水材', quantity: 1, unitName: '式', unitPrice: 1800000 },
          { category: 'LABOR', item: '防水工', quantity: 46, unitName: '人工', unitPrice: 26000 },
          { category: 'SUBCON', item: 'ひび割れ調査・穿孔', quantity: 1, unitName: '式', unitPrice: 860000 },
          { category: 'EXPENSE', item: '機械損料・換気', quantity: 1, unitName: '式', unitPrice: 320000 },
        ],
      },
    ],
  },
  {
    constTypeCode: '19',
    constTypeName: '内装仕上工事',
    projects: [
      {
        name: '〇〇オフィス 内装改修工事',
        contract: 42000000,
        budget: [
          { category: 'MATERIAL', item: 'ボード・クロス・床材', quantity: 1, unitName: '式', unitPrice: 12600000 },
          { category: 'SUBCON', item: '軽量鉄骨下地・ボード張り', quantity: 1, unitName: '式', unitPrice: 9800000 },
          { category: 'LABOR', item: '内装工', quantity: 280, unitName: '人工', unitPrice: 25000 },
          { category: 'EXPENSE', item: '残材処分・養生', quantity: 1, unitName: '式', unitPrice: 2400000 },
        ],
      },
      {
        name: '〇〇ホテル 客室内装工事',
        contract: 68000000,
        budget: [
          { category: 'MATERIAL', item: '内装材・建具', quantity: 1, unitName: '式', unitPrice: 21400000 },
          { category: 'SUBCON', item: '家具製作・据付', quantity: 1, unitName: '式', unitPrice: 14600000 },
          { category: 'LABOR', item: '内装工', quantity: 420, unitName: '人工', unitPrice: 25000 },
          { category: 'EXPENSE', item: '現場経費・養生', quantity: 1, unitName: '式', unitPrice: 3800000 },
        ],
      },
      {
        name: '〇〇店舗 間仕切り工事',
        contract: 7800000,
        budget: [
          { category: 'MATERIAL', item: 'パーティション材', quantity: 1, unitName: '式', unitPrice: 2600000 },
          { category: 'LABOR', item: '内装工', quantity: 62, unitName: '人工', unitPrice: 25000 },
          { category: 'SUBCON', item: '下地・建具取付', quantity: 1, unitName: '式', unitPrice: 1100000 },
          { category: 'EXPENSE', item: '廃材処分', quantity: 1, unitName: '式', unitPrice: 280000 },
        ],
      },
    ],
  },
  {
    constTypeCode: '20',
    constTypeName: '機械器具設置工事',
    projects: [
      {
        name: '〇〇工場 生産設備据付工事',
        contract: 86000000,
        budget: [
          { category: 'MATERIAL', item: '据付部材・架台', quantity: 1, unitName: '式', unitPrice: 12400000 },
          { category: 'SUBCON', item: '機械搬入・据付一式', quantity: 1, unitName: '式', unitPrice: 28600000 },
          { category: 'LABOR', item: '据付技能者', quantity: 420, unitName: '人工', unitPrice: 29000 },
          { category: 'EXPENSE', item: '大型クレーン・重量物搬送', quantity: 1, unitName: '式', unitPrice: 9800000 },
        ],
      },
      {
        name: '〇〇ビル エレベーター更新工事',
        contract: 54000000,
        budget: [
          { category: 'MATERIAL', item: '昇降機一式', quantity: 2, unitName: '基', unitPrice: 14800000 },
          { category: 'SUBCON', item: '既存撤去・据付', quantity: 1, unitName: '式', unitPrice: 12200000 },
          { category: 'LABOR', item: '据付技能者', quantity: 180, unitName: '人工', unitPrice: 29000 },
          { category: 'EXPENSE', item: '養生・仮設', quantity: 1, unitName: '式', unitPrice: 2600000 },
        ],
      },
      {
        name: '〇〇施設 立体駐車装置設置工事',
        contract: 38400000,
        budget: [
          { category: 'MATERIAL', item: '機械式駐車装置', quantity: 1, unitName: '式', unitPrice: 18600000 },
          { category: 'SUBCON', item: '据付・調整', quantity: 1, unitName: '式', unitPrice: 6800000 },
          { category: 'LABOR', item: '据付技能者', quantity: 120, unitName: '人工', unitPrice: 29000 },
          { category: 'EXPENSE', item: 'クレーン・試運転', quantity: 1, unitName: '式', unitPrice: 2200000 },
        ],
      },
    ],
  },
  {
    constTypeCode: '21',
    constTypeName: '熱絶縁工事',
    projects: [
      {
        name: '〇〇工場 配管保温工事',
        contract: 18600000,
        budget: [
          { category: 'MATERIAL', item: 'グラスウール保温材', quantity: 1, unitName: '式', unitPrice: 4800000 },
          { category: 'MATERIAL', item: '外装金属板', quantity: 1, unitName: '式', unitPrice: 3200000 },
          { category: 'LABOR', item: '保温工', quantity: 210, unitName: '人工', unitPrice: 26000 },
          { category: 'EXPENSE', item: '足場・高所作業車', quantity: 1, unitName: '式', unitPrice: 1800000 },
        ],
      },
      {
        name: '〇〇ビル 空調ダクト保温工事',
        contract: 9800000,
        budget: [
          { category: 'MATERIAL', item: '保温材・粘着テープ', quantity: 1, unitName: '式', unitPrice: 2600000 },
          { category: 'LABOR', item: '保温工', quantity: 120, unitName: '人工', unitPrice: 26000 },
          { category: 'EXPENSE', item: '高所作業車', quantity: 18, unitName: '日', unitPrice: 38000 },
          { category: 'SUBCON', item: '既存保温撤去', quantity: 1, unitName: '式', unitPrice: 620000 },
        ],
      },
      {
        name: '〇〇冷凍倉庫 断熱パネル工事',
        contract: 26400000,
        budget: [
          { category: 'MATERIAL', item: '断熱パネル', quantity: 1, unitName: '式', unitPrice: 11200000 },
          { category: 'SUBCON', item: 'パネル据付', quantity: 1, unitName: '式', unitPrice: 4600000 },
          { category: 'LABOR', item: '保温工', quantity: 160, unitName: '人工', unitPrice: 26000 },
          { category: 'EXPENSE', item: '揚重・養生', quantity: 1, unitName: '式', unitPrice: 1200000 },
        ],
      },
    ],
  },
  {
    constTypeCode: '22',
    constTypeName: '電気通信工事',
    projects: [
      {
        name: '〇〇ビル 構内LAN配線工事',
        contract: 16800000,
        budget: [
          { category: 'MATERIAL', item: 'UTPケーブル・成端材', quantity: 1, unitName: '式', unitPrice: 3400000 },
          { category: 'MATERIAL', item: 'ネットワーク機器', quantity: 1, unitName: '式', unitPrice: 4200000 },
          { category: 'LABOR', item: '通信工', quantity: 140, unitName: '人工', unitPrice: 27000 },
          { category: 'SUBCON', item: '試験・成績書作成', quantity: 1, unitName: '式', unitPrice: 1200000 },
        ],
      },
      {
        name: '〇〇施設 防犯カメラ設置工事',
        contract: 12400000,
        budget: [
          { category: 'MATERIAL', item: '監視カメラ・録画装置', quantity: 64, unitName: '台', unitPrice: 86000 },
          { category: 'LABOR', item: '通信工', quantity: 96, unitName: '人工', unitPrice: 27000 },
          { category: 'EXPENSE', item: '高所作業車', quantity: 16, unitName: '日', unitPrice: 38000 },
          { category: 'SUBCON', item: '設定・調整', quantity: 1, unitName: '式', unitPrice: 860000 },
        ],
      },
      {
        name: '〇〇工場 構内無線LAN増設工事',
        contract: 6800000,
        budget: [
          { category: 'MATERIAL', item: 'アクセスポイント・PoE機器', quantity: 1, unitName: '式', unitPrice: 2400000 },
          { category: 'LABOR', item: '通信工', quantity: 46, unitName: '人工', unitPrice: 27000 },
          { category: 'SUBCON', item: '電波調査・設定', quantity: 1, unitName: '式', unitPrice: 980000 },
          { category: 'EXPENSE', item: '高所作業車', quantity: 8, unitName: '日', unitPrice: 38000 },
        ],
      },
    ],
  },
  {
    constTypeCode: '23',
    constTypeName: '造園工事',
    projects: [
      {
        name: '〇〇公園 植栽・修景工事',
        contract: 34000000,
        budget: [
          { category: 'MATERIAL', item: '高木・低木・地被類', quantity: 1, unitName: '式', unitPrice: 11600000 },
          { category: 'LABOR', item: '造園工', quantity: 260, unitName: '人工', unitPrice: 24000 },
          { category: 'SUBCON', item: '土壌改良・整地', quantity: 1, unitName: '式', unitPrice: 4200000 },
          { category: 'EXPENSE', item: '重機損料・運搬', quantity: 1, unitName: '式', unitPrice: 2600000 },
        ],
      },
      {
        name: '〇〇マンション 外構緑化工事',
        contract: 12600000,
        budget: [
          { category: 'MATERIAL', item: '植栽・園路材', quantity: 1, unitName: '式', unitPrice: 4200000 },
          { category: 'LABOR', item: '造園工', quantity: 98, unitName: '人工', unitPrice: 24000 },
          { category: 'SUBCON', item: '灌水設備設置', quantity: 1, unitName: '式', unitPrice: 1400000 },
          { category: 'EXPENSE', item: '残土処分', quantity: 1, unitName: '式', unitPrice: 480000 },
        ],
      },
      {
        name: '〇〇工場 緑地維持管理工事',
        contract: 5400000,
        budget: [
          { category: 'LABOR', item: '造園工', quantity: 140, unitName: '人工', unitPrice: 24000 },
          { category: 'MATERIAL', item: '肥料・薬剤', quantity: 1, unitName: '式', unitPrice: 380000 },
          { category: 'EXPENSE', item: '高所作業車・運搬', quantity: 1, unitName: '式', unitPrice: 620000 },
          { category: 'SUBCON', item: '剪定枝処分', quantity: 1, unitName: '式', unitPrice: 420000 },
        ],
      },
    ],
  },
  {
    constTypeCode: '24',
    constTypeName: 'さく井工事',
    projects: [
      {
        name: '〇〇工場 深井戸さく井工事',
        contract: 28000000,
        budget: [
          { category: 'SUBCON', item: 'さく井 (深度 180m)', quantity: 180, unitName: 'm', unitPrice: 62000 },
          { category: 'MATERIAL', item: 'ケーシング・スクリーン', quantity: 1, unitName: '式', unitPrice: 4800000 },
          { category: 'LABOR', item: 'さく井工', quantity: 96, unitName: '人工', unitPrice: 28000 },
          { category: 'EXPENSE', item: '仮設・泥水処理', quantity: 1, unitName: '式', unitPrice: 2400000 },
        ],
      },
      {
        name: '〇〇施設 井戸ポンプ更新工事',
        contract: 6200000,
        budget: [
          { category: 'MATERIAL', item: '水中ポンプ・制御盤', quantity: 1, unitName: '式', unitPrice: 2600000 },
          { category: 'LABOR', item: 'さく井工', quantity: 38, unitName: '人工', unitPrice: 28000 },
          { category: 'SUBCON', item: '揚水試験・水質検査', quantity: 1, unitName: '式', unitPrice: 680000 },
          { category: 'EXPENSE', item: 'クレーン・仮設', quantity: 1, unitName: '式', unitPrice: 420000 },
        ],
      },
      {
        name: '〇〇農場 かんがい井戸工事',
        contract: 14800000,
        budget: [
          { category: 'SUBCON', item: 'さく井 (深度 90m)', quantity: 90, unitName: 'm', unitPrice: 58000 },
          { category: 'MATERIAL', item: 'ケーシング・砂利', quantity: 1, unitName: '式', unitPrice: 2200000 },
          { category: 'LABOR', item: 'さく井工', quantity: 62, unitName: '人工', unitPrice: 28000 },
          { category: 'EXPENSE', item: '泥水処理・運搬', quantity: 1, unitName: '式', unitPrice: 980000 },
        ],
      },
    ],
  },
  {
    constTypeCode: '25',
    constTypeName: '建具工事',
    projects: [
      {
        name: '〇〇ビル アルミ建具改修工事',
        contract: 24600000,
        budget: [
          { category: 'MATERIAL', item: 'アルミサッシ・ドア', quantity: 1, unitName: '式', unitPrice: 11400000 },
          { category: 'LABOR', item: '建具工', quantity: 140, unitName: '人工', unitPrice: 26000 },
          { category: 'SUBCON', item: '既存撤去・カバー工法', quantity: 1, unitName: '式', unitPrice: 3800000 },
          { category: 'EXPENSE', item: '揚重・養生', quantity: 1, unitName: '式', unitPrice: 1200000 },
        ],
      },
      {
        name: '〇〇学校 木製建具工事',
        contract: 8400000,
        budget: [
          { category: 'MATERIAL', item: '木製建具・金物', quantity: 1, unitName: '式', unitPrice: 3400000 },
          { category: 'SUBCON', item: '建具製作', quantity: 1, unitName: '式', unitPrice: 1600000 },
          { category: 'LABOR', item: '建具工', quantity: 52, unitName: '人工', unitPrice: 26000 },
          { category: 'EXPENSE', item: '運搬・養生', quantity: 1, unitName: '式', unitPrice: 320000 },
        ],
      },
      {
        name: '〇〇工場 シャッター設置工事',
        contract: 14200000,
        budget: [
          { category: 'MATERIAL', item: '重量シャッター', quantity: 6, unitName: '基', unitPrice: 1180000 },
          { category: 'SUBCON', item: '据付・電動化', quantity: 1, unitName: '式', unitPrice: 2200000 },
          { category: 'LABOR', item: '建具工', quantity: 46, unitName: '人工', unitPrice: 26000 },
          { category: 'EXPENSE', item: 'クレーン', quantity: 10, unitName: '日', unitPrice: 62000 },
        ],
      },
    ],
  },
  {
    constTypeCode: '26',
    constTypeName: '水道施設工事',
    projects: [
      {
        name: '〇〇浄水場 配水池改良工事',
        contract: 92000000,
        budget: [
          { category: 'SUBCON', item: '土木・躯体工事一式', quantity: 1, unitName: '式', unitPrice: 38000000 },
          { category: 'MATERIAL', item: '配管・弁類', quantity: 1, unitName: '式', unitPrice: 14600000 },
          { category: 'LABOR', item: '配管工', quantity: 380, unitName: '人工', unitPrice: 27000 },
          { category: 'EXPENSE', item: '仮設・水替え', quantity: 1, unitName: '式', unitPrice: 6800000 },
        ],
      },
      {
        name: '〇〇地区 配水管布設工事',
        contract: 44000000,
        budget: [
          { category: 'MATERIAL', item: 'ダクタイル鋳鉄管 φ200', quantity: 1200, unitName: 'm', unitPrice: 12800 },
          { category: 'SUBCON', item: '掘削・埋戻し一式', quantity: 1, unitName: '式', unitPrice: 9800000 },
          { category: 'LABOR', item: '配管工', quantity: 210, unitName: '人工', unitPrice: 27000 },
          { category: 'EXPENSE', item: '交通誘導・路面復旧', quantity: 1, unitName: '式', unitPrice: 5400000 },
        ],
      },
      {
        name: '〇〇ポンプ場 機械設備更新工事',
        contract: 36800000,
        budget: [
          { category: 'MATERIAL', item: 'ポンプ・制御盤', quantity: 1, unitName: '式', unitPrice: 16400000 },
          { category: 'SUBCON', item: '据付・試運転', quantity: 1, unitName: '式', unitPrice: 6200000 },
          { category: 'LABOR', item: '配管工', quantity: 140, unitName: '人工', unitPrice: 27000 },
          { category: 'EXPENSE', item: 'クレーン・仮設', quantity: 1, unitName: '式', unitPrice: 2400000 },
        ],
      },
    ],
  },
  {
    constTypeCode: '27',
    constTypeName: '消防施設工事',
    projects: [
      {
        name: '〇〇ビル スプリンクラー設備工事',
        contract: 38000000,
        budget: [
          { category: 'MATERIAL', item: '配管・ヘッド・ポンプ', quantity: 1, unitName: '式', unitPrice: 14200000 },
          { category: 'LABOR', item: '消防設備工', quantity: 260, unitName: '人工', unitPrice: 27000 },
          { category: 'SUBCON', item: '消防検査対応・試験', quantity: 1, unitName: '式', unitPrice: 2800000 },
          { category: 'EXPENSE', item: '高所作業車・仮設', quantity: 1, unitName: '式', unitPrice: 2200000 },
        ],
      },
      {
        name: '〇〇工場 自動火災報知設備工事',
        contract: 16400000,
        budget: [
          { category: 'MATERIAL', item: '受信機・感知器・配線', quantity: 1, unitName: '式', unitPrice: 6200000 },
          { category: 'LABOR', item: '消防設備工', quantity: 120, unitName: '人工', unitPrice: 27000 },
          { category: 'SUBCON', item: '既存設備撤去', quantity: 1, unitName: '式', unitPrice: 980000 },
          { category: 'EXPENSE', item: '試験・届出', quantity: 1, unitName: '式', unitPrice: 620000 },
        ],
      },
      {
        name: '〇〇施設 消火器・避難設備更新工事',
        contract: 4200000,
        budget: [
          { category: 'MATERIAL', item: '消火器・誘導灯', quantity: 1, unitName: '式', unitPrice: 1800000 },
          { category: 'LABOR', item: '消防設備工', quantity: 28, unitName: '人工', unitPrice: 27000 },
          { category: 'SUBCON', item: '既存品回収・処分', quantity: 1, unitName: '式', unitPrice: 320000 },
          { category: 'EXPENSE', item: '届出・点検', quantity: 1, unitName: '式', unitPrice: 180000 },
        ],
      },
    ],
  },
  {
    constTypeCode: '28',
    constTypeName: '清掃施設工事',
    projects: [
      {
        name: '〇〇清掃工場 ごみ処理設備改修工事',
        contract: 124000000,
        budget: [
          { category: 'MATERIAL', item: '焼却炉部材・耐火物', quantity: 1, unitName: '式', unitPrice: 42000000 },
          { category: 'SUBCON', item: '機械据付・配管一式', quantity: 1, unitName: '式', unitPrice: 32600000 },
          { category: 'LABOR', item: '据付技能者', quantity: 480, unitName: '人工', unitPrice: 29000 },
          { category: 'EXPENSE', item: '仮設・大型クレーン', quantity: 1, unitName: '式', unitPrice: 12400000 },
        ],
      },
      {
        name: '〇〇施設 し尿処理設備更新工事',
        contract: 58000000,
        budget: [
          { category: 'MATERIAL', item: '処理装置・ポンプ', quantity: 1, unitName: '式', unitPrice: 22800000 },
          { category: 'SUBCON', item: '据付・試運転', quantity: 1, unitName: '式', unitPrice: 9600000 },
          { category: 'LABOR', item: '据付技能者', quantity: 210, unitName: '人工', unitPrice: 29000 },
          { category: 'EXPENSE', item: '仮設・臭気対策', quantity: 1, unitName: '式', unitPrice: 3800000 },
        ],
      },
      {
        name: '〇〇工場 排水処理設備工事',
        contract: 32400000,
        budget: [
          { category: 'MATERIAL', item: '水槽・曝気装置', quantity: 1, unitName: '式', unitPrice: 12600000 },
          { category: 'SUBCON', item: '土木・据付', quantity: 1, unitName: '式', unitPrice: 6800000 },
          { category: 'LABOR', item: '据付技能者', quantity: 140, unitName: '人工', unitPrice: 29000 },
          { category: 'EXPENSE', item: '試運転・水質試験', quantity: 1, unitName: '式', unitPrice: 1800000 },
        ],
      },
    ],
  },
  {
    constTypeCode: '29',
    constTypeName: '解体工事',
    projects: [
      {
        name: '〇〇ビル 解体工事 (RC 6階建)',
        contract: 85900000,
        budget: [
          { category: 'SUBCON', item: '解体・重機作業一式', quantity: 1, unitName: '式', unitPrice: 24600000 },
          { category: 'EXPENSE', item: '産業廃棄物処分費', quantity: 3200, unitName: 't', unitPrice: 9800 },
          { category: 'LABOR', item: '解体工', quantity: 180, unitName: '人工', unitPrice: 26000 },
          { category: 'EXPENSE', item: '仮設・防音養生', quantity: 1, unitName: '式', unitPrice: 6400000 },
        ],
      },
      {
        name: '〇〇工場 内装解体工事',
        contract: 17100000,
        budget: [
          { category: 'SUBCON', item: '内装撤去一式', quantity: 1, unitName: '式', unitPrice: 5400000 },
          { category: 'EXPENSE', item: '廃材処分費', quantity: 420, unitName: 't', unitPrice: 12400 },
          { category: 'LABOR', item: '解体工', quantity: 78, unitName: '人工', unitPrice: 26000 },
          { category: 'EXPENSE', item: '養生・清掃', quantity: 1, unitName: '式', unitPrice: 680000 },
        ],
      },
      {
        name: '〇〇住宅 木造解体工事',
        contract: 4800000,
        budget: [
          { category: 'SUBCON', item: '解体・分別一式', quantity: 1, unitName: '式', unitPrice: 1800000 },
          { category: 'EXPENSE', item: '廃材処分費', quantity: 86, unitName: 't', unitPrice: 14200 },
          { category: 'LABOR', item: '解体工', quantity: 28, unitName: '人工', unitPrice: 26000 },
          { category: 'EXPENSE', item: '仮設・アスベスト調査', quantity: 1, unitName: '式', unitPrice: 420000 },
        ],
      },
    ],
  },
];

/** 実行予算の合計 (数量 × 単価)。 */
export function budgetTotal(project) {
  return project.budget.reduce((s, b) => s + b.quantity * b.unitPrice, 0);
}

/** 受注金額に対する粗利率 (%)。デモの数字が破綻していないかの目安。 */
export function marginRate(project) {
  if (!project.contract) return 0;
  return Math.round(((project.contract - budgetTotal(project)) * 1000) / project.contract) / 10;
}

/** 業種コードから探す。無ければ null。 */
export function findPreset(constTypeCode) {
  if (!constTypeCode) return null;
  const want = String(constTypeCode).toUpperCase();
  return CONSTRUCTION_PRESETS.find((p) => p.constTypeCode.toUpperCase() === want) ?? null;
}
