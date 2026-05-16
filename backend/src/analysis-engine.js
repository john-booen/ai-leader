const fs = require("fs");
const path = require("path");
const { exec, execFile } = require("child_process");
const { config } = require("./config");
const { buildVersionReport } = require("./utils");

const TEXT_EXTS = new Set([".txt", ".md"]);
const TABLE_EXTS = new Set([".csv", ".xls", ".xlsx"]);
const PDF_EXTS = new Set([".pdf"]);
const DOCX_EXTS = new Set([".docx"]);
const PPTX_EXTS = new Set([".pptx"]);
const IMAGE_EXTS = new Set([".jpg", ".jpeg", ".png", ".webp", ".tiff", ".bmp"]);
const MEDIA_EXTS = new Set([".mp3", ".wav", ".m4a", ".aac", ".flac", ".mp4", ".mov", ".avi", ".mkv"]);
const REPORT_DEPTH_SET = new Set(["standard", "deep", "ic"]);
const qccCliState = {
  authHash: "",
  initialized: false
};
const REPORT_DEPTH_PRESETS = {
  standard: {
    label: "标准版",
    queryCount: 8,
    searchMaxResultsCap: 8,
    evidenceSlice: 14,
    evidenceTextMaxChars: 50000,
    targetChars: 6500,
    chapterMinChars: 700,
    firstDraftMaxTokens: 4200,
    firstDraftTimeoutMs: 180000,
    fallbackMaxTokens: 3200,
    fallbackTimeoutMs: 180000,
    expandEnabled: false,
    expandTriggerChars: 0,
    expandMaxTokens: 0,
    expandTimeoutMs: 0,
    allowSectioned: false,
    sectionedTriggerChars: 0,
    sectionedMinExtracted: 0,
    sectionedMinWebItems: 0,
    sectionMaxTokens: 0,
    sectionTimeoutMs: 0
  },
  deep: {
    label: "深度版",
    queryCount: 12,
    searchMaxResultsCap: 14,
    evidenceSlice: 24,
    evidenceTextMaxChars: 90000,
    targetChars: 12000,
    chapterMinChars: 1100,
    firstDraftMaxTokens: 7000,
    firstDraftTimeoutMs: 240000,
    fallbackMaxTokens: 5200,
    fallbackTimeoutMs: 210000,
    expandEnabled: true,
    expandTriggerChars: 7000,
    expandMaxTokens: 7000,
    expandTimeoutMs: 240000,
    allowSectioned: false,
    sectionedTriggerChars: 0,
    sectionedMinExtracted: 0,
    sectionedMinWebItems: 0,
    sectionMaxTokens: 0,
    sectionTimeoutMs: 0
  },
  ic: {
    label: "投委会版",
    queryCount: 16,
    searchMaxResultsCap: 20,
    evidenceSlice: 32,
    evidenceTextMaxChars: 120000,
    targetChars: 16000,
    chapterMinChars: 1400,
    firstDraftMaxTokens: 9000,
    firstDraftTimeoutMs: 300000,
    fallbackMaxTokens: 6500,
    fallbackTimeoutMs: 240000,
    expandEnabled: true,
    expandTriggerChars: 9000,
    expandMaxTokens: 9800,
    expandTimeoutMs: 300000,
    allowSectioned: true,
    sectionedTriggerChars: 10500,
    sectionedMinExtracted: 3,
    sectionedMinWebItems: 8,
    sectionMaxTokens: 6500,
    sectionTimeoutMs: 300000
  }
};

function normalizeReportDepth(reportDepth) {
  return String(reportDepth || "").trim().toLowerCase();
}

function getReportDepthPreset(reportDepth) {
  const key = normalizeReportDepth(reportDepth);
  const picked = REPORT_DEPTH_SET.has(key) ? key : "deep";
  return {
    key: picked,
    ...REPORT_DEPTH_PRESETS[picked]
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatZhDate(input = new Date()) {
  const date = input instanceof Date ? input : new Date(input);
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const day = date.getDate();
  return `${year}年${month}月${day}日`;
}

function enforceReportDate(reportMarkdown, reportDateText) {
  const text = String(reportMarkdown || "");
  const normalizedDate = String(reportDateText || "").trim();
  if (!text || !normalizedDate) return text;

  if (/\*\*报告日期：[^*\n]+\*\*/.test(text)) {
    return text.replace(/\*\*报告日期：[^*\n]+\*\*/, `**报告日期：${normalizedDate}**`);
  }
  if (/报告日期：[^\n]+/.test(text)) {
    return text.replace(/报告日期：[^\n]+/, `报告日期：${normalizedDate}`);
  }
  if (/生成日期：[^\n]+/.test(text)) {
    return text.replace(/生成日期：[^\n]+/, `生成日期：${normalizedDate}`);
  }
  if (/\*\*版本：[^*\n]+\*\*/.test(text)) {
    return text.replace(/\*\*版本：[^*\n]+\*\*/, (match) => `${match}\n\n**报告日期：${normalizedDate}**`);
  }
  return text;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal
    });
  } finally {
    clearTimeout(timer);
  }
}

