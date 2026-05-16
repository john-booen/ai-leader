# 联网数据 API 接入方案

## 1. 目标
为尽调工作台补齐“联网数据”能力，重点覆盖：
1. 公司主体与工商信息
2. 股权结构与穿透关系
3. 融资信息与投资方画像
4. 法律诉讼、行政处罚、失信与执行风险
5. 新闻舆情、官网信息、行业政策、竞品动态
6. 知识产权与技术壁垒

---

## 2. 推荐 API 组合

### 2.1 MVP 组合（优先落地）
1. `企查查开放平台`
   - 用途：工商、股权、司法、经营风险、对外投资、融资核查
   - 角色：结构化企业数据库主源
2. `IT桔子 API`
   - 用途：融资事件、投资方、赛道融资动态
   - 角色：一级市场融资信息补充源
3. `Tavily Search API`
   - 用途：全网网页、官网、新闻、政策、研究报告、负面舆情检索
   - 角色：公开网页搜索主源

### 2.2 增强组合（后续升级）
4. `智慧芽开放平台`
   - 用途：专利、技术路线、侵权与知识产权分析
   - 角色：技术型项目知识产权增强源

---

## 3. 推荐映射关系

| 尽调字段 | 推荐主 API | 备用/补充 | 优先级 |
|---|---|---|---|
| 公司主体信息 | 企查查 | Tavily（官网/新闻交叉验证） | P0 |
| 股东结构/实控人/穿透 | 企查查 | 无 | P0 |
| 对外投资/分支机构 | 企查查 | 无 | P0 |
| 融资轮次/金额/投资方 | 企查查 + IT桔子 | Tavily（新闻佐证） | P0 |
| 裁判文书/被执行/失信 | 企查查 | Tavily（新闻/公告补充） | P0 |
| 行政处罚/经营异常 | 企查查 | Tavily | P0 |
| 公司官网/产品页 | Tavily | 无 | P1 |
| 负面舆情/新闻报道 | Tavily | 无 | P1 |
| 行业政策/法规 | Tavily | 无 | P1 |
| 竞品动态/行业报道 | Tavily + IT桔子 | 无 | P1 |
| 专利/软著/知识产权 | 智慧芽 | 企查查 | P2 |

---

## 4. 建议接入方式

### 4.1 不直接暴露第三方 API 给前端
统一由后端聚合，前端只调用工作台后端。

原因：
1. 避免密钥泄露
2. 便于做重试、限流、缓存、审计
3. 便于统一证据结构与报告输出
4. 后续替换供应商时不影响前端

### 4.2 建议拆成 4 类 Provider
1. `company_registry_provider`
   - 推荐：`qcc`
2. `funding_provider`
   - 推荐：`itjuzi`
3. `web_search_provider`
   - 推荐：`tavily`
4. `ip_provider`
   - 推荐：`zhihuiya`

---

## 5. 当前项目建议的统一返回结构

当前后端 `analysis-engine.js` 已支持 `WEB_SEARCH_PROVIDER=custom`，建议 custom 聚合服务统一返回如下结构：

```json
{
  "results": [
    {
      "title": "安徽某科技有限公司融资信息",
      "snippet": "公司于2025年完成A轮融资，投资方为XX基金。",
      "url": "https://example.com/item/123",
      "source": "web",
      "source_name": "企查查",
      "provider": "qcc",
      "category": "funding",
      "query": "安徽某科技 融资 轮次",
      "published_at": "2025-11-03"
    }
  ]
}
```

字段说明：

| 字段 | 含义 | 是否必填 |
|---|---|---|
| `title` | 结果标题 | 是 |
| `snippet` | 结果摘要 | 否 |
| `url` | 来源链接或可追溯定位地址 | 是 |
| `source` | 大类来源，建议固定为 `web` / `database` / `official` | 否 |
| `source_name` | 来源平台名，如企查查、IT桔子、官网 | 强烈建议 |
| `provider` | 技术提供方标识，如 `qcc` / `itjuzi` / `tavily` | 强烈建议 |
| `category` | 数据分类，如 `company_profile` / `equity` / `funding` / `legal` / `news` | 强烈建议 |
| `query` | 本条结果对应的查询词 | 强制建议 |
| `published_at` | 发布时间/抓取到的数据时间 | 强烈建议 |

---

## 6. 建议的 custom 聚合服务协议

### 6.1 请求体

```json
{
  "scenario": "due_diligence",
  "queries": [
    "公司全称 工商",
    "公司全称 融资 轮次",
    "公司全称 法务 诉讼"
  ],
  "max_results": 12
}
```

### 6.2 返回体

```json
{
  "results": [
    {
      "title": "示例标题",
      "snippet": "示例摘要",
      "url": "https://example.com/a",
      "source": "database",
      "source_name": "企查查",
      "provider": "qcc",
      "category": "equity",
      "query": "示例查询词",
      "published_at": "2026-04-18"
    }
  ],
  "errors": [
    "query=公司全称 行政处罚 => 命中为空"
  ]
}
```

### 6.3 后端兼容要求
1. `results` 与 `items` 二选一即可
2. 单条结果至少要有 `title/url`
3. 如果第三方返回无摘要，也要保证 `url` 与 `query`
4. 查询失败必须回填 `errors`

---

## 7. 落地优先级

### Phase 1
1. 接 `Tavily`
2. 接 `企查查`
3. 先做后端聚合服务
4. 工作台继续复用 `WEB_SEARCH_PROVIDER=custom`

### Phase 2
1. 补 `IT桔子`
2. 按 `funding` 分类并入证据链
3. 报告附件增加“融资事件检索摘要”

### Phase 3
1. 补 `智慧芽`
2. 加入技术壁垒/专利章节增强

---

## 8. 当前项目建议的环境变量命名

建议在聚合服务侧使用：

```env
QCC_API_KEY=
ITJUZI_API_KEY=
TAVILY_API_KEY=
ZHIHUIYA_API_KEY=
```

当前工作台后端保持：

```env
WEB_SEARCH_PROVIDER=custom
WEB_SEARCH_API_URL=http://your-aggregator/search
WEB_SEARCH_API_KEY=
```

说明：
1. 工作台后端只认一个 `custom` 聚合入口
2. 第三方 Key 不建议散落在工作台后端，最好集中在聚合服务

---

## 9. 结论

对当前尽调项目，推荐顺序很明确：
1. 先接 `企查查` 解决股权、工商、诉讼、行政风险
2. 再接 `IT桔子` 补融资与一级市场信息
3. 用 `Tavily` 解决官网、新闻、政策、舆情、行业资料
4. 若项目偏硬科技，再补 `智慧芽`

在工程上，不建议让工作台分别直连多个 API。最佳实践是：
1. 工作台后端只接一个 `custom` 聚合搜索入口
2. 聚合服务内部再路由到 `企查查 / IT桔子 / Tavily / 智慧芽`
3. 最终统一输出标准证据结构，直接喂给报告生成链路

最小可运行示例目录：
`search-aggregator/`
