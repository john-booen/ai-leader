const DEFAULT_API_HOST = "http://localhost:3001";
const API_HOST = window.location.protocol.startsWith("http")
  ? window.location.origin
  : DEFAULT_API_HOST;
const API_BASE = `${API_HOST}/api/v1`;
const LOCAL_PROJECT_KEY = "dd_workbench_project_id";
const DEFAULT_PROJECT_NAME = "当前尽调项目";
const DEFAULT_COMPANY_NAME = "待识别公司";

const fileInput = document.getElementById("fileInput");
const reportDepthSelect = document.getElementById("reportDepthSelect");
const startAnalyzeBtn = document.getElementById("startAnalyzeBtn");
const resetProjectBtn = document.getElementById("resetProjectBtn");
const runStatus = document.getElementById("runStatus");
const projectMeta = document.getElementById("projectMeta");
const currentStageBadge = document.getElementById("currentStageBadge");
const materialSummary = document.getElementById("materialSummary");
const materialGroups = document.getElementById("materialGroups");
const updateLog = document.getElementById("updateLog");
const organizedSummary = document.getElementById("organizedSummary");
const snapshotUpdatedAt = document.getElementById("snapshotUpdatedAt");
const scoreBadge = document.getElementById("scoreBadge");
const scoreSummary = document.getElementById("scoreSummary");
const scoreDetails = document.getElementById("scoreDetails");
const webMetaBadge = document.getElementById("webMetaBadge");
const webMetaSummary = document.getElementById("webMetaSummary");
const webMetaSamples = document.getElementById("webMetaSamples");
const reportPreview = document.getElementById("reportPreview");
const previewTag = document.getElementById("previewTag");
const feedbackInput = document.getElementById("feedbackInput");
const applyFeedbackBtn = document.getElementById("applyFeedbackBtn");
const exportScoreBtn = document.getElementById("exportScoreBtn");
const completeBtn = document.getElementById("completeBtn");
const taskProgressBanner = document.getElementById("taskProgressBanner");
const taskProgressBadge = document.getElementById("taskProgressBadge");
const taskProgressTitle = document.getElementById("taskProgressTitle");
const taskProgressPercent = document.getElementById("taskProgressPercent");
const taskProgressBar = document.getElementById("taskProgressBar");
const taskProgressMeta = document.getElementById("taskProgressMeta");
const taskProgressLogs = document.getElementById("taskProgressLogs");
const openApiSettingsBtn = document.getElementById("openApiSettingsBtn");
const closeApiSettingsBtn = document.getElementById("closeApiSettingsBtn");
const saveApiSettingsBtn = document.getElementById("saveApiSettingsBtn");
const apiSettingsModal = document.getElementById("apiSettingsModal");
const apiSettingsPath = document.getElementById("apiSettingsPath");
const apiSettingsForm = document.getElementById("apiSettingsForm");
const heroStatusHint = document.getElementById("heroStatusHint");

const stageCollect = document.getElementById("stageCollect");
const stageOrganize = document.getElementById("stageOrganize");
const stageScore = document.getElementById("stageScore");
const stageReport = document.getElementById("stageReport");

const state = {
  projectId: null,
  project: null,
  dashboard: null,
  reportDepth: "deep",
  busy: false,
  apiSettings: null,
  activeTaskId: null,
  activeTaskPoller: null,
  intakePoller: null,
  bootError: "",
  uploadQueue: []
};

let layoutSyncTimer = null;

const API_SETTINGS_SCHEMA = [
  {
    key: "llm",
    title: "大模型分析服务",
    description: "用于生成尽调报告、分析结论和评分解释。",
    fields: [
      { path: ["services", "llm", "config", "provider"], label: "提供方", type: "select", options: ["openai", "minimax", "custom"] },
      { path: ["services", "llm", "config", "model"], label: "模型名称", type: "text" },
      { path: ["services", "llm", "config", "base_url"], label: "Base URL", type: "text" },
      { path: ["services", "llm", "config", "openai_api_key"], label: "OpenAI API Key", type: "password", maskedKey: "openai_api_key_masked" },
      { path: ["services", "llm", "config", "minimax_api_key"], label: "MiniMax API Key", type: "password", maskedKey: "minimax_api_key_masked" },
      { path: ["services", "llm", "config", "custom_api_key"], label: "自定义 LLM API Key", type: "password", maskedKey: "custom_api_key_masked" }
    ]
  },
  {
    key: "ocr",
    title: "图片 OCR 服务",
    description: "工作台上传图片后，通过这里的自定义 OCR 接口读取文字。",
    fields: [
      { path: ["services", "ocr", "config", "provider"], label: "提供方", type: "select", options: ["none", "custom"] },
      { path: ["services", "ocr", "config", "api_url"], label: "OCR API URL", type: "text" },
      { path: ["services", "ocr", "config", "api_key"], label: "OCR API Key", type: "password", maskedKey: "api_key_masked" }
    ]
  },
  {
    key: "web_search",
    title: "联网检索服务",
    description: "用于公司、行业和负面信息检索。图片单文件模式默认会跳过联网检索。",
    fields: [
      { path: ["services", "web_search", "config", "provider"], label: "提供方", type: "select", options: ["none", "baidu", "bing", "duckduckgo", "tavily", "custom"] },
      { path: ["services", "web_search", "config", "api_url"], label: "Search API URL", type: "text" },
      { path: ["services", "web_search", "config", "api_key"], label: "Search API Key", type: "password", maskedKey: "api_key_masked" },
      { path: ["services", "web_search", "config", "max_results"], label: "最大结果数", type: "number" }
    ]
  },
  {
    key: "data_api",
    title: "外部数据库服务",
    description: "用于企业数据库类接口管理。当前工作台优先支持企查查官方 CLI 方式。",
    fields: [
      { path: ["services", "data_api", "config", "provider"], label: "提供方", type: "select", options: ["none", "qcc_cli", "custom"] },
      { path: ["services", "data_api", "config", "api_url"], label: "数据库 API URL", type: "text" },
      { path: ["services", "data_api", "config", "api_key"], label: "数据库 API Key", type: "password", maskedKey: "api_key_masked" }
    ]
  },
  {
    key: "qcc_agent",
    title: "企查查 CLI 接入",
    description: "工作台后端直接调用官方 qcc-agent-cli。推荐用于同事换电脑后的标准化复用。",
    fields: [
      { path: ["services", "qcc_agent", "config", "enabled"], label: "启用企查查", type: "select", options: ["true", "false"] },
      { path: ["services", "qcc_agent", "config", "access_mode"], label: "接入方式", type: "select", options: ["cli"] },
      { path: ["services", "qcc_agent", "config", "authorization"], label: "Authorization", type: "password", maskedKey: "authorization_masked" },
      { path: ["services", "qcc_agent", "config", "cli_bin"], label: "CLI 命令", type: "text" },
      { path: ["services", "qcc_agent", "config", "command_registration"], label: "工商命令", type: "text" },
      { path: ["services", "qcc_agent", "config", "command_shareholder"], label: "股东命令", type: "text" },
      { path: ["services", "qcc_agent", "config", "command_judicial"], label: "司法命令", type: "text" },
      { path: ["services", "qcc_agent", "config", "command_funding"], label: "融资命令", type: "text" },
      { path: ["services", "qcc_agent", "config", "command_news"], label: "新闻命令", type: "text" }
    ]
  },
  {
    key: "openclaw",
    title: "OpenClaw 多Agent Runtime",
    description: "可在本地编排模式与远程 OpenClaw Runtime 间切换。remote 模式失败时自动回退本地。",
    fields: [
      { path: ["services", "openclaw", "config", "enabled"], label: "启用 OpenClaw 运行时", type: "select", options: ["false", "true"] },
      { path: ["services", "openclaw", "config", "runtime_mode"], label: "运行模式", type: "select", options: ["local", "remote"] },
      { path: ["services", "openclaw", "config", "api_url"], label: "Runtime API URL", type: "text" },
      { path: ["services", "openclaw", "config", "api_key"], label: "Runtime API Key", type: "password", maskedKey: "api_key_masked" },
      { path: ["services", "openclaw", "config", "workflow_id"], label: "Workflow ID", type: "text" },
      { path: ["services", "openclaw", "config", "timeout_ms"], label: "超时毫秒", type: "number" }
    ]
  },
  {
    key: "pdf_helper",
    title: "MinerU 文档解析桥接",
    description: "工作台通过这里访问独立的文档解析服务。",
    fields: [
      { path: ["services", "pdf_helper", "config", "api_url"], label: "解析服务地址", type: "text" },
      { path: ["services", "pdf_helper", "config", "timeout_ms"], label: "超时毫秒", type: "number" }
    ]
  },
  {
    key: "mineru_parser_service",
    title: "MinerU 文档解析服务",
    description: "独立运行的解析服务配置。修改后通常需要重启 `启动MinerU文档解析服务.bat`。",
    fields: [
      { path: ["services", "mineru_parser_service", "config", "mineru_api_base"], label: "MinerU API Base", type: "text" },
      { path: ["services", "mineru_parser_service", "config", "mineru_api_token"], label: "MinerU API Token", type: "password", maskedKey: "mineru_api_token_masked" },
      { path: ["services", "mineru_parser_service", "config", "default_model_version"], label: "默认模型版本", type: "text" },
      { path: ["services", "mineru_parser_service", "config", "poll_interval_seconds"], label: "轮询间隔秒数", type: "number" },
      { path: ["services", "mineru_parser_service", "config", "poll_max_attempts"], label: "最大轮询次数", type: "number" },
      { path: ["services", "mineru_parser_service", "config", "max_file_size_mb"], label: "最大文件 MB", type: "number" }
    ]
  },
  {
    key: "tencent_ocr",
    title: "腾讯云 OCR 密钥",
    description: "MinerU 文档解析服务内部实际调用的腾讯云 OCR 凭据。",
    fields: [
      { path: ["services", "tencent_ocr", "config", "secret_id"], label: "SecretId", type: "password", maskedKey: "secret_id_masked" },
      { path: ["services", "tencent_ocr", "config", "secret_key"], label: "SecretKey", type: "password", maskedKey: "secret_key_masked" },
      { path: ["services", "tencent_ocr", "config", "region"], label: "Region", type: "text" }
    ]
  }
];

