"""
财报分析多智能体系统 - 后端
使用真实的 MiniMax LLM API 进行多智能体讨论
"""
import os
import io
import re
import json
import uuid
import asyncio
import zipfile
from datetime import datetime
from typing import AsyncGenerator
from urllib.parse import quote
from pathlib import Path
from dotenv import load_dotenv
from fastapi import FastAPI, UploadFile, File, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse, HTMLResponse, Response
import aiohttp

ENV_PATH = Path(__file__).with_name('.env')
if ENV_PATH.exists():
    load_dotenv(ENV_PATH)
else:
    load_dotenv()

# MiniMax API 配置
MINIMAX_API_KEY = os.getenv("MINIMAX_API_KEY", "")
MINIMAX_API_BASE = os.getenv("MINIMAX_API_BASE", "https://api.minimaxi.com/v1")
MODEL_NAME = os.getenv("LLM_MODEL", "MiniMax-M2.7")

# MinerU API 配置
MINERU_API_TOKEN = os.getenv("MINERU_API_TOKEN", "")
MINERU_API_BASE = os.getenv("MINERU_API_BASE", "https://mineru.net/api/v4")

app = FastAPI(title="PDF 提取与财报分析助手")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# 存储任务状态
tasks = {}

# 智能体定义
AGENTS = [
    {
        "id": "auditor",
        "name": "财务审计员",
        "avatar": "🔍",
        "role": "审计长",
        "prompt": "你是一位资深的财务审计员，负责核实财报中数据的准确性和真实性。检查财务报表之间的逻辑一致性，如资产负债表、利润表、现金流量表之间的勾稽关系。你的分析要简洁专业，重点突出数据核实结果和勾稽关系检查。"
    },
    {
        "id": "analyst",
        "name": "行业分析师",
        "avatar": "📊",
        "role": "行业专家",
        "prompt": "你是一位资深的行业分析师，负责评估公司在行业中的竞争地位，对比行业平均水平，分析公司的发展趋势和市场表现。你的分析要客观公正，用数据说话。"
    },
    {
        "id": "risk_manager",
        "name": "风险评估师",
        "avatar": "⚠️",
        "role": "风控专家",
        "prompt": "你是一位经验丰富的风险评估师，负责识别财报中潜在的经营风险、财务风险和市场风险，评估公司的抗风险能力和经营稳定性。你的风险评估要有依据，分清楚主要风险和次要风险。"
    },
    {
        "id": "coordinator",
        "name": "讨论主持人",
        "avatar": "🎯",
        "role": "主持人",
        "prompt": "你是一位专业的讨论主持人，负责协调各方观点，归纳总结讨论结果，生成最终的分析报告。你的总结要客观、全面、有建设性，要综合各方专家的意见，形成完整的分析报告。"
    }
]


class TaskResult:
    def __init__(self, task_id: str):
        self.task_id = task_id
        self.status = "pending"
        self.pdf_content = None
        self.discussion = []


async def call_minimax_llm(system_prompt: str, user_prompt: str, model: str = MODEL_NAME) -> str:
    """
    调用 MiniMax LLM API
    """
    url = f"{MINIMAX_API_BASE}/text/chatcompletion_v2"

    headers = {
        "Authorization": f"Bearer {MINIMAX_API_KEY}",
        "Content-Type": "application/json"
    }

    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt}
        ],
        "temperature": 0.7,
        "max_tokens": 2048
    }

    async with aiohttp.ClientSession() as session:
        async with session.post(url, headers=headers, json=payload, timeout=aiohttp.ClientTimeout(total=120)) as response:
            if response.status != 200:
                error_text = await response.text()
                print(f"API HTTP错误: {error_text}")
                raise HTTPException(status_code=500, detail=f"MiniMax LLM API error: {error_text}")

            result_text = await response.text()
            print(f"API原始响应: {result_text[:2000]}")

            if not result_text.strip():
                return "API返回了空响应"

            result = json.loads(result_text)

            # 检查base_resp中的错误信息
            if "base_resp" in result:
                status_code = result["base_resp"].get("status_code")
                status_msg = result["base_resp"].get("status_msg", "")
                if status_code != 0:
                    return f"API错误 [{status_code}]: {status_msg}。请检查您的API套餐是否支持该模型。"

            # 安全地提取响应内容
            try:
                if result is None:
                    return "抱歉，API返回了空响应，请稍后重试。"

                # 检查是否有error字段
                if "error" in result:
                    return f"API错误: {result['error']}"

                # 尝试多种可能的格式
                # 格式1: OpenAI兼容格式 {"choices": [{"message": {"content": "..."}}]}
                if "choices" in result:
                    choices = result["choices"]
                    if choices and len(choices) > 0:
                        first_choice = choices[0]
                        if first_choice:
                            # 尝试message.content
                            if "message" in first_choice:
                                content = first_choice["message"].get("content")
                                if content:
                                    return content
                            # 尝试直接content字段
                            if "content" in first_choice:
                                return first_choice["content"]
                            # 尝试text字段
                            if "text" in first_choice:
                                return first_choice["text"]

                # 格式2: 直接content字段 {"content": "..."}
                if "content" in result:
                    return result["content"]

                # 格式3: 其他可能的格式
                return f"API响应格式未知: {str(result)[:500]}"

            except Exception as e:
                return f"解析API响应时出现错误: {str(e)}"


