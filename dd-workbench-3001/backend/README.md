# 尽调工作台后端（MVP）

## 1. 功能
后端提供以下能力：
1. 创建项目
2. 上传文件（PDF/Word/PPT/表格/图片/音频/视频等）
3. 启动分析任务
4. 查看任务进度
5. 查看版本时间线与报告预览
6. 根据反馈继续迭代
7. 生成并下载最终报告（DOCX）
8. 删除误传文件
9. 一键重置当前项目（清空文件/版本/报告）
10. 支持报告深度模式：`standard` / `deep` / `ic`

## 2. 启动（小白版）
在 `d:\AI\backend` 执行：

```powershell
npm install
npm start
```

启动后访问：
1. 工作台页面：`http://localhost:3000`
2. 健康检查：`http://localhost:3000/health`
3. API 基址：`http://localhost:3000/api/v1`

## 3. 数据存储
1. 数据库（JSON）：`backend/storage/db.json`
2. 上传文件目录：`backend/storage/projects/{project_id}/raw/`
3. 下载产物目录：`backend/storage/projects/{project_id}/artifacts/`

## 4. 当前边界
1. 当前为 MVP，本地 JSON 持久化（后续可升级 SQLite/PostgreSQL）
2. live 模式已接入真实 LLM 调用；task 仍采用异步队列形态

## 5. 一键联调自检
在 `d:\AI\backend` 执行：

```powershell
powershell -ExecutionPolicy Bypass -File .\smoke-test.ps1
```

看到 `success : True` 就表示整条链路可用（上传→分析→出版本→下载）。

## 6. 第2阶段配置（真实AI）
1. 复制 `.env.example` 为 `.env`
2. 选择 `LLM_PROVIDER`（`openai` 或 `minimax`）
3. 填写对应 Key（`OPENAI_API_KEY` 或 `MINIMAX_API_KEY`）
4. （可选）填写 OCR/ASR/Search/Data API
5. 运行就绪检查：

```powershell
npm run readiness
```

6. 查看接口就绪状态：
- `GET http://localhost:3000/api/v1/system/readiness`

默认已启用互联网检索：
1. `WEB_SEARCH_PROVIDER=baidu`（无需 API Key）
2. 可改为 `none` 关闭，或改为 `custom` 对接你的企业检索接口
3. `ENABLE_SECTIONED_DEEP_MODE=true` 时，仅 `ic` 深度会启用分章节重建（更深但更慢）

## 7. 当前真实分析覆盖范围（v0.2）
1. 已支持真实分析：`.txt` / `.md` / `.csv` / `.xls` / `.xlsx` / `.pdf` / `.docx` / `.pptx`
2. 图片文件（`.jpg/.png/...`）：需要配置 OCR 接口（`OCR_PROVIDER=custom`）
3. 音频/视频文件（`.mp3/.mp4/...`）：需要配置 ASR 接口（`ASR_PROVIDER=custom`）
4. 老 Office 二进制格式（`.doc/.ppt/.xls`）当前不建议使用，建议转为 `docx/pptx/xlsx`
5. 已接入互联网检索（默认 Baidu，可切换 DuckDuckGo/Bing）并将结果作为辅助证据写入报告附件
6. 若运行环境触发百度安全验证，报告会记录“联网检索异常”，但不会中断整条分析流程
7. `report_depth` 建议：
   - `standard`: 快速版，适合预审
   - `deep`: 默认深度版，平衡速度与质量
   - `ic`: 投委会版，最深但耗时最长

## 8. OCR / ASR 接口入参约定（custom）
后端会以 `POST JSON` 调用你配置的接口：
```json
{
  "file_name": "示例文件名",
  "mime_type": "application/pdf",
  "ext": ".pdf",
  "file_base64": "...."
}
```

返回任一字段即可被识别为解析文本：
1. `text`
2. `transcript`
3. `content`
4. `data.text`
5. `result.text`
