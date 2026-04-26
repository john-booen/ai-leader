const fs = require("fs");
const path = require("path");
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
    if (!it.url) continue;
    const key = it.url.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(it);
  }
  return out;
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
    items: dedupeSearchItems(results).slice(0, Math.max(1, maxResults)),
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

function mergeSearchOutputs(primary, secondary, maxResults) {
  const mergedItems = dedupeSearchItems([...(primary.items || []), ...(secondary.items || [])])
    .slice(0, Math.max(1, maxResults));
  const mergedErrors = [...(primary.errors || []), ...(secondary.errors || [])];
  return { items: mergedItems, errors: mergedErrors };
}

async function searchInternetEvidence({ project, feedback, reportDepth }) {
  const provider = config.providers.webSearch;
  const depthPreset = getReportDepthPreset(reportDepth);
  const globalMaxResults = Math.min(Math.max(1, config.webSearch.maxResults || 12), 24);
  const maxResults = Math.min(
    globalMaxResults,
    Math.max(1, depthPreset.searchMaxResultsCap || globalMaxResults)
  );
  const queries = buildWebSearchQueries({
    project,
    feedback,
    queryCount: depthPreset.queryCount
  });

  if (provider === "none") {
    return { items: [], errors: [], provider, queries, report_depth: depthPreset.key };
  }

  try {
    if (provider === "baidu") {
      const baiduOut = await searchByBaiduHtml(queries, maxResults);
      // 百度在部分环境下会触发安全验证，自动补充 DuckDuckGo 以保证有检索证据
      if ((baiduOut.items || []).length >= Math.min(6, maxResults)) {
        return { ...baiduOut, provider, queries, report_depth: depthPreset.key };
      }
      const ddgOut = await searchByDuckDuckGo(queries, maxResults);
      const merged = mergeSearchOutputs(baiduOut, ddgOut, maxResults);
      return {
        ...merged,
        provider: "baidu+duckduckgo_fallback",
        queries,
        report_depth: depthPreset.key
      };
    }
    if (provider === "bing") {
      const out = await searchByBingHtml(queries, maxResults);
      return { ...out, provider, queries, report_depth: depthPreset.key };
    }
    if (provider === "duckduckgo") {
      const out = await searchByDuckDuckGo(queries, maxResults);
      if ((out.items || []).length > 0) {
        return { ...out, provider, queries, report_depth: depthPreset.key };
      }
      // duckduckgo失败时自动降级到baidu，避免任务中断
      const baiduOut = await searchByBaiduHtml(queries, maxResults);
      return {
        items: baiduOut.items || [],
        errors: [...(out.errors || []), ...(baiduOut.errors || [])],
        provider: "duckduckgo->baidu_fallback",
        queries,
        report_depth: depthPreset.key
      };
    }
    if (provider === "custom") {
      const out = await searchByCustomApi(queries, maxResults);
      return { ...out, provider, queries, report_depth: depthPreset.key };
    }
    return {
      items: [],
      errors: [`不支持的 WEB_SEARCH_PROVIDER: ${provider}`],
      provider,
      queries,
      report_depth: depthPreset.key
    };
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
      feedback ? `用户本轮意见：${feedback}` : "用户本轮意见：无",
      "",
      `只输出当前章节：${sec.heading}`,
      `篇幅下限：不少于 ${sec.minChars} 中文字符`,
      `章节任务：${sec.focus}`,
      "",
      "统一规则：",
      "1) 所有关键结论后标注 [证据:文件名] 或 [证据:URL]。",
      "2) 无证据不得下结论，必须明确写“材料不足，需补充”。",
      "3) 必须包含定量拆解、情景推演、可执行建议。",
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

async function buildLiveReport({ project, files, versionNo, feedback, reportDepth }) {
  const depthPreset = getReportDepthPreset(reportDepth);
  const reportDepthKey = depthPreset.key;
  const parsed = await extractTextEvidence(files);
  const webSearch = await searchInternetEvidence({
    project,
    feedback,
    reportDepth: reportDepthKey
  });
  const webEvidence = buildWebEvidenceText(webSearch.items || []);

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
      project,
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

  const systemPrompt = [
    "你是一名一级市场人民币基金尽调主审AI。",
    "严格规则：无出处、无证据不下结论；证据不足必须明确写“材料不足，需补充”。",
    "深度规则：输出为可直接提交投委会的长篇报告，必须深度分析而非罗列。",
    `当前报告深度模式：${depthPreset.label}(${reportDepthKey})。`,
    "只输出 Markdown 报告正文，不要输出额外解释。"
  ].join("\n");

  const userPrompt = [
    `项目：${project.project_name}`,
    `公司：${project.company_name}`,
    `版本：v${versionNo}`,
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
    "引用规则：每个关键结论后加 [证据:文件名] 或 [证据:URL]。",
    "如证据冲突，明确写出冲突项。",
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
      feedback ? `用户本轮意见：${feedback}` : "用户本轮意见：无",
      "",
      "请按尽调模板输出完整报告（执行摘要、公司概况、业务、行业、竞对、财务、法务、结论、评分）。",
      "要求：结论必须有证据引用；无证据必须写“材料不足，需补充”。",
      "",
      "文件清单：",
      manifestText || "无",
      "",
      "可解析证据文本：",
      evidenceText,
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
      "4) 任何无证据内容必须标注“材料不足，需补充”。",
      "",
      "原报告：",
      llmMarkdown,
      "",
      "可用证据补充（文件+联网）：",
      evidenceText,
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
    reportMarkdown: `${llmMarkdown}\n${appendix}\n`,
    parseMeta: {
      ...parsed,
      web_search: webSearch,
      report_depth: reportDepthKey
    }
  };
}

async function buildReportForMode({ project, files, versionNo, feedback, runMode, reportDepth }) {
  const reportDepthPreset = getReportDepthPreset(reportDepth);
  if (runMode === "live") {
    return buildLiveReport({
      project,
      files,
      versionNo,
      feedback,
      reportDepth: reportDepthPreset.key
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
  buildReportForMode
};
