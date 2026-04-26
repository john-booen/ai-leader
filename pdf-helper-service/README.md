# PDF 提取与财报分析助手

这个目录是整理后的独立服务版本，用来做 PDF 文本提取和财报分析辅助。

## 目录说明
- `app.py`：服务入口
- `.env.example`：配置模板
- `requirements.txt`：依赖清单
- `启动PDF提取助手.bat`：一键启动脚本

## 首次使用
1. 复制 `.env.example` 为 `.env`
2. 在 `.env` 中填写：
   - `MINIMAX_API_KEY`
   - `MINERU_API_TOKEN`
3. 双击 `启动PDF提取助手.bat`

## 默认地址
- `http://localhost:8000`

## 当前定位
这套服务先作为独立 PDF 提取助手使用。
后续可以接入“尽调报告流程”的 3001 工作台，作为 PDF 解析增强能力。

## 配置项
- `MINIMAX_API_KEY`：MiniMax 大模型 Key
- `MINIMAX_API_BASE`：MiniMax 接口地址
- `LLM_MODEL`：默认 `MiniMax-M2.7`
- `MINERU_API_TOKEN`：MinerU PDF 解析 Token
- `MINERU_API_BASE`：MinerU 接口地址
- `PORT`：服务端口，默认 `8000`