function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj || {}));
}

function getByPath(obj, path) {
  return path.reduce((acc, key) => (acc == null ? undefined : acc[key]), obj);
}

function setByPath(obj, path, value) {
  let cur = obj;
  for (let i = 0; i < path.length - 1; i += 1) {
    const key = path[i];
    if (!cur[key] || typeof cur[key] !== "object") cur[key] = {};
    cur = cur[key];
  }
  cur[path[path.length - 1]] = value;
}

function formatTime(iso) {
  if (!iso) return "未记录";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "未记录";
  return d.toLocaleString();
}

function getGridColumnCount(container) {
  if (!container) return 1;
  const styles = window.getComputedStyle(container);
  const template = String(styles.gridTemplateColumns || "").trim();
  if (!template || template === "none") return 1;
  const tracks = template.split(" ").filter(Boolean);
  return Math.max(1, tracks.length);
}

function equalizeGridRows(containerSelector, itemSelector) {
  const container = document.querySelector(containerSelector);
  if (!container) return;
  const items = Array.from(container.querySelectorAll(itemSelector));
  if (!items.length) return;

  items.forEach((el) => {
    el.style.minHeight = "";
  });

  const columnCount = getGridColumnCount(container);
  if (columnCount <= 1) return;

  for (let i = 0; i < items.length; i += columnCount) {
    const rowItems = items.slice(i, i + columnCount);
    const maxHeight = rowItems.reduce((acc, el) => Math.max(acc, el.offsetHeight), 0);
    rowItems.forEach((el) => {
      el.style.minHeight = `${maxHeight}px`;
    });
  }
}

function syncDynamicPanelHeights() {
  equalizeGridRows("#overviewCards", ".overview-card");
  equalizeGridRows("#materialSummary", ".summary-card");
  equalizeGridRows("#organizedSummary", ".organized-card");
  equalizeGridRows("#webMetaSummary", ".web-card");
  equalizeGridRows(".results-grid", ".panel");
}

function scheduleDynamicPanelSync() {
  if (layoutSyncTimer) {
    window.cancelAnimationFrame(layoutSyncTimer);
  }
  layoutSyncTimer = window.requestAnimationFrame(() => {
    layoutSyncTimer = null;
    syncDynamicPanelHeights();
  });
}

function normalizeReportDepth(value) {
  const v = String(value || "").trim().toLowerCase();
  if (["standard", "deep", "ic"].includes(v)) return v;
  return "deep";
}

function classifyMaterialName(fileName, ext = "") {
  const name = String(fileName || "").toLowerCase();
  const normalizedExt = String(ext || "").toLowerCase();
  if (/(审计|财务尽调|财务|报表|利润表|现金流|资产负债|xlsx|xls|csv|银行流水)/.test(name) || [".xlsx", ".xls", ".csv"].includes(normalizedExt)) {
    return "finance";
  }
  if (/(法务|诉讼|合同|处罚|仲裁|合规|资质|律师)/.test(name)) return "legal";
  if (/(行业|研究报告|行业分析|赛道|市场|竞品|竞争格局)/.test(name)) return "industry";
  if (/(bp|商业计划书|路演|企业基本|公司介绍|项目介绍|主体资料|营业执照|简介)/.test(name)) return "company";
  if (/(融资|股权|cap table|股东|估值|投资协议)/.test(name)) return "financing";
  return "other";
}

function getMaterialGroupLabel(key) {
  return ({
    company: "企业基本资料",
    industry: "行业资料",
    financing: "融资/股权资料",
    legal: "法务/诉讼资料",
    finance: "财务资料",
    other: "待归类材料"
  })[key] || key;
}

function getMaterialStatusLabel(file) {
  if (file.upload_status === "uploading" || file.parse_status === "pending" || file.parse_status === "processing") return "识别中";
  if (file.parse_status === "failed") return "解析失败";
  if (file.upload_status === "failed") return "失败";
  if (file.is_duplicate) return "重复";
  if (file.is_valid === false) return "低有效性";
  if (file.should_update_current_snapshot) return "已纳入";
  return "已归档";
}

function getMaterialStatusClass(file) {
  if (file.upload_status === "uploading" || file.parse_status === "pending" || file.parse_status === "processing") return "status-processing";
  if (file.parse_status === "failed") return "status-failed";
  if (file.upload_status === "failed") return "status-failed";
  if (file.is_duplicate) return "status-muted";
  if (file.is_valid === false) return "status-muted";
  if (file.should_update_current_snapshot) return "status-ready";
  return "status-archived";
}

function shortenMaterialSummary(file) {
  if (file.upload_status === "uploading" || file.parse_status === "pending" || file.parse_status === "processing") return "正在解析内容并识别主体";
  if (file.parse_status === "failed") return file.parse_error_type || "解析失败";
  if (file.upload_status === "failed") return "上传失败";
  if (file.material_subtype && file.material_subtype !== "other") {
    return file.material_subtype.replace(/-/g, " ");
  }
  if (file.triage_summary) {
    return String(file.triage_summary)
      .replace(/；/g, " · ")
      .replace(/^.+?已识别为.+?类材料[；·]?\s*/u, "")
      .slice(0, 46);
  }
  return "已完成识别";
}

function groupVisibleMaterials(groups, uploadQueue) {
  const map = new Map();
  for (const group of groups || []) {
    if (group.count > 0) {
      map.set(group.key, {
        key: group.key,
        label: group.label || getMaterialGroupLabel(group.key),
        files: Array.isArray(group.files) ? group.files.slice() : []
      });
    }
  }
  for (const file of uploadQueue || []) {
    const key = file.material_category || classifyMaterialName(file.file_name, file.ext);
    const existing = map.get(key) || { key, label: getMaterialGroupLabel(key), files: [] };
    existing.files.unshift(file);
    map.set(key, existing);
  }
  return Array.from(map.values())
    .map((group) => ({ ...group, count: group.files.length }))
    .sort((a, b) => b.files.length - a.files.length);
}

