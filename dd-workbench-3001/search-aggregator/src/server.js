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
    timeoutMs: Number(process.env.QCC_TIMEOUT_MS || 12000) || 12000
  }
};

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

function looksLikeCompanyQuery(query) {
  const text = normalizeText(query);
  if (!text) return false;
  return /(公司|企业|集团|有限|股份|实控人|股东|融资|诉讼|处罚|专利|工商|被执行|失信)/.test(text);
}

function extractCompanyKeyword(query) {
  const text = normalizeText(query);
  if (!text) return "";
  return text
    .replace(/\b(公司简介|公司|业务|核心产品|创始人|管理层|客户|供应商|融资|轮次|营收|利润|估值|竞争|对手|行业|地位|法务|诉讼|行政处罚|合规|专利|软著|风险|负面|新闻|工商|股东|实控人|被执行|失信)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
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
  return "news";
}

function normalizeQccRows(data, query) {
  const rawRows = Array.isArray(data?.results)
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

  return rawRows.map((item) => ({
    title: normalizeText(item?.Name || item?.title || item?.CompanyName || query),
    snippet: normalizeText(
      item?.OperName ||
        item?.ShortStatus ||
        item?.Industry ||
        item?.description ||
        item?.Reason ||
        ""
    ),
    url: String(item?.Url || item?.url || "").trim(),
    source: "database",
    source_name: "企查查",
    provider: "qcc",
    category: classifyQuery(query),
    query,
    published_at: String(item?.StartDate || item?.IssueDate || item?.Date || "").trim()
  }));
}

async function searchQccFuzzy(keyword, query) {
  const headers = makeQccAuthHeaders();
  const url = `${config.qcc.fuzzySearchUrl}?key=${encodeURIComponent(config.qcc.appKey)}&searchKey=${encodeURIComponent(keyword)}`;
  const data = await fetchJson(
    url,
    {
      method: "GET",
      headers
    },
    config.qcc.timeoutMs
  );
  return normalizeQccRows(data, query).map((item) => ({
    ...item,
    category: "equity",
    source_name: "企查查-模糊搜索"
  }));
}

function normalizeQccRiskOverview(data, query, keyword) {
  const root = data?.Result || data?.Data || data?.data || {};
  const legalSummary = [];
  const maybeFields = [
    ["裁判文书", root?.Judgments?.count ?? root?.JudgmentsCount ?? root?.Judgments],
    ["被执行人", root?.Zhixing?.count ?? root?.ExecutionsCount ?? root?.Executions],
    ["失信被执行人", root?.Shixin?.count ?? root?.DishonestCount ?? root?.Dishonest],
    ["行政处罚", root?.Penalty?.count ?? root?.PenaltyCount ?? root?.Penalty],
    ["经营异常", root?.Exception?.count ?? root?.ExceptionCount ?? root?.Exception]
  ];

  for (const [label, value] of maybeFields) {
    if (value == null || value === "") continue;
    legalSummary.push(`${label}:${value}`);
  }

  if (!legalSummary.length) return [];
  return [
    {
      title: `${keyword} 风险概览`,
      snippet: legalSummary.join("；"),
      url: "",
      source: "database",
      source_name: "企查查-风险概览",
      provider: "qcc",
      category: "legal",
      query,
      published_at: ""
    }
  ];
}

async function searchQccRisk(keyword, query) {
  const headers = makeQccAuthHeaders();
  const url = `${config.qcc.riskScanUrl}?key=${encodeURIComponent(config.qcc.appKey)}&searchKey=${encodeURIComponent(keyword)}`;
  const data = await fetchJson(
    url,
    {
      method: "GET",
      headers
    },
    config.qcc.timeoutMs
  );
  return normalizeQccRiskOverview(data, query, keyword);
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

  const rows = [];
  rows.push(...(await searchQccFuzzy(keyword, query)));

  if (/(诉讼|处罚|被执行|失信|仲裁|合规|风险)/.test(query) && config.qcc.riskScanUrl) {
    try {
      rows.push(...(await searchQccRisk(keyword, query)));
    } catch (_e) {
      // 风险概览失败时不阻断主结果
    }
  }

  return rows;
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
    tavily_enabled: config.tavily.enabled && Boolean(config.tavily.apiKey),
    qcc_enabled:
      config.qcc.enabled &&
      Boolean(config.qcc.appKey) &&
      Boolean(config.qcc.secretKey) &&
      Boolean(config.qcc.fuzzySearchUrl)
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

  return res.json({
    results: uniqueItems(results).slice(0, maxResults),
    errors
  });
});

app.listen(config.port, () => {
  console.log(`[dd-search-aggregator] running at http://localhost:${config.port}`);
});
