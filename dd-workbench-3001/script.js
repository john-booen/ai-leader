const DEFAULT_API_HOST = "http://localhost:3001";
const API_HOST = window.location.protocol.startsWith("http")
  ? window.location.origin
  : DEFAULT_API_HOST;
const API_BASE = `${API_HOST}/api/v1`;
const LOCAL_PROJECT_KEY = "dd_workbench_project_id";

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

const stageCollect = document.getElementById("stageCollect");
const stageOrganize = document.getElementById("stageOrganize");
const stageScore = document.getElementById("stageScore");
const stageReport = document.getElementById("stageReport");

const state = {
  projectId: null,
  project: null,
  dashboard: null,
  reportDepth: "deep",
  busy: false
};

function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatTime(iso) {
  if (!iso) return "未记录";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "未记录";
  return d.toLocaleString();
}

function normalizeReportDepth(value) {
  const v = String(value || "").trim().toLowerCase();
  if (["standard", "deep", "ic"].includes(v)) return v;
  return "deep";
}

function setStatus(text) {
  runStatus.textContent = `状态：${text}`;
}

function setButtonsBusy(busy) {
  state.busy = !!busy;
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
    project_name: "股权投资尽调项目",
    company_name: "待识别公司"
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
  projectMeta.textContent = `项目：${project.project_name || "未命名"} | 公司：${project.company_name || "待识别公司"}`;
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
}

function renderMaterials() {
  const completeness = state.dashboard.materials?.completeness?.items || [];
  materialSummary.innerHTML = completeness.map((item) => `
    <div class="summary-card">
      <div class="summary-label">${escapeHtml(item.label)}</div>
      <div class="summary-value">${escapeHtml(item.count)} 份 | ${
        item.status === "ready" ? "已较完整" : item.status === "partial" ? "部分缺失" : "缺失"
      }</div>
    </div>
  `).join("");

  const groups = state.dashboard.materials?.groups || [];
  materialGroups.innerHTML = groups.map((group) => `
    <section class="material-card">
      <div class="group-head">
        <h4>${escapeHtml(group.label)}</h4>
        <span class="group-count">${escapeHtml(group.count)} 份</span>
      </div>
      <div class="material-file-list">
        ${
          group.files.length
            ? group.files.map((file) => `
              <div class="material-file">
                <div>
                  <div class="material-file-title">${escapeHtml(file.file_name)}</div>
                  <div class="material-file-meta">${escapeHtml(formatTime(file.uploaded_at))} | ${escapeHtml(file.ext || "")}${file.effective_date ? ` | ${escapeHtml(file.effective_date)}` : ""}</div>
                  <div class="file-chip-row">${renderMaterialFlags(file)}</div>
                  <div class="material-file-summary">${escapeHtml(file.triage_summary || "已完成材料识别。")}</div>
                </div>
                <button class="file-remove" data-file-id="${escapeHtml(file.id)}" data-file-name="${escapeHtml(file.file_name)}">删除</button>
              </div>
            `).join("")
            : '<p class="placeholder">当前分类暂无材料。</p>'
        }
      </div>
    </section>
  `).join("");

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
    scoreSummary.innerHTML = '<p class="placeholder">完成分析后，这里会显示当前总分、评级和处理建议。</p>';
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
            : '<span class="score-chip">当前未命中重大风险</span>'
        }
      </div>
      <div class="score-reassess">${
        scoring.decision === "补件复评"
          ? "当前项目建议继续补件后复评，不建议仅靠已有资料直接下结论。"
          : "当前结论基于最新资料生成，可继续推进或输出正式报告。"
      }</div>
    </div>
  `;
  scoreDetails.innerHTML = (scoring.dimensions || []).map((dim) => `
    <div class="score-card">
      <h4>${escapeHtml(dim.name)} (${escapeHtml(dim.score)} / ${escapeHtml(dim.max_score)})</h4>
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
  const queries = Array.isArray(webMeta.queries) ? webMeta.queries : [];
  const errors = Array.isArray(webMeta.errors) ? webMeta.errors : [];
  const samples = Array.isArray(webMeta.samples) ? webMeta.samples : [];
  const count = Number(webMeta.count || 0);
  if (!count && !queries.length && !errors.length) {
    webMetaBadge.textContent = "未执行检索";
    webMetaSummary.innerHTML = '<p class="placeholder">完成分析后，这里会显示联网来源、查询词和异常情况。</p>';
    webMetaSamples.innerHTML = "";
    return;
  }
  webMetaBadge.textContent = `命中 ${count}`;
  const summaryCards = [
    ["Provider", webMeta.provider || "none"],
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
}

function renderReport() {
  const snapshot = state.dashboard.current_snapshot || {};
  if (!snapshot.report_markdown) {
    previewTag.textContent = "未生成报告";
    reportPreview.innerHTML = '<p class="placeholder">当前报告会始终基于最新资料生成并覆盖展示。</p>';
    return;
  }
  previewTag.textContent = snapshot.version_no ? `当前报告 v${snapshot.version_no}` : "当前报告";
  reportPreview.textContent = snapshot.report_markdown;
}

function renderDashboard() {
  renderOverview();
  renderMaterials();
  renderUpdates();
  renderOrganizedSummary();
  renderScoring();
  renderWebMeta();
  renderReport();
  setButtonsBusy(state.busy);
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
      await apiUploadFile(state.projectId, file);
    }
    await loadDashboard();
    setStatus("材料已完成识别归档，待更新判断");
  } catch (err) {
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
    await apiPost(`/projects/${state.projectId}/analysis/start`, {
      template_version: "archive-flow",
      ruleset_version: "equity-screening-v1",
      report_depth: normalizeReportDepth(state.reportDepth)
    });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await loadDashboard();
    setStatus("当前判断已更新");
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
    await apiPost(`/projects/${state.projectId}/iterations`, {
      base_version_id: versionId,
      feedback,
      report_depth: normalizeReportDepth(state.reportDepth)
    });
    feedbackInput.value = "";
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await loadDashboard();
    setStatus("当前判断已按意见更新");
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

async function bootstrap() {
  try {
    setStatus("初始化中...");
    await ensureProject();
    await loadDashboard();
    setStatus("当前项目已加载");
  } catch (err) {
    setStatus("初始化失败");
    alert(`初始化失败：${err.message}\n请先启动后端服务。`);
  } finally {
    setButtonsBusy(false);
  }
}

bootstrap();