function renderMaterialRow(file) {
  const statusLabel = getMaterialStatusLabel(file);
  const statusClass = getMaterialStatusClass(file);
  const metaBits = [];
  if (file.ext) metaBits.push(String(file.ext).replace(/^\./, "").toUpperCase());
  if (file.effective_date) metaBits.push(file.effective_date);
  if (file.uploaded_at) metaBits.push(formatTime(file.uploaded_at));
  const summary = shortenMaterialSummary(file);
  return `
    <div class="material-file ${statusClass}">
      <div class="material-file-main">
        <div class="material-file-topline">
          <div class="material-file-title">${escapeHtml(file.file_name)}</div>
          <span class="material-status-pill ${statusClass}">${escapeHtml(statusLabel)}</span>
        </div>
        <div class="material-file-subline">
          <span class="material-file-meta">${escapeHtml(metaBits.join(" · ") || "等待识别")}</span>
          <span class="material-file-summary">${escapeHtml(summary)}</span>
        </div>
        ${file.upload_status === "uploading" ? '<div class="material-progress"><div class="material-progress-bar"></div></div>' : ""}
      </div>
      ${file.id ? `<button class="file-remove" data-file-id="${escapeHtml(file.id)}" data-file-name="${escapeHtml(file.file_name)}">删除</button>` : ""}
    </div>
  `;
}

function escapeInlineMarkdown(text) {
  return escapeHtml(text)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\*(.+?)\*/g, "<em>$1</em>")
    .replace(/`(.+?)`/g, "<code>$1</code>");
}

function normalizeEvidenceText(text) {
  return String(text || "")
    .replace(/^\s*(?:证据来源|证据|出处|来源)\s*[:：]\s*/i, "")
    .replace(/^\s*[*_`>\-]+|[*_`>\-]+\s*$/g, "")
    .replace(/^\s*(?:证据来源|证据|出处|来源)\s*[:：]\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function collectInlineEvidence(text, evidenceSet) {
  return String(text || "").replace(/\s*[（(]?\[(?:证据|来源|出处)[:：]([^\]]{2,160})\][）)]?/g, (_match, source) => {
    const normalized = normalizeEvidenceText(source);
    if (normalized) evidenceSet.add(normalized);
    return "";
  }).trim();
}

function parseStandaloneEvidenceLine(line) {
  const trimmed = String(line || "").trim();
  if (!trimmed) return "";
  const withoutMarker = trimmed
    .replace(/^[-*]\s+/, "")
    .replace(/^\s*[*_`>]+|[*_`>]+\s*$/g, "")
    .trim();
  const match = withoutMarker.match(/^(?:证据来源|证据|出处|来源)\s*[:：]\s*(.+)$/i);
  return match ? normalizeEvidenceText(match[1]) : "";
}

function getReportLineWeight(line) {
  const text = String(line || "").trim();
  if (!text) return 70;
  if (/^#{1,2}\s+/.test(text)) return 260;
  if (/^#{3,6}\s+/.test(text)) return 180;
  if (/^\|.+\|$/.test(text)) return 170;
  return Math.max(80, text.length);
}

function estimateTocPages(lines) {
  const pages = new Map();
  let weight = 0;
  const pageCapacity = 1450;
  for (const line of lines) {
    const heading = String(line || "").trim().match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      const key = normalizeEvidenceText(heading[2]);
      if (key && !pages.has(key)) {
        pages.set(key, 3 + Math.floor(weight / pageCapacity));
      }
    }
    weight += getReportLineWeight(line);
  }
  return pages;
}

function extractReportPresentation(markdown) {
  const lines = String(markdown || "").replace(/\r\n/g, "\n").split("\n");
  const evidenceSet = new Set();
  const bodyLines = [];
  const toc = [];

  for (const rawLine of lines) {
    const trimmed = String(rawLine || "").trim();
    const evidenceLine = parseStandaloneEvidenceLine(trimmed);
    if (evidenceLine) {
      evidenceSet.add(evidenceLine);
      continue;
    }

    const cleaned = collectInlineEvidence(rawLine, evidenceSet);
    bodyLines.push(cleaned);

    const heading = cleaned.trim().match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      const title = normalizeEvidenceText(heading[2]).replace(/^附件[:：]?/, "附件：");
      if (title && !/^附件[:：]?解析说明/.test(title)) {
        toc.push({ level: Math.min(3, heading[1].length), title });
      }
    }
  }

  const pageMap = estimateTocPages(bodyLines);
  for (const item of toc) {
    item.page = pageMap.get(normalizeEvidenceText(item.title)) || "";
  }

  return {
    markdown: bodyLines.join("\n").trim(),
    toc,
    evidenceSources: Array.from(evidenceSet).slice(0, 80)
  };
}

function renderReportMarkdownAsDocument(markdown) {
  const presentation = extractReportPresentation(markdown);
  const lines = presentation.markdown.split("\n");
  const chunks = [];
  let paragraph = [];
  let listItems = [];
  let tableRows = [];

  function flushParagraph() {
    if (!paragraph.length) return;
    chunks.push(`<p>${escapeInlineMarkdown(paragraph.join(" "))}</p>`);
    paragraph = [];
  }

  function flushList() {
    if (!listItems.length) return;
    chunks.push(`<ul>${listItems.map((item) => `<li>${escapeInlineMarkdown(item)}</li>`).join("")}</ul>`);
    listItems = [];
  }

  function flushTable() {
    if (!tableRows.length) return;
    const rows = tableRows.filter((row) => row.some((cell) => cell.trim()));
    if (!rows.length) {
      tableRows = [];
      return;
    }
    const bodyRows = rows.filter((row) => !row.every((cell) => /^:?-{3,}:?$/.test(cell.trim())));
    if (!bodyRows.length) {
      tableRows = [];
      return;
    }
    const [head, ...rest] = bodyRows;
    const colCount = Math.max(1, head.length);
    const colWidths = buildReportTableColumnStyle(bodyRows);
    chunks.push(`
      <div class="report-table-wrap">
        <table class="report-table" style="${escapeHtml(colWidths.tableStyle)}">
          <colgroup>${colWidths.colPercents.map((pct) => `<col style="width:${pct}%">`).join("")}</colgroup>
          <thead><tr>${head.map((cell) => `<th>${escapeInlineMarkdown(cell)}</th>`).join("")}</tr></thead>
          <tbody>${rest.map((row) => `<tr>${row.map((cell) => `<td>${escapeInlineMarkdown(cell)}</td>`).join("")}</tr>`).join("")}</tbody>
        </table>
      </div>
    `);
    tableRows = [];
  }

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();
    if (!trimmed) {
      flushParagraph();
      flushList();
      flushTable();
      continue;
    }
    if (/^\|(.+)\|$/.test(trimmed)) {
      flushParagraph();
      flushList();
      tableRows.push(trimmed.split("|").slice(1, -1).map((cell) => cell.trim()));
      continue;
    }
    flushTable();
    const heading = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      flushParagraph();
      flushList();
      const level = Math.min(4, heading[1].length);
      chunks.push(`<h${level}>${escapeInlineMarkdown(heading[2])}</h${level}>`);
      continue;
    }
    if (/^---+$/.test(trimmed)) {
      flushParagraph();
      flushList();
      chunks.push("<hr />");
      continue;
    }
    const bullet = trimmed.match(/^[-*]\s+(.+)$/);
    if (bullet) {
      flushParagraph();
      listItems.push(bullet[1]);
      continue;
    }
    paragraph.push(trimmed);
  }

  flushParagraph();
  flushList();
  flushTable();

  const tocHtml = presentation.toc.length
    ? `
      <section class="report-toc">
        <h2>目录</h2>
        <ol>
          ${presentation.toc.map((item) => `
            <li class="toc-level-${item.level}">
              <span>${escapeInlineMarkdown(item.title)}</span>
              <b>${escapeHtml(item.page || "")}</b>
            </li>
          `).join("")}
        </ol>
      </section>
    `
    : "";
  const evidenceHtml = presentation.evidenceSources.length
    ? `
      <section class="report-evidence-index">
        <h2>证据来源汇总</h2>
        <p>以下证据已从正文中集中后置，便于复核、保留或整段删除。</p>
        <ol>
          ${presentation.evidenceSources.map((item) => `<li>${escapeInlineMarkdown(item)}</li>`).join("")}
        </ol>
      </section>
    `
    : "";

  return `
    <div class="report-document">
      <div class="report-document-cover">
        <div class="cover-kicker">Due Diligence Report</div>
        <h1>${escapeHtml(getDisplayCompanyName(state.dashboard) || state.project?.company_name || "尽调报告")}</h1>
        <p>${escapeHtml(state.dashboard?.project?.project_name || "股权投资尽调项目")}</p>
        <div class="cover-meta">
          <span>版本：v${escapeHtml(state.dashboard?.current_snapshot?.version_no || "1")}</span>
          <span>日期：${escapeHtml(formatTime(state.dashboard?.current_snapshot?.created_at || new Date().toISOString()))}</span>
        </div>
      </div>
      <div class="report-document-page">
        ${tocHtml}
        ${chunks.join("")}
        ${evidenceHtml}
      </div>
    </div>
  `;
}