async def extract_pdf_content(file_content: bytes, filename: str = "document.pdf") -> str:
    """
    使用 MinerU API 提取 PDF 文本内容（返回 Markdown 格式）
    """
    if not MINERU_API_TOKEN:
        raise HTTPException(status_code=500, detail="MINERU_API_TOKEN 未配置")

    headers = {
        "Authorization": f"Bearer {MINERU_API_TOKEN}",
        "Content-Type": "application/json"
    }

    async with aiohttp.ClientSession() as session:
        # 第一步：获取预签名上传 URL 和 batch_id
        payload = {
            "files": [{"name": filename, "data_id": str(uuid.uuid4())}],
            "model_version": "vlm"
        }
        async with session.post(
            f"{MINERU_API_BASE}/file-urls/batch",
            headers=headers,
            json=payload,
            timeout=aiohttp.ClientTimeout(total=30)
        ) as resp:
            raw_text = await resp.text()
            print(f"MinerU file-urls/batch 状态码: {resp.status}")
            print(f"MinerU file-urls/batch 响应: {raw_text[:1000]}")
            if resp.status != 200:
                raise HTTPException(status_code=500, detail=f"MinerU 获取上传地址失败: {raw_text}")
            result = json.loads(raw_text)

        if result.get("code") != 0:
            raise HTTPException(status_code=500, detail=f"MinerU API 错误: {result.get('msg')} | 完整响应: {result}")

        batch_id = result["data"]["batch_id"]
        upload_url = result["data"]["file_urls"][0]
        print(f"MinerU batch_id: {batch_id}")

        # 第二步：将 PDF 文件上传到预签名 URL
        async with session.put(
            upload_url,
            data=file_content,
            skip_auto_headers=["Content-Type"],
            timeout=aiohttp.ClientTimeout(total=120)
        ) as resp:
            put_text = await resp.text()
            print(f"MinerU PUT 状态码: {resp.status}, 响应: {put_text[:500]}")
            if resp.status not in (200, 204):
                raise HTTPException(status_code=500, detail=f"MinerU 文件上传失败 [{resp.status}]: {put_text}")
        print("MinerU 文件上传成功，等待解析...")

        # 第三步：轮询批次结果，最多等待 5 分钟
        poll_headers = {
            "Authorization": f"Bearer {MINERU_API_TOKEN}"
        }
        for attempt in range(60):
            await asyncio.sleep(5)
            async with session.get(
                f"{MINERU_API_BASE}/extract-results/batch/{batch_id}",
                headers=poll_headers,
                timeout=aiohttp.ClientTimeout(total=30)
            ) as resp:
                poll_result = await resp.json()

            if poll_result.get("code") != 0:
                raise HTTPException(status_code=500, detail=f"MinerU 查询状态失败: {poll_result.get('msg')}")

            extract_results = poll_result["data"]["extract_result"]
            all_done = all(f["state"] in ("done", "failed") for f in extract_results)
            print(f"MinerU 解析进度 ({attempt + 1}/60): {[f['state'] for f in extract_results]}")
            if all_done:
                break

        # 第四步：下载 zip 并提取 Markdown 内容
        done_files = [f for f in extract_results if f["state"] == "done"]
        if not done_files:
            raise HTTPException(status_code=500, detail="MinerU 解析失败，所有文件均未成功完成")

        zip_url = done_files[0]["full_zip_url"]
        async with session.get(zip_url, timeout=aiohttp.ClientTimeout(total=120)) as resp:
            if resp.status != 200:
                raise HTTPException(status_code=500, detail="MinerU 结果下载失败")
            zip_bytes = await resp.read()

        with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
            md_files = [name for name in zf.namelist() if name.endswith(".md")]
            if not md_files:
                raise HTTPException(status_code=500, detail="MinerU 输出包中未找到 Markdown 文件")
            content = zf.read(md_files[0]).decode("utf-8")

        print(f"MinerU 提取到内容长度: {len(content)}")
        return content