function trimTo(text, maxLen) {
  if (!text) return "";
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen)}\n\n[已截断：原文过长]`;
}

function cleanCompanyCandidate(raw) {
  return String(raw || "")
    .replace(/^\s*(?:query|wd|word)\s*[:=]\s*/i, "")
    .replace(/^\s*(?:项目名称|目标公司|标的公司|被尽调公司|公司名称|企业名称|主体名称|公司全称|项目公司|公司|企业)\s*[:：]\s*/i, "")
    .replace(/[*`>#]/g, " ")
    .replace(/^[“"'《\s]+|[”"'》\s]+$/g, "")
    .replace(/\s+(?:公司简介|公司业务|业务|核心产品|创始人|管理层|客户|供应商|融资|轮次|营收|利润|估值|竞争|对手|行业|地位|法务|诉讼|行政处罚|合规|新闻|负面|风险).*$/i, "")
    .replace(/[，,。；;：:]+$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80)
    .trim();
}

function extractCompanyKeyword(query) {
  const raw = String(query || "");
  const directMatch = raw.match(/([\u4e00-\u9fa5A-Za-z0-9（）()·\-\s]{2,80}?(?:股份有限公司|有限责任公司|有限公司|集团|公司))/);
  if (directMatch?.[1]) {
    return cleanCompanyCandidate(directMatch[1]);
  }
  return raw
    .replace(/\b(公司简介|公司|业务|核心产品|创始人|管理层|客户|供应商|融资|轮次|营收|利润|估值|竞争|对手|行业|地位|法务|诉讼|行政处罚|合规|专利|软著|风险|负面|新闻|工商|股东|实控人|被执行|失信|经营异常|税务)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

function isSuspiciousCompanyName(name) {
  const n = String(name || "").trim();
  if (!n) return true;
  const rules = [
    /^\?+$/,
    /\?{2,}/,
    /^(?:query|wd|word)\s*[:=]/i,
    /=>/,
    /https?:\/\//i,
    /www\./i,
    /^url[:：]/i,
    /(联网检索|附件|解析说明|provider|error|异常)/i
  ];
  return rules.some((re) => re.test(n));
}

function isGenericCompanyName(name) {
  const n = cleanCompanyCandidate(name);
  if (!n) return true;
  if (isSuspiciousCompanyName(n)) return true;
  const rules = [
    /^(?:目标公司|标的公司|被尽调公司|项目公司|公司名称|企业名称|主体名称|公司全称|公司|企业)$/i,
    /^(?:有限|有限公司|限公司|公司|项目|企业|待识别)$/i,
    /限公司\s+公司/,
    /^示例公司$/i,
    /^待识别公司$/i,
    /^未填写$/i,
    /^unknown$/i,
    /^company\d*$/i,
    /^测试公司$/i
  ];
  return rules.some((re) => re.test(n));
}

function looksLikeCompanyName(name) {
  const v = cleanCompanyCandidate(name);
  if (!v) return false;
  if (v.length < 2 || v.length > 80) return false;
  if (/[<>{}\[\]]/.test(v)) return false;
  if (isSuspiciousCompanyName(v)) return false;
  if (/^(公司名称|企业名称|主体名称|公司全称|名称)$/i.test(v)) return false;
  if (!/^[\u4e00-\u9fa5A-Za-z0-9（）()·\-\s]{2,}$/.test(v)) return false;

  const hasCompanyWord = /(公司|集团|有限|股份|企业|科技|资本|产业|实业|发展|研究院|中心)/.test(v);
  const hasEnoughChars = /^[\u4e00-\u9fa5A-Za-z0-9（）()·\-\s]{4,}$/.test(v);
  return hasCompanyWord || hasEnoughChars;
}

function addCompanyCandidate(scoreMap, raw, score) {
  const cleaned = cleanCompanyCandidate(raw);
  if (!looksLikeCompanyName(cleaned)) return;
  if (isGenericCompanyName(cleaned)) return;
  scoreMap.set(cleaned, (scoreMap.get(cleaned) || 0) + score);
}

function extractExplicitCompanyName(text) {
  const content = String(text || "");
  if (!content) return "";
  const labelPattern = /(?:目标公司|标的公司|被尽调公司|公司名称|企业名称|主体名称|公司全称|项目公司)\s*[:：]\s*([^\n\r；;，,。]{2,120})/g;
  let m;
  while ((m = labelPattern.exec(content)) !== null) {
    const direct = String(m[1] || "").match(/([\u4e00-\u9fa5A-Za-z0-9（）()·\-\s]{2,90}?(?:股份有限公司|有限责任公司|有限公司|集团有限公司|集团|公司))/);
    const candidate = cleanCompanyCandidate(direct?.[1] || m[1]);
    if (looksLikeCompanyName(candidate) && !isGenericCompanyName(candidate)) return candidate;
  }
  return "";
}

function inferCompanyNameFromText(text, scoreMap) {
  const content = String(text || "");
  if (!content) return;

  const explicitName = extractExplicitCompanyName(content);
  if (explicitName) {
    addCompanyCandidate(scoreMap, explicitName, 80);
  }

  const patterns = [
    { re: /(?:目标公司|标的公司|公司名称|企业名称|主体名称|公司全称|被尽调公司|项目公司)\s*[:：]\s*([^\n]{2,80})/g, score: 20 },
    { re: /(?:公司|企业)\s*[:：]\s*([^\n]{2,80})/g, score: 5 },
    { re: /^#\s*([^\n#]{2,80}?)(?:尽调报告|投资建议报告|商业计划书|项目说明)/gm, score: 6 },
    { re: /([\u4e00-\u9fa5A-Za-z0-9（）()·\-\s]{2,60}?(?:有限公司|股份有限公司|有限责任公司|集团|公司))/g, score: 3 }
  ];

  for (const p of patterns) {
    let m;
    while ((m = p.re.exec(content)) !== null) {
      addCompanyCandidate(scoreMap, m[1], p.score);
    }
  }
}

function inferCompanyNameFromFiles(files, scoreMap) {
  for (const f of files || []) {
    const n = String(f?.file_name || "");
    if (!n) continue;
    addCompanyCandidate(scoreMap, n.replace(/\.[^.]+$/, ""), 2);

    const m = n.match(/^(.+?)(?:尽调|尽职调查|商业计划书|BP|项目说明|融资计划|投资建议报告)/);
    if (m && m[1]) {
      addCompanyCandidate(scoreMap, m[1], 4);
    }
  }
}

function pickBestCompanyName(scoreMap) {
  let best = "";
  let bestScore = -1;
  for (const [name, score] of scoreMap.entries()) {
    if (score > bestScore) {
      best = name;
      bestScore = score;
    }
  }
  return best || "";
}

function inferCompanyNameForSearch({ project, extracted, files }) {
  const current = cleanCompanyCandidate(project?.company_name || "");
  if (current && !isGenericCompanyName(current)) {
    return current;
  }

  const scoreMap = new Map();
  inferCompanyNameFromFiles(files || [], scoreMap);
  for (const row of extracted || []) {
    inferCompanyNameFromText(row?.content || "", scoreMap);
  }
  return pickBestCompanyName(scoreMap);
}

function sanitizeModelOutput(markdown) {
  let out = String(markdown || "");
  out = out.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  out = out.replace(/^\uFEFF/, "");

  if (out.includes("<think>")) {
    const firstHeading = out.search(/^#{1,3}\s/m);
    if (firstHeading >= 0) {
      out = out.slice(firstHeading).trim();
    } else {
      out = out.replace(/<think>[\s\S]*/gi, "").trim();
    }
  }

  return out;
}

function pickApiKey() {
  const provider = config.providers.llm;
  if (provider === "openai") return config.llm.openaiApiKey;
  if (provider === "minimax") return config.llm.minimaxApiKey;
  if (provider === "custom") return config.llm.customApiKey;
  return "";
}

function getExt(file) {
  return String(file.ext || path.extname(file.file_name || "") || "").toLowerCase();
}

function decodeXmlEntities(str) {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_m, num) => String.fromCodePoint(parseInt(num, 10)));
}

function stripHtmlTags(input) {
  return String(input || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isBingOwnedUrl(url) {
  const u = String(url || "").toLowerCase();
  return (
    u.includes("://bing.com") ||
    u.includes("://www.bing.com") ||
    u.includes("://cn.bing.com") ||
    u.includes("://r.bing.com") ||
    u.includes("://th.bing.com")
  );
}

function isBaiduOwnedUrl(url) {
  const u = String(url || "").toLowerCase();
  return (
    u.includes("://baidu.com") ||
    u.includes("://www.baidu.com") ||
    u.includes("://m.baidu.com") ||
    u.includes("://baijiahao.baidu.com")
  );
}

function safeRequire(name, hint) {
  try {
    // eslint-disable-next-line global-require, import/no-dynamic-require
    return require(name);
  } catch (_e) {
    throw new Error(`依赖缺失: ${name}。请在 backend 执行 npm install。${hint || ""}`);
  }
}

async function parsePdfText(filePath) {
  const pdfParse = safeRequire("pdf-parse", "(用于PDF解析)");
  const buf = fs.readFileSync(filePath);
  const data = await pdfParse(buf);
  return String(data?.text || "").trim();
}

async function parsePdfTextByHelper(filePath, fileName) {
  const helperUrl = String(config.pdfHelper?.apiUrl || "").trim();
  if (!helperUrl) {
    return "";
  }
  if (typeof fetch !== "function") {
    throw new Error("当前 Node 版本不支持 fetch，请升级到 Node 18+");
  }

  const form = new FormData();
  const buf = fs.readFileSync(filePath);
  const blob = new Blob([buf], { type: "application/pdf" });
  form.append("file", blob, fileName || path.basename(filePath));

  const controller = new AbortController();
  const timeoutMs = Math.min(Math.max(Number(config.pdfHelper?.timeoutMs || 180000), 10000), 600000);
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${helperUrl.replace(/\/$/, "")}/api/extract-text`, {
      method: "POST",
      body: form,
      signal: controller.signal
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`PDF helper请求失败(${res.status})：${text.slice(0, 300)}`);
    }
    let data;
    try {
      data = JSON.parse(text);
    } catch (_e) {
      throw new Error("PDF helper返回了非JSON格式响应");
    }
    return String(data?.text || "").trim();
  } finally {
    clearTimeout(timer);
  }
}

async function parseDocxText(filePath) {
  const mammoth = safeRequire("mammoth", "(用于DOCX解析)");
  const out = await mammoth.extractRawText({ path: filePath });
  return String(out?.value || "").trim();
}

function parseCsvOrSheetText(filePath, ext) {
  if (ext === ".csv") {
    return String(fs.readFileSync(filePath, "utf8") || "").trim();
  }

  const XLSX = safeRequire("xlsx", "(用于Excel解析)");
  const workbook = XLSX.readFile(filePath, { cellDates: false });
  const lines = [];

  for (const sheetName of workbook.SheetNames.slice(0, 4)) {
    const sheet = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "" });
    lines.push(`## Sheet: ${sheetName}`);

    for (const row of rows.slice(0, 120)) {
      const vals = Array.isArray(row) ? row.slice(0, 25) : [];
      const rowText = vals.map((x) => String(x)).join("\t").trim();
      if (rowText) lines.push(rowText);
    }
  }

  return lines.join("\n").trim();
}

async function parsePptxText(filePath) {
  const JSZip = safeRequire("jszip", "(用于PPTX解析)");
  const buf = fs.readFileSync(filePath);
  const zip = await JSZip.loadAsync(buf);

  const slideNames = Object.keys(zip.files)
    .filter((n) => /^ppt\/slides\/slide\d+\.xml$/i.test(n))
    .sort((a, b) => {
      const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] || 0);
      const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] || 0);
      return na - nb;
    });

  const lines = [];
  for (const slideName of slideNames.slice(0, 60)) {
    const xml = await zip.files[slideName].async("string");
    const texts = [];
    const re = /<a:t>([\s\S]*?)<\/a:t>/g;
    let m;
    while ((m = re.exec(xml)) !== null) {
      const t = decodeXmlEntities(m[1]).trim();
      if (t) texts.push(t);
    }

    const slideNo = Number(slideName.match(/slide(\d+)\.xml/i)?.[1] || 0);
    if (texts.length) {
      lines.push(`## Slide ${slideNo}`);
      lines.push(texts.join(" | "));
    }
  }

  return lines.join("\n").trim();
}

