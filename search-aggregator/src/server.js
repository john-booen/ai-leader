const path = require("path");
const crypto = require("crypto");
const express = require("express");
const dotenv = require("dotenv");

dotenv.config({ path: path.join(__dirname, "..", ".env") });

const app = express();
app.use(express.json({ limit: "1mb" }));

const config = {
  port: Number(process.env.PORT || 3010) || 3010,
  aggregatorApiKey: String(process.env.AGGREGATOR_API_KEY || "").trim(),
  cache: {
    ttlMs: Number(process.env.CACHE_TTL_MS || 3600000) || 3600000,
    maxEntries: Number(process.env.CACHE_MAX_ENTRIES || 500) || 500
  },
  tavily: {
    enabled: String(process.env.ENABLE_TAVILY || "true").toLowerCase() === "true",
    apiKey: String(process.env.TAVILY_API_KEY || "").trim(),
    apiUrl: String(process.env.TAVILY_API_URL || "https://api.tavily.com/search").trim(),
    maxResults: Number(process.env.TAVILY_MAX_RESULTS || 6) || 6
  },
  qcc: {
    enabled: String(process.env.ENABLE_QCC || "true").toLowerCase() === "true",
    appKey: String(process.env.QCC_APP_KEY || "").trim(),
    secretKey: String(process.env.QCC_SECRET_KEY || "").trim(),
    fuzzySearchUrl: String(process.env.QCC_FUZZY_SEARCH_URL || "https://api.qichacha.com/FuzzySearch/GetList").trim(),
    riskScanUrl: String(process.env.QCC_RISK_SCAN_URL || "https://api.qichacha.com/ECIInfoOverview/GetInfo").trim(),
    companyDetailUrl: String(process.env.QCC_COMPANY_DETAIL_URL || "").trim(),
    fundingUrl: String(process.env.QCC_FUNDING_URL || "").trim(),
    newsUrl: String(process.env.QCC_NEWS_URL || "").trim(),
    timeoutMs: Number(process.env.QCC_TIMEOUT_MS || 12000) || 12000
  }
};