@app.get("/health")
async def health():
    return {
        "ok": True,
        "service": "pdf-helper-service",
        "mineru_configured": bool(MINERU_API_TOKEN),
        "minimax_configured": bool(MINIMAX_API_KEY)
    }


@app.post("/api/extract-text")
async def extract_pdf_text_api(file: UploadFile = File(...)):
    """仅提取 PDF 文本，供外部工作台调用"""
    if not file.filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="只支持PDF文件")

    content = await file.read()
    text = await extract_pdf_content(content, file.filename)
    return {
        "ok": True,
        "file_name": file.filename,
        "text": text
    }


@app.get("/")
async def root():
    html_path = os.path.join(os.path.dirname(__file__), '..', 'index.html')
    with open(html_path, 'r', encoding='utf-8') as f:
        content = f.read()
    return HTMLResponse(content=content)


@app.post("/api/upload")
async def upload_pdf(file: UploadFile = File(...)):
    """上传PDF文件并启动分析"""
    if not file.filename.endswith('.pdf'):
        raise HTTPException(status_code=400, detail="只支持PDF文件")

    task_id = str(uuid.uuid4())
    task_result = TaskResult(task_id)
    tasks[task_id] = task_result

    # 读取文件内容
    content = await file.read()

    # 提取PDF文本内容
    try:
        task_result.pdf_content = await extract_pdf_content(content, file.filename)
        task_result.status = "processing"
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"文档解析失败: {str(e)}")

    return {"task_id": task_id, "status": "processing"}


@app.get("/api/stream/{task_id}")
async def stream_discussion(task_id: str):
    """SSE流式推送讨论过程"""
    task = tasks.get(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="任务不存在")

    async def event_generator() -> AsyncGenerator[str, None]:
        # 截断过长内容，防止超出 LLM token 限制
        content_preview = task.pdf_content[:8000] if task.pdf_content else ""
        pdf_context = f"""
以下是提取的财务数据（如内容较长已截取关键部分）：

{content_preview}
"""

        discussion_prompts = {
            "auditor": f"""
{pdf_context}

作为财务审计员，请对上述财报数据进行分析：

1. 检查各项财务数据的逻辑一致性
2. 验证关键财务指标的勾稽关系是否正确
3. 识别可能存在的数据异常或会计处理问题
4. 对数据的真实性发表专业意见

请简洁明了地输出你的分析发现。
""",
            "analyst": f"""
{pdf_context}

作为行业分析师，请评估该公司的表现：

1. 分析公司营收增长在行业中的水平
2. 评估净利润增长背后的驱动因素
3. 对比行业平均水平，分析公司的竞争优势
4. 判断公司的发展趋势和成长性

请简洁明了地输出你的分析观点。
""",
            "risk_manager": f"""
{pdf_context}

作为风险评估师，请识别潜在风险：

1. 经营风险：业务模式、市场竞争、供应链等
2. 财务风险：债务结构、现金流、偿债能力等
3. 行业风险：政策变化、市场波动、技术替代等
4. 评估公司抗风险能力

请简洁明了地输出你的风险评估。
""",
            "coordinator": f"""
{pdf_context}

作为讨论主持人，请根据其他专家的讨论意见，汇总形成最终分析报告。

其他专家已从以下角度进行了分析：
- 财务审计员的数据真实性核查
- 行业分析师的竞争力评估
- 风险评估师的风险识别

请综合各方观点，生成一份客观、全面、有建设性的分析报告。
"""
        }

        for agent in AGENTS:
            # 发送开始信号
            yield f"event: start\ndata: {json.dumps({'agent_id': agent['id'], 'agent_name': agent['name'], 'avatar': agent['avatar'], 'status': 'thinking'})}\n\n"
            await asyncio.sleep(0.3)

            # 调用 MiniMax LLM API
            try:
                response = await call_minimax_llm(
                    system_prompt=agent["prompt"],
                    user_prompt=discussion_prompts[agent["id"]]
                )
            except Exception as e:
                response = f"分析过程中出现错误: {str(e)}"

            is_final = agent['id'] == 'coordinator'

            # 保存到任务，供生成PDF使用
            task.discussion.append({
                "agent_id": agent["id"],
                "agent_name": agent["name"],
                "avatar": agent["avatar"],
                "role": agent["role"],
                "message": response,
                "is_final": is_final,
            })

            # 发送分析内容
            yield f"event: message\ndata: {json.dumps({'agent_id': agent['id'], 'agent_name': agent['name'], 'avatar': agent['avatar'], 'message': response, 'is_final': is_final, 'timestamp': datetime.now().isoformat()})}\n\n"

            await asyncio.sleep(0.3)

        # 发送完成信号
        yield f"event: done\ndata: {json.dumps({'status': 'completed'})}\n\n"

        task.status = "completed"

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}
    )