function getCellVisualWeight(text) {
  const value = normalizeEvidenceText(text);
  let score = 0;
  for (const ch of value) {
    if (/[\u4e00-\u9fa5]/.test(ch)) score += 2;
    else if (/[A-Za-z0-9]/.test(ch)) score += 1;
    else if (/\s/.test(ch)) score += 0.35;
    else score += 0.8;
  }
  return Math.max(1, score);
}

function buildReportTableColumnStyle(rows) {
  const colCount = Math.max(1, ...rows.map((row) => row.length));
  const weights = new Array(colCount).fill(1);
  rows.forEach((row, rowIndex) => {
    row.forEach((cell, index) => {
      weights[index] = Math.max(weights[index], getCellVisualWeight(cell) * (rowIndex === 0 ? 1.15 : 1));
    });
  });
  const rawTotal = weights.reduce((sum, item) => sum + item, 0) || 1;
  const minPct = colCount >= 5 ? 8 : 10;
  const maxPct = colCount >= 5 ? 34 : 46;
  const bounded = weights.map((weight) => Math.max(minPct, Math.min(maxPct, (weight / rawTotal) * 100)));
  const total = bounded.reduce((sum, item) => sum + item, 0) || 1;
  return {
    tableStyle: colCount <= 3 ? "table-layout:auto" : "table-layout:fixed",
    colPercents: bounded.map((value) => Number(((value / total) * 100).toFixed(2)))
  };
}

function normalizeCompanyNameForDisplay(name) {
  const value = String(name || "")
    .replace(/^\s*(?:项目名称|目标公司|标的公司|被尽调公司|公司名称|企业名称|主体名称|公司全称|项目公司|公司|企业)\s*[:：]\s*/i, "")
    .replace(/[|｜]/g, " ")
    .replace(/\s+(?:公司简介|公司业务|业务|核心产品|创始人|管理层|客户|供应商|融资|轮次|营收|利润|估值|竞争|对手|行业|地位|法务|诉讼|行政处罚|合规|新闻|负面|风险).*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  const genericNames = new Set([
    "",
    "待识别公司",
    "当前尽调项目",
    "股权投资尽调项目",
    "示例公司",
    "测试公司",
    "目标公司",
    "标的公司",
    "被尽调公司",
    "项目公司",
    "公司名称",
    "企业名称",
    "unknown"
  ]);
  if (genericNames.has(value.toLowerCase()) || genericNames.has(value)) {
    return "";
  }
  if (/^(?:有限|有限公司|限公司|公司|项目|企业|待识别)$/.test(value)) {
    return "";
  }
  if (/限公司\s+公司/.test(value)) {
    return "";
  }
  if (value.length < 4 && !/[A-Za-z0-9]/.test(value)) {
    return "";
  }
  return value;
}

function extractCompanyNameFromText(text) {
  const raw = String(text || "").replace(/\s+/g, " ").trim();
  if (!raw) return "";
  const label = raw.match(/(?:目标公司|标的公司|被尽调公司|公司名称|企业名称|主体名称|公司全称|项目公司)\s*[:：]\s*([^；;，,。\n\r]{2,120})/);
  if (label?.[1]) {
    const directFromLabel = String(label[1]).match(/([\u4e00-\u9fa5A-Za-z0-9（）()·\-\s]{2,90}?(?:股份有限公司|有限责任公司|有限公司|集团有限公司|集团|公司))/);
    const normalized = normalizeCompanyNameForDisplay(directFromLabel?.[1] || label[1]);
    if (normalized) return normalized;
  }
  const direct = raw.match(/([\u4e00-\u9fa5A-Za-z0-9（）()·\-\s]{2,90}?(?:股份有限公司|有限责任公司|有限公司|集团有限公司|集团|公司))/);
  const normalized = normalizeCompanyNameForDisplay(direct?.[1] || "");
  return normalized;
}

function getDisplayCompanyName(dashboard) {
  const project = dashboard?.project || {};
  const snapshot = dashboard?.current_snapshot || {};
  const webMeta = snapshot.attachments_meta?.web_search || {};
  const samples = Array.isArray(webMeta.samples) ? webMeta.samples : [];
  const queries = Array.isArray(webMeta.queries) ? webMeta.queries : [];
  const report = String(snapshot.report_markdown || "");

  const candidates = [
    project.company_name,
    webMeta.company_name,
    ...queries.map((query) => extractCompanyNameFromText(query)),
    ...samples.flatMap((item) => [
      extractCompanyNameFromText(item.title),
      extractCompanyNameFromText(item.query)
    ]),
    extractCompanyNameFromText(report.split("\n").slice(0, 12).join("\n"))
  ];

  for (const candidate of candidates) {
    const normalized = normalizeCompanyNameForDisplay(candidate);
    if (normalized) return normalized;
  }
  return "";
}

function normalizeTaskStage(value) {
  const v = String(value || "").trim();
  return v || "queued";
}

const STAGE_LABELS = {
  queued: "排队中",
  collecting_inputs: "收集材料",
  extracting_evidence: "解析材料",
  external_verification: "外部核验",
  building_report: "生成报告",
  done: "完成",
  failed: "失败"
};

const STAGE_STEPS = [
  { key: "collecting_inputs", label: "收集材料" },
  { key: "extracting_evidence", label: "解析内容" },
  { key: "external_verification", label: "外部核验" },
  { key: "building_report", label: "生成报告" },
  { key: "done", label: "完成" }
];

function getTaskStageLabel(stage) {
  return STAGE_LABELS[stage] || STAGE_LABELS[normalizeTaskStage(stage)] || stage;
}

function getStepIndex(stage) {
  const normalized = normalizeTaskStage(stage);
  const idx = STAGE_STEPS.findIndex((s) => s.key === normalized);
  return idx >= 0 ? idx : -1;
}

function setStatus(text) {
  runStatus.textContent = `状态：${text}`;
  if (heroStatusHint && !state.bootError) {
    heroStatusHint.textContent = text === "当前项目已加载"
      ? "页面已就绪，可以直接上传资料并开始分析。"
      : text;
  }
}

function setButtonsBusy(busy) {
  state.busy = !!busy;
  document.body.classList.toggle("is-processing", state.busy || !!state.activeTaskId);
  startAnalyzeBtn.disabled = state.busy;
  resetProjectBtn.disabled = state.busy;
  applyFeedbackBtn.disabled = state.busy || !state.dashboard?.current_snapshot?.version_id;
  exportScoreBtn.disabled = state.busy || !state.dashboard?.current_snapshot?.scoring;
  completeBtn.disabled = state.busy || !state.dashboard?.current_snapshot?.version_id;
  if (reportDepthSelect) reportDepthSelect.disabled = state.busy;
  materialGroups.querySelectorAll(".file-remove").forEach((btn) => {
    btn.disabled = state.busy;
  });
}

function updateWorkflow(stage) {
  [stageCollect, stageOrganize, stageScore, stageReport].forEach((node) => node?.classList.remove("active"));
  if (["待建档", "材料收集中"].includes(stage)) {
    stageCollect?.classList.add("active");
    return;
  }
  if (["分析处理中"].includes(stage)) {
    stageCollect?.classList.add("active");
    stageOrganize?.classList.add("active");
    stageScore?.classList.add("active");
    return;
  }
  if (["补件复评中"].includes(stage)) {
    stageOrganize?.classList.add("active");
    stageScore?.classList.add("active");
    return;
  }
  if (["可推进", "重大风险", "项目归档中"].includes(stage)) {
    stageCollect?.classList.add("active");
    stageOrganize?.classList.add("active");
    stageScore?.classList.add("active");
    stageReport?.classList.add("active");
  }
}

async function apiGet(path) {
  const res = await fetch(`${API_BASE}${path}`);
  const body = await res.json();
  if (!res.ok || body.code !== 0) throw new Error(body.message || "请求失败");
  return body.data;
}

async function apiPost(path, payload) {
  const res = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload || {})
  });
  const body = await res.json();
  if (!res.ok || body.code !== 0) throw new Error(body.message || "请求失败");
  return body.data;
}