const memoryCache = new Map();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function uniqueItems(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const url = String(item?.url || "").trim().toLowerCase();
    const key = url || `${item?.provider || ""}|${item?.title || ""}|${item?.query || ""}`;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function normalizeText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function extractHostName(url) {
  try {
    return new URL(url).hostname;
  } catch (_e) {
    return "";
  }
}

function classifyQuery(query) {
  const text = normalizeText(query);
  if (/(融资|估值|投资方|轮次)/.test(text)) return "funding";
  if (/(诉讼|处罚|被执行|失信|仲裁|合规)/.test(text)) return "legal";
  if (/(专利|软著|知识产权|技术)/.test(text)) return "ip";
  if (/(股东|实控人|工商|穿透|主体)/.test(text)) return "equity";
  if (/(行业|政策|赛道|竞争|对手)/.test(text)) return "industry";
  if (/(新闻|舆情|官网|媒体|报道)/.test(text)) return "news";
  return "company_profile";
}

function looksLikeCompanyQuery(query) {
  const text = normalizeText(query);
  if (!text) return false;
  return /(公司|企业|集团|有限|股份|实控人|股东|融资|诉讼|处罚|专利|工商|被执行|失信)/.test(text);
}

function extractCompanyKeyword(query) {
  const text = normalizeText(query);
  if (!text) return "";
  return text
    .replace(/\b(公司简介|公司|业务|核心产品|创始人|管理层|客户|供应商|融资|轮次|营收|利润|估值|竞争|对手|行业|地位|法务|诉讼|行政处罚|合规|专利|软著|风险|负面|新闻|工商|股东|实控人|被执行|失信|经营异常|税务)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

function summarizeObjectFields(root, fields) {
  const bits = [];
  for (const [label, ...paths] of fields) {
    for (const pathKey of paths) {
      const value = root?.[pathKey];
      if (value == null || value === "") continue;
      bits.push(`${label}:${normalizeText(value)}`);
      break;
    }
  }
  return bits.join("；");
}

function getCache(key) {
  const hit = memoryCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    memoryCache.delete(key);
    return null;
  }
  return hit.value;
}

function setCache(key, value) {
  memoryCache.set(key, {
    value,
    expiresAt: Date.now() + config.cache.ttlMs
  });

  if (memoryCache.size <= config.cache.maxEntries) return;

  const staleKeys = [...memoryCache.entries()]
    .sort((a, b) => a[1].expiresAt - b[1].expiresAt)
    .slice(0, memoryCache.size - config.cache.maxEntries)
    .map(([cacheKey]) => cacheKey);

  for (const cacheKey of staleKeys) {
    memoryCache.delete(cacheKey);
  }
}

function buildCacheKey(prefix, payload) {
  return `${prefix}:${JSON.stringify(payload)}`;
}

function makeQccAuthHeaders() {
  const timespan = Math.floor(Date.now() / 1000).toString();
  const raw = `${config.qcc.appKey}${timespan}${config.qcc.secretKey}`;
  const token = crypto.createHash("md5").update(raw, "utf8").digest("hex").toUpperCase();
  return {
    Token: token,
    Timespan: timespan,
    AppKey: config.qcc.appKey
  };
}

async function fetchJson(url, options = {}, timeoutMs = 15000) {
  if (typeof fetch !== "function") {
    throw new Error("当前 Node 版本不支持 fetch，请升级到 Node 18+");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${text.slice(0, 300)}`);
    }
    try {
      return JSON.parse(text);
    } catch (_e) {
      throw new Error(`返回内容不是 JSON: ${text.slice(0, 200)}`);
    }
  } finally {
    clearTimeout(timer);
  }
}

async function searchByTavily(query, maxResults) {
  if (!config.tavily.enabled || !config.tavily.apiKey) {
    return [];
  }

  const payload = {
    api_key: config.tavily.apiKey,
    query,
    topic: "general",
    search_depth: "advanced",
    max_results: Math.min(Math.max(1, maxResults), config.tavily.maxResults),
    include_answer: false,
    include_raw_content: false
  };

  const data = await fetchJson(
    config.tavily.apiUrl,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    },
    15000
  );

  const results = Array.isArray(data?.results) ? data.results : [];
  return results.map((item) => ({
    title: normalizeText(item?.title || query),
    snippet: normalizeText(item?.content || item?.snippet || ""),
    url: String(item?.url || "").trim(),
    source: "web",
    source_name: extractHostName(item?.url || "") || "Tavily",
    provider: "tavily",
    category: classifyQuery(query),
    query,
    published_at: String(item?.published_date || "").trim()
  }));
}

function pickQccArray(data) {
  return Array.isArray(data?.results)
    ? data.results
    : Array.isArray(data?.items)
      ? data.items
      : Array.isArray(data?.Result)
        ? data.Result
        : Array.isArray(data?.Data)
          ? data.Data
          : Array.isArray(data?.data)
            ? data.data
            : [];
}

function normalizeQccRows(data, query, overrides = {}) {
  const rawRows = pickQccArray(data);
  return rawRows.map((item) => ({
    title: normalizeText(item?.Name || item?.title || item?.CompanyName || item?.NewsTitle || query),
    snippet: normalizeText(
      item?.OperName ||
        item?.ShortStatus ||
        item?.Industry ||
        item?.description ||
        item?.Reason ||
        item?.Summary ||
        item?.Content ||
        ""
    ),
    url: String(item?.Url || item?.url || item?.Link || "").trim(),
    source: "database",
    source_name: overrides.sourceName || "企查查",
    provider: "qcc",
    category: overrides.category || classifyQuery(query),
    query,
    published_at: String(item?.StartDate || item?.IssueDate || item?.Date || item?.PublishDate || "").trim()
  }));
}

function normalizeQccObject(root, query, options = {}) {
  if (!root || typeof root !== "object") return [];
  const snippet = options.snippet || summarizeObjectFields(root, options.summaryFields || []);
  if (!snippet) return [];
  return [
    {
      title: options.title || `${options.keyword || extractCompanyKeyword(query)} ${options.titleSuffix || "信息概览"}`,
      snippet,
      url: String(root?.Url || root?.url || "").trim(),
      source: "database",
      source_name: options.sourceName || "企查查",
      provider: "qcc",
      category: options.category || classifyQuery(query),
      query,
      published_at: String(root?.Date || root?.IssueDate || "").trim()
    }
  ];
}

async function fetchQccUrl(url, query, keyword, options = {}) {
  if (!url) return [];
  const headers = makeQccAuthHeaders();
  const requestUrl = `${url}?key=${encodeURIComponent(config.qcc.appKey)}&searchKey=${encodeURIComponent(keyword)}`;
  const data = await fetchJson(
    requestUrl,
    {
      method: "GET",
      headers
    },
    config.qcc.timeoutMs
  );

  const rows = normalizeQccRows(data, query, options);
  if (rows.length) return rows;

  const root = data?.Result || data?.Data || data?.data || data;
  return normalizeQccObject(root, query, {
    ...options,
    keyword
  });
}

async function searchQccFuzzy(keyword, query) {
  return fetchQccUrl(config.qcc.fuzzySearchUrl, query, keyword, {
    category: "equity",
    sourceName: "企查查-模糊搜索",
    titleSuffix: "主体检索"
  });
}

async function searchQccRisk(keyword, query) {
  const rows = await fetchQccUrl(config.qcc.riskScanUrl, query, keyword, {
    category: "legal",
    sourceName: "企查查-风险概览",
    titleSuffix: "风险概览",
    summaryFields: [
      ["裁判文书", "JudgmentsCount", "Judgments"],
      ["被执行人", "ExecutionsCount", "Executions"],
      ["失信被执行人", "DishonestCount", "Dishonest"],
      ["行政处罚", "PenaltyCount", "Penalty"],
      ["经营异常", "ExceptionCount", "Exception"]
    ]
  });

  if (rows.length) return rows;
  return [];
}

async function searchQccCompanyDetail(keyword, query) {
  return fetchQccUrl(config.qcc.companyDetailUrl, query, keyword, {
    category: "company_profile",
    sourceName: "企查查-主体详情",
    titleSuffix: "主体详情",
    summaryFields: [
      ["法定代表人", "OperName", "LegalPersonName"],
      ["注册资本", "RegistCapi", "RegisteredCapital"],
      ["成立日期", "StartDate", "CreateDate"],
      ["行业", "Industry", "IndustryName"],
      ["登记状态", "Status", "ShortStatus"]
    ]
  });
}

async function searchQccFunding(keyword, query) {
  return fetchQccUrl(config.qcc.fundingUrl, query, keyword, {
    category: "funding",
    sourceName: "企查查-融资信息",
    titleSuffix: "融资信息",
    summaryFields: [
      ["轮次", "Round", "FinanceRound"],
      ["金额", "Amount", "FinanceAmount"],
      ["投资方", "Investor", "Investors"],
      ["日期", "Date", "PublishDate"]
    ]
  });
}

async function searchQccNews(keyword, query) {
  return fetchQccUrl(config.qcc.newsUrl, query, keyword, {
    category: "news",
    sourceName: "企查查-新闻舆情",
    titleSuffix: "新闻舆情",
    summaryFields: [
      ["标题", "Title", "NewsTitle"],
      ["摘要", "Summary", "Content"],
      ["来源", "Source", "Media"]
    ]
  });
}

async function searchByQcc(query) {
  if (!config.qcc.enabled || !config.qcc.appKey || !config.qcc.secretKey || !config.qcc.fuzzySearchUrl) {
    return [];
  }
  if (!looksLikeCompanyQuery(query)) {
    return [];
  }

  const keyword = extractCompanyKeyword(query);
  if (!keyword) {
    return [];
  }

  const category = classifyQuery(query);
  const rows = [];
  rows.push(...(await searchQccFuzzy(keyword, query)));

  if (category === "company_profile" || category === "equity") {
    try {
      rows.push(...(await searchQccCompanyDetail(keyword, query)));
    } catch (_e) {
      // 主体详情失败时保留模糊搜索结果
    }
  }

  if (category === "funding" && config.qcc.fundingUrl) {
    try {
      rows.push(...(await searchQccFunding(keyword, query)));
    } catch (_e) {
      // 融资查询失败时不中断
    }
  }

  if (category === "legal" && config.qcc.riskScanUrl) {
    try {
      rows.push(...(await searchQccRisk(keyword, query)));
    } catch (_e) {
      // 风险概览失败时不中断
    }
  }

  if (category === "news" && config.qcc.newsUrl) {
    try {
      rows.push(...(await searchQccNews(keyword, query)));
    } catch (_e) {
      // 新闻接口失败时不中断
    }
  }

  return uniqueItems(rows);
}

function verifyAggregatorAuth(req) {
  if (!config.aggregatorApiKey) return true;
  const auth = String(req.headers.authorization || "");
  return auth === `Bearer ${config.aggregatorApiKey}`;
}

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    name: "dd-search-aggregator",
    cache_entries: memoryCache.size,
    tavily_enabled: config.tavily.enabled && Boolean(config.tavily.apiKey),
    qcc_enabled:
      config.qcc.enabled &&
      Boolean(config.qcc.appKey) &&
      Boolean(config.qcc.secretKey) &&
      Boolean(config.qcc.fuzzySearchUrl),
    qcc_endpoints: {
      fuzzy: Boolean(config.qcc.fuzzySearchUrl),
      risk: Boolean(config.qcc.riskScanUrl),
      company_detail: Boolean(config.qcc.companyDetailUrl),
      funding: Boolean(config.qcc.fundingUrl),
      news: Boolean(config.qcc.newsUrl)
    }
  });
});

app.post("/search", async (req, res) => {
  if (!verifyAggregatorAuth(req)) {
    return res.status(401).json({ code: 401, message: "unauthorized" });
  }

  const queries = Array.isArray(req.body?.queries)
    ? req.body.queries.map((x) => normalizeText(x)).filter(Boolean)
    : [];
  const maxResults = Math.min(Math.max(Number(req.body?.max_results || 12), 1), 20);

  if (!queries.length) {
    return res.status(400).json({ code: 400, message: "queries 必填，且必须为非空数组" });
  }

  const cacheKey = buildCacheKey("search", {
    queries,
    maxResults
  });
  const cached = getCache(cacheKey);
  if (cached) {
    return res.json({
      ...cached,
      cached: true
    });
  }

  const perQueryCap = Math.max(1, Math.min(4, Math.ceil(maxResults / Math.max(1, queries.length))));
  const results = [];
  const errors = [];

  for (const query of queries) {
    try {
      const batch = [];

      if (config.qcc.enabled) {
        try {
          batch.push(...(await searchByQcc(query)));
        } catch (err) {
          errors.push(`provider=qcc query=${query} => ${err.message}`);
        }
      }

      if (config.tavily.enabled) {
        try {
          batch.push(...(await searchByTavily(query, perQueryCap)));
        } catch (err) {
          errors.push(`provider=tavily query=${query} => ${err.message}`);
        }
      }

      results.push(...uniqueItems(batch).slice(0, perQueryCap));
      await sleep(80);
    } catch (err) {
      errors.push(`query=${query} => ${err.message}`);
    }
  }

  const payload = {
    results: uniqueItems(results).slice(0, maxResults),
    errors
  };
  setCache(cacheKey, payload);
  return res.json({
    ...payload,
    cached: false
  });
});

app.listen(config.port, () => {
  console.log(`[dd-search-aggregator] running at http://localhost:${config.port}`);
});