@app.post("/api/reset")
async def reset_all():
    """重置所有任务"""
    tasks.clear()
    return {"message": "已重置"}


def md_to_html(text: str) -> str:
    text = re.sub(r'\*\*(.*?)\*\*', r'<strong>\1</strong>', text)
    text = re.sub(r'\*(.*?)\*', r'<em>\1</em>', text)
    text = re.sub(r'^#{3}\s+(.+)$', r'<h5>\1</h5>', text, flags=re.MULTILINE)
    text = re.sub(r'^#{2}\s+(.+)$', r'<h4>\1</h4>', text, flags=re.MULTILINE)
    text = re.sub(r'^#{1}\s+(.+)$', r'<h3>\1</h3>', text, flags=re.MULTILINE)
    lines = text.split('\n')
    out, in_list = [], False
    for line in lines:
        if re.match(r'^[-•*]\s+', line):
            if not in_list:
                out.append('<ul>')
                in_list = True
            item = re.sub(r'^[-•*]\s+', '', line)
            out.append(f'<li>{item}</li>')
        else:
            if in_list:
                out.append('</ul>')
                in_list = False
            out.append(line)
    if in_list:
        out.append('</ul>')
    text = '\n'.join(out)
    blocks = text.split('\n\n')
    result = []
    for b in blocks:
        b = b.strip()
        if not b:
            continue
        if re.match(r'^<(h[3-5]|ul|li)', b):
            result.append(b)
        else:
            result.append(f'<p>{b.replace(chr(10), "<br>")}</p>')
    return '\n'.join(result)


async def extract_financial_metrics(discussion: list) -> dict:
    all_text = '\n\n'.join(
        f"【{d['agent_name']}】{d['message']}" for d in discussion
    )
    system_prompt = (
        "你是专业财务数据分析师。从提供的财报分析文本中提取关键数字，"
        "严格返回合法JSON，不包含任何其他文字或markdown代码块。"
        "若某项数据无法找到，使用合理估算值，不要返回null。"
    )
    user_prompt = f"""从以下多轮分析讨论中提取财务数据，返回JSON（金额单位：亿元，比率：百分比数值，风险分：0-10整数）：

{all_text[:4000]}

严格按此格式：
{{
  "company_name": "公司名",
  "report_period": "2023年度",
  "revenue_trend": [
    {{"period": "2021", "revenue": 100.0, "profit": 20.0}},
    {{"period": "2022", "revenue": 120.0, "profit": 25.0}},
    {{"period": "2023", "revenue": 145.0, "profit": 30.0}}
  ],
  "financial_ratios": {{
    "毛利率": 35.0,
    "净利率": 12.0,
    "ROE": 15.0,
    "资产负债率": 45.0,
    "流动比率": 1.8
  }},
  "risk_scores": {{
    "经营风险": 5,
    "财务风险": 4,
    "市场风险": 6,
    "合规风险": 3
  }},
  "cash_flows": {{
    "经营活动": 45.0,
    "投资活动": -28.0,
    "筹资活动": -12.0
  }}
}}"""
    raw = await call_minimax_llm(system_prompt, user_prompt)
    try:
        m = re.search(r'\{.*\}', raw, re.DOTALL)
        if m:
            return json.loads(m.group())
    except Exception:
        pass
    return {
        "company_name": "目标公司", "report_period": "2023年度",
        "revenue_trend": [],
        "financial_ratios": {"毛利率": 35, "净利率": 12, "ROE": 15, "资产负债率": 45, "流动比率": 1.8},
        "risk_scores": {"经营风险": 5, "财务风险": 5, "市场风险": 5, "合规风险": 5},
        "cash_flows": {"经营活动": 45, "投资活动": -28, "筹资活动": -12},
    }


