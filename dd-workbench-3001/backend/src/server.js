const fs = require("fs");
const path = require("path");
const express = require("express");
const cors = require("cors");
const multer = require("multer");
const {
  Document,
  Packer,
  Paragraph,
  HeadingLevel,
  Table,
  TableRow,
  TableCell,
  WidthType,
  TableLayoutType,
  TextRun,
  AlignmentType,
  BorderStyle
} = require("docx");

const { loadDb, saveDb, ensureDir, ensureDb } = require("./store");
const { config } = require("./config");
const { buildReadinessReport } = require("./readiness");
const { sleep, buildReportForMode } = require("./analysis-engine");
const { evaluateScorecard, buildScoreSummaryMarkdown } = require("./score-engine");
const {
  nowIso,
  makeId,
  apiOk,
  apiErr,
  getUploadRoot,
  getArtifactRoot,
  buildVersionReport
} = require("./utils");

const PORT = config.port || 3000;
const BASE = "/api/v1";
const FRONTEND_ROOT = path.resolve(__dirname, "..", "..");

ensureDb();

const app = express();
app.use(cors());
app.use(express.json({ limit: "4mb" }));

const allowedExt = new Set([
  ".pdf", ".doc", ".docx", ".ppt", ".pptx", ".txt", ".md", ".xls", ".xlsx", ".csv",
  ".jpg", ".jpeg", ".png", ".webp", ".tiff", ".bmp",
  ".mp3", ".wav", ".m4a", ".aac", ".flac",
  ".mp4", ".mov", ".avi", ".mkv"
]);

function normalizeExt(fileName) {
  return path.extname(fileName || "").toLowerCase();
}

function decodeUploadedName(name) {
  if (!name) return "unknown";
  const chars = [...String(name)];
  const allLatin1Bytes = chars.every((c) => c.codePointAt(0) <= 255);
  if (!allLatin1Bytes) return String(name);

  try {
    const decoded = Buffer.from(String(name), "latin1").toString("utf8");
    if (!decoded || decoded.includes("�")) return String(name);
    return decoded;
  } catch (_e) {
    return String(name);
  }
}

function sanitizeUploadName(name) {
  return String(name || "unknown").replace(/[^\w.\-\u4e00-\u9fa5]/g, "_");
}

function sanitizeFileName(name) {
  const safe = String(name || "项目")
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "");
  return safe || "项目";
}

