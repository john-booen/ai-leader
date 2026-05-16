# API契约（MVP v1）

## 1. 目标与范围
本契约用于支撑当前网页工作台的完整交互闭环：
1. 上传资料
2. 开始分析
3. 查看版本时间线
4. 预览报告
5. 根据意见继续分析（生成新版本）
6. 完成并下载报告

本契约面向 MVP（单 Agent 异步执行），先保证“可用与可追溯”，再扩展。

## 2. 基本约定
### 2.1 Base URL
`/api/v1`

### 2.2 通用响应结构
```json
{
  "code": 0,
  "message": "ok",
  "data": {},
  "request_id": "req_01J...",
  "timestamp": "2026-04-16T20:12:00+08:00"
}
```

### 2.3 错误码（MVP）
| code | 含义 |
|---|---|
| 0 | 成功 |
| 40001 | 参数错误 |
| 40002 | 状态不允许（例如分析中重复启动） |
| 40401 | 资源不存在 |
| 40901 | 幂等冲突 |
| 41301 | 文件过大 |
| 41501 | 文件类型不支持 |
| 50001 | 服务内部错误 |

### 2.4 鉴权（MVP）
MVP 可先不启用鉴权（内网环境）。  
生产建议使用 `Authorization: Bearer <token>`。

### 2.5 幂等建议
以下接口建议支持 `Idempotency-Key`：
1. 开始分析
2. 继续分析
3. 完成并生成下载包

## 3. 领域对象
### 3.1 Project
```json
{
  "project_id": "proj_01J...",
  "project_name": "示例项目",
  "company_name": "示例公司",
  "status": "draft",
  "created_at": "2026-04-16T19:30:00+08:00",
  "updated_at": "2026-04-16T19:35:00+08:00"
}
```

`status` 枚举：
- `draft`（草稿）
- `ready`（已上传，可启动）
- `analyzing`（分析中）
- `iterating`（迭代分析中）
- `completed`（已完成）
- `failed`（失败）

### 3.2 File
```json
{
  "file_id": "file_01J...",
  "project_id": "proj_01J...",
  "file_name": "ABC科技_财报_2026-03-31_v1.pdf",
  "source_type": "upload_material",
  "material_type": "finance",
  "size_bytes": 1827361,
  "mime_type": "application/pdf",
  "storage_path": "projects/proj_01J.../raw/...",
  "uploaded_at": "2026-04-16T19:40:00+08:00"
}
```

`source_type` 枚举：
- `upload_material`（上传资料）
- `internet`（互联网）
- `database_api`（数据库接口）

### 3.3 Task
```json
{
  "task_id": "task_01J...",
  "project_id": "proj_01J...",
  "task_type": "analyze",
  "status": "running",
  "progress": 35,
  "current_stage": "extracting_evidence",
  "error_message": "",
  "started_at": "2026-04-16T20:00:00+08:00",
  "finished_at": null
}
```

`task_type` 枚举：
- `analyze`（首次分析）
- `iterate`（根据意见迭代）
- `complete`（完成并打包）

`status` 枚举：
- `queued`
- `running`
- `succeeded`
- `failed`

### 3.4 Version
```json
{
  "version_id": "ver_01J...",
  "project_id": "proj_01J...",
  "version_no": 2,
  "created_at": "2026-04-16T20:18:00+08:00",
  "trigger_type": "feedback_iterate",
  "summary": "根据用户意见强化竞对分析与财务风险段落",
  "report_markdown": "...",
  "report_html": "...",
  "scoring_result": {
    "base": 3.05,
    "eq": 0.95,
    "penalty": 0.2,
    "final": 3.41,
    "risk_level": "high",
    "evaluation": "C"
  }
}
```

## 4. 接口清单
## 4.1 创建项目
`POST /projects`

请求：
```json
{
  "project_name": "示例项目",
  "company_name": "示例公司"
}
```

响应：返回 `project_id`。

## 4.2 获取项目详情
`GET /projects/{project_id}`

## 4.3 上传文件
`POST /projects/{project_id}/files`

`Content-Type: multipart/form-data`