async function callCustomService({ url, apiKey, payload, timeoutMs = 120000 }) {
  if (typeof fetch !== "function") {
    throw new Error("当前 Node 版本不支持 fetch，请升级到 Node 18+");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const headers = { "Content-Type": "application/json" };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal
    });

    const text = await res.text();
    if (!res.ok) {
      throw new Error(`外部服务请求失败(${res.status})：${text.slice(0, 300)}`);
    }

    let data;
    try {
      data = JSON.parse(text);
    } catch (_e) {
      throw new Error("外部服务返回了非JSON格式响应");
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

function pickTextFromResponse(data) {
  if (!data) return "";
  if (typeof data === "string") return data.trim();
  if (typeof data.text === "string") return data.text.trim();
  if (typeof data.transcript === "string") return data.transcript.trim();
  if (typeof data.content === "string") return data.content.trim();
  if (data.data && typeof data.data.text === "string") return data.data.text.trim();
  if (data.result && typeof data.result.text === "string") return data.result.text.trim();
  return "";
}

function normalizeSearchItem(item, fallbackQuery = "") {
  return {
    title: String(item?.title || "").trim(),
    snippet: String(item?.snippet || item?.description || "").trim(),
    url: String(item?.url || "").trim(),
    source: String(item?.source || "web").trim(),
    query: String(item?.query || fallbackQuery || "").trim(),
    source_name: String(item?.source_name || item?.sourceName || "").trim(),
    provider: String(item?.provider || item?.vendor || "").trim(),
    category: String(item?.category || item?.type || "").trim(),
    published_at: String(item?.published_at || item?.publishedAt || item?.date || "").trim()
  };
}

function dedupeSearchItems(items) {
  const seen = new Set();
  const out = [];
  for (const raw of items) {
    const it = normalizeSearchItem(raw);
    if (!it.title && !it.url && !it.snippet) continue;
    const key = it.url
      ? it.url.toLowerCase()
      : `${it.provider}|${it.source_name}|${it.category}|${it.title}|${it.query}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(it);
  }
  return out;
}

function buildCompanySearchNeedles(companyName) {
  const full = cleanCompanyCandidate(companyName);
  if (!full) return [];
  const short = full
    .replace(/(股份有限公司|有限责任公司|有限公司|集团|公司)$/u, "")
    .trim();
  const alias = short
    .replace(/(科技|智能|信息|电子|网络|数据|软件|技术|创新|发展|控股|产业|实业)$/u, "")
    .trim();
  return [full, short, alias].filter((item, idx, arr) => item && item.length >= 2 && arr.indexOf(item) === idx);
}

function filterSearchItemsByCompanyName(items, companyName, maxResults) {
  const normalizedItems = dedupeSearchItems(items || []);
  const needles = buildCompanySearchNeedles(companyName);
  if (!needles.length) {
    return normalizedItems.slice(0, Math.max(1, maxResults));
  }

  const scored = normalizedItems.map((item) => {
    const haystack = `${item.title || ""}\n${item.snippet || ""}\n${item.url || ""}`.toLowerCase();
    let score = 0;
    for (const needle of needles) {
      const normalizedNeedle = needle.toLowerCase();
      if ((item.title || "").toLowerCase().includes(normalizedNeedle)) score += 4;
      if ((item.snippet || "").toLowerCase().includes(normalizedNeedle)) score += 2;
      if ((item.url || "").toLowerCase().includes(normalizedNeedle)) score += 1;
    }
    return { item, score };
  });

  const matched = scored.filter((row) => row.score > 0).sort((a, b) => b.score - a.score).map((row) => row.item);
  if (matched.length > 0) {
    return matched;
  }
  return normalizedItems.slice(0, Math.max(1, Math.min(3, maxResults)));
}

function buildWebSearchQueries({ project, feedback, queryCount = 12 }) {
  const company = String(project?.company_name || "").trim();
  const projectName = String(project?.project_name || "").trim();
  const feedbackText = String(feedback || "").trim();

  const base = [
    `${company} 公司简介`,
    `${company} 公司 业务`,
    `${company} 核心产品`,
    `${company} 创始人 管理层`,
    `${company} 客户 供应商`,
    `${company} 融资 轮次`,
    `${company} 营收 利润`,
    `${company} 估值`,
    `${company} 竞争 对手`,
    `${company} 行业 地位`,
    `${company} 法务 诉讼`,
    `${company} 行政处罚 合规`,
    `${company} 专利 软著`,
    `${company} 风险 负面 新闻`,
    `${projectName} 行业 增速`
  ];

  if (feedbackText) {
    base.unshift(`${company} ${feedbackText}`);
  }

  return base
    .map((x) => x.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, Math.max(1, queryCount));
}

async function searchByDuckDuckGo(queries, maxResults) {
  const DDG = safeRequire("duck-duck-scrape", "(用于联网搜索)");
  const results = [];
  const errors = [];

  for (const q of queries) {
    try {
      const resp = await DDG.search(q, {
        safeSearch: DDG.SafeSearchType.MODERATE
      });

      const rows = Array.isArray(resp?.results) ? resp.results : [];
      for (const row of rows.slice(0, Math.max(1, maxResults))) {
        results.push(
          normalizeSearchItem(
            {
              title: decodeXmlEntities(row?.title || ""),
              snippet: decodeXmlEntities(row?.description || ""),
              url: row?.url || "",
              source: "duckduckgo",
              query: q
            },
            q
          )
        );
      }
    } catch (e) {
      errors.push(`query=${q} => ${e.message}`);
    }

    await sleep(120);
  }

  return {
    items: prioritizeSearchItems(results, Math.max(maxResults * 2, maxResults)),
    errors
  };
}

async function searchByBingHtml(queries, maxResults) {
  if (typeof fetch !== "function") {
    throw new Error("当前 Node 版本不支持 fetch，请升级到 Node 18+");
  }

  const results = [];
  const errors = [];

  for (const q of queries) {
    try {
      const url = `https://www.bing.com/search?q=${encodeURIComponent(q)}&setlang=zh-Hans`;
      const res = await fetchWithTimeout(url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
        }
      }, 12000);

      const html = await res.text();
      if (!res.ok) {
        throw new Error(`Bing请求失败(${res.status})`);
      }

      const beforeCount = results.length;
      const blocks = html.match(/<li class="b_algo"[\s\S]*?<\/li>/gi) || [];
      for (const block of blocks.slice(0, Math.max(1, maxResults))) {
        const linkMatch = block.match(/<h2>\s*<a[^>]*href="([^"]+)"/i);
        const titleMatch = block.match(/<h2>\s*<a[^>]*>([\s\S]*?)<\/a>/i);
        const snippetMatch = block.match(/<p>([\s\S]*?)<\/p>/i);

        const item = normalizeSearchItem({
          title: decodeXmlEntities(stripHtmlTags(titleMatch?.[1] || "")),
          snippet: decodeXmlEntities(stripHtmlTags(snippetMatch?.[1] || "")),
          url: linkMatch?.[1] || "",
          source: "bing",
          query: q
        });
        if (item.url) results.push(item);
      }

      if (results.length === beforeCount) {
        const hrefMatches = [...html.matchAll(/href="(https?:\/\/[^"]+)"/gi)].map((m) => m[1]);
        const candidates = [...new Set(hrefMatches)]
          .map((u) => decodeXmlEntities(u))
          .filter((u) => /^https?:\/\//i.test(u))
          .filter((u) => !isBingOwnedUrl(u))
          .filter((u) => !/go\.microsoft\.com\/fwlink/i.test(u))
          .slice(0, Math.max(1, maxResults));

        for (const u of candidates) {
          results.push(
            normalizeSearchItem({
              title: `Bing结果链接: ${u}`,
              snippet: "来自Bing页面链接提取（无摘要）",
              url: u,
              source: "bing_link_extract",
              query: q
            })
          );
        }
      }
    } catch (e) {
      errors.push(`query=${q} => ${e.message}`);
    }

    await sleep(120);
  }

  return {
    items: dedupeSearchItems(results).slice(0, Math.max(1, maxResults)),
    errors
  };
}

