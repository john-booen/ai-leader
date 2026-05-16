const { extractTextEvidence, searchInternetEvidence, buildReportForMode } = require("./analysis-engine");
const { evaluateScorecard } = require("./score-engine");
const { config } = require("./config");

function nowIso() {
  return new Date().toISOString();
}

function normalizeTaskLog(logs) {
  return (logs || []).slice(-120);
}

function defaultWorkerNames() {
  return [
    "collector-agent",
    "identity-agent",
    "evidence-agent",
    "intel-agent",
    "scoring-agent",
    "report-agent",
    "review-agent"
  ];
}

async function postJsonWithTimeout(url, payload, headers = {}, timeoutMs = 120000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...headers
      },
      body: JSON.stringify(payload || {}),
      signal: controller.signal
    });
    const text = await res.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch (_e) {
      data = { raw: text };
    }
    if (!res.ok) {
      throw new Error(`OpenClaw Runtime请求失败(${res.status})`);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

async function runLocalMultiAgent({
  project,
  files,
  versionNo,
  feedback,
  runMode,
  reportDepth,
  inferCompanyName,
  onProgress
}) {
  const logs = [];
  const pushLog = (agent, message) => {
    const row = { at: nowIso(), agent, message: String(message || "") };
    logs.push(row);
    if (typeof onProgress === "function") {
      onProgress(row);
    }
  };

  pushLog("orchestrator", "多 Agent 编排已启动");
  pushLog("collector-agent", `接收 ${files.length} 份当前生效材料`);

  const evidencePromise = (async () => {
    pushLog("evidence-agent", "开始解析上传材料");
    const parsed = await extractTextEvidence(files);
    pushLog(
      "evidence-agent",
      `解析完成：文本${(parsed.extracted || []).length}，未解析${(parsed.unsupported || []).length}，失败${(parsed.failed || []).length}`
    );
    return parsed;
  })();

  const companyPromise = (async () => {
    pushLog("identity-agent", "开始识别目标公司主体");
    const parsed = await evidencePromise;
    const inferred = inferCompanyName({
      currentName: project.company_name,
      extracted: parsed.extracted || [],
      files,
      reportMarkdown: ""
    });
    pushLog("identity-agent", inferred ? `识别结果：${inferred}` : "未稳定识别主体，沿用项目默认名称");
    return inferred;
  })();

  const webPromise = (async () => {
    const inferredCompanyName = await companyPromise;
    if (!inferredCompanyName) {
      pushLog("intel-agent", "未识别稳定主体，跳过外部核验");
      return {
        items: [],
        errors: ["公司主体名称尚未识别，已跳过联网检索"],
        provider: "skipped_no_company",
        queries: []
      };
    }
    pushLog("intel-agent", `开始并行执行外部核验：${inferredCompanyName}`);
    const web = await searchInternetEvidence({
      project: { ...project, company_name: inferredCompanyName },
      feedback: feedback || "",
      reportDepth
    });
    pushLog(
      "intel-agent",
      `外部核验完成：证据${(web.items || []).length}，异常${(web.errors || []).length}`
    );
    return web;
  })();

  const scorePromise = (async () => {
    const [parsed, web] = await Promise.all([evidencePromise, webPromise]);
    pushLog("scoring-agent", "开始生成评分草案");
    const scoring = evaluateScorecard({
      project,
      extracted: parsed.extracted || [],
      files,
      webSearch: web || {}
    });
    pushLog("scoring-agent", `评分草案完成：总分 ${scoring.total_score}`);
    return scoring;
  })();

  pushLog("report-agent", "开始生成尽调报告");
  const reportResult = await buildReportForMode({
    project,
    files,
    versionNo,
    feedback: feedback || "",
    runMode,
    reportDepth,
    onStage: async (_stage, detail) => {
      pushLog("report-agent", detail || "报告生成处理中");
    }
  });
  pushLog("report-agent", "尽调报告生成完成");

  const [parsed, webSearch, scoring, inferredCompanyName] = await Promise.all([
    evidencePromise,
    webPromise,
    scorePromise,
    companyPromise
  ]);

  const parseMeta = reportResult.parseMeta || {};
  const mergedParseMeta = {
    ...parseMeta,
    extracted: (parseMeta.extracted || []).length ? parseMeta.extracted : parsed.extracted || [],
    unsupported: (parseMeta.unsupported || []).length ? parseMeta.unsupported : parsed.unsupported || [],
    failed: (parseMeta.failed || []).length ? parseMeta.failed : parsed.failed || [],
    web_search: (parseMeta.web_search && Object.keys(parseMeta.web_search).length > 0)
      ? parseMeta.web_search
      : webSearch
  };

  pushLog("review-agent", "开始做跨 Agent 一致性检查");
  const reviewChecks = [
    {
      item: "公司主体是否稳定识别",
      status: inferredCompanyName ? "通过" : "需人工复核",
      detail: inferredCompanyName || "未稳定识别"
    },
    {
      item: "外部核验是否返回结果",
      status: (mergedParseMeta.web_search?.items || []).length > 0 ? "通过" : "材料不足",
      detail: `命中 ${(mergedParseMeta.web_search?.items || []).length} 条`
    },
    {
      item: "评分是否可计算",
      status: Number.isFinite(Number(scoring?.total_score)) ? "通过" : "失败",
      detail: Number.isFinite(Number(scoring?.total_score)) ? `总分 ${scoring.total_score}` : "评分不可用"
    }
  ];
  pushLog("review-agent", "一致性检查完成");
  pushLog("orchestrator", "多 Agent 编排执行结束");

  return {
    runtimeMode: "openclaw-inspired-local",
    workerNames: defaultWorkerNames(),
    reportResult: {
      ...reportResult,
      parseMeta: mergedParseMeta
    },
    scoring,
    inferredCompanyName,
    agentTrace: normalizeTaskLog(logs),
    reviewChecks
  };
}

function normalizeBridgeResult(runtimeData, fallbackResult) {
  const reportMarkdown = String(runtimeData?.report_markdown || fallbackResult.reportResult?.reportMarkdown || "").trim();
  const parseMeta = runtimeData?.parse_meta && typeof runtimeData.parse_meta === "object"
    ? runtimeData.parse_meta
    : fallbackResult.reportResult?.parseMeta || {};
  const scoring = runtimeData?.scoring && typeof runtimeData.scoring === "object"
    ? runtimeData.scoring
    : fallbackResult.scoring;
  const trace = Array.isArray(runtimeData?.agent_trace) && runtimeData.agent_trace.length
    ? runtimeData.agent_trace
    : fallbackResult.agentTrace || [];
  const reviewChecks = Array.isArray(runtimeData?.review_checks) && runtimeData.review_checks.length
    ? runtimeData.review_checks
    : fallbackResult.reviewChecks || [];
  const workers = Array.isArray(runtimeData?.workers) && runtimeData.workers.length
    ? runtimeData.workers
    : fallbackResult.workerNames || defaultWorkerNames();

  return {
    runtimeMode: "openclaw-runtime-bridge",
    workerNames: workers,
    reportResult: {
      reportMarkdown,
      parseMeta
    },
    scoring,
    inferredCompanyName: runtimeData?.inferred_company_name || fallbackResult.inferredCompanyName,
    agentTrace: normalizeTaskLog(trace),
    reviewChecks
  };
}

async function runOpenClawRuntimeBridge(params, pushLog) {
  const baseUrl = String(config.openclaw?.apiUrl || "").replace(/\/$/, "");
  if (!baseUrl) {
    throw new Error("OpenClaw Runtime未配置API地址");
  }
  const endpoint = `${baseUrl}/api/v1/workflows/due-diligence/run`;
  const apiKey = String(config.openclaw?.apiKey || "").trim();
  const headers = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
  const payload = {
    project: {
      id: params.project.id,
      name: params.project.project_name,
      company_name: params.project.company_name
    },
    files: (params.files || []).map((f) => ({
      id: f.id,
      file_name: f.file_name,
      ext: f.ext,
      material_category: f.material_category
    })),
    feedback: params.feedback || "",
    report_depth: params.reportDepth,
    run_mode: params.runMode,
    workflow_id: config.openclaw.workflowId || "due-diligence-default"
  };

  pushLog("orchestrator", `准备调用OpenClaw Runtime: ${endpoint}`);
  const runtimeData = await postJsonWithTimeout(endpoint, payload, headers, Number(config.openclaw?.timeoutMs || 180000));
  pushLog("orchestrator", "OpenClaw Runtime调用成功，开始合并结果");

  const hasUsableReport = Boolean(String(runtimeData?.report_markdown || "").trim());
  const hasUsableParseMeta = Boolean(runtimeData?.parse_meta && typeof runtimeData.parse_meta === "object");
  const fallbackResult = (hasUsableReport && hasUsableParseMeta) ? {
    runtimeMode: "openclaw-runtime-bridge",
    workerNames: Array.isArray(runtimeData?.workers) && runtimeData.workers.length ? runtimeData.workers : defaultWorkerNames(),
    reportResult: { reportMarkdown: runtimeData.report_markdown, parseMeta: runtimeData.parse_meta },
    scoring: runtimeData?.scoring || null,
    inferredCompanyName: runtimeData?.inferred_company_name || params.project.company_name,
    agentTrace: Array.isArray(runtimeData?.agent_trace) ? runtimeData.agent_trace : [],
    reviewChecks: Array.isArray(runtimeData?.review_checks) ? runtimeData.review_checks : []
  } : await runLocalMultiAgent(params);
  return normalizeBridgeResult(runtimeData, fallbackResult);
}

async function runDueDiligenceMultiAgent(params) {
  const pushLog = (agent, message) => {
    if (typeof params.onProgress === "function") {
      params.onProgress({ at: nowIso(), agent, message: String(message || "") });
    }
  };

  const useBridge = Boolean(config.openclaw?.enabled) && String(config.openclaw?.runtimeMode || "local") === "remote";
  if (!useBridge) {
    return runLocalMultiAgent(params);
  }

  try {
    return await runOpenClawRuntimeBridge(params, pushLog);
  } catch (err) {
    pushLog("orchestrator", `OpenClaw Runtime不可用，自动回退本地编排：${err.message}`);
    return runLocalMultiAgent(params);
  }
}

module.exports = {
  runDueDiligenceMultiAgent
};
