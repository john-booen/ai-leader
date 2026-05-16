# 后端服务说明

后端是项目尽调工作台的核心服务，负责文件上传、材料解析、多 Agent 编排、外部核验、评分、报告生成和 DOCX 导出。

## 1. 启动方式

在项目根目录执行：

```bash
npm start
```

或在 `backend` 目录执行：

```bash
npm start
```

服务端口来自项目根目录的 `api-services.json`：

```text
services.workbench_backend.config.port
```

当前默认访问地址：

```text
http://localhost:3002
```

## 2. 核心代码

```text
backend/src/server.js
backend/src/analysis-engine.js
backend/src/multi-agent-orchestrator.js
backend/src/score-engine.js
backend/src/service-config.js
backend/src/store.js
backend/src/readiness.js
```

说明：

1. `server.js`: Express API、异步分析任务、DOCX 导出。
2. `analysis-engine.js`: 文件解析、联网检索、LLM 报告生成。
3. `multi-agent-orchestrator.js`: 多 Agent 本地编排和 OpenClaw Runtime 桥接。
4. `score-engine.js`: 评分规则与评分结果生成。
5. `service-config.js`: 读取和保存统一 API 配置。
6. `store.js`: 本地 JSON 数据读写。
7. `readiness.js`: 启动前配置检查。

## 3. 数据存储

```text
backend/storage/db.json
backend/storage/projects/{project_id}/raw/
backend/storage/projects/{project_id}/artifacts/
```

## 4. 主要接口

API 基址：

```text
/api/v1
```

常用接口：

```text
GET  /system/readiness
GET  /system/api-settings
POST /system/api-settings
GET  /projects/:projectId/dashboard
POST /projects
POST /projects/:projectId/files
POST /projects/:projectId/analysis/start
GET  /projects/:projectId/tasks/:taskId
POST /projects/:projectId/iterations
POST /projects/:projectId/complete
GET  /projects/:projectId/artifacts/:artifactId/download
```

## 5. 多 Agent 分工

```text
collector-agent  -> 收集材料和项目快照
identity-agent   -> 识别目标公司
evidence-agent   -> 解析材料证据
intel-agent      -> 企查查和联网核验
scoring-agent    -> 评分与风险判断
report-agent     -> 报告生成
review-agent     -> 一致性检查
```

## 6. 外部服务配置

所有外部服务统一在项目根目录：

```text
api-services.json
```

包括：

1. LLM。
2. OCR。
3. ASR。
4. 联网检索。
5. 企查查。
6. OpenClaw Runtime。
7. PDF / Office 文档解析。

更多说明见：

```text
docs/运行配置说明.md
```

## 7. 就绪检查

```bash
npm run readiness
```

或访问：

```text
GET /api/v1/system/readiness
```
