const fs = require("fs");
const { config, ENV_PATH } = require("./config");

function hasValue(v) {
  return typeof v === "string" && v.trim().length > 0;
}

function makeCheck(id, label, required, passed, note) {
  return { id, label, required, passed, note: note || "" };
}

function buildReadinessReport() {
  const envFileExists = fs.existsSync(ENV_PATH);
  const checks = [];

  const llmProvider = config.providers.llm;
  const isOpenAI = llmProvider === "openai";
  const isMiniMax = llmProvider === "minimax";
  const isCustomLLM = llmProvider === "custom";

  checks.push(
    makeCheck(
      "LLM_PROVIDER",
      "LLM 提供方",
      true,
      ["openai", "minimax", "custom"].includes(llmProvider),
      "支持 openai/minimax/custom"
    )
  );

  checks.push(
    makeCheck("LLM_MODEL", "LLM 模型", true, hasValue(config.llm.model), "例如 MiniMax-M2.7 或 gpt-5.4")
  );

  checks.push(
    makeCheck(
      "OPENAI_API_KEY",
      "OpenAI API Key",
      isOpenAI,
      !isOpenAI || hasValue(config.llm.openaiApiKey),
      isOpenAI ? "LLM_PROVIDER=openai 时必填" : ""
    )
  );

  checks.push(
    makeCheck(
      "MINIMAX_API_KEY",
      "MiniMax API Key",
      isMiniMax,
      !isMiniMax || hasValue(config.llm.minimaxApiKey),
      isMiniMax ? "LLM_PROVIDER=minimax 时必填" : ""
    )
  );

  checks.push(
    makeCheck(
      "LLM_BASE_URL",
      "LLM Base URL",
      isCustomLLM || isMiniMax,
      hasValue(config.llm.baseUrl),
      isCustomLLM ? "LLM_PROVIDER=custom 时必填" : isMiniMax ? "LLM_PROVIDER=minimax 时建议显式配置" : ""
    )
  );

  checks.push(
    makeCheck(
      "LLM_API_KEY",
      "Custom LLM API Key",
      isCustomLLM,
      !isCustomLLM || hasValue(config.llm.customApiKey),
      isCustomLLM ? "LLM_PROVIDER=custom 时必填" : ""
    )
  );

  const needOcr = config.providers.ocr !== "none";
  checks.push(
    makeCheck(
      "OCR_API_URL",
      "OCR API URL",
      needOcr,
      !needOcr || hasValue(config.ocr.apiUrl),
      "OCR_PROVIDER!=none 时必填"
    )
  );
  checks.push(
    makeCheck(
      "OCR_API_KEY",
      "OCR API Key",
      needOcr,
      !needOcr || hasValue(config.ocr.apiKey),
      "OCR_PROVIDER!=none 时必填"
    )
  );

  const needAsr = config.providers.asr !== "none";
  checks.push(
    makeCheck(
      "ASR_API_URL",
      "ASR API URL",
      needAsr,
      !needAsr || hasValue(config.asr.apiUrl),
      "ASR_PROVIDER!=none 时必填"
    )
  );
  checks.push(
    makeCheck(
      "ASR_API_KEY",
      "ASR API Key",
      needAsr,
      !needAsr || hasValue(config.asr.apiKey),
      "ASR_PROVIDER!=none 时必填"
    )
  );

  const isDuckDuckGoSearch = config.providers.webSearch === "duckduckgo";
  const isBaiduSearch = config.providers.webSearch === "baidu";
  const isBingSearch = config.providers.webSearch === "bing";
  const isCustomSearch = config.providers.webSearch === "custom";

  checks.push(
    makeCheck(
      "WEB_SEARCH_PROVIDER",
      "Web Search Provider",
      false,
      ["none", "baidu", "bing", "duckduckgo", "custom"].includes(config.providers.webSearch),
      "支持 none/baidu/bing/duckduckgo/custom"
    )
  );

  checks.push(
    makeCheck(
      "WEB_SEARCH_API_URL",
      "Web Search API URL",
      isCustomSearch,
      !isCustomSearch || hasValue(config.webSearch.apiUrl),
      isCustomSearch
        ? "WEB_SEARCH_PROVIDER=custom 时必填"
        : isDuckDuckGoSearch
          ? "duckduckgo 模式无需配置"
          : isBaiduSearch
            ? "baidu 模式无需配置"
          : isBingSearch
            ? "bing 模式无需配置"
            : ""
    )
  );
  checks.push(
    makeCheck(
      "WEB_SEARCH_API_KEY",
      "Web Search API Key",
      false,
      true,
      isCustomSearch
        ? "按你的自定义接口要求决定是否必填"
        : isDuckDuckGoSearch
          ? "duckduckgo 模式无需配置"
          : isBaiduSearch
            ? "baidu 模式无需配置"
          : isBingSearch
            ? "bing 模式无需配置"
            : ""
    )
  );

  const needDataApi = config.providers.dataApi !== "none";
  checks.push(
    makeCheck(
      "DATA_API_URL",
      "Data API URL",
      needDataApi,
      !needDataApi || hasValue(config.dataApi.apiUrl),
      "DATA_API_PROVIDER!=none 时必填"
    )
  );
  checks.push(
    makeCheck(
      "DATA_API_KEY",
      "Data API Key",
      needDataApi,
      !needDataApi || hasValue(config.dataApi.apiKey),
      "DATA_API_PROVIDER!=none 时必填"
    )
  );

  const blockingItems = checks.filter((x) => x.required && !x.passed);
  const liveReady = blockingItems.length === 0;
  const runMode = liveReady ? "live_ready" : "mock_only";

  const nextActions = [];
  if (!envFileExists) {
    nextActions.push("先复制 backend/.env.example 为 backend/.env");
  }
  blockingItems.forEach((item) => {
    nextActions.push(`补齐必填配置: ${item.id}`);
  });
  if (nextActions.length === 0) {
    nextActions.push("配置已就绪，可切换到真实AI模式");
  }

  return {
    env_file: ENV_PATH,
    env_file_exists: envFileExists,
    strict_live_mode: config.strictLiveMode,
    run_mode: runMode,
    can_start_analysis: liveReady || !config.strictLiveMode,
    blocking_count: blockingItems.length,
    blocking_items: blockingItems,
    checks,
    next_actions: nextActions
  };
}

module.exports = {
  buildReadinessReport
};