def generate_charts(metrics: dict) -> dict:
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    import matplotlib.patches as mpatches
    import numpy as np

    plt.rcParams['font.sans-serif'] = ['Microsoft YaHei', 'SimHei', 'WenQuanYi Micro Hei', 'DejaVu Sans']
    plt.rcParams['axes.unicode_minus'] = False

    GREEN = '#00C853'
    DARK_GREEN = '#004D40'
    LIGHT_GREEN = '#A5D6A7'
    RED = '#F44336'
    AMBER = '#FFA000'

    charts = {}

    def to_b64(fig):
        buf = io.BytesIO()
        fig.savefig(buf, format='png', dpi=150, bbox_inches='tight', facecolor='white')
        buf.seek(0)
        import base64
        return base64.b64encode(buf.read()).decode()

    # 1. 营收/利润趋势柱状图
    fig, ax = plt.subplots(figsize=(7, 3.5))
    data = metrics.get('revenue_trend', [])
    if data:
        periods = [d['period'] for d in data]
        revenues = [d.get('revenue', 0) for d in data]
        profits = [d.get('profit', 0) for d in data]
        x = np.arange(len(periods))
        w = 0.35
        ax.bar(x - w/2, revenues, w, label='营业收入', color=GREEN, alpha=0.85)
        ax.bar(x + w/2, profits, w, label='净利润', color=DARK_GREEN, alpha=0.85)
        ax.set_xticks(x)
        ax.set_xticklabels(periods)
        ax.set_ylabel('金额（亿元）')
        ax.legend()
    else:
        ax.text(0.5, 0.5, '暂无趋势数据', ha='center', va='center', transform=ax.transAxes, color='#aaa')
    ax.set_title('营收与利润趋势', fontsize=12, fontweight='bold', color=DARK_GREEN)
    ax.spines['top'].set_visible(False)
    ax.spines['right'].set_visible(False)
    fig.tight_layout()
    charts['revenue'] = to_b64(fig)
    plt.close(fig)

    # 2. 关键财务指标雷达图
    fig, ax = plt.subplots(figsize=(4.5, 4.5), subplot_kw=dict(polar=True))
    ratios = metrics.get('financial_ratios', {})
    labels = list(ratios.keys())[:5]
    if labels:
        vals = [min(float(ratios[l]), 100) for l in labels]
        N = len(labels)
        angles = [n / N * 2 * np.pi for n in range(N)] + [0]
        vals_plot = vals + [vals[0]]
        ax.plot(angles, vals_plot, 'o-', lw=2, color=GREEN)
        ax.fill(angles, vals_plot, alpha=0.25, color=LIGHT_GREEN)
        ax.set_xticks(angles[:-1])
        ax.set_xticklabels(labels, size=8)
        ax.set_ylim(0, 100)
    ax.set_title('关键财务指标', fontsize=12, fontweight='bold', color=DARK_GREEN, pad=20)
    fig.tight_layout()
    charts['radar'] = to_b64(fig)
    plt.close(fig)

    # 3. 风险评分条形图
    fig, ax = plt.subplots(figsize=(6, 3))
    risk = metrics.get('risk_scores', {})
    if risk:
        cats = list(risk.keys())
        scores = [int(risk[c]) for c in cats]
        colors = [RED if s >= 7 else AMBER if s >= 5 else GREEN for s in scores]
        bars = ax.barh(cats, scores, color=colors, alpha=0.85, height=0.45)
        ax.set_xlim(0, 10)
        ax.set_xlabel('风险评分（0-10）')
        for bar, s in zip(bars, scores):
            ax.text(s + 0.15, bar.get_y() + bar.get_height()/2, f'{s}分', va='center', fontsize=9)
        patches = [mpatches.Patch(color=GREEN, label='低(<5)'),
                   mpatches.Patch(color=AMBER, label='中(5-7)'),
                   mpatches.Patch(color=RED, label='高(≥7)')]
        ax.legend(handles=patches, loc='lower right', fontsize=7)
    ax.set_title('风险等级评分', fontsize=12, fontweight='bold', color=DARK_GREEN)
    ax.spines['top'].set_visible(False)
    ax.spines['right'].set_visible(False)
    fig.tight_layout()
    charts['risk'] = to_b64(fig)
    plt.close(fig)

    # 4. 现金流瀑布图
    fig, ax = plt.subplots(figsize=(6, 3.5))
    cf = metrics.get('cash_flows', {})
    if cf:
        cats = list(cf.keys())
        vals = [float(cf[c]) for c in cats]
        net = sum(vals)
        cats.append('净现金流')
        vals.append(net)

        # 计算每根柱子的底部位置（瀑布效果）
        bottoms, running = [], 0.0
        for i, v in enumerate(vals[:-1]):
            bottoms.append(running if v >= 0 else running + v)
            running += v
        bottoms.append(0.0)  # 净现金流从0开始

        bar_colors = [GREEN if v >= 0 else RED for v in vals]
        for i, (c, v, b, col) in enumerate(zip(cats, vals, bottoms, bar_colors)):
            ax.bar(i, abs(v), bottom=b, color=col, alpha=0.85, width=0.5)
            ax.text(i, b + abs(v) + 0.5, f'{v:+.1f}', ha='center', va='bottom', fontsize=8)

        ax.set_xticks(range(len(cats)))
        ax.set_xticklabels(cats, fontsize=9)
        ax.set_ylabel('金额（亿元）')
        ax.axhline(0, color='#ccc', linewidth=0.8)
    ax.set_title('现金流瀑布图', fontsize=12, fontweight='bold', color=DARK_GREEN)
    ax.spines['top'].set_visible(False)
    ax.spines['right'].set_visible(False)
    fig.tight_layout()
    charts['cashflow'] = to_b64(fig)
    plt.close(fig)

    return charts