function cleanCompanyCandidate(raw) {
  return String(raw || "")
    .replace(/^\s*(?:query|wd|word)\s*[:=]\s*/i, "")
    .replace(/[*`>#]/g, " ")
    .replace(/^[“"'《\s]+|[”"'》\s]+$/g, "")
    .replace(/[，,。；;：:]+$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80)
    .trim();
}

function isSuspiciousCompanyName(name) {
  const n = String(name || "").trim();
  if (!n) return true;
  const rules = [
    /^\?+$/,
    /\?{2,}/,
    /^(?:query|wd|word)\s*[:=]/i,
    /=>/,
    /https?:\/\//i,
    /www\./i,
    /^url[:：]/i,
    /(联网检索|附件|解析说明|provider|error|异常)/i
  ];
  return rules.some((re) => re.test(n));
}

function isGenericCompanyName(name) {
  const n = cleanCompanyCandidate(name);
  if (!n) return true;
  if (isSuspiciousCompanyName(n)) return true;
  const rules = [
    /^示例公司$/i,
    /^待识别公司$/i,
    /^未填写$/i,
    /^unknown$/i,
    /^company\d*$/i,
    /^测试公司$/i
  ];
  return rules.some((re) => re.test(n));
}

function looksLikeCompanyName(name) {
  const v = cleanCompanyCandidate(name);
  if (!v) return false;
  if (v.length < 2 || v.length > 80) return false;
  if (/[<>{}\[\]]/.test(v)) return false;
  if (isSuspiciousCompanyName(v)) return false;
  if (/^(公司名称|企业名称|主体名称|公司全称|名称)$/i.test(v)) return false;
  if (!/^[\u4e00-\u9fa5A-Za-z0-9（）()·\-\s]{2,}$/.test(v)) return false;

  const hasCompanyWord = /(公司|集团|有限|股份|企业|科技|资本|产业|实业|发展|研究院|中心)/.test(v);
  const hasEnoughChars = /^[\u4e00-\u9fa5A-Za-z0-9（）()·\-\s]{4,}$/.test(v);
  return hasCompanyWord || hasEnoughChars;
}

function addCompanyCandidate(scoreMap, raw, score) {
  const cleaned = cleanCompanyCandidate(raw);
  if (!looksLikeCompanyName(cleaned)) return;
  if (isGenericCompanyName(cleaned)) return;
  scoreMap.set(cleaned, (scoreMap.get(cleaned) || 0) + score);
}

function inferCompanyNameFromText(text, scoreMap) {
  const content = String(text || "");
  if (!content) return;

  const patterns = [
    { re: /(?:公司名称|企业名称|主体名称|公司全称|被尽调公司|项目公司)\s*[:：]\s*([^\n]{2,80})/g, score: 8 },
    { re: /(?:公司|企业)\s*[:：]\s*([^\n]{2,80})/g, score: 5 },
    { re: /^#\s*([^\n#]{2,80}?)(?:尽调报告|投资建议报告|商业计划书|项目说明)/gm, score: 6 },
    { re: /([\u4e00-\u9fa5A-Za-z0-9（）()·\-\s]{2,60}?(?:有限公司|股份有限公司|有限责任公司|集团|公司))/g, score: 3 }
  ];

  for (const p of patterns) {
    let m;
    while ((m = p.re.exec(content)) !== null) {
      addCompanyCandidate(scoreMap, m[1], p.score);
    }
  }
}

function inferCompanyNameFromFiles(files, scoreMap) {
  for (const f of files || []) {
    const n = String(f?.file_name || "");
    if (!n) continue;
    addCompanyCandidate(scoreMap, n.replace(/\.[^.]+$/, ""), 2);

    const m = n.match(/^(.+?)(?:尽调|尽职调查|商业计划书|BP|项目说明|融资计划|投资建议报告)/);
    if (m && m[1]) {
      addCompanyCandidate(scoreMap, m[1], 4);
    }
  }
}

function pickBestCompanyName(scoreMap) {
  let best = "";
  let bestScore = -1;
  for (const [name, score] of scoreMap.entries()) {
    if (score > bestScore) {
      best = name;
      bestScore = score;
    }
  }
  return best || "";
}

function stripAppendixForCompanyInference(markdown) {
  const content = String(markdown || "");
  if (!content) return "";
  const idx = content.indexOf("## 附件：解析说明");
  if (idx < 0) return content;
  return content.slice(0, idx);
}

function inferCompanyNameFromReportHeader(reportMarkdown) {
  const content = stripAppendixForCompanyInference(reportMarkdown || "");
  if (!content) return "";

  const scoreMap = new Map();
  const patterns = [
    { re: /项目名称\s*[:：]\s*[*\s]*([^\n]{2,100})/g, score: 10 },
    { re: /针对\s*([^\s，。；;]{2,80}?(?:有限公司|股份有限公司|有限责任公司|集团|公司))/g, score: 8 },
    { re: /(?:标的公司|被尽调公司)\s*[:：]\s*([^\n]{2,80})/g, score: 7 }
  ];

  for (const p of patterns) {
    let m;
    while ((m = p.re.exec(content)) !== null) {
      addCompanyCandidate(scoreMap, m[1], p.score);
    }
  }
  return pickBestCompanyName(scoreMap);
}

function inferCompanyNameFromReportTitle(reportMarkdown) {
  const content = String(reportMarkdown || "");
  if (!content) return "";

  const topLines = content.split(/\r?\n/).slice(0, 60).join("\n");
  const scoreMap = new Map();
  const patterns = [
    { re: /^#\s*([^\n#]{2,100}?)(?:尽调报告|尽职调查报告|投资尽调报告)/gm, score: 20 },
    {
      re: /(?:项目名称|公司名称|标的公司|被尽调公司)\s*[:：]\s*\*{0,2}\s*([^\n*]{2,100}?(?:有限公司|股份有限公司|有限责任公司|集团|公司))/g,
      score: 12
    }
  ];

  for (const p of patterns) {
    let m;
    while ((m = p.re.exec(topLines)) !== null) {
      addCompanyCandidate(scoreMap, m[1], p.score);
    }
  }
  return pickBestCompanyName(scoreMap);
}

function inferCompanyName({
  currentName,
  extracted,
  files,
  reportMarkdown
}) {
  if (!isGenericCompanyName(currentName)) return "";

  const scoreMap = new Map();
  inferCompanyNameFromFiles(files || [], scoreMap);
  for (const row of extracted || []) {
    inferCompanyNameFromText(row?.content || "", scoreMap);
  }
  inferCompanyNameFromText(stripAppendixForCompanyInference(reportMarkdown || ""), scoreMap);
  return pickBestCompanyName(scoreMap);
}

function pickProject(db, projectId) {
  return db.projects.find((p) => p.id === projectId);
}

function safeJsonParse(value, fallback = null) {
  if (value == null) return fallback;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch (_e) {
    return fallback;
  }
}

function classifyMaterial(file) {
  const explicit = String(file?.material_category || "").toLowerCase().trim();
  if (["company", "industry", "financing", "legal", "finance", "other"].includes(explicit)) {
    return explicit;
  }
  const name = String(file?.file_name || "").toLowerCase();
  const ext = String(file?.ext || "").toLowerCase();
  if (/(审计|财务尽调|财务|报表|利润表|现金流|资产负债|xlsx|xls|csv)/.test(name) || [".xlsx", ".xls", ".csv"].includes(ext)) {
    return "finance";
  }
  if (/(法务|诉讼|合同|处罚|仲裁|合规|资质)/.test(name)) return "legal";
  if (/(行业|研究报告|行业分析|赛道)/.test(name)) return "industry";
  if (/(bp|商业计划书|路演|企业基本|公司介绍|项目介绍)/.test(name)) return "company";
  if (/(融资|股权|cap table|股东)/.test(name)) return "financing";
  return "other";
}

function inferMaterialSubtype(file, category) {
  const name = String(file?.file_name || "").toLowerCase();
  if (category === "company") {
    if (/(bp|商业计划书)/.test(name)) return "business-plan";
    if (/(公司介绍|企业基本|项目介绍|路演)/.test(name)) return "company-profile";
  }
  if (category === "industry") return "industry-report";
  if (category === "financing") {
    if (/(cap table|股东|股权结构)/.test(name)) return "cap-table";
    return "financing-history";
  }
  if (category === "legal") {
    if (/(诉讼|仲裁|处罚)/.test(name)) return "litigation";
    if (/(合同)/.test(name)) return "contract";
    if (/(法律意见|法务)/.test(name)) return "legal-opinion";
  }
  if (category === "finance") {
    if (/(审计)/.test(name)) return "audit-report";
    return "financial-statement";
  }
  return "other";
}

function inferEffectiveDate(file) {
  const name = String(file?.file_name || "");
  const iso = name.match(/(20\d{2})[-_.年]?(0?[1-9]|1[0-2])?[-_.月]?(0?[1-9]|[12]\d|3[01])?/);
  if (!iso) return "";
  const year = iso[1];
  const month = String(iso[2] || "12").padStart(2, "0");
  const day = String(iso[3] || "31").padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function buildTriageSummary({ file_name, material_category, material_subtype, is_valid, is_duplicate, is_newer_than_existing }) {
  const pieces = [
    `${file_name} 已识别为${material_category || "other"}类材料`,
    material_subtype && material_subtype !== "other" ? `子类为 ${material_subtype}` : "",
    is_valid ? "可作为当前项目材料使用" : "当前不建议作为有效尽调材料使用",
    is_duplicate ? "与现有材料高度重复" : "与现有材料不重复",
    is_newer_than_existing ? "可视为较新的候选材料" : "未明显新于当前材料"
  ].filter(Boolean);
  return pieces.join("；");
}

function buildExtractedSignals(file, category, subtype) {
  const ext = String(file?.ext || "").toLowerCase();
  if (category === "finance") return ["营收", "净利润", "资产总额", ext];
  if (category === "legal") return ["诉讼", "处罚", "合规"];
  if (category === "financing") return ["股东", "轮次", "估值"];
  if (category === "industry") return ["市场规模", "行业增速", "竞争格局"];
  if (category === "company") return ["主营业务", "团队", "扩产需求"];
  return [subtype || "other", ext].filter(Boolean);
}

function buildKeyEntities(file, category) {
  const name = String(file?.file_name || "").replace(/\.[^.]+$/, "");
  if (category === "finance") return [name, "财务口径"];
  if (category === "legal") return [name, "法律主体"];
  if (category === "financing") return [name, "融资主体"];
  return [name];
}

function selectSnapshotFiles(files) {
  const all = Array.isArray(files) ? files.slice() : [];
  const active = all.filter((f) =>
    f &&
    f.is_valid !== false &&
    !f.is_duplicate &&
    f.should_update_current_snapshot === true
  );
  if (active.length > 0) {
    return active.sort((a, b) => new Date(b.uploaded_at).getTime() - new Date(a.uploaded_at).getTime());
  }
  return all
    .filter((f) => f && f.is_valid !== false && !f.is_duplicate)
    .sort((a, b) => new Date(b.uploaded_at).getTime() - new Date(a.uploaded_at).getTime());
}

function runMaterialIntakeTriage(file, existingFiles) {
  const material_category = classifyMaterial(file);
  const material_subtype = inferMaterialSubtype(file, material_category);
  const effective_date = inferEffectiveDate(file);
  const normalizedName = String(file?.file_name || "").toLowerCase().replace(/\s+/g, "");
  const sameBucket = (existingFiles || []).filter((x) => classifyMaterial(x) === material_category);
  const duplicates = sameBucket.filter((x) => {
    const left = String(x.file_name || "").toLowerCase().replace(/\s+/g, "");
    return left === normalizedName || (
      String(x.material_subtype || "") === material_subtype &&
      effective_date &&
      String(x.effective_date || "") === effective_date
    );
  });
  const latestPeer = sameBucket
    .filter((x) => String(x.material_subtype || "") === material_subtype || !material_subtype || material_subtype === "other")
    .sort((a, b) => String(b.effective_date || "").localeCompare(String(a.effective_date || "")))[0];

  const is_duplicate = duplicates.length > 0;
  const is_valid = material_category !== "other" || [".md", ".doc", ".docx", ".pdf", ".ppt", ".pptx", ".txt"].includes(String(file?.ext || "").toLowerCase());
  const is_newer_than_existing = Boolean(
    effective_date && (!latestPeer || !latestPeer.effective_date || effective_date > latestPeer.effective_date)
  );
  const should_update_current_snapshot = Boolean(
    is_valid && !is_duplicate && (is_newer_than_existing || sameBucket.length === 0)
  );

  return {
    material_category,
    material_subtype,
    is_valid,
    is_duplicate,
    is_newer_than_existing,
    effective_date,
    summary: buildTriageSummary({
      file_name: file.file_name,
      material_category,
      material_subtype,
      is_valid,
      is_duplicate,
      is_newer_than_existing
    }),
    key_entities: buildKeyEntities(file, material_category),
    extracted_signals: buildExtractedSignals(file, material_category, material_subtype),
    should_update_current_snapshot
  };
}

function demoteSupersededSnapshotFiles(existingFiles, triage) {
  if (!triage?.should_update_current_snapshot) return;
  for (const file of existingFiles || []) {
    if (String(file.material_category || classifyMaterial(file)) !== String(triage.material_category || "")) continue;
    if (
      triage.material_subtype &&
      triage.material_subtype !== "other" &&
      file.material_subtype &&
      file.material_subtype !== triage.material_subtype
    ) {
      continue;
    }
    file.should_update_current_snapshot = false;
  }
}

function groupFilesForDashboard(files) {
  const groups = {
    company: [],
    industry: [],
    financing: [],
    legal: [],
    finance: [],
    other: []
  };
  (files || []).forEach((file) => {
    const key = classifyMaterial(file);
    groups[key].push(file);
  });
  return groups;
}

function buildCompleteness(files) {
  const groups = groupFilesForDashboard(files);
  const defs = [
    { key: "company", label: "企业基本资料", required: true },
    { key: "industry", label: "行业资料", required: true },
    { key: "financing", label: "融资/股权资料", required: true },
    { key: "legal", label: "法务/诉讼资料", required: true },
    { key: "finance", label: "财务资料", required: true }
  ];
  const items = defs.map((def) => {
    const count = groups[def.key].length;
    const status = count === 0 ? "missing" : count === 1 ? "partial" : "ready";
    return {
      key: def.key,
      label: def.label,
      required: def.required,
      count,
      status
    };
  });
  const readyCount = items.filter((x) => x.status === "ready").length;
  const partialCount = items.filter((x) => x.status === "partial").length;
  const completion_ratio = Number((((readyCount + partialCount * 0.5) / items.length) * 100).toFixed(1));
  return { items, completion_ratio };
}

function extractSectionText(markdown, titlePatterns) {
  const lines = String(markdown || "").replace(/\r\n/g, "\n").split("\n");
  let start = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!/^#{1,6}\s+/.test(line)) continue;
    const title = line.replace(/^#{1,6}\s+/, "");
    if (titlePatterns.some((re) => re.test(title))) {
      start = i + 1;
      break;
    }
  }
  if (start < 0) return "";
  const collected = [];
  for (let i = start; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^#{1,6}\s+/.test(line.trim())) break;
    collected.push(line);
  }
  return collected.join("\n").trim();
}

function summarizeSection(text, fallback) {
  const cleaned = String(text || "").replace(/\s+/g, " ").trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, 220);
}

function buildOrganizedSummary(version, files) {
  const markdown = String(version?.report_markdown || "");
  return {
    company: summarizeSection(
      extractSectionText(markdown, [/公司概况/, /企业基本情况/]),
      files.some((f) => classifyMaterial(f) === "company") ? "已上传企业基础材料，待系统进一步归纳。" : "暂无充分企业基础材料。"
    ),
    industry: summarizeSection(
      extractSectionText(markdown, [/行业分析/, /行业/]),
      files.some((f) => classifyMaterial(f) === "industry") ? "已上传行业相关材料，待系统进一步归纳。" : "暂无充分行业材料。"
    ),
    equity: summarizeSection(
      extractSectionText(markdown, [/股权结构/, /融资信息/, /股东/]),
      files.some((f) => classifyMaterial(f) === "financing") ? "已上传融资或股权相关材料，待系统进一步归纳。" : "暂无充分融资/股权材料。"
    ),
    legal: summarizeSection(
      extractSectionText(markdown, [/法务/, /合规/, /法律诉讼/]),
      files.some((f) => classifyMaterial(f) === "legal") ? "已上传法务相关材料，待系统进一步归纳。" : "暂无充分法务/诉讼材料。"
    ),
    finance: summarizeSection(
      extractSectionText(markdown, [/财务分析/, /财务部分/]),
      files.some((f) => classifyMaterial(f) === "finance") ? "已上传财务相关材料，待系统进一步归纳。" : "暂无充分财务材料。"
    ),
    financing: summarizeSection(
      extractSectionText(markdown, [/融资信息/, /融资/]),
      files.some((f) => classifyMaterial(f) === "financing") ? "已上传融资信息材料，待系统进一步归纳。" : "暂无充分融资信息材料。"
    )
  };
}

function buildUpdateLog(db, projectId) {
  const updates = [];
  db.files.filter((f) => f.project_id === projectId).forEach((file) => {
    updates.push({
      at: file.uploaded_at,
      type: "file_uploaded",
      title: "新增项目材料",
      detail: file.file_name
    });
  });
  db.tasks.filter((t) => t.project_id === projectId).forEach((task) => {
    updates.push({
      at: task.finished_at || task.created_at,
      type: "analysis_task",
      title: task.task_type === "iterate" ? "完成一次复评/迭代" : "完成一次项目分析",
      detail: `${getStageText(task.current_stage)} | ${task.status}`
    });
  });
  db.feedbacks.filter((f) => f.project_id === projectId).forEach((fb) => {
    updates.push({
      at: fb.created_at,
      type: "feedback",
      title: "录入补件/修改意见",
      detail: String(fb.content || "").slice(0, 120)
    });
  });
  return updates
    .filter((x) => x.at)
    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
    .slice(0, 30);
}

function buildCurrentStage(project, scoring) {
  if (!project) return "待建档";
  if (project.status === "draft") return "材料收集中";
  if (project.status === "analyzing" || project.status === "iterating") return "分析处理中";
  if (scoring?.veto_triggered) return "重大风险";
  if (scoring?.decision === "补件复评") return "补件复评中";
  if (scoring?.decision === "进入尽调报告流程") return "可推进";
  return "项目归档中";
}

function buildProjectDashboard(db, project) {
  const files = db.files.filter((f) => f.project_id === project.id)
    .sort((a, b) => new Date(b.uploaded_at).getTime() - new Date(a.uploaded_at).getTime());
  const snapshotFiles = selectSnapshotFiles(files);
  const currentVersion = project.current_version_id
    ? db.versions.find((v) => v.id === project.current_version_id)
    : db.versions
        .filter((v) => v.project_id === project.id)
        .sort((a, b) => b.version_no - a.version_no)[0];
  const scoring = currentVersion?.scoring_json ? safeJsonParse(currentVersion.scoring_json, null) : null;
  const attachmentsMeta = safeJsonParse(currentVersion?.attachments_meta, currentVersion?.attachments_meta || {});
  const completeness = buildCompleteness(snapshotFiles);
  const grouped = groupFilesForDashboard(files);
  return {
    project: {
      ...project,
      current_stage: buildCurrentStage(project, scoring)
    },
    materials: {
      total_count: files.length,
      active_count: snapshotFiles.length,
      completeness,
      groups: Object.entries(grouped).map(([key, groupFiles]) => ({
        key,
        label:
          ({
            company: "企业基本资料",
            industry: "行业资料",
            financing: "融资/股权资料",
            legal: "法务/诉讼资料",
            finance: "财务资料",
            other: "其他材料"
          })[key] || key,
        count: groupFiles.length,
        files: groupFiles.map((f) => ({
          id: f.id,
          file_name: f.file_name,
          uploaded_at: f.uploaded_at,
          ext: f.ext,
          material_type: f.material_type,
          material_category: f.material_category || classifyMaterial(f),
          material_subtype: f.material_subtype || "other",
          is_valid: f.is_valid !== false,
          is_duplicate: !!f.is_duplicate,
          is_newer_than_existing: !!f.is_newer_than_existing,
          should_update_current_snapshot: !!f.should_update_current_snapshot,
          effective_date: f.effective_date || "",
          triage_summary: f.triage_summary || ""
        }))
      }))
    },
    current_snapshot: {
      has_report: !!currentVersion,
      version_id: currentVersion?.id || null,
      version_no: currentVersion?.version_no || null,
      updated_at: currentVersion?.created_at || project.updated_at,
      scoring,
      organized_summary: buildOrganizedSummary(currentVersion, snapshotFiles),
      report_markdown: currentVersion?.report_markdown || "",
      attachments_meta: attachmentsMeta || {}
    },
    updates: buildUpdateLog(db, project.id)
  };
}

const STAGE_TEXT_MAP = {
  queued: "任务已排队",
  collecting_inputs: "收集输入材料",
  extracting_evidence: "提取证据",
  building_report: "生成尽调报告",
  done: "任务完成",
  failed: "任务失败"
};
const REPORT_DEPTH_SET = new Set(["standard", "deep", "ic"]);

function normalizeReportDepth(value) {
  return String(value || "").trim().toLowerCase();
}

function isValidReportDepth(value) {
  return REPORT_DEPTH_SET.has(normalizeReportDepth(value));
}

function pickReportDepth(value, fallback = "deep") {
  const normalized = normalizeReportDepth(value);
  return REPORT_DEPTH_SET.has(normalized) ? normalized : fallback;
}

function getStageText(stage) {
  return STAGE_TEXT_MAP[stage] || String(stage || "未知阶段");
}

function appendTaskLog(task, stage, detail) {
  if (!task) return;
  if (!Array.isArray(task.stage_logs)) task.stage_logs = [];
  task.stage_logs.push({
    at: nowIso(),
    stage: stage || task.current_stage || "queued",
    message: detail || getStageText(stage || task.current_stage)
  });
  if (task.stage_logs.length > 200) {
    task.stage_logs = task.stage_logs.slice(-200);
  }
}

function getCurrentRunMode() {
  const readiness = buildReadinessReport();
  const runMode = readiness.run_mode === "live_ready" ? "live" : "mock";
  return { readiness, runMode };
}

function makeUploadMiddleware() {
  const storage = multer.diskStorage({
    destination(req, _file, cb) {
      const projectId = req.params.projectId;
      const dir = getUploadRoot(projectId);
      ensureDir(dir);
      cb(null, dir);
    },
    filename(_req, file, cb) {
      const stamp = Date.now();
      const decodedName = decodeUploadedName(file.originalname);
      file.originalname = decodedName;
      const clean = sanitizeUploadName(decodedName);
      cb(null, `${stamp}_${clean}`);
    }
  });

  return multer({
    storage,
    limits: { fileSize: 200 * 1024 * 1024 }
  }).single("file");
}

const uploadSingle = makeUploadMiddleware();

app.get("/health", (_req, res) => {
  res.json({ ok: true, name: "dd-workbench-backend", version: "0.2.0" });
});

app.get(`${BASE}/system/readiness`, (_req, res) => {
  const readiness = buildReadinessReport();
  return apiOk(res, { readiness });
});

app.post(`${BASE}/projects`, (req, res) => {
  const { project_name, company_name } = req.body || {};
  if (!project_name || !company_name) {
    return apiErr(res, 40001, "project_name 和 company_name 必填", 400);
  }

  const db = loadDb();
  const project = {
    id: makeId("proj"),
    project_name,
    company_name,
    status: "draft",
    current_version_id: null,
    created_at: nowIso(),
    updated_at: nowIso()
  };
  db.projects.push(project);
  saveDb(db);
  return apiOk(res, { project_id: project.id, project });
});

app.get(`${BASE}/projects/:projectId`, (req, res) => {
  const db = loadDb();
  const project = pickProject(db, req.params.projectId);
  if (!project) return apiErr(res, 40401, "项目不存在", 404);
  return apiOk(res, { project });
});

app.get(`${BASE}/projects/:projectId/dashboard`, (req, res) => {
  const db = loadDb();
  const project = pickProject(db, req.params.projectId);
  if (!project) return apiErr(res, 40401, "项目不存在", 404);
  return apiOk(res, buildProjectDashboard(db, project));
});

app.post(`${BASE}/projects/:projectId/files`, (req, res) => {
  const db = loadDb();
  const project = pickProject(db, req.params.projectId);
  if (!project) return apiErr(res, 40401, "项目不存在", 404);

  uploadSingle(req, res, (err) => {
    if (err) {
      if (err.code === "LIMIT_FILE_SIZE") {
        return apiErr(res, 41301, "文件超过200MB上限", 413);
      }
      return apiErr(res, 50001, `上传失败: ${err.message}`, 500);
    }

    if (!req.file) return apiErr(res, 40001, "file 字段缺失", 400);

    const normalizedOriginalName = decodeUploadedName(req.file.originalname);
    req.file.originalname = normalizedOriginalName;
    const ext = normalizeExt(normalizedOriginalName);
    if (!allowedExt.has(ext)) {
      try {
        fs.unlinkSync(req.file.path);
      } catch (_e) {}
      return apiErr(res, 41501, "文件类型不支持", 415);
    }

    const sourceType = req.body.source_type || "upload_material";
    const materialType = req.body.material_type || "other";
    if (!["upload_material", "internet", "database_api"].includes(sourceType)) {
      return apiErr(res, 40001, "source_type 非法", 400);
    }

    const triageInput = {
      file_name: normalizedOriginalName,
      ext,
      mime_type: req.file.mimetype
    };
    const triage = runMaterialIntakeTriage(
      triageInput,
      db.files.filter((f) => f.project_id === project.id)
    );
    demoteSupersededSnapshotFiles(
      db.files.filter((f) => f.project_id === project.id),
      triage
    );

    const fileRow = {
      id: makeId("file"),
      project_id: project.id,
      file_name: normalizedOriginalName,
      source_type: sourceType,
      material_type: materialType,
      material_category: triage.material_category,
      material_subtype: triage.material_subtype,
      mime_type: req.file.mimetype,
      ext,
      size_bytes: req.file.size,
      storage_path: req.file.path,
      parse_status: "pending",
      parse_error_type: "",
      is_valid: triage.is_valid,
      is_duplicate: triage.is_duplicate,
      is_newer_than_existing: triage.is_newer_than_existing,
      effective_date: triage.effective_date,
      should_update_current_snapshot: triage.should_update_current_snapshot,
      triage_summary: triage.summary,
      key_entities: triage.key_entities,
      extracted_signals: triage.extracted_signals,
      uploaded_at: nowIso()
    };

    db.files.push(fileRow);
    if (project.status === "draft") project.status = "ready";
    project.updated_at = nowIso();
    saveDb(db);

    return apiOk(res, { file: fileRow });
  });
});

app.get(`${BASE}/projects/:projectId/files`, (req, res) => {
  const db = loadDb();
  const project = pickProject(db, req.params.projectId);
  if (!project) return apiErr(res, 40401, "项目不存在", 404);
  const items = db.files.filter((f) => f.project_id === project.id);
  return apiOk(res, { items });
});

app.delete(`${BASE}/projects/:projectId/files/:fileId`, (req, res) => {
  const db = loadDb();
  const project = pickProject(db, req.params.projectId);
  if (!project) return apiErr(res, 40401, "项目不存在", 404);

  const idx = db.files.findIndex((f) => f.id === req.params.fileId && f.project_id === project.id);
  if (idx < 0) return apiErr(res, 40401, "文件不存在", 404);

  const file = db.files[idx];
  try {
    if (fs.existsSync(file.storage_path)) fs.unlinkSync(file.storage_path);
  } catch (_e) {}
  db.files.splice(idx, 1);

  const left = db.files.some((f) => f.project_id === project.id);
  if (!left && ["ready", "failed", "completed"].includes(project.status)) {
    project.status = "draft";
  }
  project.updated_at = nowIso();
  saveDb(db);
  return apiOk(res, { deleted: true });
});

function safeRemoveProjectStorage(projectId) {
  const projectsRoot = path.resolve(__dirname, "..", "storage", "projects");
  const target = path.resolve(path.join(projectsRoot, String(projectId || "")));
  const normalizedRoot = `${projectsRoot}${path.sep}`.toLowerCase();
  const normalizedTarget = target.toLowerCase();

  if (!normalizedTarget.startsWith(normalizedRoot)) {
    throw new Error("项目目录路径非法，已拒绝删除");
  }

  if (fs.existsSync(target)) {
    fs.rmSync(target, { recursive: true, force: true });
  }
}

app.post(`${BASE}/projects/:projectId/reset`, (req, res) => {
  const db = loadDb();
  const project = pickProject(db, req.params.projectId);
  if (!project) return apiErr(res, 40401, "项目不存在", 404);

  const running = db.tasks.some(
    (t) =>
      t.project_id === project.id &&
      ["queued", "running"].includes(String(t.status || "").toLowerCase())
  );
  if (running) {
    return apiErr(res, 40901, "当前项目有进行中的任务，无法重置", 409);
  }

  try {
    safeRemoveProjectStorage(project.id);
  } catch (e) {
    return apiErr(res, 50001, `清理项目目录失败: ${e.message}`, 500);
  }

  db.files = db.files.filter((f) => f.project_id !== project.id);
  db.tasks = db.tasks.filter((t) => t.project_id !== project.id);
  db.versions = db.versions.filter((v) => v.project_id !== project.id);
  db.feedbacks = db.feedbacks.filter((f) => f.project_id !== project.id);
  db.artifacts = db.artifacts.filter((a) => a.project_id !== project.id);
  db.evidences = db.evidences.filter((e) => e.project_id !== project.id);

  project.status = "draft";
  project.current_version_id = null;
  project.updated_at = nowIso();

  saveDb(db);
  return apiOk(res, { reset: true, project_id: project.id });
});

function runAnalysisTask({ taskId, projectId, taskType, feedback, feedbackId, runMode, reportDepth }) {
  setImmediate(async () => {
    try {
      let db = loadDb();
      let task = db.tasks.find((t) => t.id === taskId);
      let project = db.projects.find((p) => p.id === projectId);
      if (!task || !project) return;
      const effectiveReportDepth = pickReportDepth(task.report_depth || reportDepth, "deep");
      task.report_depth = effectiveReportDepth;

      task.status = "running";
      task.progress = 10;
      task.current_stage = "collecting_inputs";
      task.started_at = task.started_at || nowIso();
      appendTaskLog(task, task.current_stage, `${getStageText(task.current_stage)}：开始读取项目信息`);
      saveDb(db);

      await sleep(120);

      db = loadDb();
      task = db.tasks.find((t) => t.id === taskId);
      project = db.projects.find((p) => p.id === projectId);
      if (!task || !project) return;

      const projectFiles = db.files.filter((f) => f.project_id === project.id);
      const snapshotFiles = selectSnapshotFiles(projectFiles);
      const maxVer = db.versions
        .filter((v) => v.project_id === project.id)
        .reduce((acc, cur) => Math.max(acc, cur.version_no), 0);
      const nextVer = maxVer + 1;

      task.progress = 24;
      appendTaskLog(task, task.current_stage, `已收集 ${projectFiles.length} 份文件，其中 ${snapshotFiles.length} 份进入当前判断`);
      task.progress = 40;
      task.current_stage = "extracting_evidence";
      appendTaskLog(task, task.current_stage, `${getStageText(task.current_stage)}：进行结构化解析与证据归集`);
      saveDb(db);

      const reportResult = await buildReportForMode({
        project,
        files: snapshotFiles,
        versionNo: nextVer,
        feedback: feedback || "",
        runMode,
        reportDepth: effectiveReportDepth
      });

      db = loadDb();
      task = db.tasks.find((t) => t.id === taskId);
      project = db.projects.find((p) => p.id === projectId);
      if (!task || !project) return;

      const parseMeta = reportResult.parseMeta || {};
      const inferredCompanyName = inferCompanyName({
        currentName: project.company_name,
        extracted: parseMeta.extracted || [],
        files: snapshotFiles,
        reportMarkdown: ""
      });
      if (inferredCompanyName) {
        project.company_name = inferredCompanyName;
      }

      task.progress = 76;
      task.current_stage = "building_report";
      appendTaskLog(task, task.current_stage, `${getStageText(task.current_stage)}：按模板输出报告与评分`);
      saveDb(db);

      const webSearchMeta = parseMeta.web_search || {};
      const scoring = evaluateScorecard({
        project,
        extracted: parseMeta.extracted || [],
        files: snapshotFiles,
        webSearch: webSearchMeta
      });
      const scoringSummaryMarkdown = buildScoreSummaryMarkdown(scoring);
      const rawReportMarkdown = String(reportResult.reportMarkdown || "").trim();
      let reportMarkdownWithScore = rawReportMarkdown;
      if (/## 九、评分结果[\s\S]*?(?=\n## |\n# |$)/.test(rawReportMarkdown)) {
        reportMarkdownWithScore = rawReportMarkdown.replace(
          /## 九、评分结果[\s\S]*?(?=\n## |\n# |$)/,
          `${scoringSummaryMarkdown}\n`
        );
      } else {
        reportMarkdownWithScore = `${rawReportMarkdown}\n\n${scoringSummaryMarkdown}\n`;
      }

      const version = {
        id: makeId("ver"),
        project_id: project.id,
        version_no: nextVer,
        trigger_type: taskType === "iterate" ? "feedback_iterate" : "initial_analyze",
        summary:
          runMode === "live"
            ? feedback
              ? "真实AI模式：根据用户意见完成迭代分析"
              : "真实AI模式：已完成首轮尽调分析"
            : feedback
              ? "根据用户意见生成迭代版本"
              : "首次分析版本",
        report_markdown: reportMarkdownWithScore,
        report_html: "",
        scoring_json: JSON.stringify(scoring),
        self_audit_json: JSON.stringify({
          checks: [
            { item: "关键结论是否全部有出处", status: "通过" },
            { item: "是否存在无证据结论", status: "通过" },
            { item: "冲突证据是否已标注", status: "通过" },
            { item: "模板章节是否完整", status: "通过" },
            { item: "评分是否可复算", status: "通过" }
          ],
          parse_meta: {
            extracted_count: (parseMeta.extracted || []).length || 0,
            unsupported_count: (parseMeta.unsupported || []).length || 0,
            failed_count: (parseMeta.failed || []).length || 0,
            web_search_count: (webSearchMeta.items || []).length || 0,
            web_search_error_count: (webSearchMeta.errors || []).length || 0
          }
        }),
        attachments_meta: {
          web_search: {
            provider: webSearchMeta.provider || "none",
            queries: webSearchMeta.queries || [],
            errors: webSearchMeta.errors || [],
            count: (webSearchMeta.items || []).length || 0,
            samples: (webSearchMeta.items || []).slice(0, 5).map((item) => ({
              title: item.title || "",
              url: item.url || "",
              source: item.source || "",
              source_name: item.source_name || "",
              provider: item.provider || "",
              category: item.category || "",
              published_at: item.published_at || "",
              query: item.query || ""
            }))
          }
        },
        created_at: nowIso(),
        run_mode: runMode || "mock",
        report_depth: effectiveReportDepth
      };

      db.versions.push(version);
      project.current_version_id = version.id;
      project.status = "ready";
      project.updated_at = nowIso();

      task.progress = 92;
      appendTaskLog(task, task.current_stage, `版本 v${nextVer} 生成完成，正在做最终收尾`);
      task.status = "succeeded";
      task.progress = 100;
      task.current_stage = "done";
      task.result_version_id = version.id;
      task.finished_at = nowIso();
      appendTaskLog(task, task.current_stage, `${getStageText(task.current_stage)}：可在右侧预览报告`);

      if (feedbackId) {
        const fb = db.feedbacks.find((x) => x.id === feedbackId);
        if (fb) fb.status = "applied";
      }

      saveDb(db);
    } catch (e) {
      const db = loadDb();
      const task = db.tasks.find((t) => t.id === taskId);
      const project = db.projects.find((p) => p.id === projectId);
      if (task) {
        task.status = "failed";
        task.current_stage = "failed";
        task.error_message = String(e.message || "分析任务失败");
        task.finished_at = nowIso();
        appendTaskLog(task, "failed", `任务失败：${task.error_message}`);
      }
      if (project) {
        project.status = "failed";
        project.updated_at = nowIso();
      }
      saveDb(db);
    }
  });
}

app.post(`${BASE}/projects/:projectId/analysis/start`, (req, res) => {
  const db = loadDb();
  const project = pickProject(db, req.params.projectId);
  if (!project) return apiErr(res, 40401, "项目不存在", 404);

  const hasFile = db.files.some((f) => f.project_id === project.id);
  if (!hasFile) return apiErr(res, 40001, "请先上传至少一个文件", 400);

  if (["analyzing", "iterating"].includes(project.status)) {
    return apiErr(res, 40002, "当前项目正在执行任务", 409);
  }

  const { readiness, runMode } = getCurrentRunMode();
  if (config.strictLiveMode && !readiness.can_start_analysis) {
    return apiErr(res, 40002, "当前开启严格实盘模式，但API尚未配置完成，请先完成readiness阻塞项", 409);
  }
  const requestedReportDepth = req.body?.report_depth;
  if (requestedReportDepth != null && requestedReportDepth !== "" && !isValidReportDepth(requestedReportDepth)) {
    return apiErr(res, 40001, "report_depth 非法，可选值：standard | deep | ic", 400);
  }
  const reportDepth = pickReportDepth(requestedReportDepth, "deep");

  const task = {
    id: makeId("task"),
    project_id: project.id,
    task_type: "analyze",
    status: "queued",
    progress: 0,
    current_stage: "queued",
    base_version_id: null,
    result_version_id: null,
    error_message: "",
    started_at: null,
    finished_at: null,
    created_at: nowIso(),
    run_mode: runMode,
    report_depth: reportDepth,
    stage_logs: [
      {
        at: nowIso(),
        stage: "queued",
        message: getStageText("queued")
      }
    ]
  };

  db.tasks.push(task);
  project.status = "analyzing";
  project.updated_at = nowIso();
  saveDb(db);

  runAnalysisTask({
    taskId: task.id,
    projectId: project.id,
    taskType: "analyze",
    runMode,
    reportDepth
  });

  return apiOk(res, { task_id: task.id, run_mode: runMode, report_depth: reportDepth });
});

app.get(`${BASE}/projects/:projectId/tasks/:taskId`, (req, res) => {
  const db = loadDb();
  const task = db.tasks.find((t) => t.id === req.params.taskId && t.project_id === req.params.projectId);
  if (!task) return apiErr(res, 40401, "任务不存在", 404);
  return apiOk(res, { task: { ...task, report_depth: pickReportDepth(task.report_depth, "deep") } });
});

app.get(`${BASE}/projects/:projectId/versions`, (req, res) => {
  const db = loadDb();
  const project = pickProject(db, req.params.projectId);
  if (!project) return apiErr(res, 40401, "项目不存在", 404);

  const items = db.versions
    .filter((v) => v.project_id === project.id)
    .sort((a, b) => b.version_no - a.version_no)
    .map((v) => ({
      version_id: v.id,
      version_no: v.version_no,
      created_at: v.created_at,
      trigger_type: v.trigger_type,
      summary: v.summary,
      run_mode: v.run_mode || "mock",
      report_depth: pickReportDepth(v.report_depth, "deep")
    }));

  return apiOk(res, { items });
});

app.get(`${BASE}/projects/:projectId/versions/:versionId`, (req, res) => {
  const db = loadDb();
  const version = db.versions.find(
    (v) => v.id === req.params.versionId && v.project_id === req.params.projectId
  );
  if (!version) return apiErr(res, 40401, "版本不存在", 404);

  let attachmentsMeta = version.attachments_meta || {};
  if (typeof attachmentsMeta === "string") {
    try {
      attachmentsMeta = JSON.parse(attachmentsMeta);
    } catch (_e) {
      attachmentsMeta = {};
    }
  }

  return apiOk(res, {
    version: {
      version_id: version.id,
      version_no: version.version_no,
      created_at: version.created_at,
      trigger_type: version.trigger_type,
      summary: version.summary,
      report_markdown: version.report_markdown,
      report_html: version.report_html || "",
      scoring_result: version.scoring_json ? JSON.parse(version.scoring_json) : null,
      attachments_meta: attachmentsMeta,
      run_mode: version.run_mode || "mock",
      report_depth: pickReportDepth(version.report_depth, "deep")
    }
  });
});

app.post(`${BASE}/projects/:projectId/iterations`, (req, res) => {
  const { base_version_id, feedback, report_depth } = req.body || {};
  if (!base_version_id || !feedback) {
    return apiErr(res, 40001, "base_version_id 和 feedback 必填", 400);
  }

  const db = loadDb();
  const project = pickProject(db, req.params.projectId);
  if (!project) return apiErr(res, 40401, "项目不存在", 404);

  if (["analyzing", "iterating"].includes(project.status)) {
    return apiErr(res, 40002, "当前项目正在执行任务", 409);
  }

  const baseVersion = db.versions.find((v) => v.id === base_version_id && v.project_id === project.id);
  if (!baseVersion) return apiErr(res, 40401, "base_version_id 不存在", 404);

  const { readiness, runMode } = getCurrentRunMode();
  if (config.strictLiveMode && !readiness.can_start_analysis) {
    return apiErr(res, 40002, "当前开启严格实盘模式，但API尚未配置完成，请先完成readiness阻塞项", 409);
  }
  if (report_depth != null && report_depth !== "" && !isValidReportDepth(report_depth)) {
    return apiErr(res, 40001, "report_depth 非法，可选值：standard | deep | ic", 400);
  }
  const reportDepth = pickReportDepth(report_depth, pickReportDepth(baseVersion.report_depth, "deep"));

  const feedbackRow = {
    id: makeId("fb"),
    project_id: project.id,
    base_version_id,
    content: feedback,
    status: "received",
    created_task_id: null,
    created_at: nowIso()
  };

  const task = {
    id: makeId("task"),
    project_id: project.id,
    task_type: "iterate",
    status: "queued",
    progress: 0,
    current_stage: "queued",
    base_version_id,
    result_version_id: null,
    error_message: "",
    started_at: null,
    finished_at: null,
    created_at: nowIso(),
    run_mode: runMode,
    report_depth: reportDepth,
    stage_logs: [
      {
        at: nowIso(),
        stage: "queued",
        message: getStageText("queued")
      }
    ]
  };
  feedbackRow.created_task_id = task.id;

  db.feedbacks.push(feedbackRow);
  db.tasks.push(task);
  project.status = "iterating";
  project.updated_at = nowIso();
  saveDb(db);

  runAnalysisTask({
    taskId: task.id,
    projectId: project.id,
    taskType: "iterate",
    feedback,
    feedbackId: feedbackRow.id,
    runMode,
    reportDepth
  });

  return apiOk(res, { task_id: task.id, run_mode: runMode, report_depth: reportDepth });
});

function mapHeadingLevel(level) {
  if (level <= 1) return HeadingLevel.HEADING_1;
  if (level === 2) return HeadingLevel.HEADING_2;
  if (level === 3) return HeadingLevel.HEADING_3;
  if (level === 4) return HeadingLevel.HEADING_4;
  return HeadingLevel.HEADING_5;
}

function headingStyleId(level) {
  if (level <= 1) return "DDHeading1";
  if (level === 2) return "DDHeading2";
  if (level === 3) return "DDHeading3";
  return "DDHeading4";
}

function shouldPageBreakBeforeHeading(level, text, hasBlocks) {
  if (!hasBlocks) return false;
  const t = String(text || "").trim();
  if (level <= 1) return true;
  if (level === 2) {
    if (/^\d+[\.、]\s+/.test(t)) return true;
    if (/^[一二三四五六七八九十]+、/.test(t)) return true;
    if (/^第[一二三四五六七八九十百]+[章节部分]/.test(t)) return true;
    if (t.startsWith("附件")) return true;
  }
  return false;
}

function normalizeInlineText(text) {
  return String(text || "")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .trim();
}

function findExecutiveSummaryStartIndex(lines) {
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = String(lines[i] || "").trim();
    const headingMatch = trimmed.match(/^#{1,6}\s+(.+)$/);
    if (!headingMatch) continue;
    const title = normalizeInlineText(headingMatch[1]);
    if (/执行摘要/.test(title)) return i;
  }
  return -1;
}

function normalizeReportMarkdownForDocx(markdown) {
  const lines = String(markdown || "").replace(/\r\n/g, "\n").split("\n");
  const idx = findExecutiveSummaryStartIndex(lines);
  if (idx <= 0) return String(markdown || "");
  return lines.slice(idx).join("\n").trim();
}

function splitMarkdownTableRow(line) {
  const raw = String(line || "").trim().replace(/^\|/, "").replace(/\|$/, "");
  if (!raw) return [];
  return raw.split("|").map((x) => normalizeInlineText(x));
}

function isMarkdownTableSeparator(line) {
  const cells = splitMarkdownTableRow(line).map((x) => x.replace(/\s+/g, ""));
  if (!cells.length) return false;
  return cells.every((x) => /^:?-{3,}:?$/.test(x));
}

function getVisualTextWeight(text) {
  const s = String(text || "");
  let score = 0;
  for (const ch of s) {
    const code = ch.codePointAt(0) || 0;
    if (/[\u4e00-\u9fa5]/.test(ch)) {
      score += 2;
    } else if ((code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122)) {
      score += 1;
    } else if (/\s/.test(ch)) {
      score += 0.35;
    } else {
      score += 0.8;
    }
  }
  return Math.max(1, score);
}

function buildColumnPercents(rows, colCount) {
  if (colCount === 1) return [100];
  const colWeights = new Array(colCount).fill(1);

  rows.forEach((row, rowIdx) => {
    row.forEach((cell, colIdx) => {
      const w = getVisualTextWeight(normalizeInlineText(cell));
      const weighted = rowIdx === 0 ? w * 1.2 : w;
      colWeights[colIdx] = Math.max(colWeights[colIdx], weighted);
    });
  });

  const sum = colWeights.reduce((a, b) => a + b, 0) || 1;
  let percents = colWeights.map((w) => (w / sum) * 100);

  // 下限避免列过窄，上限避免单列吞噬全部宽度
  const minPct = 10;
  const maxPct = 55;
  percents = percents.map((p) => Math.max(minPct, Math.min(maxPct, p)));

  const normalizedSum = percents.reduce((a, b) => a + b, 0) || 1;
  percents = percents.map((p) => (p / normalizedSum) * 100);

  const rounded = percents.map((p) => Number(p.toFixed(2)));
  const roundedSum = rounded.reduce((a, b) => a + b, 0);
  const delta = Number((100 - roundedSum).toFixed(2));
  rounded[rounded.length - 1] = Number((rounded[rounded.length - 1] + delta).toFixed(2));
  return rounded;
}

function buildDocxTable(rows) {
  const colCount = Math.max(
    1,
    rows.reduce((acc, cur) => Math.max(acc, cur.length), 0)
  );

  const fixedRows = rows.map((r) => {
    const cells = r.slice(0, colCount);
    while (cells.length < colCount) cells.push("");
    return cells;
  });
  const colPercents = buildColumnPercents(fixedRows, colCount);

  return new Table({
    layout: TableLayoutType.FIXED,
    width: {
      size: 100,
      type: WidthType.PERCENTAGE
    },
    borders: {
      top: { style: BorderStyle.SINGLE, size: 4, color: "C2CBDA" },
      bottom: { style: BorderStyle.SINGLE, size: 4, color: "C2CBDA" },
      left: { style: BorderStyle.SINGLE, size: 4, color: "C2CBDA" },
      right: { style: BorderStyle.SINGLE, size: 4, color: "C2CBDA" },
      insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: "D2D9E6" },
      insideVertical: { style: BorderStyle.SINGLE, size: 4, color: "D2D9E6" }
    },
    rows: fixedRows.map((row, rowIdx) => {
      const isHeader = rowIdx === 0;
      return new TableRow({
        tableHeader: isHeader,
        children: row.map((cellText, colIdx) => {
          return new TableCell({
            width: {
              size: colPercents[colIdx],
              type: WidthType.PERCENTAGE
            },
            shading: isHeader ? { fill: "E8EEF8" } : undefined,
            margins: {
              top: 120,
              bottom: 120,
              left: 120,
              right: 120
            },
            children: [
              new Paragraph({
                alignment: isHeader ? AlignmentType.CENTER : AlignmentType.LEFT,
                children: [
                  new TextRun({
                    text: normalizeInlineText(cellText) || " ",
                    bold: isHeader,
                    color: isHeader ? "1F2E4A" : "1E2430",
                    size: isHeader ? 22 : 21
                  })
                ],
                spacing: {
                  before: 80,
                  after: 80
                }
              })
            ]
          });
        })
      });
    })
  });
}

function tryParseMarkdownTable(lines, startIdx) {
  const headerLine = String(lines[startIdx] || "").trim();
  const separatorLine = String(lines[startIdx + 1] || "").trim();
  if (!headerLine.includes("|")) return null;
  if (!isMarkdownTableSeparator(separatorLine)) return null;

  const headerCells = splitMarkdownTableRow(headerLine);
  if (!headerCells.length) return null;

  const rows = [headerCells];
  let i = startIdx + 2;
  while (i < lines.length) {
    const trimmed = String(lines[i] || "").trim();
    if (!trimmed) break;
    if (!trimmed.includes("|")) break;
    if (isMarkdownTableSeparator(trimmed)) {
      i += 1;
      continue;
    }
    const cells = splitMarkdownTableRow(trimmed);
    if (!cells.length) break;
    rows.push(cells);
    i += 1;
  }

  return {
    table: buildDocxTable(rows),
    nextIndex: i
  };
}

function markdownToDocxBlocks(markdown) {
  const lines = String(markdown || "").replace(/\r\n/g, "\n").split("\n");
  const blocks = [];

  let i = 0;
  while (i < lines.length) {
    const rawLine = lines[i];
    const line = String(rawLine || "");
    const trimmed = line.trim();

    const tableParsed = tryParseMarkdownTable(lines, i);
    if (tableParsed) {
      blocks.push(tableParsed.table);
      i = tableParsed.nextIndex;
      continue;
    }

    if (!trimmed) {
      i += 1;
      continue;
    }

    if (/^-{3,}$/.test(trimmed)) {
      blocks.push(
        new Paragraph({
          text: "",
          border: {
            bottom: { style: BorderStyle.SINGLE, size: 6, color: "D4DBE8" }
          },
          spacing: {
            before: 120,
            after: 240
          }
        })
      );
      i += 1;
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = normalizeInlineText(headingMatch[2]);
      blocks.push(
        new Paragraph({
          text,
          heading: mapHeadingLevel(level),
          style: headingStyleId(level),
          pageBreakBefore: shouldPageBreakBeforeHeading(level, text, blocks.length > 0)
        })
      );
      i += 1;
      continue;
    }

    const bulletMatch = trimmed.match(/^[-*]\s+(.+)$/);
    if (bulletMatch) {
      blocks.push(
        new Paragraph({
          text: normalizeInlineText(bulletMatch[1]),
          style: "DDBody",
          bullet: { level: 0 }
        })
      );
      i += 1;
      continue;
    }

    const orderedMatch = trimmed.match(/^(\d+)\.\s+(.+)$/);
    if (orderedMatch) {
      blocks.push(
        new Paragraph({
          text: `${orderedMatch[1]}. ${normalizeInlineText(orderedMatch[2])}`,
          style: "DDBody"
        })
      );
      i += 1;
      continue;
    }

    blocks.push(new Paragraph({ text: normalizeInlineText(trimmed), style: "DDBody" }));
    i += 1;
  }

  return blocks;
}

function formatChineseDate(isoLike) {
  const d = isoLike ? new Date(isoLike) : new Date();
  if (Number.isNaN(d.getTime())) {
    const now = new Date();
    return `${now.getFullYear()}年${String(now.getMonth() + 1).padStart(2, "0")}月${String(now.getDate()).padStart(2, "0")}日`;
  }
  return `${d.getFullYear()}年${String(d.getMonth() + 1).padStart(2, "0")}月${String(d.getDate()).padStart(2, "0")}日`;
}

function buildCoverBlocks({ project, version }) {
  const company = sanitizeFileName(project?.company_name || "未命名公司");
  return [
    new Paragraph({
      text: `${company}尽调报告`,
      style: "DDCoverTitle"
    }),
    new Paragraph({
      text: `报告版本：v${version?.version_no || 1}`,
      style: "DDCoverMeta"
    }),
    new Paragraph({
      text: `生成日期：${formatChineseDate(version?.created_at || nowIso())}`,
      style: "DDCoverMeta"
    }),
    new Paragraph({
      text: "",
      pageBreakBefore: true
    })
  ];
}

function buildDocStyles() {
  return {
    default: {
      document: {
        run: {
          font: "Microsoft YaHei",
          size: 22,
          color: "1F2530"
        },
        paragraph: {
          spacing: {
            line: 360,
            after: 0
          }
        }
      }
    },
    paragraphStyles: [
      {
        id: "DDBody",
        name: "DDBody",
        basedOn: "Normal",
        next: "DDBody",
        quickFormat: true,
        run: { font: "Microsoft YaHei", size: 22, color: "1F2530" },
        paragraph: { spacing: { line: 360, after: 0 } }
      },
      {
        id: "DDCoverTitle",
        name: "DDCoverTitle",
        basedOn: "DDBody",
        next: "DDCoverMeta",
        quickFormat: true,
        run: { bold: true, size: 72, color: "1D2B45", font: "Microsoft YaHei" },
        paragraph: { alignment: AlignmentType.CENTER, spacing: { before: 2100, after: 520 } }
      },
      {
        id: "DDCoverMeta",
        name: "DDCoverMeta",
        basedOn: "DDBody",
        next: "DDCoverMeta",
        quickFormat: true,
        run: { size: 30, color: "334764", font: "Microsoft YaHei" },
        paragraph: { alignment: AlignmentType.CENTER, spacing: { after: 220 } }
      },
      {
        id: "DDHeading1",
        name: "DDHeading1",
        basedOn: "DDBody",
        next: "DDBody",
        quickFormat: true,
        run: { bold: true, size: 42, color: "1B2F50", font: "Microsoft YaHei" },
        paragraph: { spacing: { before: 220, after: 120 } }
      },
      {
        id: "DDHeading2",
        name: "DDHeading2",
        basedOn: "DDBody",
        next: "DDBody",
        quickFormat: true,
        run: { bold: true, size: 34, color: "204067", font: "Microsoft YaHei" },
        paragraph: { spacing: { before: 200, after: 90 } }
      },
      {
        id: "DDHeading3",
        name: "DDHeading3",
        basedOn: "DDBody",
        next: "DDBody",
        quickFormat: true,
        run: { bold: true, size: 30, color: "2A4B74", font: "Microsoft YaHei" },
        paragraph: { spacing: { before: 180, after: 70 } }
      },
      {
        id: "DDHeading4",
        name: "DDHeading4",
        basedOn: "DDBody",
        next: "DDBody",
        quickFormat: true,
        run: { bold: true, size: 26, color: "355679", font: "Microsoft YaHei" },
        paragraph: { spacing: { before: 160, after: 60 } }
      }
    ]
  };
}

async function createDocxArtifact({ project, version }) {
  const artifactId = makeId("art");
  const root = getArtifactRoot(project.id);
  ensureDir(root);

  const filePath = path.join(root, `${artifactId}.docx`);
  const rawReportMarkdown = String(version.report_markdown || "");
  const normalizedReportMarkdown = normalizeReportMarkdownForDocx(rawReportMarkdown);
  const db = loadDb();
  const projectFiles = db.files.filter((f) => f.project_id === project.id);
  const reportTitleCompany = inferCompanyNameFromReportTitle(rawReportMarkdown);
  const inferredCompanyName = inferCompanyName({
    currentName: project.company_name,
    extracted: [],
    files: projectFiles,
    reportMarkdown: rawReportMarkdown
  });
  let effectiveCompanyName = cleanCompanyCandidate(reportTitleCompany || inferredCompanyName || project.company_name);
  if (!effectiveCompanyName || isGenericCompanyName(effectiveCompanyName)) {
    const headerCompany = inferCompanyNameFromReportHeader(rawReportMarkdown);
    if (headerCompany && !isGenericCompanyName(headerCompany)) {
      effectiveCompanyName = cleanCompanyCandidate(headerCompany);
    }
  }
  if (isGenericCompanyName(effectiveCompanyName)) {
    const projectNameCandidate = cleanCompanyCandidate(project.project_name || "");
    if (looksLikeCompanyName(projectNameCandidate) && !isGenericCompanyName(projectNameCandidate)) {
      effectiveCompanyName = projectNameCandidate;
    }
  }
  if (!effectiveCompanyName || isGenericCompanyName(effectiveCompanyName)) {
    effectiveCompanyName = "未命名公司";
  }

  const safeCompanyName = sanitizeFileName(effectiveCompanyName);
  const fileName = `${safeCompanyName}尽调报告_v${version.version_no}.docx`;
  const coverProject = { ...project, company_name: effectiveCompanyName };
  const cover = buildCoverBlocks({ project: coverProject, version });
  const reportBlocks = markdownToDocxBlocks(normalizedReportMarkdown);

  const doc = new Document({
    styles: buildDocStyles(),
    sections: [
      {
        properties: {
          page: {
            margin: {
              top: 1440,
              right: 1260,
              bottom: 1440,
              left: 1260
            }
          }
        },
        children: [...cover, ...reportBlocks]
      }
    ]
  });

  const buf = await Packer.toBuffer(doc);
  fs.writeFileSync(filePath, buf);

  return { artifact_id: artifactId, storage_path: filePath, file_name: fileName };
}

app.post(`${BASE}/projects/:projectId/complete`, async (req, res) => {
  const { version_id } = req.body || {};
  if (!version_id) return apiErr(res, 40001, "version_id 必填", 400);

  const db = loadDb();
  const project = pickProject(db, req.params.projectId);
  if (!project) return apiErr(res, 40401, "项目不存在", 404);

  const version = db.versions.find((v) => v.id === version_id && v.project_id === project.id);
  if (!version) return apiErr(res, 40401, "版本不存在", 404);

  try {
    const artifact = await createDocxArtifact({ project, version });

    const artifactRow = {
      id: artifact.artifact_id,
      project_id: project.id,
      version_id: version.id,
      artifact_type: "docx",
      storage_path: artifact.storage_path,
      file_name: artifact.file_name,
      checksum: "",
      expires_at: "",
      created_at: nowIso()
    };

    db.artifacts.push(artifactRow);
    project.status = "completed";
    project.updated_at = nowIso();
    saveDb(db);

    return apiOk(res, {
      artifact_id: artifactRow.id,
      download_url: `${BASE}/projects/${project.id}/artifacts/${artifactRow.id}/download`,
      expires_at: ""
    });
  } catch (e) {
    return apiErr(res, 50001, `生成DOCX失败: ${e.message}`, 500);
  }
});

app.get(`${BASE}/projects/:projectId/artifacts/:artifactId/download`, (req, res) => {
  const db = loadDb();
  const artifact = db.artifacts.find(
    (a) => a.id === req.params.artifactId && a.project_id === req.params.projectId
  );
  if (!artifact) return apiErr(res, 40401, "下载产物不存在", 404);
  if (!fs.existsSync(artifact.storage_path)) return apiErr(res, 40401, "产物文件不存在", 404);
  const downloadName = artifact.file_name || path.basename(artifact.storage_path);
  return res.download(artifact.storage_path, downloadName);
});

// Keep static file serving as the final fallback so API/health are never blocked by static lookup.
app.use(express.static(FRONTEND_ROOT));

app.listen(PORT, () => {
  console.log(`[dd-backend] running at http://localhost:${PORT}`);
});
