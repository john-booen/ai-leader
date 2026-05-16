const path = require("path");
const {
  CONFIG_PATH,
  EXAMPLE_PATH,
  ensureConfigFile,
  buildRuntimeConfig
} = require("./service-config");

ensureConfigFile();

function getConfig() {
  const runtime = buildRuntimeConfig();
  return {
    port: runtime.workbenchBackend.port,
    strictLiveMode: runtime.workbenchBackend.strictLiveMode,
    providers: {
      llm: runtime.llm.provider,
      ocr: runtime.ocr.provider,
      asr: runtime.asr.provider,
      webSearch: runtime.webSearch.provider,
      dataApi: runtime.dataApi.provider,
      qccAgent: runtime.qccAgent.enabled ? runtime.qccAgent.accessMode : "none",
      multiAgentRuntime: runtime.openclaw.enabled ? runtime.openclaw.runtimeMode : "local"
    },
    llm: {
      model: runtime.llm.model,
      baseUrl: runtime.llm.baseUrl,
      openaiApiKey: runtime.llm.openaiApiKey,
      minimaxApiKey: runtime.llm.minimaxApiKey,
      customApiKey: runtime.llm.customApiKey
    },
    ocr: {
      apiUrl: runtime.ocr.apiUrl,
      apiKey: runtime.ocr.apiKey
    },
    asr: {
      apiUrl: runtime.asr.apiUrl,
      apiKey: runtime.asr.apiKey
    },
    webSearch: {
      apiUrl: runtime.webSearch.apiUrl,
      apiKey: runtime.webSearch.apiKey,
      maxResults: runtime.webSearch.maxResults
    },
    dataApi: {
      apiUrl: runtime.dataApi.apiUrl,
      apiKey: runtime.dataApi.apiKey
    },
    qccAgent: {
      enabled: runtime.qccAgent.enabled,
      accessMode: runtime.qccAgent.accessMode,
      authorization: runtime.qccAgent.authorization,
      cliBin: runtime.qccAgent.cliBin,
      autoInit: runtime.qccAgent.autoInit,
      commandRegistration: runtime.qccAgent.commandRegistration,
      commandShareholder: runtime.qccAgent.commandShareholder,
      commandJudicial: runtime.qccAgent.commandJudicial,
      commandFunding: runtime.qccAgent.commandFunding,
      commandNews: runtime.qccAgent.commandNews
    },
    openclaw: {
      enabled: runtime.openclaw.enabled,
      runtimeMode: runtime.openclaw.runtimeMode,
      apiUrl: runtime.openclaw.apiUrl,
      apiKey: runtime.openclaw.apiKey,
      workflowId: runtime.openclaw.workflowId,
      timeoutMs: runtime.openclaw.timeoutMs
    },
    pdfHelper: {
      apiUrl: runtime.pdfHelper.apiUrl,
      timeoutMs: runtime.pdfHelper.timeoutMs
    },
    analysis: {
      enableSectionedDeepMode: runtime.analysis.enableSectionedDeepMode
    }
  };
}

const config = new Proxy(
  {},
  {
    get(_target, prop) {
      return getConfig()[prop];
    },
    ownKeys() {
      return Reflect.ownKeys(getConfig());
    },
    getOwnPropertyDescriptor() {
      return { enumerable: true, configurable: true };
    }
  }
);

module.exports = {
  config,
  getConfig,
  ENV_PATH: CONFIG_PATH,
  EXAMPLE_ENV_PATH: EXAMPLE_PATH,
  ROOT_CONFIG_PATH: path.resolve(CONFIG_PATH)
};