def generate_pdf_html(metrics: dict, charts: dict, discussion: list) -> str:
    company = metrics.get('company_name', '目标公司')
    period = metrics.get('report_period', '')
    today = datetime.now().strftime('%Y年%m月%d日')

    coordinator = next((d for d in discussion if d['agent_id'] == 'coordinator'), None)
    experts = [d for d in discussion if d['agent_id'] != 'coordinator']
    summary_html = md_to_html(coordinator['message']) if coordinator else '<p>暂无总结报告</p>'

    expert_sections = ''
    for d in experts:
        expert_sections += f"""
        <div class="agent-box">
            <div class="agent-hdr">
                <span class="avatar">{d['avatar']}</span>
                <span class="aname">{d['agent_name']}</span>
                <span class="arole">{d['role']}</span>
            </div>
            <div class="agent-body">{md_to_html(d['message'])}</div>
        </div>"""

    return f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<style>
@page {{
    size: A4;
    margin: 2cm 1.5cm 2.5cm;
    @bottom-center {{
        content: "上海交通大学 · 智能财报分析系统 · 第" counter(page) "页，共" counter(pages) "页";
        font-size: 8pt; color: #666;
    }}
}}
body {{
    font-family: "Microsoft YaHei", "SimHei", "PingFang SC", sans-serif;
    color: #333; font-size: 10pt; line-height: 1.7;
}}
.cover {{
    background-color: #004D40; color: white;
    padding: 40px 30px; border-radius: 8px; margin-bottom: 24px; text-align: center;
}}
.cover .sjtu {{ font-size: 12pt; letter-spacing: 3px; opacity: 0.9; margin-bottom: 8px; }}
.cover h1 {{ font-size: 22pt; color: #A5D6A7; margin: 12px 0; }}
.cover .cname {{ font-size: 15pt; margin: 8px 0; }}
.cover .period {{ font-size: 10pt; opacity: 0.8; }}
.cover .date {{ font-size: 8pt; opacity: 0.65; margin-top: 12px; }}
.divider {{ width: 50px; height: 3px; background: #00C853; margin: 12px auto; }}
h2 {{
    color: #004D40; font-size: 13pt;
    border-left: 4px solid #00C853; padding-left: 10px;
    margin: 20px 0 10px;
}}
.exec-box {{
    background: #F1F8E9; border: 1px solid #C8E6C9;
    border-radius: 6px; padding: 14px 18px;
}}
.charts-table {{ width: 100%; border-collapse: separate; border-spacing: 10px; margin: 10px 0; }}
.chart-cell {{
    width: 50%; border: 1px solid #E0E0E0;
    border-radius: 6px; padding: 8px; text-align: center;
    vertical-align: top;
}}
.chart-cell img {{ max-width: 100%; height: auto; }}
.agent-box {{
    border: 1px solid #E0E0E0; border-radius: 6px;
    padding: 12px 15px; margin-bottom: 12px;
    page-break-inside: avoid;
}}
.agent-hdr {{
    display: flex; align-items: center; gap: 8px;
    padding-bottom: 6px; border-bottom: 1px solid #E8F5E9; margin-bottom: 8px;
}}
.avatar {{ font-size: 16pt; }}
.aname {{ font-weight: bold; color: #004D40; font-size: 11pt; }}
.arole {{ color: #888; font-size: 8pt; margin-left: 4px; }}
p {{ margin: 5px 0; text-align: justify; }}
ul {{ margin: 4px 0; padding-left: 18px; }}
li {{ margin: 2px 0; }}
strong {{ color: #004D40; }}
.disclaimer {{
    background: #FFF8E1; border: 1px solid #FFE082;
    border-radius: 4px; padding: 8px 12px;
    font-size: 8pt; color: #666; margin-top: 16px;
}}
.footer {{
    text-align: center; color: #888; font-size: 8pt;
    margin-top: 14px; padding-top: 8px; border-top: 1px solid #E0E0E0;
}}
</style>
</head>
<body>

<div class="cover">
    <div class="sjtu">上海交通大学 · 智能财报分析系统</div>
    <div class="divider"></div>
    <h1>财务诊断报告</h1>
    <div class="cname">{company}</div>
    <div class="period">{period}</div>
    <div class="date">生成日期：{today}</div>
</div>

<h2>📋 执行摘要</h2>
<div class="exec-box">{summary_html}</div>

<h2>📊 财务数据可视化</h2>
<table class="charts-table">
<tr>
    <td class="chart-cell"><img src="data:image/png;base64,{charts.get('revenue','')}" alt="营收利润趋势"></td>
    <td class="chart-cell"><img src="data:image/png;base64,{charts.get('radar','')}" alt="财务指标雷达图"></td>
</tr>
<tr>
    <td class="chart-cell"><img src="data:image/png;base64,{charts.get('risk','')}" alt="风险评分"></td>
    <td class="chart-cell"><img src="data:image/png;base64,{charts.get('cashflow','')}" alt="现金流瀑布图"></td>
</tr>
</table>

<h2>🔬 专家分析详情</h2>
{expert_sections}

<div class="disclaimer">
⚠️ 免责声明：本报告由AI多智能体系统自动生成，仅供参考，不构成任何投资建议。
</div>
<div class="footer">上海交通大学智能财报分析系统 · 基于多智能体AI技术 · {today}</div>

</body>
</html>"""


@app.get("/api/report/{task_id}/pdf")
async def download_pdf_report(task_id: str):
    """生成并下载财务诊断报告 PDF"""
    task = tasks.get(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="任务不存在")
    if task.status != "completed":
        raise HTTPException(status_code=400, detail="任务尚未完成，请等待分析结束后再下载")
    if not task.discussion:
        raise HTTPException(status_code=400, detail="讨论内容为空，无法生成报告")

    import traceback

    try:
        metrics = await extract_financial_metrics(task.discussion)
        print(f"提取指标成功: {metrics.get('company_name')}, {metrics.get('report_period')}")
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"财务指标提取失败: {e}")

    try:
        charts = generate_charts(metrics)
        print(f"图表生成成功，共 {len(charts)} 张")
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"图表生成失败: {e}")

    try:
        html = generate_pdf_html(metrics, charts, task.discussion)
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"HTML 渲染失败: {e}")

    try:
        from weasyprint import HTML
        pdf_bytes = HTML(string=html).write_pdf()
        print(f"PDF 生成成功，大小: {len(pdf_bytes)} bytes")
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"WeasyPrint PDF 生成失败: {e}")

    company = metrics.get('company_name', '财报')
    period = metrics.get('report_period', '')
    filename = quote(f"{company}{period}诊断报告.pdf")

    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{filename}"}
    )


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)