async function searchByBaiduHtml(queries, maxResults) {
  if (typeof fetch !== "function") {
    throw new Error("当前 Node 版本不支持 fetch，请升级到 Node 18+");
  }

  const results = [];
  const errors = [];
  const userAgent =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

  for (const q of queries) {
    try {
      const tryUrls = [
        `https://www.baidu.com/s?wd=${encodeURIComponent(q)}`,
        `https://m.baidu.com/s?word=${encodeURIComponent(q)}`,
        `http://m.baidu.com/s?word=${encodeURIComponent(q)}`
      ];

      let html = "";
      let gotResultPage = false;

      for (const url of tryUrls) {
        const res = await fetchWithTimeout(url, {
          headers: {
            "User-Agent": userAgent,
            "Accept-Language": "zh-CN,zh;q=0.9"
          }
        }, 10000);
        const body = await res.text();
        const title = (body.match(/<title>([\s\S]{0,120}?)<\/title>/i) || [])[1] || "";

        if (!res.ok) {
          continue;
        }
        if (/百度安全验证/i.test(title) || /安全验证/.test(body)) {
          continue;
        }
        html = body;
        gotResultPage = true;
        break;
      }

      if (!gotResultPage) {
        errors.push(`query=${q} => 百度返回安全验证页面，无法抓取结果`);
        continue;
      }

      const beforeCount = results.length;

      // 方案1：优先解析 h3 标题链接
      const h3Anchors = [...html.matchAll(/<h3[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<\/h3>/gi)];
      for (const m of h3Anchors.slice(0, Math.max(1, maxResults))) {
        const href = decodeXmlEntities(m[1] || "").trim();
        const title = decodeXmlEntities(stripHtmlTags(m[2] || "")).trim();
        const absUrl = href.startsWith("//")
          ? `https:${href}`
          : href.startsWith("/")
            ? `https://www.baidu.com${href}`
            : href;

        if (!absUrl || !/^https?:\/\//i.test(absUrl)) continue;
        if (isBaiduOwnedUrl(absUrl) && !/\/link\?url=/i.test(absUrl)) continue;

        results.push(
          normalizeSearchItem({
            title: title || `百度结果链接: ${absUrl}`,
            snippet: "",
            url: absUrl,
            source: "baidu",
            query: q
          })
        );
      }

      // 方案2：兜底提取全页链接
      if (results.length === beforeCount) {
        const hrefMatches = [...html.matchAll(/href="(https?:\/\/[^"]+)"/gi)].map((x) => decodeXmlEntities(x[1]));
        const candidates = [...new Set(hrefMatches)]
          .filter((u) => /^https?:\/\//i.test(u))
          .filter((u) => !isBaiduOwnedUrl(u) || /\/link\?url=/i.test(u))
          .slice(0, Math.max(1, maxResults));

        for (const u of candidates) {
          results.push(
            normalizeSearchItem({
              title: `百度结果链接: ${u}`,
              snippet: "来自百度页面链接提取（无摘要）",
              url: u,
              source: "baidu_link_extract",
              query: q
            })
          );
        }
      }
    } catch (e) {
      errors.push(`query=${q} => ${e.message}`);
    }

    await sleep(120);
  }

  return {
    items: dedupeSearchItems(results).slice(0, Math.max(1, maxResults)),
    errors
  };
}

async function searchByTavily(queries, maxResults) {
  const apiKey = String(config.webSearch.apiKey || "").trim();
  if (!apiKey) {
    return { items: [], errors: ["Tavily API Key 未配置"] };
  }
  if (typeof fetch !== "function") {
    throw new Error("当前 Node 版本不支持 fetch，请升级到 Node 18+");
  }

  const apiUrl = String(config.webSearch.apiUrl || "https://api.tavily.com/search").trim();
  const results = [];
  const errors = [];

  for (const q of queries) {
    try {
      const res = await fetchWithTimeout(
        apiUrl,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            api_key: apiKey,
            query: q,
            topic: "general",
            search_depth: "advanced",
            max_results: Math.max(1, Math.min(10, maxResults)),
            include_answer: false,
            include_raw_content: false
          })
        },
        20000
      );

      const text = await res.text();
      if (!res.ok) {
        throw new Error(`Tavily请求失败(${res.status})：${text.slice(0, 300)}`);
      }

      let data;
      try {
        data = JSON.parse(text);
      } catch (_e) {
        throw new Error("Tavily 返回了非 JSON 格式响应");
      }

      const rows = Array.isArray(data?.results) ? data.results : [];
      for (const row of rows.slice(0, Math.max(1, maxResults))) {
        results.push(
          normalizeSearchItem(
            {
              title: row?.title || q,
              snippet: row?.content || row?.snippet || "",
              url: row?.url || "",
              source: "web",
              source_name: (() => {
                try {
                  return new URL(String(row?.url || "")).hostname || "Tavily";
                } catch (_err) {
                  return "Tavily";
                }
              })(),
              provider: "tavily",
              category: "web",
              query: q,
              published_at: row?.published_date || ""
            },
            q
          )
        );
      }
    } catch (e) {
      errors.push(`query=${q} => ${e.message}`);
    }

    await sleep(120);
  }

  return {
    items: dedupeSearchItems(results).slice(0, Math.max(1, maxResults)),
    errors
  };
}

async function searchByCustomApi(queries, maxResults) {
  if (!config.webSearch.apiUrl) {
    return { items: [], errors: ["WEB_SEARCH_API_URL 未配置"] };
  }

  const data = await callCustomService({
    url: config.webSearch.apiUrl,
    apiKey: config.webSearch.apiKey,
    payload: {
      queries,
      max_results: maxResults,
      scenario: "due_diligence"
    },
    timeoutMs: 120000
  });

  const rows = Array.isArray(data?.results)
    ? data.results
    : Array.isArray(data?.items)
      ? data.items
      : Array.isArray(data?.data?.results)
        ? data.data.results
        : [];

  return {
    items: dedupeSearchItems(rows).slice(0, Math.max(1, maxResults)),
    errors: []
  };
}

function getDefaultQccCliBin() {
  return process.platform === "win32" ? "qcc.cmd" : "qcc";
}

function execFileAsync(command, args, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    const done = (error, stdout, stderr) => {
      if (error) {
        const hint = String(stderr || stdout || error.message || "").trim();
        reject(new Error(hint || error.message || "命令执行失败"));
        return;
      }
      resolve({
        stdout: String(stdout || ""),
        stderr: String(stderr || "")
      });
    };

    if (process.platform === "win32" && /\.cmd$/i.test(command)) {
      const escaped = [command, ...(args || [])]
        .map((part) => `"${String(part).replace(/"/g, '\\"')}"`)
        .join(" ");
      exec(escaped, { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 }, done);
      return;
    }

    execFile(command, args, { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 }, done);
  });
}

function hashText(value) {
  return String(value || "")
    .split("")
    .reduce((acc, ch) => ((acc * 31) + ch.charCodeAt(0)) >>> 0, 7)
    .toString(16);
}

function extractFirstJsonBlock(text) {
  const raw = String(text || "").trim();
  if (!raw) throw new Error("企查查 CLI 返回为空");
  const candidates = [
    { start: raw.indexOf("{"), end: raw.lastIndexOf("}") },
    { start: raw.indexOf("["), end: raw.lastIndexOf("]") }
  ].filter((item) => item.start >= 0 && item.end > item.start);

  for (const item of candidates) {
    const sliced = raw.slice(item.start, item.end + 1);
    try {
      return JSON.parse(sliced);
    } catch (_e) {
      // continue
    }
  }

  try {
    return JSON.parse(raw);
  } catch (_e) {
    throw new Error(`企查查 CLI 返回了非 JSON 内容：${raw.slice(0, 200)}`);
  }
}

function summarizeQccObject(item) {
  const summaryFields = [
    ["摘要", item?.摘要],
    ["股东名称", item?.股东名称],
    ["持股比例", item?.持股比例],
    ["融资轮次", item?.融资轮次],
    ["融资金额", item?.融资金额],
    ["企业估值", item?.企业估值],
    ["投资方", Array.isArray(item?.投资方) ? item.投资方.join("、") : item?.投资方],
    ["情感类型", item?.情感类型],
    ["来源", item?.来源],
    ["标题", item?.标题],
    ["法定代表人", item?.OperName || item?.LegalPersonName],
    ["登记状态", item?.Status || item?.ShortStatus],
    ["注册资本", item?.RegistCapi || item?.RegisteredCapital],
    ["成立日期", item?.StartDate || item?.CreateDate],
    ["行业", item?.Industry || item?.IndustryName],
    ["案号", item?.CaseNo],
    ["案号", item?.案号],
    ["案由", item?.CaseReason],
    ["案由", item?.案由],
    ["文书标题", item?.文书标题],
    ["裁判结果", item?.裁判结果],
    ["裁判日期", item?.裁判日期],
    ["发布日期", item?.PublishDate || item?.Date]
  ];
  return summaryFields
    .filter((entry) => entry[1])
    .map(([label, value]) => `${label}:${String(value).trim()}`)
    .join("；");
}

function pickQccPayloadRows(payload) {
  if (Array.isArray(payload)) return payload;
  const nestedArrays = ["股东信息", "裁判文书", "新闻舆情", "新闻舆情信息", "融资信息", "对外投资", "变更记录"];
  for (const key of nestedArrays) {
    if (Array.isArray(payload?.[key])) return payload[key];
  }
  if (payload?.股权融资 && typeof payload.股权融资 === "object") {
    const nested = [];
    for (const value of Object.values(payload.股权融资)) {
      if (Array.isArray(value)) nested.push(...value);
    }
    if (nested.length) return nested;
  }
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.result)) return payload.result;
  if (Array.isArray(payload?.results)) return payload.results;
  if (Array.isArray(payload?.items)) return payload.items;
  if (payload?.data && typeof payload.data === "object") return [payload.data];
  if (payload?.result && typeof payload.result === "object") return [payload.result];
  if (payload && typeof payload === "object") return [payload];
  return [];
}

function normalizeQccCliItems(payload, { query, category, sourceName, companyName }) {
  const rows = pickQccPayloadRows(payload);
  const companyLabel = cleanCompanyCandidate(companyName) || extractCompanyKeyword(query) || cleanCompanyCandidate(query) || "目标公司";
  return rows.map((item) =>
    normalizeSearchItem(
      {
        title:
          item?.股东名称 ? `${companyLabel} 股东 ${item.股东名称}` :
          item?.融资轮次 ? `${companyLabel} ${item.融资轮次}融资` :
          item?.标题 ? `${companyLabel} ${item.标题}` :
          item?.文书标题 ? `${companyLabel} ${item.文书标题}` :
          item?.案号 ? `${companyLabel} ${item.案号}` :
          item?.Name ||
          item?.CompanyName ||
          item?.Title ||
          item?.CaseTitle ||
          item?.NewsTitle ||
          item?.EntName ||
          `${companyLabel} ${sourceName}`,
        snippet:
          item?.Summary ||
          item?.Content ||
          item?.Description ||
          item?.Reason ||
          summarizeQccObject(item),
        url: item?.Url || item?.Link || item?.链接 || item?.CaseUrl || "",
        source: "database",
        source_name: sourceName,
        provider: "qcc_cli",
        category,
        query,
        published_at: item?.发布时间 || item?.裁判日期 || item?.发布日期 || item?.融资日期 || item?.PublishDate || item?.Date || item?.CreateDate || ""
      },
      query
    )
  );
}