字段：
- `file`（必填）
- `source_type`（必填）
- `material_type`（可选，建议填）
- `notes`（可选）

响应：返回 `file_id` 与文件元数据。

## 4.4 获取文件列表
`GET /projects/{project_id}/files`

## 4.5 删除文件
`DELETE /projects/{project_id}/files/{file_id}`

## 4.6 开始分析（首次）
`POST /projects/{project_id}/analysis/start`

请求：
```json
{
  "template_version": "v1",
  "ruleset_version": "v1"
}
```

响应：返回 `task_id`。

## 4.7 查询任务状态
`GET /projects/{project_id}/tasks/{task_id}`

响应示例：
```json
{
  "task_id": "task_01J...",
  "status": "running",
  "progress": 62,
  "current_stage": "scoring"
}
```

## 4.8 获取版本时间线
`GET /projects/{project_id}/versions`

响应示例：
```json
{
  "items": [
    {
      "version_id": "ver_01J...",
      "version_no": 2,
      "created_at": "2026-04-16T20:18:00+08:00",
      "trigger_type": "feedback_iterate",
      "summary": "根据用户意见更新竞对分析"
    }
  ]
}
```

## 4.9 获取单个版本详情（报告预览）
`GET /projects/{project_id}/versions/{version_id}`

返回：
- `report_markdown`
- `report_html`
- `scoring_result`
- `attachments_meta`

## 4.10 根据意见继续分析（生成新版本）
`POST /projects/{project_id}/iterations`

请求：
```json
{
  "base_version_id": "ver_01J...",
  "feedback": "请补充竞品价格对比，并加强法务风险段落。"
}
```

响应：返回 `task_id`（`task_type=iterate`）。

## 4.11 完成并生成下载包
`POST /projects/{project_id}/complete`

请求：
```json
{
  "version_id": "ver_01J..."
}
```

响应：
```json
{
  "artifact_id": "art_01J...",
  "download_url": "/api/v1/projects/proj_01J.../artifacts/art_01J.../download",
  "expires_at": "2026-04-17T20:30:00+08:00"
}
```

## 4.12 下载报告
`GET /projects/{project_id}/artifacts/{artifact_id}/download`

默认下载 ZIP（包含 `.md` 主报告、附件、评分JSON、自核查JSON）。

## 5. 前端页面与接口映射
| 页面动作 | 接口 |
|---|---|
| 上传资料 | `POST /projects/{id}/files` |
| 点击开始分析 | `POST /projects/{id}/analysis/start` |
| 查看分析进度 | `GET /projects/{id}/tasks/{task_id}` |
| 加载时间线 | `GET /projects/{id}/versions` |
| 点击某版本预览 | `GET /projects/{id}/versions/{version_id}` |
| 输入意见继续分析 | `POST /projects/{id}/iterations` |
| 点击完成并下载 | `POST /projects/{id}/complete` + `GET .../download` |

## 6. 状态流转（项目级）
`draft -> ready -> analyzing -> ready -> iterating -> ready -> completed`

说明：
1. 上传至少一份文件后可进入 `ready`
2. 分析/迭代任务运行时为 `analyzing/iterating`
3. 任务成功后回到 `ready`（可继续迭代）
4. 完成打包后为 `completed`

## 7. 文件限制（MVP建议）
1. 单文件最大：`200MB`
2. 单项目文件数：`<= 500`
3. 支持扩展名：
- 文档：pdf/doc/docx/ppt/pptx/txt/md/xls/xlsx/csv
- 图片：jpg/jpeg/png/webp/tiff/bmp
- 音频：mp3/wav/m4a/aac/flac
- 视频：mp4/mov/avi/mkv

## 8. 非功能要求
1. 所有写接口需记录审计日志（谁、何时、改了什么）。
2. 任务接口需支持失败重试（至少1次）。
3. 版本数据不可覆盖，只能新增。
4. 下载产物需可追溯到 `version_id` 与 `task_id`。

## 9. MVP不做（明确边界）
1. 多租户复杂权限体系（先单租户）
2. 流式token级实时输出（先任务轮询）
3. 在线协同编辑（先单人操作）