async function loadApiSettings() {
  const data = await apiGet("/system/api-settings");
  state.apiSettings = data.settings;
  apiSettingsPath.textContent = `配置文件路径：${data.config_path}`;
  renderApiSettings();
}

function renderApiSettings() {
  const settings = state.apiSettings;
  if (!settings) {
    apiSettingsForm.innerHTML = '<p class="placeholder">接口配置尚未加载。</p>';
    return;
  }
  apiSettingsForm.innerHTML = API_SETTINGS_SCHEMA.map((section) => `
    <section class="settings-card">
      <h4>${escapeHtml(section.title)}</h4>
      <p>${escapeHtml(section.description)}</p>
      <div class="settings-fields">
        ${section.fields.map((field) => {
          const fieldKey = field.path.join(".");
          const value = getByPath(settings, field.path);
          const maskedValue = field.maskedKey ? getByPath(settings, field.path.slice(0, -1).concat(field.maskedKey)) : "";
          const hint = maskedValue ? `当前已保存：${maskedValue}` : "";
          if (field.type === "select") {
            return `
              <div class="settings-field">
                <label for="${escapeHtml(fieldKey)}">${escapeHtml(field.label)}</label>
                <select id="${escapeHtml(fieldKey)}" data-path="${escapeHtml(fieldKey)}" data-type="${escapeHtml(field.type)}">
                  ${field.options.map((opt) => `<option value="${escapeHtml(opt)}" ${String(value || "") === opt ? "selected" : ""}>${escapeHtml(opt)}</option>`).join("")}
                </select>
                ${hint ? `<div class="settings-hint">${escapeHtml(hint)}</div>` : ""}
              </div>
            `;
          }
          return `
            <div class="settings-field">
              <label for="${escapeHtml(fieldKey)}">${escapeHtml(field.label)}</label>
              <input
                id="${escapeHtml(fieldKey)}"
                type="${escapeHtml(field.type === "password" ? "password" : field.type)}"
                value="${escapeHtml(value == null ? "" : value)}"
                data-path="${escapeHtml(fieldKey)}"
                data-type="${escapeHtml(field.type)}"
                autocomplete="off"
              />
              ${hint ? `<div class="settings-hint">${escapeHtml(hint)}，留空则保持当前值不变。</div>` : ""}
            </div>
          `;
        }).join("")}
      </div>
    </section>
  `).join("");
}

function openApiSettingsModal() {
  apiSettingsModal.classList.remove("hidden");
  apiSettingsModal.setAttribute("aria-hidden", "false");
}

function closeApiSettingsModal() {
  apiSettingsModal.classList.add("hidden");
  apiSettingsModal.setAttribute("aria-hidden", "true");
}

function collectApiSettingsForm() {
  const next = deepClone(state.apiSettings);
  apiSettingsForm.querySelectorAll("[data-path]").forEach((node) => {
    const path = String(node.dataset.path || "").split(".");
    const type = String(node.dataset.type || "text");
    const current = getByPath(next, path);
    let value = node.value;
    if (type === "number") {
      value = value === "" ? 0 : Number(value);
    }
    if (type === "password" && value === "") {
      value = current || "";
    }
    setByPath(next, path, value);
  });
  return next;
}

async function saveApiSettings() {
  saveApiSettingsBtn.disabled = true;
  try {
    const settings = collectApiSettingsForm();
    const data = await apiPost("/system/api-settings", { settings });
    state.apiSettings = data.settings;
    renderApiSettings();
    setStatus("API 设置已保存");
    alert(`${data.message}\n\n配置文件：${data.config_path}`);
  } catch (err) {
    alert(`保存 API 设置失败：${err.message}`);
  } finally {
    saveApiSettingsBtn.disabled = false;
  }
}

async function apiDelete(path) {
  const res = await fetch(`${API_BASE}${path}`, { method: "DELETE" });
  const body = await res.json();
  if (!res.ok || body.code !== 0) throw new Error(body.message || "请求失败");
  return body.data;
}

async function apiUploadFile(projectId, file) {
  const form = new FormData();
  form.append("file", file);
  form.append("source_type", "upload_material");
  form.append("material_type", "other");
  const res = await fetch(`${API_BASE}/projects/${projectId}/files`, { method: "POST", body: form });
  const body = await res.json();
  if (!res.ok || body.code !== 0) throw new Error(body.message || "上传失败");
  return body.data;
}

async function apiGetTask(projectId, taskId) {
  return apiGet(`/projects/${projectId}/tasks/${taskId}`);
}

function renderMaterialFlags(file) {
  const chips = [];
  if (file.material_category) chips.push(`<span class="file-chip">${escapeHtml(file.material_category)}</span>`);
  if (file.material_subtype && file.material_subtype !== "other") chips.push(`<span class="file-chip">${escapeHtml(file.material_subtype)}</span>`);
  chips.push(`<span class="file-chip ${file.should_update_current_snapshot ? "good" : ""}">${file.should_update_current_snapshot ? "更新当前快照" : "仅归档"}</span>`);
  if (file.is_duplicate) chips.push('<span class="file-chip warn">重复</span>');
  if (file.is_newer_than_existing) chips.push('<span class="file-chip good">较新</span>');
  if (file.is_valid === false) chips.push('<span class="file-chip bad">低有效性</span>');
  return chips.join("");
}

async function ensureProject() {
  const localId = localStorage.getItem(LOCAL_PROJECT_KEY);
  if (localId) {
    try {
      const { project } = await apiGet(`/projects/${localId}`);
      state.projectId = project.id;
      state.project = project;
      return;
    } catch (_e) {
      localStorage.removeItem(LOCAL_PROJECT_KEY);
    }
  }
  const data = await apiPost("/projects", {
    project_name: DEFAULT_PROJECT_NAME,
    company_name: DEFAULT_COMPANY_NAME
  });
  state.projectId = data.project_id;
  state.project = data.project;
  localStorage.setItem(LOCAL_PROJECT_KEY, data.project_id);
}

async function loadDashboard() {
  const data = await apiGet(`/projects/${state.projectId}/dashboard`);
  state.dashboard = data;
  state.project = data.project;
  renderDashboard();
}

function renderOverview() {
  const dashboard = state.dashboard;
  const project = dashboard.project;
  const scoring = dashboard.current_snapshot?.scoring || null;
  const displayCompanyName = getDisplayCompanyName(dashboard);
  projectMeta.textContent = displayCompanyName || "等待上传项目资料";
  currentStageBadge.textContent = project.current_stage || "待建档";
  updateWorkflow(project.current_stage || "待建档");
  const completeness = dashboard.materials?.completeness?.completion_ratio ?? 0;
  const cards = [
    { label: "当前阶段", value: project.current_stage || "待建档" },
    { label: "资料完整度", value: `${completeness}%` },
    { label: "当前生效材料", value: state.dashboard.materials?.active_count ?? 0 },
    { label: "当前总分", value: scoring?.total_score ?? "待生成" },
    { label: "当前建议", value: scoring?.decision || "待生成" },
    { label: "最近更新", value: formatTime(dashboard.current_snapshot?.updated_at || project.updated_at) }
  ];
  document.getElementById("overviewCards").innerHTML = cards.map((item) => `
    <div class="overview-card">
      <div class="overview-label">${escapeHtml(item.label)}</div>
      <div class="overview-value">${escapeHtml(item.value)}</div>
    </div>
  `).join("");

  if (heroStatusHint && !state.bootError) {
    heroStatusHint.textContent = scoring?.decision
      ? `当前建议：${scoring.decision}。`
      : displayCompanyName
        ? `已识别主体：${displayCompanyName}。`
        : "上传材料后将先识别主体公司并补充联网核验。";
  }
}

