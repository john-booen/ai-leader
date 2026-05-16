const fs = require("fs");
const path = require("path");

const PROJECT_ROOT = path.resolve(__dirname, "..", "..");
const LEGACY_ROOT = path.resolve(PROJECT_ROOT, "..");
const CONFIG_PATH = process.env.DD_API_CONFIG_PATH || path.join(PROJECT_ROOT, "api-services.json");
const EXAMPLE_PATH = fs.existsSync(path.join(PROJECT_ROOT, "api-services.example.json"))
  ? path.join(PROJECT_ROOT, "api-services.example.json")
  : path.join(LEGACY_ROOT, "api-services.example.json");

function nowIso() {
  return new Date().toISOString();
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function parseBooleanLike(value, fallback = false) {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "true") return true;
    if (normalized === "false") return false;
  }
  if (value == null) return fallback;
  return Boolean(value);
}

function ensureConfigFile() {
  if (!fs.existsSync(CONFIG_PATH)) {
    const base = fs.existsSync(EXAMPLE_PATH) ? readJson(EXAMPLE_PATH) : { meta: {}, services: {} };
    base.meta = {
      ...(base.meta || {}),
      updated_at: nowIso()
    };
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(base, null, 2), "utf8");
  }
}

function getMaskedValue(value) {
  const raw = String(value || "");
  if (!raw) return "";
  if (raw.length <= 8) return "******";
  return `${raw.slice(0, 4)}***${raw.slice(-4)}`;
}

function getServiceConfig() {
  ensureConfigFile();
  return readJson(CONFIG_PATH);
}

function saveServiceConfig(nextConfig) {
  const payload = deepClone(nextConfig || {});
  payload.meta = {
    ...(payload.meta || {}),
    updated_at: nowIso()
  };
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(payload, null, 2), "utf8");
  return payload;
}