async function ensureQccCliReady() {
  if (!config.qccAgent.enabled || config.qccAgent.accessMode !== "cli") {
    throw new Error("企查查 CLI 未启用");
  }

  const authorization = String(config.qccAgent.authorization || "").trim();
  if (!authorization) {
    throw new Error("企查查 Authorization 未配置");
  }

  if (!config.qccAgent.autoInit) return;

  const nextHash = hashText(authorization);
  if (qccCliState.initialized && qccCliState.authHash === nextHash) {
    return;
  }

  const cliBin = String(config.qccAgent.cliBin || "").trim() || getDefaultQccCliBin();
  await execFileAsync(cliBin, ["init", "--authorization", authorization], 120000);
  qccCliState.initialized = true;
  qccCliState.authHash = nextHash;
}

async function runQccCliCommand(commandText, companyName) {
  const trimmedCommand = String(commandText || "").trim();
  if (!trimmedCommand) {
    return { items: [], errors: [] };
  }

  await ensureQccCliReady();
  const cliBin = String(config.qccAgent.cliBin || "").trim() || getDefaultQccCliBin();
  const args = trimmedCommand.split(/\s+/).filter(Boolean);
  args.push("--json");
  args.push(companyName);

  const { stdout } = await execFileAsync(cliBin, args, 120000);
  return extractFirstJsonBlock(stdout);
}

async function searchByQccCliQueries(queries, maxResults) {
  if (!config.qccAgent.enabled || config.qccAgent.accessMode !== "cli") {
    return { items: [], errors: [] };
  }

  const results = [];
  const errors = [];
  const executed = new Set();

  for (const query of queries) {
    const companyName = extractCompanyKeyword(query) || cleanCompanyCandidate(query);
    if (!companyName) continue;

    const plans = [
      {
        key: `registration:${companyName}`,
        command: config.qccAgent.commandRegistration,
        category: "company_profile",
        sourceName: "企查查-工商信息"
      },
      {
        key: `shareholder:${companyName}`,
        command: config.qccAgent.commandShareholder,
        category: "equity",
        sourceName: "企查查-股东信息"
      },
      {
        key: `judicial:${companyName}`,
        command: config.qccAgent.commandJudicial,
        category: "legal",
        sourceName: "企查查-司法风险"
      }
    ];

    if (config.qccAgent.commandFunding) {
      plans.push({
        key: `funding:${companyName}`,
        command: config.qccAgent.commandFunding,
        category: "funding",
        sourceName: "企查查-融资信息"
      });
    }
    if (config.qccAgent.commandNews) {
      plans.push({
        key: `news:${companyName}`,
        command: config.qccAgent.commandNews,
        category: "news",
        sourceName: "企查查-新闻舆情"
      });
    }

    for (const plan of plans) {
      if (!plan.command || executed.has(plan.key)) continue;
      executed.add(plan.key);
      try {
        const payload = await runQccCliCommand(plan.command, companyName);
        results.push(...normalizeQccCliItems(payload, {
          query,
          companyName,
          category: plan.category,
          sourceName: plan.sourceName
        }));
      } catch (error) {
        errors.push(`qcc ${plan.command} ${companyName} => ${error.message}`);
      }
      await sleep(80);
    }
  }

  return {
    items: dedupeSearchItems(results),
    errors
  };
}

function mergeSearchOutputs(primary, secondary, maxResults) {
  const mergedItems = dedupeSearchItems([...(primary.items || []), ...(secondary.items || [])])
    .sort((a, b) => {
      const score = (item) => {
        if (item?.provider === "qcc_cli") return 0;
        if (item?.source === "database") return 1;
        return 2;
      };
      return score(a) - score(b);
    });
  const mergedErrors = [...(primary.errors || []), ...(secondary.errors || [])];
  return { items: mergedItems, errors: mergedErrors };
}

function prioritizeSearchItems(items, maxResults) {
  const rows = dedupeSearchItems(items || []).sort((a, b) => {
    const score = (item) => {
      if (item?.provider === "qcc_cli") return 0;
      if (item?.source === "database") return 1;
      return 2;
    };
    return score(a) - score(b);
  });

  const limit = Math.max(1, maxResults);
  const preferredCategories = ["company_profile", "equity", "funding", "legal", "news", "industry", "web"];
  const categoryCaps = {
    company_profile: 1,
    equity: 2,
    funding: 3,
    legal: 3,
    news: 3,
    industry: 2,
    web: 2,
    other: 1
  };
  const byCategory = new Map();
  for (const item of rows) {
    const key = item.category || "other";
    if (!byCategory.has(key)) byCategory.set(key, []);
    byCategory.get(key).push(item);
  }

  for (const [key, bucket] of byCategory.entries()) {
    bucket.sort((a, b) => {
      const parseTime = (value) => {
        const ts = Date.parse(String(value || "").replace(/\./g, "-"));
        return Number.isFinite(ts) ? ts : 0;
      };
      const timeDiff = parseTime(b.published_at) - parseTime(a.published_at);
      if (timeDiff !== 0) return timeDiff;
      return (b.snippet || "").length - (a.snippet || "").length;
    });
    byCategory.set(key, bucket);
  }

  const picked = [];
  const used = new Set();

  for (const category of preferredCategories) {
    const bucket = byCategory.get(category) || [];
    const cap = categoryCaps[category] || 1;
    for (const item of bucket) {
      if (used.has(item)) continue;
      picked.push(item);
      used.add(item);
      if (picked.length >= limit || bucket.filter((x) => used.has(x)).length >= cap) break;
    }
    if (picked.length >= limit) return picked;
  }

  for (const item of rows) {
    if (used.has(item)) continue;
    const category = item.category || "other";
    const cap = categoryCaps[category] || 1;
    const existingInCategory = picked.filter((x) => (x.category || "other") === category).length;
    if (existingInCategory >= cap) continue;
    picked.push(item);
    used.add(item);
    if (picked.length >= limit) break;
  }

  return picked;
}

async function searchInternetEvidence({ project, feedback, reportDepth, queryCountOverride, maxResultsOverride, providerOverride }) {
  const provider = providerOverride || config.providers.webSearch;
  const depthPreset = getReportDepthPreset(reportDepth);
  const globalMaxResults = Math.min(Math.max(1, config.webSearch.maxResults || 12), 24);
  const maxResults = Math.min(
    globalMaxResults,
    Math.max(1, Number(maxResultsOverride || depthPreset.searchMaxResultsCap || globalMaxResults))
  );
  const queries = buildWebSearchQueries({
    project,
    feedback,
    queryCount: Math.max(1, Number(queryCountOverride || depthPreset.queryCount))
  });

  try {
    let out = { items: [], errors: [], provider, queries, report_depth: depthPreset.key };
    if (provider === "baidu") {
      const baiduOut = await searchByBaiduHtml(queries, maxResults);
      // 百度在部分环境下会触发安全验证，自动补充 DuckDuckGo 以保证有检索证据
      if ((baiduOut.items || []).length >= Math.min(6, maxResults)) {
        out = { ...baiduOut, provider, queries, report_depth: depthPreset.key };
      } else {
        const ddgOut = await searchByDuckDuckGo(queries, maxResults);
        const merged = mergeSearchOutputs(baiduOut, ddgOut, maxResults);
        out = {
          ...merged,
          provider: "baidu+duckduckgo_fallback",
          queries,
          report_depth: depthPreset.key
        };
      }
    } else if (provider === "bing") {
      const bingOut = await searchByBingHtml(queries, maxResults);
      out = { ...bingOut, provider, queries, report_depth: depthPreset.key };
    } else if (provider === "duckduckgo") {
      const ddgOut = await searchByDuckDuckGo(queries, maxResults);
      if ((ddgOut.items || []).length > 0) {
        out = { ...ddgOut, provider, queries, report_depth: depthPreset.key };
      } else {
        const baiduOut = await searchByBaiduHtml(queries, maxResults);
        out = {
          items: baiduOut.items || [],
          errors: [...(ddgOut.errors || []), ...(baiduOut.errors || [])],
          provider: "duckduckgo->baidu_fallback",
          queries,
          report_depth: depthPreset.key
        };
      }
    } else if (provider === "tavily") {
      const tavilyOut = await searchByTavily(queries, maxResults);
      if ((tavilyOut.items || []).length > 0) {
        out = { ...tavilyOut, provider, queries, report_depth: depthPreset.key };
      } else {
        const ddgOut = await searchByDuckDuckGo(queries, maxResults);
        out = {
          items: dedupeSearchItems([...(tavilyOut.items || []), ...(ddgOut.items || [])]).slice(0, Math.max(1, maxResults)),
          errors: [...(tavilyOut.errors || []), ...(ddgOut.errors || [])],
          provider: "tavily->duckduckgo_fallback",
          queries,
          report_depth: depthPreset.key
        };
      }
    } else if (provider === "custom") {
      const customOut = await searchByCustomApi(queries, maxResults);
      out = { ...customOut, provider, queries, report_depth: depthPreset.key };
    } else if (provider === "none") {
      out = { items: [], errors: [], provider, queries, report_depth: depthPreset.key };
    } else {
      out = {
        items: [],
        errors: [`不支持的 WEB_SEARCH_PROVIDER: ${provider}`],
        provider,
        queries,
        report_depth: depthPreset.key
      };
    }

    if (config.providers.dataApi === "qcc_cli" && !isGenericCompanyName(project?.company_name || "")) {
      const qccOut = await searchByQccCliQueries(queries, maxResults);
      out = mergeSearchOutputs(out, qccOut, maxResults);
      out.provider =
        provider === "none"
          ? "qcc_cli"
          : `${provider}+qcc_cli`;
      out.queries = queries;
      out.report_depth = depthPreset.key;
    }

    out.items = prioritizeSearchItems(
      filterSearchItemsByCompanyName(out.items || [], project?.company_name || "", Math.max(maxResults * 2, maxResults)),
      maxResults
    );
    return out;
  } catch (e) {
    return {
      items: [],
      errors: [e.message || "联网检索失败"],
      provider,
      queries,
      report_depth: depthPreset.key
    };
  }
}