function renderMaterials() {
  const completeness = state.dashboard.materials?.completeness?.completion_ratio ?? 0;
  const activeCount = state.dashboard.materials?.active_count ?? 0;
  const totalCount = state.dashboard.materials?.total_count ?? 0;
  materialSummary.innerHTML = `
    <div class="summary-card">
      <div class="summary-label">资料完整度</div>
      <div class="summary-value">${completeness}%</div>
    </div>
    <div class="summary-card">
      <div class="summary-label">生效材料</div>
      <div class="summary-value">${activeCount} 份</div>
    </div>
    <div class="summary-card">
      <div class="summary-label">全部材料</div>
      <div class="summary-value">${totalCount} 份</div>
    </div>
  `;

  const groups = groupVisibleMaterials(state.dashboard.materials?.groups || [], state.uploadQueue);
  materialGroups.innerHTML = groups.length ? groups.map((group) => `
    <section class="material-card">
      <div class="group-head">
        <h4>${escapeHtml(group.label)}</h4>
        <span class="group-count">${escapeHtml(group.count)} 份</span>
      </div>
      <div class="material-file-list">
        ${
          group.files.length
            ? group.files.map((file) => renderMaterialRow(file)).join("")
            : '<p class="placeholder">当前分类暂无材料。</p>'
        }
      </div>
    </section>
  `).join("") : '<p class="placeholder">等待上传项目资料。</p>';

  materialGroups.querySelectorAll(".file-remove").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await deleteFile(btn.dataset.fileId, btn.dataset.fileName);
    });
  });
}

function renderUpdates() {
  const updates = state.dashboard.updates || [];
  if (!updates.length) {
    updateLog.innerHTML = '<p class="placeholder">当前还没有更新记录。</p>';
    return;
  }
  updateLog.innerHTML = updates.map((item) => `
    <div class="update-item">
      <div class="update-item-title">${escapeHtml(item.title || "项目更新")}</div>
      <div class="update-item-meta">${escapeHtml(formatTime(item.at))}</div>
      <div class="update-item-detail">${escapeHtml(item.detail || "")}</div>
    </div>
  `).join("");
}

function renderOrganizedSummary() {
  const summary = state.dashboard.current_snapshot?.organized_summary || {};
  const cards = [
    ["企业基本情况", summary.company],
    ["行业分析", summary.industry],
    ["股权结构", summary.equity],
    ["法律诉讼", summary.legal],
    ["融资信息", summary.financing],
    ["财务摘要", summary.finance]
  ];
  snapshotUpdatedAt.textContent = formatTime(state.dashboard.current_snapshot?.updated_at);
  organizedSummary.innerHTML = cards.map(([title, content]) => `
    <div class="organized-card">
      <h4>${escapeHtml(title)}</h4>
      <p>${escapeHtml(content || "暂无整理结果。")}</p>
    </div>
  `).join("");
}

function renderScoring() {
  const scoring = state.dashboard.current_snapshot?.scoring || null;
  if (!scoring) {
    scoreBadge.textContent = "未生成评分";
    scoreSummary.innerHTML = '<p class="placeholder">暂无评分。</p>';
    scoreDetails.innerHTML = "";
    return;
  }
  scoreBadge.textContent = `总分 ${scoring.total_score} | ${scoring.evaluation} | ${scoring.risk_level}`;
  scoreSummary.innerHTML = `
    <div class="score-hero">
      <div class="score-hero-score">
        <div><strong>${escapeHtml(scoring.total_score)}</strong><span>当前总分</span></div>
      </div>
      <div class="score-hero-meta">
        <div class="score-kv"><span>综合评价</span><strong>${escapeHtml(scoring.evaluation || "未标注")}</strong></div>
        <div class="score-kv"><span>风险等级</span><strong>${escapeHtml(scoring.risk_level || "未标注")}</strong></div>
        <div class="score-kv"><span>处理建议</span><strong>${escapeHtml(scoring.decision || "未标注")}</strong></div>
      </div>
    </div>
    <div class="score-alert ${scoring.veto_triggered ? "danger" : ""}">
      <div class="score-kv"><span>一票否决</span><strong>${scoring.veto_triggered ? "已触发" : "未触发"}</strong></div>
      <div class="score-chip-list">
        ${
          scoring.veto_triggered && (scoring.veto_items || []).length
            ? scoring.veto_items.map((x) => `<span class="score-chip danger">${escapeHtml(x.name || x.id)}</span>`).join("")
            : '<span class="score-chip">未命中重大风险</span>'
        }
      </div>
      <div class="score-reassess">${
        scoring.decision === "补件复评"
          ? "建议补件后复评。"
          : "可继续推进或输出报告。"
      }</div>
    </div>
  `;
  scoreDetails.innerHTML = (scoring.dimensions || []).map((dim) => `
    <div class="score-card">
      <h4><span>${escapeHtml(dim.name)}</span><span class="score-card-total">${escapeHtml(dim.score)} / ${escapeHtml(dim.max_score)}</span></h4>
      <div class="dimension-items">
        ${(dim.items || []).map((item) => `
          <div class="dimension-item">
            <div class="dimension-item-top">
              <span class="dimension-item-name">${escapeHtml(item.item_name)}</span>
              <span class="dimension-item-score">${escapeHtml(item.score)} / ${escapeHtml(item.max_score)}</span>
            </div>
            <div class="dimension-item-reason">${escapeHtml(item.reason || "暂无说明")}</div>
          </div>
        `).join("")}
      </div>
    </div>
  `).join("");
}

function renderWebMeta() {
  const webMeta = state.dashboard.current_snapshot?.attachments_meta?.web_search || {};
  const multiAgentMeta = state.dashboard.current_snapshot?.attachments_meta?.multi_agent || {};
  const queries = Array.isArray(webMeta.queries) ? webMeta.queries : [];
  const errors = Array.isArray(webMeta.errors) ? webMeta.errors : [];
  const samples = Array.isArray(webMeta.samples) ? webMeta.samples : [];
  const agentTrace = Array.isArray(multiAgentMeta.trace) ? multiAgentMeta.trace : [];
  const workerNames = Array.isArray(multiAgentMeta.workers) ? multiAgentMeta.workers : [];
  const count = Number(webMeta.count || 0);
  const providerSummary = webMeta.provider_summary && typeof webMeta.provider_summary === "object"
    ? Object.entries(webMeta.provider_summary).map(([key, value]) => `${key}:${value}`)
    : [];
  const categorySummary = webMeta.category_summary && typeof webMeta.category_summary === "object"
    ? Object.entries(webMeta.category_summary).map(([key, value]) => `${key}:${value}`)
    : [];
  if (!count && !queries.length && !errors.length) {
    webMetaBadge.textContent = "未执行检索";
    webMetaSummary.innerHTML = '<p class="placeholder">暂无联网核验。</p>';
    webMetaSamples.innerHTML = "";
    return;
  }
  webMetaBadge.textContent = multiAgentMeta.mode
    ? `命中 ${count} | ${multiAgentMeta.mode}`
    : `命中 ${count}`;
  const summaryCards = [
    ["Provider", webMeta.provider || "none"],
    ["多Agent", multiAgentMeta.mode ? `${multiAgentMeta.mode} (${workerNames.length} workers)` : "未启用"],
    ["来源分布", providerSummary.length ? providerSummary.join(" | ") : "无"],
    ["分类分布", categorySummary.length ? categorySummary.join(" | ") : "无"],
    ["查询词", queries.length ? queries.slice(0, 6).join(" | ") : "无"],
    ["异常", errors.length ? errors.join("；") : "无"]
  ];
  webMetaSummary.innerHTML = summaryCards.map(([label, value]) => `
    <div class="web-card">
      <div class="web-card-label">${escapeHtml(label)}</div>
      <div class="web-card-value">${escapeHtml(value)}</div>
    </div>
  `).join("");
  webMetaSamples.innerHTML = samples.slice(0, 5).map((item) => `
    <div class="web-card">
      <div class="web-item-title">${escapeHtml(item.title || "来源样例")}</div>
      <div class="web-item-meta">${escapeHtml(item.source_name || item.provider || "未标注来源")} | ${escapeHtml(item.category || "未分类")}</div>
      <div class="web-item-meta">查询词：${escapeHtml(item.query || "未记录")}</div>
      ${item.url ? `<a href="${escapeHtml(item.url)}" target="_blank" rel="noreferrer">查看来源</a>` : ""}
    </div>
  `).join("");

  if (agentTrace.length) {
    const traceCards = agentTrace.slice(-4).reverse().map((row) => `
      <div class="web-card">
        <div class="web-item-title">${escapeHtml(row.agent || "agent")}</div>
        <div class="web-item-meta">${escapeHtml(formatTime(row.at))}</div>
        <div class="web-card-value">${escapeHtml(row.message || "")}</div>
      </div>
    `).join("");
    webMetaSamples.innerHTML = `${webMetaSamples.innerHTML}${traceCards}`;
  }
}

