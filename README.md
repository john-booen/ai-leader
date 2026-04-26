# 股权投资尽调 Agent V2

这是根据你确认后的业务口径重做的第二版 agent。
虽然原始 PDF 中写的是“60 分以下直接 PASS”，但当前这套正式规则已经按你确认的 `B 版` 执行：`60 分以下先补件复评，无新增有效信息再 Pass`。

## 当前确定口径
- `60 分以下`：先补材料复评
- 如果补件后仍然没有新增有效材料或信息更新：`Pass`
- `落地或协同`：重点评估企业是否存在明确的落地需求、扩产需求，以及项目与这些需求的匹配度
- 本版目标：重新做一个更贴近投资推进场景的 agent，而不是沿用上一版的泛化尽调描述

## 本版 Agent 的核心判断逻辑
1. 先接收材料并建立项目档案
2. 对企业、行业、股权、融资、诉讼、财务做标准化整理
3. 识别企业是否存在明确的落地或扩产需求
4. 判断该需求是否真实、紧迫、可执行
5. 计算财务指标并做估值比对
6. 输出六维评分
7. 如果总分低于 60，不直接 Pass，而是先输出补件复评清单
8. 只有在补件后仍无新增有效信息，才输出 `Pass`

## 当前文件
- `workflow-sop.md`：新的执行流程
- `system-prompt.md`：新的系统提示词
- `agent-manifest.json`：新的 agent 配置
- `scorecard.template.json`：新的评分卡
- `report-template.md`：新的报告模板
- `reassessment-loop.md`：补材料复评机制
- `input-checklist.md`：材料输入清单

## 推荐用法
如果你下一步要把它接成真正可运行的 agent，最适合的顺序是：

1. 用 `system-prompt.md` 定义 agent 身份和执行规则
2. 用 `input-checklist.md` 约束输入材料
3. 用 `scorecard.template.json` 固定评分逻辑
4. 用 `reassessment-loop.md` 约束 60 分以下项目的处理
5. 用 `report-template.md` 作为输出模板

## 下一步最适合继续做的事
- 把这套 V2 配置真正接进现有 `Due-diligence-agent`
- 或者继续把报告模板改成你们内部常用版本