async function parseImageByOcr(file) {
  if (config.providers.ocr !== "custom") {
    return { status: "unsupported", reason: "未启用OCR服务" };
  }
  if (!config.ocr.apiUrl || !config.ocr.apiKey) {
    return { status: "failed", reason: "OCR配置不完整（缺少 OCR_API_URL 或 OCR_API_KEY）" };
  }

  const base64 = fs.readFileSync(file.storage_path).toString("base64");
  const data = await callCustomService({
    url: config.ocr.apiUrl,
    apiKey: config.ocr.apiKey,
    payload: {
      file_name: file.file_name,
      mime_type: file.mime_type || "",
      ext: getExt(file),
      file_base64: base64
    }
  });

  const text = pickTextFromResponse(data);
  if (!text) {
    return { status: "failed", reason: "OCR返回为空" };
  }

  return { status: "ok", text };
}

async function parseMediaByAsr(file) {
  if (config.providers.asr !== "custom") {
    return { status: "unsupported", reason: "未启用ASR服务" };
  }
  if (!config.asr.apiUrl || !config.asr.apiKey) {
    return { status: "failed", reason: "ASR配置不完整（缺少 ASR_API_URL 或 ASR_API_KEY）" };
  }

  const base64 = fs.readFileSync(file.storage_path).toString("base64");
  const data = await callCustomService({
    url: config.asr.apiUrl,
    apiKey: config.asr.apiKey,
    payload: {
      file_name: file.file_name,
      mime_type: file.mime_type || "",
      ext: getExt(file),
      file_base64: base64
    },
    timeoutMs: 240000
  });

  const text = pickTextFromResponse(data);
  if (!text) {
    return { status: "failed", reason: "ASR返回为空" };
  }

  return { status: "ok", text };
}

async function parseSingleFile(file) {
  const ext = getExt(file);

  try {
    if (TEXT_EXTS.has(ext)) {
      const text = String(fs.readFileSync(file.storage_path, "utf8") || "").trim();
      return text
        ? { status: "ok", text }
        : { status: "failed", reason: "文本为空" };
    }

    if (TABLE_EXTS.has(ext)) {
      const text = parseCsvOrSheetText(file.storage_path, ext);
      return text
        ? { status: "ok", text }
        : { status: "failed", reason: "表格内容为空" };
    }

    if (PDF_EXTS.has(ext)) {
      let text = "";
      let helperError = "";
      try {
        text = await parsePdfTextByHelper(file.storage_path, file.file_name);
      } catch (e) {
        helperError = e.message || "PDF helper解析失败";
      }
      if (!text) {
        text = await parsePdfText(file.storage_path);
      }
      return text
        ? { status: "ok", text }
        : { status: "failed", reason: helperError || "PDF可提取文本为空" };
    }

    if (DOCX_EXTS.has(ext)) {
      const text = await parseDocxText(file.storage_path);
      return text
        ? { status: "ok", text }
        : { status: "failed", reason: "DOCX可提取文本为空" };
    }

    if (PPTX_EXTS.has(ext)) {
      const text = await parsePptxText(file.storage_path);
      return text
        ? { status: "ok", text }
        : { status: "failed", reason: "PPTX可提取文本为空" };
    }

    if (IMAGE_EXTS.has(ext)) {
      return parseImageByOcr(file);
    }

    if (MEDIA_EXTS.has(ext)) {
      return parseMediaByAsr(file);
    }

    if (ext === ".doc" || ext === ".ppt" || ext === ".xls") {
      return { status: "unsupported", reason: `暂不支持老Office二进制格式(${ext})` };
    }

    return { status: "unsupported", reason: `不支持的文件扩展名(${ext || "unknown"})` };
  } catch (e) {
    return { status: "failed", reason: e.message || "解析失败" };
  }
}

async function extractTextEvidence(files) {
  const extracted = [];
  const unsupported = [];
  const failed = [];

  for (const f of files) {
    const result = await parseSingleFile(f);
    if (result.status === "ok") {
      extracted.push({
        file_name: f.file_name,
        ext: getExt(f),
        content: trimTo(result.text, 6000)
      });
      continue;
    }

    if (result.status === "unsupported") {
      unsupported.push({ file: f.file_name, reason: result.reason || "不支持" });
      continue;
    }

    failed.push({ file: f.file_name, reason: result.reason || "解析失败" });
  }

  return { extracted, unsupported, failed };
}

function buildManifestText(files) {
  return files
    .map((f, i) => {
      return `${i + 1}. 文件名=${f.file_name} | 类型=${f.material_type || "other"} | 来源=${f.source_type || "upload_material"} | 扩展名=${f.ext || ""}`;
    })
    .join("\n");
}

function buildEvidenceText(extracted) {
  if (!extracted.length) return "无可直接解析文本。";
  return extracted
    .map((x, idx) => {
      return `【证据片段 ${idx + 1} | ${x.file_name}】\n${x.content}`;
    })
    .join("\n\n");
}

function buildWebEvidenceText(items) {
  if (!items.length) return "无互联网检索证据。";
  return items
    .map((x, idx) => {
      const title = x.title || "无标题";
      const snippet = x.snippet || "无摘要";
      const url = x.url || "";
      const provider = x.provider || x.source || "web";
      const sourceName = x.source_name || "未标注来源名";
      const publishedAt = x.published_at || "未标注发布时间";
      const query = x.query || "未记录查询词";
      const category = x.category || "未分类";
      return [
        `【互联网证据 ${idx + 1}】${title}`,
        `URL: ${url}`,
        `Provider: ${provider}`,
        `来源名: ${sourceName}`,
        `分类: ${category}`,
        `查询词: ${query}`,
        `发布时间: ${publishedAt}`,
        `摘要: ${snippet}`
      ].join("\n");
    })
    .join("\n\n");
}

function buildExternalEvidenceDigest(items) {
  const rows = Array.isArray(items) ? items : [];
  if (!rows.length) {
    return {
      text: "无外部核验结果。",
      categorySummary: {},
      providerSummary: {}
    };
  }

  const categorySummary = {};
  const providerSummary = {};
  const grouped = new Map();

  for (const row of rows) {
    const item = normalizeSearchItem(row);
    const category = item.category || "other";
    const provider = item.provider || item.source_name || "unknown";
    categorySummary[category] = (categorySummary[category] || 0) + 1;
    providerSummary[provider] = (providerSummary[provider] || 0) + 1;
    if (!grouped.has(category)) grouped.set(category, []);
    grouped.get(category).push(item);
  }

  const categoryOrder = ["company_profile", "equity", "funding", "legal", "news", "industry", "web", "other"];
  const lines = [
    `分类统计：${categoryOrder
      .filter((key) => categorySummary[key])
      .map((key) => `${key}:${categorySummary[key]}`)
      .join(" | ") || "无"}`,
    `来源统计：${Object.entries(providerSummary)
      .map(([key, value]) => `${key}:${value}`)
      .join(" | ") || "无"}`
  ];

  for (const category of categoryOrder) {
    const bucket = grouped.get(category);
    if (!bucket || !bucket.length) continue;
    lines.push(`【${category}】`);
    bucket.slice(0, 5).forEach((item, idx) => {
      lines.push(`${idx + 1}. ${item.title || "未命名结果"}`);
      if (item.snippet) lines.push(`摘要: ${item.snippet}`);
      if (item.source_name || item.provider) lines.push(`来源: ${item.source_name || item.provider}`);
      if (item.published_at) lines.push(`时间: ${item.published_at}`);
    });
  }

  return {
    text: lines.join("\n"),
    categorySummary,
    providerSummary
  };
}

function getChatEndpoint() {
  const base = String(config.llm.baseUrl || "").replace(/\/+$/, "");
  return `${base}/chat/completions`;
}

function normalizeAssistantContent(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((x) => {
        if (typeof x === "string") return x;
        if (x && typeof x.text === "string") return x.text;
        if (x && typeof x.content === "string") return x.content;
        return "";
      })
      .join("\n")
      .trim();
  }
  if (content && typeof content.text === "string") return content.text;
  return "";
}

function getNonWhitespaceLength(text) {
  return String(text || "").replace(/\s+/g, "").length;
}