function renderReport() {
  const snapshot = state.dashboard.current_snapshot || {};
  if (!snapshot.report_markdown) {
    previewTag.textContent = "未生成报告";
    reportPreview.innerHTML = '<p class="placeholder">暂无报告。</p>';
    return;
  }
  previewTag.textContent = snapshot.version_no ? `当前报告 v${snapshot.version_no}` : "当前报告";
  reportPreview.innerHTML = renderReportMarkdownAsDocument(snapshot.report_markdown);
}

function syncIntakePolling() {
  const hasPendingUpload = Boolean(
    state.dashboard?.materials?.groups?.some((group) =>
      (group.files || []).some((file) => ["pending", "processing"].includes(String(file.parse_status || "")))
    )
  );

  if (!hasPendingUpload) {
    if (state.intakePoller) {
      clearInterval(state.intakePoller);
      state.intakePoller = null;
    }
    document.body.classList.toggle("is-processing", state.busy || !!state.activeTaskId);
    return;
  }

  document.body.classList.toggle("is-processing", true);
  if (!state.intakePoller) {
    state.intakePoller = window.setInterval(async () => {
      try {
        await loadDashboard();
      } catch (_err) {}
    }, 2500);
  }
}

function renderTaskProgress(task) {
  if (!task) {
    document.body.classList.toggle("is-processing", state.busy);
    taskProgressBanner.classList.add("hidden");
    taskProgressBadge.textContent = "待机中";
    taskProgressTitle.textContent = "当前没有进行中的任务。";
    taskProgressPercent.textContent = "0%";
    taskProgressBar.style.width = "0%";
    taskProgressMeta.textContent = "上传材料并点击「基于最新资料更新判断」后，这里会实时显示处理进度。";
    taskProgressLogs.innerHTML = "";
    return;
  }

  const progress = Math.max(0, Math.min(100, Number(task.progress || 0)));
  const stage = normalizeTaskStage(task.current_stage);
  const stepIdx = getStepIndex(stage);
  const isRunning = !["done", "failed", "succeeded"].includes(String(task.status || "").toLowerCase());
  const logs = Array.isArray(task.stage_logs) ? task.stage_logs : [];
  const latestLog = logs.length ? logs[logs.length - 1] : null;

  taskProgressBanner.classList.remove("hidden");
  document.body.classList.toggle("is-processing", true);

  // Badge
  if (task.status === "failed") {
    taskProgressBadge.textContent = "执行失败";
    taskProgressBadge.className = "badge badge-error";
  } else if (task.status === "succeeded" || task.status === "done") {
    taskProgressBadge.textContent = "已完成";
    taskProgressBadge.className = "badge badge-success";
  } else {
    taskProgressBadge.textContent = isRunning ? "执行中" : "处理中";
    taskProgressBadge.className = "badge badge-running";
  }

  // Title with stage
  const stageLabel = getTaskStageLabel(stage);
  taskProgressTitle.textContent = task.task_type === "iterate"
    ? `正在按意见迭代 · ${stageLabel}`
    : `正在分析 · ${stageLabel}`;

  // Percent
  taskProgressPercent.textContent = `${progress}%`;
  taskProgressBar.style.width = `${progress}%`;

  // Meta message
  const errMsg = task.error_message ? ` ⚠️ ${task.error_message}` : "";
  taskProgressMeta.textContent = latestLog?.message
    ? `${latestLog.message}${errMsg}`
    : `系统正在处理中，请稍候。${errMsg}`;

  // Stage steps
  renderStageSteps(stepIdx, isRunning, task.status);

  // Logs
  const logEntries = logs.slice(-6).reverse();
  if (logEntries.length === 0) {
    taskProgressLogs.innerHTML = '<div class="progress-log-empty">暂无详细日志</div>';
  } else {
    taskProgressLogs.innerHTML = logEntries.map((log) => `
      <div class="progress-log">
        <div class="progress-log-time">${escapeHtml(formatTime(log.at))}</div>
        <div class="progress-log-text">${escapeHtml(log.message || getTaskStageLabel(log.stage))}</div>
      </div>
    `).join("");
  }
}

function renderStageSteps(currentStepIdx, isRunning, status) {
  const stepsEl = document.getElementById("taskProgressSteps");
  if (!stepsEl) return;

  if (!state.activeTaskId && status !== "running") {
    stepsEl.innerHTML = "";
    return;
  }

  stepsEl.innerHTML = STAGE_STEPS.map((step, i) => {
    let cls = "step";
    let icon = "";
    if (i < currentStepIdx) {
      cls += " step-done";
      icon = "✓";
    } else if (i === currentStepIdx) {
      cls += isRunning ? " step-active" : " step-current";
      icon = isRunning ? "●" : "✓";
    } else {
      icon = String(i + 1);
    }
    return `<div class="${cls}"><span class="step-icon">${icon}</span><span class="step-label">${step.label}</span></div>`;
  }).join("");
}

async function pollTaskUntilDone(projectId, taskId) {
  if (state.activeTaskPoller) {
    clearInterval(state.activeTaskPoller);
    state.activeTaskPoller = null;
  }
  state.activeTaskId = taskId;

  const tick = async () => {
    try {
      const data = await apiGetTask(projectId, taskId);
      const task = data.task;
      renderTaskProgress(task);

      const done = ["succeeded", "failed"].includes(String(task.status || "").toLowerCase());
      if (done) {
        clearInterval(state.activeTaskPoller);
        state.activeTaskPoller = null;
        state.activeTaskId = null;
        document.body.classList.toggle("is-processing", false);
        await loadDashboard();
        setButtonsBusy(false);
        if (task.status === "failed") {
          setStatus("任务执行失败");
          // Show error alert
          const errMsg = task.error_message || "任务执行过程中出现错误";
          showErrorBanner(errMsg);
        } else {
          setStatus("当前判断已更新完成");
        }
      }
    } catch (err) {
      console.error(err);
      // Network error during polling - show warning
      taskProgressMeta.textContent = `⚠️ 连接中断，正在重试... (${err.message})`;
    }
  };

  await tick();
  state.activeTaskPoller = window.setInterval(tick, 2500);
}

function showErrorBanner(message) {
  const banner = document.createElement("div");
  banner.id = "taskErrorBanner";
  banner.style.cssText = `
    position: fixed; top: 20px; left: 50%; transform: translateX(-50%);
    background: #fff1f1; border: 1px solid #d9a0a0; border-radius: 14px;
    padding: 14px 24px; z-index: 9999; max-width: 560px; width: 90%;
    box-shadow: 0 8px 24px rgba(0,0,0,0.12); display: flex;
    align-items: center; gap: 12px; font-size: 14px; color: #9f2f2f;
  `;
  banner.innerHTML = `
    <span style="font-size:18px">⚠️</span>
    <span style="flex:1">${escapeHtml(message)}</span>
    <button onclick="this.parentElement.remove()" style="background:none;border:none;cursor:pointer;font-size:18px;color:#9f2f2f;padding:0 4px;">×</button>
  `;
  document.body.appendChild(banner);
  setTimeout(() => banner.remove(), 8000);
}

