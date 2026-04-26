const fs = require("fs");
const path = require("path");
const dotenv = require("dotenv");

const ENV_PATH = path.join(__dirname, "..", ".env");
const EXAMPLE_ENV_PATH = path.join(__dirname, "..", ".env.example");

if (fs.existsSync(ENV_PATH)) {
  dotenv.config({ path: ENV_PATH });
} else {
  dotenv.config({ path: EXAMPLE_ENV_PATH });
}

function boolFromEnv(name, defaultValue = false) {
  const raw = process.env[name];
  if (raw == null || raw === "") return defaultValue;
  return String(raw).toLowerCase() === "true";
}

function strFromEnv(name, defaultValue = "") {
  const raw = process.env[name];
  return raw == null ? defaultValue : String(raw).trim();
}

const config = {
  port: Number(strFromEnv("PORT", "3000")) || 3000,
  strictLiveMode: boolFromEnv("STRICT_LIVE_MODE", false),
  providers: {
    llm: strFromEnv("LLM_PROVIDER", "openai").toLowerCase(),
    ocr: strFromEnv("OCR_PROVIDER", "none").toLowerCase(),
    asr: strFromEnv("ASR_PROVIDER", "none").toLowerCase(),
    webSearch: strFromEnv("WEB_SEARCH_PROVIDER", "baidu").toLowerCase(),
    dataApi: strFromEnv("DATA_API_PROVIDER", "none").toLowerCase()
  },
  llm: {
    model: strFromEnv("LLM_MODEL", "MiniMax-M2.7"),
    baseUrl: strFromEnv("LLM_BASE_URL", "https://api.minimaxi.com/v1"),
    openaiApiKey: strFromEnv("OPENAI_API_KEY", ""),
    minimaxApiKey: strFromEnv("MINIMAX_API_KEY", ""),
    customApiKey: strFromEnv("LLM_API_KEY", "")
  },
  ocr: {
    apiUrl: strFromEnv("OCR_API_URL", ""),
    apiKey: strFromEnv("OCR_API_KEY", "")
  },
  asr: {
    apiUrl: strFromEnv("ASR_API_URL", ""),
    apiKey: strFromEnv("ASR_API_KEY", "")
  },
  webSearch: {
    apiUrl: strFromEnv("WEB_SEARCH_API_URL", ""),
    apiKey: strFromEnv("WEB_SEARCH_API_KEY", ""),
    maxResults: Number(strFromEnv("WEB_SEARCH_MAX_RESULTS", "12")) || 12
  },
  dataApi: {
    apiUrl: strFromEnv("DATA_API_URL", ""),
    apiKey: strFromEnv("DATA_API_KEY", "")
  },
  pdfHelper: {
    apiUrl: strFromEnv("PDF_HELPER_URL", ""),
    timeoutMs: Number(strFromEnv("PDF_HELPER_TIMEOUT_MS", "180000")) || 180000
  },
  analysis: {
    enableSectionedDeepMode: boolFromEnv("ENABLE_SECTIONED_DEEP_MODE", true)
  }
};

module.exports = {
  config,
  ENV_PATH,
  EXAMPLE_ENV_PATH
};
