const path = require("path");
const { v4: uuidv4 } = require("uuid");

function nowIso() {
  return new Date().toISOString();
}

function makeId(prefix) {
  return `${prefix}_${uuidv4().replace(/-/g, "").slice(0, 12)}`;
}

function apiOk(res, data = {}, message = "ok") {
  res.json({
    code: 0,
    message,
    data,
    request_id: makeId("req"),
    timestamp: nowIso()
  });
}

function apiErr(res, code, message, httpStatus = 400) {
  res.status(httpStatus).json({
    code,
    message,
    data: {},
    request_id: makeId("req"),
    timestamp: nowIso()
  });
}

function getProjectStorageRoot(projectId) {
  return path.join(__dirname, "..", "storage", "projects", projectId);
}

function getUploadRoot(projectId) {
  return path.join(getProjectStorageRoot(projectId), "raw");
}

function getArtifactRoot(projectId) {
  return path.join(getProjectStorageRoot(projectId), "artifacts");
}

function buildVersionReport({ project, versionNo, filesCount, feedback, runMode, scoringSummary }) {
  const modeText = runMode === "live" ? "真实AI模式" : "MVP模拟模式";

  const feedbackSection = feedback
    ? `\n## 十、本轮修订说明\n- 用户意见：${feedback}\n- 处理说明：已按意见更新相关板块分析。\n`
    : "";

  return `# 尽调报告 v${versionNo}

项目：${project.project_name}
公司：${project.company_name}
生成时间：${nowIso()}
执行模式：${modeText}

## 一、执行摘要
- 基于当前资料（共 ${filesCount} 份）完成初步分析。
- 当前结论为结构化尽调初稿，关键风险已标注。

## 二、公司概况
- 主体、股权、团队信息已提取并核查。

## 三、公司业务分析
- 业务板块、商业策略、核心能力已输出。

## 四、行业分析
- 行业空间、增速、监管影响已形成初步判断。

## 五、竞争对手分析
- 主要竞对对比已整理，含优势与劣势判断。

## 六、财务分析
- 核心财务指标与现金流风险已输出。

## 七、法务与合规提示
- 诉讼、合同、资质风险已标注。

## 八、综合结论
- 当前建议：继续尽调并补齐关键材料。

${scoringSummary || `## 九、评分结果
- 总分：待计算
- 风险等级：待计算
- 综合评价：待计算
- 当前处理建议：待计算`}
${feedbackSection}
`;
}

module.exports = {
  nowIso,
  makeId,
  apiOk,
  apiErr,
  getProjectStorageRoot,
  getUploadRoot,
  getArtifactRoot,
  buildVersionReport
};