function renderDashboard() {
  renderOverview();
  renderTaskProgress(state.dashboard?.active_task || null);
  renderMaterials();
  renderUpdates();
  renderOrganizedSummary();
  renderScoring();
  renderWebMeta();
  renderReport();
  scheduleDynamicPanelSync();
  setButtonsBusy(state.busy);
  syncIntakePolling();
}

async function deleteFile(fileId, fileName) {
  if (state.busy) return;
  const ok = window.confirm(`确定删除文件：${fileName}？`);
  if (!ok) return;
  setButtonsBusy(true);
  setStatus("删除文件中...");
  try {
    await apiDelete(`/projects/${state.projectId}/files/${fileId}`);
    await loadDashboard();
    setStatus("材料已删除");
  } catch (err) {
    setStatus("删除失败");
    alert(`删除失败：${err.message}`);
  } finally {
    setButtonsBusy(false);
  }
}

async function uploadSelectedFiles(fileObjs) {
  if (!fileObjs.length) return;
  setButtonsBusy(true);
  setStatus("上传材料中...");
  try {
    for (const file of fileObjs) {
      const tempItem = {
        temp_id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
        file_name: file.name,
        uploaded_at: new Date().toISOString(),
        ext: `.${String(file.name.split(".").pop() || "").toLowerCase()}`,
        material_category: classifyMaterialName(file.name, `.${String(file.name.split(".").pop() || "").toLowerCase()}`),
        material_subtype: "other",
        upload_status: "uploading",
        should_update_current_snapshot: false,
        triage_summary: ""
      };
      state.uploadQueue.unshift(tempItem);
      renderMaterials();
      await apiUploadFile(state.projectId, file);
      state.uploadQueue = state.uploadQueue.filter((item) => item.temp_id !== tempItem.temp_id);
      renderMaterials();
    }
    await loadDashboard();
    setStatus("材料已完成识别归档，待更新判断");
  } catch (err) {
    state.uploadQueue = [];
    renderMaterials();
    setStatus("上传失败");
    alert(`上传失败：${err.message}`);
  } finally {
    setButtonsBusy(false);
    fileInput.value = "";
  }
}

async function runAnalyze() {
  setButtonsBusy(true);
  setStatus("正在基于最新资料更新判断...");
  try {
    const data = await apiPost(`/projects/${state.projectId}/analysis/start`, {
      template_version: "archive-flow",
      ruleset_version: "equity-screening-v1",
      report_depth: normalizeReportDepth(state.reportDepth)
    });
    setStatus("任务已启动，正在处理中...");
    await pollTaskUntilDone(state.projectId, data.task_id);
  } catch (err) {
    setStatus("更新失败");
    alert(`更新失败：${err.message}`);
  } finally {
    setButtonsBusy(false);
  }
}

async function runIterate() {
  const feedback = feedbackInput.value.trim();
  const versionId = state.dashboard?.current_snapshot?.version_id;
  if (!feedback) {
    alert("请先输入补件或修改意见。");
    return;
  }
  if (!versionId) {
    alert("当前还没有可迭代的报告。");
    return;
  }
  setButtonsBusy(true);
  setStatus("正在更新当前判断...");
  try {
    const data = await apiPost(`/projects/${state.projectId}/iterations`, {
      base_version_id: versionId,
      feedback,
      report_depth: normalizeReportDepth(state.reportDepth)
    });
    feedbackInput.value = "";
    setStatus("迭代任务已启动，正在处理中...");
    await pollTaskUntilDone(state.projectId, data.task_id);
  } catch (err) {
    setStatus("更新失败");
    alert(`更新失败：${err.message}`);
  } finally {
    setButtonsBusy(false);
  }
}

function runExportScoring() {
  const scoring = state.dashboard?.current_snapshot?.scoring;
  const versionNo = state.dashboard?.current_snapshot?.version_no || "current";
  if (!scoring) {
    alert("当前没有可导出的评分结果。");
    return;
  }
  const blob = new Blob([`${JSON.stringify(scoring, null, 2)}\n`], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `current-scoring-v${versionNo}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  setStatus("当前评分已导出");
}

async function runCompleteAndDownload() {
  const versionId = state.dashboard?.current_snapshot?.version_id;
  if (!versionId) {
    alert("当前还没有可导出的报告。");
    return;
  }
  setButtonsBusy(true);
  setStatus("生成当前 DOCX 中...");
  try {
    const data = await apiPost(`/projects/${state.projectId}/complete`, { version_id: versionId });
    window.location.href = `${API_HOST}${data.download_url}`;
    setStatus("当前 DOCX 已生成");
  } catch (err) {
    setStatus("生成失败");
    alert(`生成 DOCX 失败：${err.message}`);
  } finally {
    setButtonsBusy(false);
  }
}

async function runResetProject() {
  const ok = window.confirm("确定重置当前项目吗？这会清空当前项目的材料、分析结果和报告。");
  if (!ok) return;
  setButtonsBusy(true);
  setStatus("重置项目中...");
  try {
    await apiPost(`/projects/${state.projectId}/reset`, {});
    feedbackInput.value = "";
    await loadDashboard();
    setStatus("项目已重置");
  } catch (err) {
    setStatus("重置失败");
    alert(`重置失败：${err.message}`);
  } finally {
    setButtonsBusy(false);
  }
}

fileInput.addEventListener("change", async (e) => {
  await uploadSelectedFiles(Array.from(e.target.files || []));
});

if (reportDepthSelect) {
  state.reportDepth = normalizeReportDepth(reportDepthSelect.value);
  reportDepthSelect.addEventListener("change", () => {
    state.reportDepth = normalizeReportDepth(reportDepthSelect.value);
    setStatus("分析深度已切换，下一次更新判断时生效");
  });
}

startAnalyzeBtn.addEventListener("click", runAnalyze);
applyFeedbackBtn.addEventListener("click", runIterate);
exportScoreBtn.addEventListener("click", runExportScoring);
completeBtn.addEventListener("click", runCompleteAndDownload);
resetProjectBtn.addEventListener("click", runResetProject);
openApiSettingsBtn.addEventListener("click", async () => {
  openApiSettingsModal();
  apiSettingsForm.innerHTML = '<p class="placeholder">正在加载接口配置...</p>';
  try {
    await loadApiSettings();
  } catch (err) {
    apiSettingsForm.innerHTML = `<p class="placeholder">加载失败：${escapeHtml(err.message)}</p>`;
  }
});
closeApiSettingsBtn.addEventListener("click", closeApiSettingsModal);
saveApiSettingsBtn.addEventListener("click", saveApiSettings);
apiSettingsModal.addEventListener("click", (e) => {
  if (e.target?.dataset?.closeApiSettings === "true") {
    closeApiSettingsModal();
  }
});

async function bootstrap() {
  try {
    state.bootError = "";
    setStatus("初始化中...");
    await ensureProject();
    await loadDashboard();
    if (state.dashboard?.active_task?.id) {
      const activeTask = state.dashboard.active_task;
      const stageLabel = getTaskStageLabel(normalizeTaskStage(activeTask.current_stage));
      setStatus(`正在恢复任务进度：${stageLabel}`);
      await pollTaskUntilDone(state.projectId, state.dashboard.active_task.id);
    } else {
      setStatus("当前项目已加载");
    }
  } catch (err) {
    state.bootError = err.message;
    setStatus("初始化失败");
    if (heroStatusHint) {
      heroStatusHint.textContent = `初始化异常：${err.message}`;
    }
    showErrorBanner(`初始化失败：${err.message}`);
  } finally {
    setButtonsBusy(false);
  }
}

bootstrap();

window.addEventListener("resize", () => {
  scheduleDynamicPanelSync();
});
