const fs = require("fs");
const path = require("path");
const XLSX = require("xlsx");
const rules = require("./score-rules.json");

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function round1(value) {
  return Number((value || 0).toFixed(1));
}

function safeText(value) {
  return String(value || "").trim();
}

function buildCorpus({ project, extracted, files, webSearch }) {
  const parts = [];
  parts.push(project?.project_name || "");
  parts.push(project?.company_name || "");
  for (const f of files || []) {
    parts.push(f.file_name || "");
  }
  for (const item of extracted || []) {
    parts.push(item.file_name || "");
    parts.push(item.content || "");
  }
  for (const item of webSearch?.items || []) {
    parts.push(item.title || "");
    parts.push(item.snippet || "");
    parts.push(item.source_name || "");
    parts.push(item.query || "");
  }
  return parts.join("\n");
}

function hasAny(text, patterns) {
  return patterns.some((pattern) => {
    if (pattern instanceof RegExp) return pattern.test(text);
    return text.includes(String(pattern));
  });
}

function countMatches(text, patterns) {
  return patterns.reduce((acc, pattern) => {
    if (pattern instanceof RegExp) {
      const matches = text.match(new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`));
      return acc + (matches ? matches.length : 0);
    }
    return acc + (text.includes(String(pattern)) ? 1 : 0);
  }, 0);
}

function extractMetricPercent(text, labels) {
  const source = String(text || "");
  const all = [];
  for (const label of labels) {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const patterns = [
      new RegExp(`${escaped}[^\\d\\-]{0,20}(-?\\d+(?:\\.\\d+)?)\\s*%`, "gi"),
      new RegExp(`(-?\\d+(?:\\.\\d+)?)\\s*%[^\\n]{0,30}${escaped}`, "gi")
    ];
    for (const re of patterns) {
      let m;
      while ((m = re.exec(source)) !== null) {
        all.push(Number(m[1]));
      }
    }
  }
  if (!all.length) return null;
  return all[0];
}

function extractMetricNumber(text, labels) {
  const source = String(text || "");
  const all = [];
  for (const label of labels) {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const patterns = [
      new RegExp(`${escaped}[^\\d]{0,20}(\\d+(?:\\.\\d+)?)`, "gi"),
      new RegExp(`(\\d+(?:\\.\\d+)?)[^\\n]{0,20}${escaped}`, "gi")
    ];
    for (const re of patterns) {
      let m;
      while ((m = re.exec(source)) !== null) {
        all.push(Number(m[1]));
      }
    }
  }
  if (!all.length) return null;
  return all[0];
}

function normalizeMetricValue(value, kind) {
  if (value == null || Number.isNaN(value)) return null;
  let out = Number(value);
  if (kind === "percent" && out > 0 && out <= 1) out *= 100;
  return Number(out.toFixed(2));
}

function scoreMetricCandidates(candidates) {
  return candidates
    .filter((x) => x && x.value != null && !Number.isNaN(x.value))
    .sort((a, b) => {
      if ((b.confidence || 0) !== (a.confidence || 0)) return (b.confidence || 0) - (a.confidence || 0);
      return (b.source === "table" ? 1 : 0) - (a.source === "table" ? 1 : 0);
    });
}

function findMetricFromTableRows(rows, labels, kind) {
  const lowerLabels = labels.map((x) => String(x).toLowerCase());
  const candidates = [];
  rows.forEach((row) => {
    const cells = (row || []).map((x) => String(x || "").trim());
    for (let i = 0; i < cells.length; i += 1) {
      const current = cells[i].toLowerCase();
      if (!current) continue;
      if (!lowerLabels.some((label) => current.includes(label.toLowerCase()))) continue;
      for (let j = i + 1; j < Math.min(cells.length, i + 4); j += 1) {
        const raw = cells[j].replace(/,/g, "");
        const percentMatch = raw.match(/-?\d+(?:\.\d+)?\s*%/);
        const numberMatch = raw.match(/-?\d+(?:\.\d+)?/);
        const parsed = kind === "percent"
          ? (percentMatch ? Number(percentMatch[0].replace("%", "").trim()) : numberMatch ? Number(numberMatch[0]) : null)
          : (numberMatch ? Number(numberMatch[0]) : null);
        const value = normalizeMetricValue(parsed, kind);
        if (value != null) {
          candidates.push({
            value,
            source: "table",
            confidence: 3,
            evidence: `${cells[i]} => ${cells[j]}`
          });
        }
      }
    }
  });
  return candidates;
}

function flattenRowsToText(rows, limit = 40) {
  return (rows || [])
    .slice(0, limit)
    .map((row) => (row || []).map((x) => String(x || "").trim()).join(" | "))
    .join("\n");
}

function scoreFinancialSheet(sheetName, rows) {
  const name = String(sheetName || "").toLowerCase();
  const text = flattenRowsToText(rows, 50).toLowerCase();
  let score = 0;

  const strongPositive = [
    "资产负债表", "利润表", "现金流量表", "财务报表", "合并报表", "损益表",
    "营业收入", "营业成本", "毛利率", "净利率", "净利润", "经营现金流",
    "应收账款", "存货", "资产总计", "负债总计", "所有者权益"
  ];
  const mediumPositive = [
    "财务", "收入", "利润", "现金流", "毛利", "净利", "报表", "费用", "资产", "负债",
    "2021", "2022", "2023", "2024", "2025", "一期", "二期", "三期", "本年", "上年"
  ];
  const strongNegative = [
    "初筛打分", "评分", "打分", "规则", "模板", "维度", "sheet2", "说明", "赛道", "行业分类",
    "项目来源", "排除重大风险", "加减分", "国家战略", "企业落地和政府双赢"
  ];

  strongPositive.forEach((token) => {
    if (name.includes(token.toLowerCase()) || text.includes(token.toLowerCase())) score += 4;
  });
  mediumPositive.forEach((token) => {
    if (name.includes(token.toLowerCase()) || text.includes(token.toLowerCase())) score += 1;
  });
  strongNegative.forEach((token) => {
    if (name.includes(token.toLowerCase()) || text.includes(token.toLowerCase())) score -= 6;
  });

  const yearHits = (text.match(/20(1\d|2\d)/g) || []).length;
  const percentHits = (text.match(/-?\d+(?:\.\d+)?\s*%/g) || []).length;
  const financeLabelHits = countMatches(text, ["营业收入", "净利润", "毛利率", "净利率", "经营现金流", "资产负债率"]);

  score += Math.min(4, yearHits);
  score += Math.min(4, percentHits >= 3 ? 4 : percentHits);
  score += Math.min(6, financeLabelHits * 2);

  return score;
}

function selectFinancialSheets(workbook) {
  const ranked = workbook.SheetNames.map((sheetName) => {
    const sheet = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "" }).slice(0, 200);
    return {
      sheetName,
      rows,
      score: scoreFinancialSheet(sheetName, rows)
    };
  }).sort((a, b) => b.score - a.score);

  const selected = ranked.filter((x) => x.score >= 6).slice(0, 3);
  if (selected.length) return selected;
  return ranked.slice(0, 1);
}

function readTableRowsFromFile(file) {
  const ext = String(path.extname(file.storage_path || file.file_name || "") || "").toLowerCase();
  try {
    if (ext === ".csv") {
      const text = String(fs.readFileSync(file.storage_path, "utf8") || "");
      return text.split(/\r?\n/).map((line) => line.split(/[,\t]/));
    }
    if (ext === ".xlsx" || ext === ".xls") {
      const wb = XLSX.readFile(file.storage_path, { cellDates: false });
      const rows = [];
      for (const candidate of selectFinancialSheets(wb)) {
        rows.push(...candidate.rows.slice(0, 160));
      }
      return rows;
    }
  } catch (_e) {
    return [];
  }
  return [];
}

function collectTableMetricCandidates(files) {
  const out = {
    revenueGrowth: [],
    grossMargin: [],
    netMargin: [],
    pe: [],
    ps: [],
    pb: []
  };
  for (const file of files || []) {
    const ext = String(path.extname(file.storage_path || file.file_name || "") || "").toLowerCase();
    if (![".xlsx", ".xls", ".csv"].includes(ext)) continue;
    const rows = readTableRowsFromFile(file);
    out.revenueGrowth.push(...findMetricFromTableRows(rows, ["三年收入增长率", "收入增长率", "营收增长率", "cagr"], "percent"));
    out.grossMargin.push(...findMetricFromTableRows(rows, ["毛利率"], "percent"));
    out.netMargin.push(...findMetricFromTableRows(rows, ["净利率"], "percent"));
    out.pe.push(...findMetricFromTableRows(rows, ["市盈率", "pe"], "number"));
    out.ps.push(...findMetricFromTableRows(rows, ["市销率", "ps"], "number"));
    out.pb.push(...findMetricFromTableRows(rows, ["市净率", "pb"], "number"));
  }
  return out;
}

function inferProjectType(text) {
  if (hasAny(text, ["独角兽", "平台型", "互联网平台", "SaaS", "高成长"])) return "growth";
  if (hasAny(text, ["制造", "产线", "产能", "工厂", "设备", "材料", "重资产", "园区"])) return "manufacturing";
  return "general";
}

function getSnippet(text, pattern) {
  const source = String(text || "");
  const idx = source.search(pattern);
  if (idx < 0) return "";
  return source.slice(Math.max(0, idx - 20), Math.min(source.length, idx + 80)).replace(/\s+/g, " ").trim();
}

function scoreByBuckets(value, buckets, fallback = 0) {
  if (value == null || Number.isNaN(value)) return fallback;
  for (const bucket of buckets) {
    if (bucket.when(value)) return bucket.score;
  }
  return fallback;
}

function buildItem(itemRule, score, reason, evidence, confidence = "medium") {
  return {
    item_id: itemRule.id,
    item_name: itemRule.name,
    max_score: itemRule.max_score,
    score: clamp(round1(score), 0, itemRule.max_score),
    reason: safeText(reason),
    evidence: (evidence || []).filter(Boolean).slice(0, 4),
    confidence
  };
}

function evaluateVeto(text) {
  const vetoes = [];
  const checks = [
    { id: "regulatory_block", name: "监管/上市障碍", patterns: [/监管障碍/, /上市障碍/, /重大合规障碍/] },
    { id: "cash_runway_short", name: "现金覆盖不足三个季度", patterns: [/现金.{0,12}不到.{0,6}三个季度/, /现金.{0,12}不足.{0,6}三个季度/] },
    { id: "equity_structure_bad", name: "股权结构严重不合理", patterns: [/股权结构不合理/, /创始人比例过低/, /A轮.{0,8}50%以下/] },
    { id: "controller_unstable", name: "实控人稳定性问题", patterns: [/实控人年龄大/, /实控人不稳定/] }
  ];
  for (const check of checks) {
    const hit = check.patterns.find((p) => p.test(text));
    if (hit) {
      vetoes.push({
        id: check.id,
        name: check.name,
        evidence: getSnippet(text, hit)
      });
    }
  }
  return vetoes;
}

function evaluateMarket(text, dimRule) {
  const items = [];
  const marketSignals = countMatches(text, ["百亿", "千亿", "万亿", "TAM", "SAM", "SOM", "渗透率"]);
  const item1 = buildItem(
    dimRule.items[0],
    marketSignals >= 3 ? 5 : marketSignals >= 2 ? 3 : marketSignals >= 1 ? 1 : 0,
    marketSignals >= 2 ? "材料中出现市场空间与渗透率相关证据，可支持市场容量判断。" : "市场空间与渗透率定量信息不足。",
    [getSnippet(text, /百亿|千亿|万亿|渗透率|TAM|SAM|SOM/)]
  );
  items.push(item1);

  const cycleSignals = countMatches(text, ["5年", "10年", "长期", "增长周期", "产业升级", "长期趋势"]);
  items.push(buildItem(
    dimRule.items[1],
    cycleSignals >= 3 ? 5 : cycleSignals >= 2 ? 3 : cycleSignals >= 1 ? 1 : 0,
    cycleSignals >= 2 ? "材料中能识别中长期增长周期描述。" : "缺少明确的中长期增长周期证据。",
    [getSnippet(text, /5年|10年|长期|增长周期|产业升级/)]
  ));

  const strategySignals = countMatches(text, ["国家战略", "需求确定", "政策支持", "景气", "国产替代", "节点加速"]);
  items.push(buildItem(
    dimRule.items[2],
    strategySignals >= 3 ? 5 : strategySignals >= 2 ? 3 : strategySignals >= 1 ? 1 : 0,
    strategySignals >= 2 ? "材料中有需求确定性或战略性驱动信号。" : "需求确定性与战略性描述不足。",
    [getSnippet(text, /国家战略|需求确定|政策支持|国产替代|节点加速/)]
  ));
  return items;
}

function evaluateTeam(text, dimRule) {
  const items = [];
  const bgSignals = countMatches(text, ["博士", "院士", "华为", "中科院", "腾讯", "阿里", "海归", "国家级", "世界级"]);
  items.push(buildItem(
    dimRule.items[0],
    bgSignals >= 4 ? 5 : bgSignals >= 2 ? 3 : bgSignals >= 1 ? 1 : 0,
    bgSignals >= 2 ? "团队背景信息较强。" : "团队背景可验证信息偏少。",
    [getSnippet(text, /博士|院士|华为|中科院|国家级|世界级/)]
  ));

  const stabilitySignals = countMatches(text, ["核心团队", "稳定", "磨合", "配置完整", "供应链", "交付", "研发", "销售"]);
  items.push(buildItem(
    dimRule.items[1],
    stabilitySignals >= 5 ? 4 : stabilitySignals >= 3 ? 3 : stabilitySignals >= 1 ? 1 : 0,
    stabilitySignals >= 3 ? "能识别较完整的团队配置与稳定性信息。" : "团队配置与稳定性证据不足。",
    [getSnippet(text, /核心团队|稳定|磨合|配置完整|研发|销售|交付/)]
  ));

  const executionSignals = countMatches(text, ["成功", "兑现", "量产", "交付", "订单", "前五客户", "历史业绩"]);
  items.push(buildItem(
    dimRule.items[2],
    executionSignals >= 5 ? 6 : executionSignals >= 3 ? 4 : executionSignals >= 1 ? 2 : 0,
    executionSignals >= 3 ? "存在一定历史兑现或执行证据。" : "历史成功与兑现能力证据不足。",
    [getSnippet(text, /成功|兑现|量产|交付|订单|前五客户/)]
  ));
  return items;
}

function evaluateBarrier(text, dimRule) {
  const items = [];
  const customerSignals = countMatches(text, ["量产", "前十", "前三", "前五客户", "头部客户", "合作两年以上"]);
  items.push(buildItem(
    dimRule.items[0],
    customerSignals >= 5 ? 6 : customerSignals >= 3 ? 4 : customerSignals >= 1 ? 2 : 0,
    customerSignals >= 3 ? "量产或头部客户验证信号较强。" : "客户验证与市场地位证据有限。",
    [getSnippet(text, /量产|前十|前三|前五客户|头部客户|合作两年以上/)]
  ));

  const techSignals = countMatches(text, ["技术壁垒", "专利", "know-how", "研发", "替代难", "核心技术", "工艺"]);
  items.push(buildItem(
    dimRule.items[1],
    techSignals >= 5 ? 6 : techSignals >= 3 ? 4 : techSignals >= 1 ? 2 : 0,
    techSignals >= 3 ? "存在较明显技术壁垒描述。" : "技术壁垒证据不足。",
    [getSnippet(text, /技术壁垒|专利|研发|替代难|核心技术|工艺/)]
  ));

  const mfgSignals = countMatches(text, ["良率", "交付", "产线", "爬坡", "质量体系", "制造"]);
  items.push(buildItem(
    dimRule.items[2],
    mfgSignals >= 4 ? 4 : mfgSignals >= 2 ? 2 : mfgSignals >= 1 ? 1 : 0,
    mfgSignals >= 2 ? "可识别制造和交付能力信号。" : "制造/工艺/交付壁垒证据不足。",
    [getSnippet(text, /良率|交付|产线|爬坡|质量体系|制造/)]
  ));

  const certSignals = countMatches(text, ["认证", "准入", "切换成本", "绑定", "许可", "资质"]);
  items.push(buildItem(
    dimRule.items[3],
    certSignals >= 4 ? 4 : certSignals >= 2 ? 2 : certSignals >= 1 ? 1 : 0,
    certSignals >= 2 ? "可识别认证、准入或切换成本壁垒。" : "认证/资源/切换成本壁垒信息不足。",
    [getSnippet(text, /认证|准入|切换成本|绑定|许可|资质/)]
  ));
  return items;
}

function evaluateFinance(text, dimRule, tableMetrics) {
  const growthCandidates = scoreMetricCandidates([
    { value: normalizeMetricValue(extractMetricPercent(text, ["三年收入增长率", "收入增长率", "营收增长率", "CAGR"]), "percent"), source: "text", confidence: 2, evidence: "文本提取" },
    ...(tableMetrics?.revenueGrowth || [])
  ]);
  const grossCandidates = scoreMetricCandidates([
    { value: normalizeMetricValue(extractMetricPercent(text, ["毛利率"]), "percent"), source: "text", confidence: 2, evidence: "文本提取" },
    ...(tableMetrics?.grossMargin || [])
  ]);
  const netCandidates = scoreMetricCandidates([
    { value: normalizeMetricValue(extractMetricPercent(text, ["净利率"]), "percent"), source: "text", confidence: 2, evidence: "文本提取" },
    ...(tableMetrics?.netMargin || [])
  ]);
  const growth = growthCandidates[0]?.value ?? null;
  const gross = grossCandidates[0]?.value ?? null;
  const net = netCandidates[0]?.value ?? null;
  const ocfPositive = hasAny(text, ["经营现金流转正", "经营现金流为正", "现金流转正"]);
  const ocfAboveProfit = hasAny(text, ["大于净利润", "超过净利润"]);
  const ocfTwoYears = hasAny(text, ["连续2年", "连续两年"]);
  const items = [];
  items.push(buildItem(
    dimRule.items[0],
    scoreByBuckets(growth, [
      { when: (v) => v >= 35, score: 5 },
      { when: (v) => v >= 25, score: 3 },
      { when: (v) => v >= 0, score: 1 }
    ], 0),
    growth != null ? `识别到收入增长率约 ${growth}%。` : "未识别到明确的收入增长率数据。",
    [growthCandidates[0]?.evidence || (growth != null ? `收入增长率=${growth}%` : "")],
    growth != null ? "high" : "low"
  ));
  items.push(buildItem(
    dimRule.items[1],
    scoreByBuckets(gross, [
      { when: (v) => v > 50, score: 5 },
      { when: (v) => v >= 30, score: 3 },
      { when: (v) => v >= 0, score: 1 }
    ], 0),
    gross != null ? `识别到毛利率约 ${gross}%。` : "未识别到明确的毛利率数据。",
    [grossCandidates[0]?.evidence || (gross != null ? `毛利率=${gross}%` : "")],
    gross != null ? "high" : "low"
  ));
  items.push(buildItem(
    dimRule.items[2],
    scoreByBuckets(net, [
      { when: (v) => v > 20, score: 5 },
      { when: (v) => v >= 10, score: 3 },
      { when: (v) => v >= 0, score: 1 },
      { when: (_v) => true, score: 0 }
    ], 0),
    net != null ? `识别到净利率约 ${net}%。` : "未识别到明确的净利率数据。",
    [netCandidates[0]?.evidence || (net != null ? `净利率=${net}%` : "")],
    net != null ? "high" : "low"
  ));
  let ocfScore = 0;
  if (ocfPositive) ocfScore = 2;
  if (ocfAboveProfit) ocfScore = Math.max(ocfScore, 4);
  if (ocfTwoYears && ocfPositive) ocfScore = 5;
  items.push(buildItem(
    dimRule.items[3],
    ocfScore,
    ocfScore > 0 ? "识别到经营现金流改善或转正信号。" : "未识别到明确的经营现金流正向证据。",
    [getSnippet(text, /经营现金流|现金流转正|大于净利润|连续2年|连续两年/)],
    ocfScore > 0 ? "medium" : "low"
  ));
  return items;
}

function evaluateValuation(text, dimRule, tableMetrics) {
  const peCandidates = scoreMetricCandidates([
    { value: normalizeMetricValue(extractMetricNumber(text, ["市盈率", "PE"]), "number"), source: "text", confidence: 2, evidence: "文本提取" },
    ...(tableMetrics?.pe || [])
  ]);
  const psCandidates = scoreMetricCandidates([
    { value: normalizeMetricValue(extractMetricNumber(text, ["市销率", "PS"]), "number"), source: "text", confidence: 2, evidence: "文本提取" },
    ...(tableMetrics?.ps || [])
  ]);
  const pbCandidates = scoreMetricCandidates([
    { value: normalizeMetricValue(extractMetricNumber(text, ["市净率", "PB"]), "number"), source: "text", confidence: 2, evidence: "文本提取" },
    ...(tableMetrics?.pb || [])
  ]);
  const pe = peCandidates[0]?.value ?? null;
  const ps = psCandidates[0]?.value ?? null;
  const pb = pbCandidates[0]?.value ?? null;
  const items = [];
  items.push(buildItem(
    dimRule.items[0],
    scoreByBuckets(pe, [
      { when: (v) => v >= 15 && v <= 30, score: 10 },
      { when: (v) => v > 30 && v <= 60, score: 5 },
      { when: (v) => v > 0, score: 1 }
    ], 0),
    pe != null ? `识别到PE约 ${pe}。` : "未识别到明确的PE数据。",
    [peCandidates[0]?.evidence || (pe != null ? `PE=${pe}` : "")],
    pe != null ? "high" : "low"
  ));
  items.push(buildItem(
    dimRule.items[1],
    scoreByBuckets(ps, [
      { when: (v) => v < 3, score: 5 },
      { when: (v) => v <= 6, score: 2 },
      { when: (v) => v > 0, score: 1 }
    ], 0),
    ps != null ? `识别到PS约 ${ps}。` : "未识别到明确的PS数据。",
    [psCandidates[0]?.evidence || (ps != null ? `PS=${ps}` : "")],
    ps != null ? "high" : "low"
  ));
  items.push(buildItem(
    dimRule.items[2],
    scoreByBuckets(pb, [
      { when: (v) => v < 3, score: 5 },
      { when: (v) => v <= 6, score: 2 },
      { when: (v) => v > 0, score: 1 }
    ], 0),
    pb != null ? `识别到PB约 ${pb}。` : "未识别到明确的PB数据。",
    [pbCandidates[0]?.evidence || (pb != null ? `PB=${pb}` : "")],
    pb != null ? "high" : "low"
  ));
  return items;
}

function evaluateFit(text, dimRule) {
  const items = [];
  const expansionSignals = countMatches(text, ["扩产", "建厂", "落地", "园区", "产线", "设备采购", "扩能"]);
  items.push(buildItem(
    dimRule.items[0],
    expansionSignals >= 4 ? 5 : expansionSignals >= 2 ? 3 : expansionSignals >= 1 ? 1 : 0,
    expansionSignals >= 2 ? "存在落地或扩产需求信号。" : "落地/扩产需求信息不足。",
    [getSnippet(text, /扩产|建厂|落地|园区|产线|扩能|设备采购/)]
  ));
  const synergySignals = countMatches(text, ["政府", "协同", "园区", "已投项目", "产业链", "双赢", "资源导入"]);
  items.push(buildItem(
    dimRule.items[1],
    synergySignals >= 4 ? 5 : synergySignals >= 2 ? 3 : synergySignals >= 1 ? 1 : 0,
    synergySignals >= 2 ? "存在政府、园区或已投项目协同信号。" : "协同价值证据不足。",
    [getSnippet(text, /政府|协同|园区|已投项目|产业链|双赢|资源导入/)]
  ));
  return items;
}

function sumScores(items) {
  return round1(items.reduce((acc, cur) => acc + Number(cur.score || 0), 0));
}

function inferRiskLevel(total, vetoed) {
  if (vetoed) return "重大风险";
  if (total >= 80) return "低";
  if (total >= 60) return "中";
  return "高";
}

function inferEvaluation(total, vetoed) {
  if (vetoed) return "Pass";
  if (total >= 85) return "A";
  if (total >= 75) return "B";
  if (total >= 60) return "C";
  return "D";
}

function buildDecision(total, vetoed) {
  if (vetoed) return "重大风险触发，进入补件复评或终止";
  if (total >= rules.decision_policy.score_threshold) return rules.decision_policy.at_or_above_threshold;
  return rules.decision_policy.below_threshold;
}

function evaluateScorecard({ project, extracted, files, webSearch }) {
  const text = buildCorpus({ project, extracted, files, webSearch });
  const projectType = inferProjectType(text);
  const vetoes = evaluateVeto(text);
  const tableMetrics = collectTableMetricCandidates(files || []);
  const dimensions = [];

  for (const dimRule of rules.dimensions) {
    let items = [];
    if (dimRule.id === "market") items = evaluateMarket(text, dimRule);
    if (dimRule.id === "team") items = evaluateTeam(text, dimRule);
    if (dimRule.id === "barrier") items = evaluateBarrier(text, dimRule);
    if (dimRule.id === "finance") items = evaluateFinance(text, dimRule, tableMetrics);
    if (dimRule.id === "valuation") items = evaluateValuation(text, dimRule, tableMetrics);
    if (dimRule.id === "fit") items = evaluateFit(text, dimRule);
    dimensions.push({
      id: dimRule.id,
      name: dimRule.name,
      max_score: dimRule.weight,
      score: sumScores(items),
      items
    });
  }

  const total = round1(dimensions.reduce((acc, cur) => acc + Number(cur.score || 0), 0));
  const vetoed = vetoes.length > 0;

  return {
    rules_version: rules.version,
    project_type: projectType,
    total_score: vetoed ? total : total,
    risk_level: inferRiskLevel(total, vetoed),
    evaluation: inferEvaluation(total, vetoed),
    decision: buildDecision(total, vetoed),
    veto_triggered: vetoed,
    veto_items: vetoes,
    extracted_metrics: {
      revenue_growth: tableMetrics.revenueGrowth[0]?.value ?? null,
      gross_margin: tableMetrics.grossMargin[0]?.value ?? null,
      net_margin: tableMetrics.netMargin[0]?.value ?? null,
      pe: tableMetrics.pe[0]?.value ?? null,
      ps: tableMetrics.ps[0]?.value ?? null,
      pb: tableMetrics.pb[0]?.value ?? null
    },
    dimensions,
    notes: [
      "当前为规则引擎第一版，定性项主要依据材料关键词和结构化文本信号评分。",
      "财务与估值分项优先使用从材料中抓取到的数值。",
      "若材料缺失，相关项会保守打分。"
    ]
  };
}

function buildScoreSummaryMarkdown(scoring) {
  const dims = scoring.dimensions || [];
  const lines = [
    "## 九、评分结果",
    `- 总分：${scoring.total_score}`,
    `- 风险等级：${scoring.risk_level}`,
    `- 综合评价：${scoring.evaluation}`,
    `- 当前处理建议：${scoring.decision}`
  ];
  if (scoring.veto_triggered) {
    lines.push(`- 一票否决：已触发（${(scoring.veto_items || []).map((x) => x.name).join("；")}）`);
  } else {
    lines.push("- 一票否决：未触发");
  }
  lines.push("");
  lines.push("| 维度 | 得分 | 满分 |");
  lines.push("|---|---:|---:|");
  dims.forEach((dim) => {
    lines.push(`| ${dim.name} | ${dim.score} | ${dim.max_score} |`);
  });
  return lines.join("\n");
}

module.exports = {
  evaluateScorecard,
  buildScoreSummaryMarkdown
};
