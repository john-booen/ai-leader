# 第2阶段 API 补充（真实AI接入）

## 1. 新增接口
### 1.1 系统就绪检查
`GET /api/v1/system/readiness`

用途：检查当前是否具备真实AI运行条件。

返回示例：
```json
{
  "code": 0,
  "message": "ok",
  "data": {
    "readiness": {
      "env_file": "D:\\AI\\backend\\.env",
      "env_file_exists": true,
      "strict_live_mode": false,
      "run_mode": "live_ready",
      "can_start_analysis": true,
      "blocking_count": 0,
      "blocking_items": [],
      "next_actions": ["配置已就绪，可切换到真实AI模式"]
    }
  }
}
```

`run_mode` 说明：
1. `mock_only`：配置未完成，只能用 mock 逻辑
2. `live_ready`：配置已完成，可进入真实AI模式

## 2. 现有接口新增字段
### 2.1 `POST /projects/{project_id}/analysis/start`
新增返回：
```json
{
  "task_id": "task_xxx",
  "run_mode": "mock|live"
}
```

### 2.2 `POST /projects/{project_id}/iterations`
新增返回：
```json
{
  "task_id": "task_xxx",
  "run_mode": "mock|live"
}
```

### 2.3 版本相关接口
`GET /projects/{project_id}/versions` 与 `GET /projects/{project_id}/versions/{version_id}`
新增字段：`run_mode`

## 3. 严格模式开关
环境变量：`STRICT_LIVE_MODE`

1. `false`（默认）：即使未配完API，也允许以 mock 模式跑通流程
2. `true`：如果 readiness 有阻塞项，分析接口会直接拒绝执行

建议：
1. 开发阶段：`STRICT_LIVE_MODE=false`
2. 上线前联调阶段：改为 `STRICT_LIVE_MODE=true`

## 4. LLM Provider 约定
`LLM_PROVIDER` 支持：
1. `openai`
2. `minimax`
3. `custom`

对应 Key：
1. `openai` -> `OPENAI_API_KEY`
2. `minimax` -> `MINIMAX_API_KEY`
3. `custom` -> `LLM_API_KEY`

## 5. 联网检索 Provider 约定
`WEB_SEARCH_PROVIDER` 支持：
1. `none`（关闭联网检索）
2. `baidu`（默认，免Key）
3. `bing`（免Key）
4. `custom`（你自定义接口）
5. `duckduckgo`（免Key，若网络可达）

### 5.1 `custom` 推荐用途
当你准备把“企查查 + IT桔子 + Tavily + 智慧芽”聚合成统一尽调检索服务时，推荐使用 `custom`。

建议：
1. 工作台后端只调用一个聚合接口
2. 聚合接口内部再路由不同第三方数据源
3. 统一返回标准证据结构，再写入报告附件

详细接法见：`联网数据API接入方案.md`
