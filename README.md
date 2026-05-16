# 项目尽调多 Agent 工作台

这是一个面向股权投资尽调场景的本地化 AI 工作台。系统支持上传项目材料，自动解析目标公司与核心证据，调用大模型、企查查、联网检索、文档解析等能力，生成尽调报告、评分结论和 DOCX 文件。

## 1. 项目亮点

1. 多 Agent 尽调流程：材料收集、主体识别、证据抽取、外部核验、评分、报告生成、审校分工执行。
2. 企查查接入：可补充工商、股东、融资、司法风险、新闻等外部信息。
3. 联网核验：支持搜索公开信息，作为报告补充证据。
4. 文档解析：支持 PDF、Word、PPT、Excel、CSV、图片等材料。
5. 报告输出：前端预览和 DOCX 导出均支持封面、目录、页码、标题层级、表格排版、证据来源汇总。
6. API 配置集中化：所有外部接口配置统一放在 `api-services.json`。

## 2. 快速启动

当前项目后端会同时托管前端页面，因此只需要启动后端。

```bash
npm install
npm start
```

如果是第一次在新电脑运行，也建议安装后端依赖：

```bash
cd backend
npm install
cd ..
npm start
```

启动后打开：

```text
http://localhost:3002
```

如果端口需要调整，修改项目根目录的 `api-services.json`：

```json
{
  "services": {
    "workbench_backend": {
      "config": {
        "port": 3002
      }
    }
  }
}
```

## 3. 目录结构

```text
dd-workbench-3001/
├── index.html                  # 前端页面入口
├── script.js                   # 前端交互、报告预览、API 设置
├── style.css                   # 前端样式与报告预览样式
├── api-services.json           # 统一 API 配置文件
├── backend/
│   ├── src/
│   │   ├── server.js           # API 服务、任务入口、DOCX 导出
│   │   ├── analysis-engine.js  # 材料解析、联网检索、报告生成
│   │   ├── multi-agent-orchestrator.js # 多 Agent 编排
│   │   ├── score-engine.js     # 评分引擎
│   │   ├── service-config.js   # 统一配置读取
│   │   └── store.js            # 本地 JSON 数据存储
│   └── storage/                # 上传材料、版本数据、导出文件
├── docs/
│   ├── 运行配置说明.md
│   ├── 流程说明.md
│   └── assets/workflow.svg
├── openclaw-integration/       # OpenClaw Runtime 桥接说明
└── search-aggregator/          # 可选检索聚合服务示例
```

## 4. 核心流程

1. 上传项目材料。
2. 系统解析文件文本并识别目标公司。
3. 多 Agent 并行/分步处理材料证据、外部核验、评分与报告。
4. 企查查和联网检索补充公司工商、融资、风险、新闻信息。
5. 生成结构化项目快照、评分结论和尽调报告。
6. 前端展示报告预览，可继续补件迭代。
7. 一键生成 DOCX 报告。

流程图见：

[docs/流程说明.md](docs/流程说明.md)

## 5. 关键文档

1. [运行配置说明](docs/运行配置说明.md)
2. [流程说明](docs/流程说明.md)
3. [后端说明](backend/README.md)
4. [OpenClaw 集成说明](openclaw-integration/README.md)

## 6. 主要 API

API 基址：

```text
http://localhost:3002/api/v1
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

运行和 API 配置说明见 [docs/运行配置说明.md](docs/运行配置说明.md)。

## 7. 数据与产物

本项目使用本地文件存储，便于展示和移交：

```text
backend/storage/db.json
backend/storage/projects/{project_id}/raw/
backend/storage/projects/{project_id}/artifacts/
```

## 8. 当前定位

这是面向项目展示和内部试用的工程版本，重点展示：

1. 尽调工作流自动化能力。
2. 多 Agent 编排思路。
3. 企业外部数据接入能力。
4. 报告生成与可编辑交付能力。

后续若进入正式生产，应继续补充权限控制、数据库迁移、任务队列、审计日志、密钥托管和多用户隔离。
