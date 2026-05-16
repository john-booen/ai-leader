# OpenClaw Integration Bridge

本目录用于承接“尽调工作台 -> OpenClaw Runtime”的桥接规范。

## 1. 当前集成状态
1. 工作台后端已支持双模式：
   - `local`: 本地多 Agent 编排（默认）
   - `remote`: 通过 OpenClaw Runtime API 执行
2. 切换配置位于 `api-services.json`：
   - `services.openclaw.config.enabled`
   - `services.openclaw.config.runtime_mode`
   - `services.openclaw.config.api_url`
   - `services.openclaw.config.api_key`
   - `services.openclaw.config.workflow_id`

当前 vendor 源码位置：
1. `dd-workbench-3001/vendor/openclaw`
2. 当前拉取 commit：`aac9ebd4`（`main`）

## 2. 远程端点约定
后端会向 Runtime 发起：

`POST {api_url}/api/v1/workflows/due-diligence/run`

请求体示例见 `payload.example.json`。

## 3. 结果字段约定
Runtime 建议返回：
1. `report_markdown`
2. `parse_meta`
3. `scoring`
4. `agent_trace`
5. `review_checks`
6. `inferred_company_name`

若 Runtime 不可用或返回不完整，工作台会自动回退本地多 Agent 编排，不中断任务。