async function buildSectionedDeepReport({
  systemPrompt,
  project,
  versionNo,
  feedback,
  reportDateText,
  manifestText,
  evidenceText,
  webSearch,
  webEvidence,
  depthPreset
}) {
  const evidenceForSection = trimTo(evidenceText, 28000);
  const webForSection = trimTo(webEvidence, 8000);
  const sections = [
    {
      heading: "## 1. 执行摘要",
      minChars: 1200,
      focus: "输出投资亮点、核心风险、投委建议、需补充材料清单。"
    },
    {
      heading: "## 2. 公司概况",
      minChars: 1800,
      focus: "深度分析工商主体、历史沿革、股权结构、组织与管理层，并补充可核查证据。"
    },
    {
      heading: "## 3. 公司业务分析",
      minChars: 2200,
      focus: "分析业务结构、商业模式、客户/渠道、技术壁垒、增长驱动与约束。"
    },
    {
      heading: "## 4. 行业分析与竞争对手分析",
      minChars: 2400,
      focus: "输出行业空间、增速、监管、竞争格局、对标公司对比表与优劣势。"
    },
    {
      heading: "## 5. 财务分析、法务合规与综合结论",
      minChars: 2600,
      focus: "给出财务指标拆解、现金流风险、法务合规风险、评分与投委建议、补充材料清单。"
    }
  ];

  const outputs = [];
  for (const sec of sections) {
    const prompt = [
      `项目：${project.project_name}`,
      `公司：${project.company_name}`,
      `版本：v${versionNo}`,
      `报告日期：${reportDateText}`,
      feedback ? `用户本轮意见：${feedback}` : "用户本轮意见：无",
      "",
      `只输出当前章节：${sec.heading}`,
      `篇幅下限：不少于 ${sec.minChars} 中文字符`,
      `章节任务：${sec.focus}`,
      "",
      "统一规则：",
      "1) 正文保持投委会报告风格，不要每段都插入证据来源。",
      "2) 关键结论可少量使用 [证据:文件名] 或 [证据:URL]，但证据来源应主要集中到章节末或报告末尾的“证据来源汇总”。",
      "3) 无证据不得下结论，必须明确写“材料不足，需补充”。",
      "4) 必须包含定量拆解、情景推演、可执行建议。",
      "",
      "文件清单：",
      manifestText || "无",
      "",
      "可解析证据：",
      evidenceForSection,
      "",
      `联网检索Provider：${webSearch.provider || "none"}`,
      `联网检索结果数：${(webSearch.items || []).length}`,
      "互联网检索证据：",
      webForSection
    ].join("\n");

    try {
      const out = await callOpenAICompatible(
        [
          { role: "system", content: systemPrompt },
          { role: "user", content: prompt }
        ],
        {
          maxTokens: depthPreset?.sectionMaxTokens || 6500,
          timeoutMs: depthPreset?.sectionTimeoutMs || 300000
        }
      );
      outputs.push(String(out || "").trim());
    } catch (_e) {
      outputs.push(`${sec.heading}\n\n材料不足，需补充。`);
    }
  }

  return outputs.join("\n\n");
}

async function callOpenAICompatible(messages, opts = {}) {
  if (typeof fetch !== "function") {
    throw new Error("当前 Node 版本不支持 fetch，请升级到 Node 18+");
  }

  const apiKey = pickApiKey();
  if (!apiKey) {
    throw new Error("LLM API Key 未配置");
  }

  const endpoint = getChatEndpoint();
  const controller = new AbortController();
  const timeoutMs = Math.min(Math.max(Number(opts.timeoutMs || 300000), 120000), 900000);
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const reqBody = {
      model: config.llm.model,
      temperature: 0.2,
      messages
    };
    if (Number.isFinite(Number(opts.maxTokens)) && Number(opts.maxTokens) > 0) {
      reqBody.max_tokens = Number(opts.maxTokens);
    }

    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify(reqBody),
      signal: controller.signal
    });

    const text = await res.text();
    if (!res.ok) {
      throw new Error(`LLM请求失败(${res.status})：${text.slice(0, 500)}`);
    }

    let data;
    try {
      data = JSON.parse(text);
    } catch (_e) {
      throw new Error("LLM返回了非JSON格式响应");
    }

    const content = normalizeAssistantContent(data?.choices?.[0]?.message?.content);
    if (!content || !String(content).trim()) {
      throw new Error("LLM返回内容为空");
    }

    const cleaned = sanitizeModelOutput(content);
    if (!cleaned) {
      throw new Error("LLM返回为空（已去除思考标记后）");
    }
    return cleaned;
  } finally {
    clearTimeout(timer);
  }
}