function mergeInto(target, source) {
  const out = Array.isArray(target) ? target.slice() : { ...(target || {}) };
  for (const [key, value] of Object.entries(source || {})) {
    if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      out[key] &&
      typeof out[key] === "object" &&
      !Array.isArray(out[key])
    ) {
      out[key] = mergeInto(out[key], value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

function stripMaskedKeys(value) {
  if (Array.isArray(value)) {
    return value.map((item) => stripMaskedKeys(item));
  }
  if (!value || typeof value !== "object") {
    return value;
  }
  const out = {};
  for (const [key, inner] of Object.entries(value)) {
    if (String(key).endsWith("_masked")) continue;
    out[key] = stripMaskedKeys(inner);
  }
  return out;
}

function buildRuntimeConfig() {
  const fileConfig = getServiceConfig();
  const services = fileConfig.services || {};
  return {
    workbenchBackend: {
      port: Number(services.workbench_backend?.config?.port || 3001) || 3001,
      strictLiveMode: parseBooleanLike(services.workbench_backend?.config?.strict_live_mode, false)
    },
    llm: {
      provider: String(services.llm?.config?.provider || "openai").trim().toLowerCase(),
      model: String(services.llm?.config?.model || "MiniMax-M2.7").trim(),
      baseUrl: String(services.llm?.config?.base_url || "https://api.minimaxi.com/v1").trim(),
      openaiApiKey: String(services.llm?.config?.openai_api_key || "").trim(),
      minimaxApiKey: String(services.llm?.config?.minimax_api_key || "").trim(),
      customApiKey: String(services.llm?.config?.custom_api_key || "").trim()
    },
    ocr: {
      provider: String(services.ocr?.config?.provider || "none").trim().toLowerCase(),
      apiUrl: String(services.ocr?.config?.api_url || "").trim(),
      apiKey: String(services.ocr?.config?.api_key || "").trim()
    },
    asr: {
      provider: String(services.asr?.config?.provider || "none").trim().toLowerCase(),
      apiUrl: String(services.asr?.config?.api_url || "").trim(),
      apiKey: String(services.asr?.config?.api_key || "").trim()
    },
    webSearch: {
      provider: String(services.web_search?.config?.provider || "baidu").trim().toLowerCase(),
      apiUrl: String(services.web_search?.config?.api_url || "").trim(),
      apiKey: String(services.web_search?.config?.api_key || "").trim(),
      maxResults: Number(services.web_search?.config?.max_results || 12) || 12
    },
    dataApi: {
      provider: String(services.data_api?.config?.provider || "none").trim().toLowerCase(),
      apiUrl: String(services.data_api?.config?.api_url || "").trim(),
      apiKey: String(services.data_api?.config?.api_key || "").trim()
    },
    qccAgent: {
      enabled: parseBooleanLike(services.qcc_agent?.config?.enabled, false),
      accessMode: String(services.qcc_agent?.config?.access_mode || "cli").trim().toLowerCase(),
      authorization: String(services.qcc_agent?.config?.authorization || "").trim(),
      cliBin: String(services.qcc_agent?.config?.cli_bin || "").trim(),
      autoInit: parseBooleanLike(services.qcc_agent?.config?.auto_init, true),
      commandRegistration: String(services.qcc_agent?.config?.command_registration || "company get_company_registration_info").trim(),
      commandShareholder: String(services.qcc_agent?.config?.command_shareholder || "company get_shareholder_info").trim(),
      commandJudicial: String(services.qcc_agent?.config?.command_judicial || "risk get_judicial_documents").trim(),
      commandFunding: String(services.qcc_agent?.config?.command_funding || "operation get_financing_records").trim(),
      commandNews: String(services.qcc_agent?.config?.command_news || "operation get_news_sentiment").trim()
    },
    openclaw: {
      enabled: parseBooleanLike(services.openclaw?.config?.enabled, false),
      runtimeMode: String(services.openclaw?.config?.runtime_mode || "local").trim().toLowerCase(),
      apiUrl: String(services.openclaw?.config?.api_url || "").trim(),
      apiKey: String(services.openclaw?.config?.api_key || "").trim(),
      workflowId: String(services.openclaw?.config?.workflow_id || "due-diligence-default").trim(),
      timeoutMs: Number(services.openclaw?.config?.timeout_ms || 180000) || 180000
    },
    pdfHelper: {
      apiUrl: String(services.pdf_helper?.config?.api_url || "http://localhost:8010").trim(),
      timeoutMs: Number(services.pdf_helper?.config?.timeout_ms || 180000) || 180000
    },
    analysis: {
      enableSectionedDeepMode: true
    }
  };
}

function sanitizeServiceConfig(config) {
  const out = deepClone(config || {});
  const services = out.services || {};

  const maskTargets = [
    ["llm", "config", "openai_api_key"],
    ["llm", "config", "minimax_api_key"],
    ["llm", "config", "custom_api_key"],
    ["ocr", "config", "api_key"],
    ["asr", "config", "api_key"],
    ["web_search", "config", "api_key"],
    ["data_api", "config", "api_key"],
    ["qcc_agent", "config", "authorization"],
    ["openclaw", "config", "api_key"],
    ["mineru_parser_service", "config", "mineru_api_token"],
    ["tencent_ocr", "config", "secret_id"],
    ["tencent_ocr", "config", "secret_key"]
  ];

  for (const [svc, section, key] of maskTargets) {
    if (services?.[svc]?.[section] && Object.prototype.hasOwnProperty.call(services[svc][section], key)) {
      services[svc][section][`${key}_masked`] = getMaskedValue(services[svc][section][key]);
    }
  }

  out.services = services;
  return out;
}

function updateServiceConfig(patch) {
  const current = getServiceConfig();
  const next = mergeInto(current, stripMaskedKeys(patch || {}));
  return saveServiceConfig(next);
}

module.exports = {
  CONFIG_PATH,
  EXAMPLE_PATH,
  ensureConfigFile,
  getServiceConfig,
  saveServiceConfig,
  buildRuntimeConfig,
  sanitizeServiceConfig,
  updateServiceConfig
};
