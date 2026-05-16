# 联网检索聚合服务（最小示例）

这个目录提供一个独立的 `custom` 聚合服务示例，目标是给尽调工作台后端的：

```env
WEB_SEARCH_PROVIDER=custom
WEB_SEARCH_API_URL=http://localhost:3010/search
```

直接提供统一的搜索入口。

---

## 1. 当前能力

当前最小示例已包含：
1. `Tavily` 真正可用的网页检索接入
2. `企查查` 官方签名接入骨架
3. 统一返回工作台需要的 `results` 结构
4. `/health` 健康检查
5. `/search` 搜索入口
6. 内存缓存，避免同一公司短时间内重复消耗额度

说明：
1. `Tavily` 只要填 API Key 就能直接使用
2. `企查查` 当前按官方 `AppKey + SecretKey + Timespan + Token(MD5大写)` 方式签名
3. 当前默认接的是企业模糊搜索，法务风险查询额外预留了风险概览接口

---

## 2. 启动方式

在当前目录执行：

```powershell
npm install
Copy-Item .env.example .env
npm start
```

默认启动地址：

```text
http://localhost:3010
```

健康检查：

```text
GET http://localhost:3010/health
```

---

## 3. `.env` 配置

最小可用配置：

```env
PORT=3010
TAVILY_API_KEY=你的TavilyKey
ENABLE_TAVILY=true
ENABLE_QCC=false
```

如果要给工作台后端调用时加鉴权，可以再填：

```env
AGGREGATOR_API_KEY=your-secret
```

然后在工作台后端 `backend/.env` 配置：

```env
WEB_SEARCH_PROVIDER=custom
WEB_SEARCH_API_URL=http://localhost:3010/search
WEB_SEARCH_API_KEY=your-secret
```

建议同时把工作台 `api-services.json` 的 `web_search.provider` 改为 `custom`，`web_search.api_url` 指向聚合服务的 `/search`。

---

## 4. 请求协议

工作台后端会按类似下面的格式调用：

```json
{
  "scenario": "due_diligence",
  "queries": [
    "某公司 工商",
    "某公司 融资 轮次",
    "某公司 法务 诉讼"
  ],
  "max_results": 12
}
```

返回格式：

```json
{
  "results": [
    {
      "title": "示例标题",
      "snippet": "示例摘要",
      "url": "https://example.com/item",
      "source": "web",
      "source_name": "example.com",
      "provider": "tavily",
      "category": "legal",
      "query": "某公司 法务 诉讼",
      "published_at": "2026-04-18"
    }
  ],
  "errors": []
}
```

---

## 5. 企查查如何接

当前示例中的 `企查查` 逻辑已经切到官方签名模式：

```env
QCC_APP_KEY=
QCC_SECRET_KEY=
QCC_FUZZY_SEARCH_URL=https://api.qichacha.com/FuzzySearch/GetList
QCC_RISK_SCAN_URL=https://api.qichacha.com/ECIInfoOverview/GetInfo
QCC_COMPANY_DETAIL_URL=
QCC_FUNDING_URL=
QCC_NEWS_URL=
ENABLE_QCC=true
```

当前签名方式：

```text
Token = MD5(AppKey + Timespan + SecretKey).toUpperCase()
```

请求头默认发送：

```text
AppKey: <QCC_APP_KEY>
Timespan: <unix timestamp 秒>
Token: <md5 uppercase>
```

默认查询方式：
1. 企业查询走 `GET /FuzzySearch/GetList?key=公司名`
2. 风险类查询额外尝试 `GET /ECIInfoOverview/GetInfo?key=公司名`
3. 如果你的套餐开放了主体详情、融资、新闻接口，可以分别填 `QCC_COMPANY_DETAIL_URL / QCC_FUNDING_URL / QCC_NEWS_URL`

当前代码里已经把常见返回字段做了一轮兼容：
1. `results/items/Result/Data/data`
2. `Name/title/CompanyName`
3. `Url/url`
4. 当接口返回单对象而不是数组时，会自动尝试汇总成一条结构化摘要

如果你的套餐接口路径或返回结构不同，就主要改这几个函数：
1. `searchQccFuzzy()`
2. `searchQccRisk()`
3. `normalizeQccRows()`
4. `normalizeQccRiskOverview()`

---

## 6. 推荐联调顺序

1. 先只开 `Tavily`
2. 把工作台后端改成 `WEB_SEARCH_PROVIDER=custom`
3. 先跑通报告里“联网数据”面板显示
4. 再接入 `企查查`
5. 最后补 `IT桔子` 或 `智慧芽`

---

## 7. 后续建议

如果你准备把这套真的用于生产，下一步建议补：
1. Provider 超时与重试
2. 结果打分与来源优先级
3. 查询审计日志
4. 多 provider 并发执行
5. 将企查查结果按 `company_profile / equity / funding / legal / news` 做更细颗粒落库
6. `IT桔子` / `智慧芽` 二级适配器