async function buildLiveReport({ project, files, versionNo, feedback, reportDepth, onStage }) {
  const depthPreset = getReportDepthPreset(reportDepth);
  const reportDepthKey = depthPreset.key;
  const reportDateText = formatZhDate();
  if (typeof onStage === "function") {
    await onStage("extracting_evidence", "正在解析上传材料并识别公司主体");
  }
  const parsed = await extractTextEvidence(files);
  const inferredCompanyName = inferCompanyNameForSearch({
    project,
    extracted: parsed.extracted || [],
    files
  });
  const effectiveProject = inferredCompanyName
    ? { ...project, company_name: inferredCompanyName }
    : project;
  const imageOnlyInput = Array.isArray(files) && files.length > 0 && files.every((file) => IMAGE_EXTS.has(getExt(file)));
  const shouldSkipWebSearch = imageOnlyInput || isGenericCompanyName(effectiveProject.company_name);
  if (typeof onStage === "function") {
    const detail = shouldSkipWebSearch
      ? "公司主体未稳定识别或当前为图片单文件模式，外部数据核验将跳过"
      : `已识别公司主体 ${effectiveProject.company_name}，开始执行外部数据核验`;
    await onStage("external_verification", detail);
  }
  const webSearch = shouldSkipWebSearch
    ? {
        items: [],
        errors: [
          imageOnlyInput
            ? "图片单文件模式默认跳过联网检索，以优先完成OCR与正文分析"
            : "公司主体名称尚未识别，已跳过联网检索"
        ],
        provider: imageOnlyInput ? "skipped_image_only" : "skipped_no_company",
        queries: [],
        report_depth: reportDepthKey
      }
    : await searchInternetEvidence({
        project: effectiveProject,
        feedback,
        reportDepth: reportDepthKey,
        queryCountOverride: imageOnlyInput ? 4 : undefined,
        maxResultsOverride: imageOnlyInput ? 6 : undefined,
        providerOverride: imageOnlyInput && config.providers.webSearch === "baidu" ? "duckduckgo" : undefined
      });
  const webEvidence = buildWebEvidenceText(webSearch.items || []);
  const externalDigest = buildExternalEvidenceDigest(webSearch.items || []);

  const manifestText = buildManifestText(files);
  const evidenceSubset = parsed.extracted.slice(0, Math.max(1, depthPreset.evidenceSlice || 28));
  const omitted = Math.max(0, parsed.extracted.length - evidenceSubset.length);
  const evidenceText = trimTo(
    buildEvidenceText(evidenceSubset),
    Math.max(12000, depthPreset.evidenceTextMaxChars || 90000)
  );
  const hasAnyEvidence = parsed.extracted.length > 0 || (webSearch.items || []).length > 0;

  if (!hasAnyEvidence) {
    const fallback = buildVersionReport({
      project: effectiveProject,
      versionNo,
      filesCount: files.length,
      feedback: feedback || "",
      runMode: "live"
    });

    const appendix = [
      "",
      "## 附件：解析说明",
      "- 当前未提取到可用文本证据，且联网检索未返回有效结果，无法执行深度推断。",
      `- 未解析文件数：${parsed.unsupported.length}`,
      `- 解析失败文件数：${parsed.failed.length}`,
      parsed.unsupported.length
        ? `- 未解析清单：${parsed.unsupported.map((x) => `${x.file}(${x.reason})`).join("；")}`
        : "- 未解析清单：无",
      parsed.failed.length
        ? `- 解析失败清单：${parsed.failed.map((x) => `${x.file}(${x.reason})`).join("；")}`
        : "- 解析失败清单：无",
      `- 报告深度模式：${depthPreset.label}(${reportDepthKey})`,
      `- 联网检索Provider：${webSearch.provider || "none"}`,
      `- 联网检索结果数：${(webSearch.items || []).length}`,
      `- 联网检索查询：${(webSearch.queries || []).join(" | ") || "无"}`,
      (webSearch.errors || []).length
        ? `- 联网检索异常：${webSearch.errors.join("；")}`
        : "- 联网检索异常：无"
    ].join("\n");

    return {
      reportMarkdown: `${fallback}\n${appendix}\n`,
      parseMeta: {
        ...parsed,
        web_search: webSearch,
        report_depth: reportDepthKey
      }
    };
  }

  if (typeof onStage === "function") {
    await onStage("building_report", "外部数据核验完成，开始生成尽调报告");
  }

  const systemPrompt = [
    "你是一名一级市场人民币基金尽调主审AI。",
    "严格规则：无出处、无证据不下结论；证据不足必须明确写“材料不足，需补充”。",
    "深度规则：输出为可直接提交投委会的长篇报告，必须深度分析而非罗列。",
    `当前报告深度模式：${depthPreset.label}(${reportDepthKey})。`,
    "只输出 Markdown 报告正文，不要输出额外解释。"
  ].join("\n");

  const userPrompt = [
    `项目：${effectiveProject.project_name}`,
    `公司：${effectiveProject.company_name}`,
    `版本：v${versionNo}`,
    `报告日期：${reportDateText}`,
    feedback ? `用户本轮意见：${feedback}` : "用户本轮意见：无",
    "",
    "请按以下章节输出（必须完整）：",
    "1. 执行摘要（2页内）",
    "2. 公司概况",
    "3. 公司业务分析",
    "4. 行业分析",
    "5. 竞争对手分析",
    "6. 财务分析",
    "7. 法务与合规提示",
    "8. 综合结论与投委建议",
    "9. 评分结果（Base/EQ/Penalty/Final + A/B/C/D）",
    "",
    `当前深度模式：${depthPreset.label}(${reportDepthKey})`,
    "深度与篇幅要求（必须遵守）：",
    `1) 报告总篇幅不少于 ${depthPreset.targetChars} 字（中文字符，不含附件）。`,
    `2) 除执行摘要外，每个一级章节至少 ${depthPreset.chapterMinChars} 字。`,
    "3) 必须包含：定量拆解、对比分析、情景推演（乐观/基准/悲观）、可执行建议。",
    "4) 每个章节末尾都给出“材料不足，需补充”清单（如有）。",
    "",
    "引用规则：正文不要每段都放“证据来源”。关键结论可少量使用 [证据:文件名] 或 [证据:URL]，但必须在报告末尾集中输出“证据来源汇总”，按上传资料、互联网公开信息、数据库接口返回结果分类列示。",
    "如证据冲突，明确写出冲突项。",
    "如果外部核验里出现工商、股东、融资、司法、新闻等结构化证据，优先吸收进对应章节，不要只放在附件。",
    "",
    "文件清单：",
    manifestText || "无",
    "",
    `可解析证据条数：${parsed.extracted.length}（本次提供前${evidenceSubset.length}条，省略${omitted}条）`,
    "可解析证据文本：",
    evidenceText,
    "",
    `联网检索Provider：${webSearch.provider || "none"}`,
    `联网检索结果数：${(webSearch.items || []).length}`,
    "外部核验结构化摘要：",
    externalDigest.text,
    "",
    "互联网检索证据：",
    webEvidence
  ].join("\n");

  let llmMarkdown = "";
  try {
    llmMarkdown = await callOpenAICompatible([
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt }
    ], {
      maxTokens: depthPreset.firstDraftMaxTokens,
      timeoutMs: depthPreset.firstDraftTimeoutMs
    });
  } catch (deepErr) {
    const fallbackPrompt = [
      `项目：${project.project_name}`,
      `公司：${project.company_name}`,
      `版本：v${versionNo}`,
      `报告日期：${reportDateText}`,
      feedback ? `用户本轮意见：${feedback}` : "用户本轮意见：无",
      "",
      "请按尽调模板输出完整报告（执行摘要、公司概况、业务、行业、竞对、财务、法务、结论、评分）。",
      "要求：结论必须有证据支撑；正文不要每段都写证据来源；证据来源集中放到报告末尾“证据来源汇总”；无证据必须写“材料不足，需补充”。",
      "",
      "文件清单：",
      manifestText || "无",
      "",
        "可解析证据文本：",
        evidenceText,
        "",
        "外部核验结构化摘要：",
        externalDigest.text,
        "",
        "互联网检索证据：",
        webEvidence
      ].join("\n");

    try {
      llmMarkdown = await callOpenAICompatible([
        { role: "system", content: systemPrompt },
        { role: "user", content: fallbackPrompt }
      ], {
        maxTokens: depthPreset.fallbackMaxTokens,
        timeoutMs: depthPreset.fallbackTimeoutMs
      });
    } catch (_fallbackErr) {
      const deterministicFallback = buildVersionReport({
        project,
        versionNo,
        filesCount: files.length,
        feedback: feedback || "",
        runMode: "live"
      });

      llmMarkdown = [
        deterministicFallback,
        "## 深度分析补充（降级模式）",
        "- 说明：本轮LLM调用异常，以下内容基于已解析证据与联网检索自动汇总，需人工复核。",
        "### 已解析证据摘要",
        evidenceText || "无",
        "### 联网检索证据摘要",
        webEvidence || "无",
        "### 外部核验结构化摘要",
        externalDigest.text || "无",
        "### 待补充材料清单",
        "1. 三年财务报表与审计报告",
        "2. 主要客户/供应商合同与收入拆分",
        "3. 诉讼、行政处罚、资质许可证明",
        "4. 行业与竞品第三方数据报告"
      ].join("\n");
    }
  }

  // 若首稿仍偏短，自动进行一次扩写，尽量接近“数十页”报告体量
  if (depthPreset.expandEnabled && getNonWhitespaceLength(llmMarkdown) < depthPreset.expandTriggerChars) {
    const expandPrompt = [
      "请在不改变既有结论真实性与证据引用规则的前提下，对以下报告进行深度扩写。",
      "扩写要求：",
      `1) 总篇幅 >= ${depthPreset.targetChars} 中文字符；`,
      "2) 保持原有一级章节结构；",
      "3) 补充定量测算、同业对比、风险传导链、投后行动清单；",
      "4) 任何无证据内容必须标注“材料不足，需补充”；",
      "5) 正文不要每段重复证据来源，证据来源集中保留在报告末尾。",
      "",
      "原报告：",
      llmMarkdown,
      "",
      "可用证据补充（文件+联网）：",
      evidenceText,
      "",
      "外部核验结构化摘要：",
      externalDigest.text,
      "",
      webEvidence
    ].join("\n");

    try {
      const expanded = await callOpenAICompatible([
        { role: "system", content: systemPrompt },
        { role: "user", content: expandPrompt }
      ], {
        maxTokens: depthPreset.expandMaxTokens,
        timeoutMs: depthPreset.expandTimeoutMs
      });

      if (getNonWhitespaceLength(expanded) > getNonWhitespaceLength(llmMarkdown)) {
        llmMarkdown = expanded;
      }
    } catch (_expandErr) {
      // 扩写失败不影响主流程，保留首稿，避免任务整体失败
    }
  }

  const enableSectionedDeepMode =
    Boolean(config.analysis?.enableSectionedDeepMode) &&
    depthPreset.allowSectioned &&
    (
      parsed.extracted.length >= (depthPreset.sectionedMinExtracted || 0) ||
      (webSearch.items || []).length >= (depthPreset.sectionedMinWebItems || 0)
    );

  if (enableSectionedDeepMode && getNonWhitespaceLength(llmMarkdown) < depthPreset.sectionedTriggerChars) {
    try {
      const sectioned = await buildSectionedDeepReport({
        systemPrompt,
        project,
        versionNo,
        feedback,
        reportDateText,
        manifestText,
        evidenceText,
        webSearch,
        webEvidence,
        depthPreset
      });
      if (getNonWhitespaceLength(sectioned) > getNonWhitespaceLength(llmMarkdown)) {
        llmMarkdown = sectioned;
      }
    } catch (_sectionErr) {
      // 章节重建失败时仍返回现有报告，避免任务失败
    }
  }

  const appendix = [
    "",
    "## 附件：解析说明",
    `- 可解析文本文件数：${parsed.extracted.length}`,
    `- 未解析文件数：${parsed.unsupported.length}`,
    `- 解析失败文件数：${parsed.failed.length}`,
    parsed.unsupported.length
      ? `- 未解析清单：${parsed.unsupported.map((x) => `${x.file}(${x.reason})`).join("；")}`
      : "- 未解析清单：无",
    parsed.failed.length
      ? `- 解析失败清单：${parsed.failed.map((x) => `${x.file}(${x.reason})`).join("；")}`
      : "- 解析失败清单：无",
    `- 报告深度模式：${depthPreset.label}(${reportDepthKey})`,
    `- 联网检索Provider：${webSearch.provider || "none"}`,
    `- 联网检索结果数：${(webSearch.items || []).length}`,
    `- 联网检索查询：${(webSearch.queries || []).join(" | ") || "无"}`,
    (webSearch.items || []).length
      ? `- 联网检索样例：${(webSearch.items || [])
          .slice(0, 3)
          .map((x) => `${x.title}(${x.url})`)
          .join("；")}`
      : "- 联网检索样例：无",
    (webSearch.errors || []).length
      ? `- 联网检索异常：${webSearch.errors.join("；")}`
      : "- 联网检索异常：无"
  ].join("\n");

  return {
    reportMarkdown: `${enforceReportDate(llmMarkdown, reportDateText)}\n${appendix}\n`,
    parseMeta: {
      ...parsed,
      web_search: webSearch,
      external_digest: externalDigest,
      report_depth: reportDepthKey
    }
  };
}

async function buildReportForMode({ project, files, versionNo, feedback, runMode, reportDepth, onStage }) {
  const reportDepthPreset = getReportDepthPreset(reportDepth);
  if (runMode === "live") {
    return buildLiveReport({
      project,
      files,
      versionNo,
      feedback,
      reportDepth: reportDepthPreset.key,
      onStage
    });
  }

  return {
    reportMarkdown: buildVersionReport({
      project,
      versionNo,
      filesCount: files.length,
      feedback: feedback || "",
      runMode
    }),
    parseMeta: {
      extracted: [],
      unsupported: [],
      failed: [],
      report_depth: reportDepthPreset.key
    }
  };
}

module.exports = {
  sleep,
  buildReportForMode,
  extractTextEvidence,
  searchInternetEvidence
};
