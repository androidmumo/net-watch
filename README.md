# net-watch

家庭网络质量监控。内网自用，无登录。目标（ICMP / TCP / HTTP / DNS）全部在网页里增删改，不用改配置文件；断了网、网络抖动时它记录样本、判定状态，并把告警推给 Hermes Agent / Telegram / 任意 webhook。

- 后端：零依赖 Node ≥ 22.5（`node:http` + 内置 `node:sqlite`）
- 前端：Vue 3 + ECharts，构建后由后端统一托管
- 镜像：`androidmumo/net-watch`（amd64 / arm64）

## 快速开始

### docker compose（推荐）

```bash
mkdir -p ~/net-watch && cd ~/net-watch
curl -fsSLO https://raw.githubusercontent.com/androidmumo/net-watch/main/docker-compose.yml
docker compose up -d
```

打开 `http://<host>:8000`。所有数据都在 `./data`（配置 + SQLite），容器可随意重建升级。

### docker run

```bash
docker run -d --name net-watch --restart unless-stopped \
  -p 8000:8000 \
  -v $(pwd)/data:/app/data \
  -e TZ=Asia/Shanghai \
  androidmumo/net-watch:latest
```

> ICMP 探测需要原始套接字权限，容器默认以 root 运行即可；若改成非 root 用户，需要自行给 `ping` 加 `cap_net_raw`。

## 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PORT` | `8000` | HTTP 端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `DATA_DIR` | `/app/data`（本地为 `server/data`） | 数据库、`config.json`、日志目录，**必须挂卷** |
| `PUBLIC_DIR` | `/app/public` | 前端静态目录 |
| `APP_VERSION` | `dev` | 页脚显示的版本号，镜像构建时注入 |
| `TZ` | `Asia/Shanghai` | 时区（影响所有时间显示） |
| `PING_BIN` | `ping` | ICMP 使用的可执行文件路径 |
| `NOTIFY_HERMES_URL` | 空 | 覆盖设置页里的 Hermes webhook 地址 |
| `NOTIFY_HERMES_SECRET` | 空 | 覆盖 Hermes webhook 密钥 |
| `NOTIFY_TELEGRAM_TOKEN` / `NOTIFY_TELEGRAM_CHAT` | 空 | 覆盖 Telegram 通道 |
| `DASHBOARD_URL` | 空 | 告警文本里附带的面板地址 |
| `PROBE_INTERVAL` | 空 | 覆盖默认探测间隔（毫秒，目标可单独设） |

环境变量只覆盖**通知相关和端口**这类部署参数；阈值、保留策略等都在设置页改，存进 `<DATA_DIR>/config.json`。

## 监控目标

四种探测方式，可在「监控目标」页添加、编辑、排序、启停、单点测试：

- `icmp`：`ping`，抓延迟、丢包、抖动
- `tcp`：连 `host:port` 测握手耗时（想测某个服务/端口是否活着）
- `http`：发请求看状态码 + 总耗时（可验证具体页面/接口）
- `dns`：解析域名耗时（排查 DNS 卡顿）

每个目标可单独设置探测间隔、超时、期望值（HTTP 状态码 / 期望解析结果）。

## 判定逻辑

滚动窗口（默认最近 10 个样本）里统计：

| 参数 | 默认 | 含义 |
| --- | --- | --- |
| `alertAfterFails` | 3 | 连续失败 N 次 → 离线（一次抖动不报警） |
| `recoverAfterOk` | 2 | 连续成功 N 次 → 恢复（防止反复横跳） |
| `lossPctWarn` | 30 | 窗口丢包率 ≥ 该值 → 降级（网络质量下降） |
| `latencyWarnMs` | 0 | 窗口平均延迟 ≥ 该值 → 降级，0 = 不启用 |

改阈值/改目标配置都会重置判定状态，避免用旧样本误判。事件在「告警事件」页按时间线展示，可手动确认（ack）。

## 通知

三条通道，可同时开：

1. **Hermes Agent webhook**（推荐，能顺带让 Agent 分析原因）
   - 请求：`POST <url>`，头 `X-Webhook-Timestamp`、`X-Webhook-Signature-V2 = HMAC-SHA256(secret, "<ts>.<body>")`
   - payload `event_type` 固定为 `net_watch.alert`，`kind` 为 `offline` / `degraded` / `recovered` / `still_offline` / `test`
   - Hermes 侧建路由：
     ```bash
     hermes webhook subscribe net-watch \
       --events "net_watch.alert" \
       --prompt "家庭网络告警：{title}\n{text}\n请判断原因并告诉我该检查什么。" \
       --deliver telegram --deliver-chat-id <你的chat_id> --mirror-to-session
     ```
     然后把路由 URL（`http://<hermes-host>:8644/webhooks/net-watch`）和密钥填进设置页。
   - 只想原样转发、不花 LLM 额度：加 `--deliver-only`。
2. **Telegram Bot**：填 botToken + chatId（机器能上外网时可直接推，不经过 Hermes）
3. **通用 webhook**：任意 POST JSON 的服务（钉钉/飞书需自备中转），可自定义额外 header

附带防轰炸：`cooldownSeconds` 冷却（同目标同状态）、`renotifyMinutes` 持续离线的重复提醒、以及「发送测试通知」按钮 + 通知发送日志。

## 数据与保留

- `<DATA_DIR>/net-watch.db`：SQLite（原始样本、分钟聚合、事件、通知日志、目标配置）
- `<DATA_DIR>/config.json`：设置页的配置（**含密钥，注意权限**）
- 保留策略（设置页可调）：原始样本 24h、分钟聚合 30 天、事件 180 天、通知日志 30 天，超期自动清理
- 概览页支持导出 CSV（`/api/export.csv`）

## 开发

```bash
# 后端（Node ≥ 22.5，零依赖）
cd server && PORT=8123 npm start

# 前端热更新（另开一个终端；/api 已代理到 8123）
cd client && npm install && npm run dev   # http://localhost:5174
```

构建产物直接落到 `server/public`：

```bash
npm --prefix client ci && npm --prefix client run build
# 或不带 docker 的整包
APP_VERSION=dev node server/index.js
```

## 升级

```bash
docker compose pull && docker compose up -d
```

页脚显示 `APP_VERSION`，等于 Release tag；看到版本号变了就是新镜像生效。

## API 一览

无鉴权，仅限内网。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 健康检查（容器 HEALTHCHECK 用） |
| GET | `/api/state` | 全量状态快照（目标 + 当前指标 + 配置） |
| GET/POST | `/api/targets` | 列表 / 新建 |
| PATCH/DELETE | `/api/targets/:id` | 修改 / 删除 |
| POST | `/api/targets/reorder` | 排序 |
| POST | `/api/targets/:id/probe` | 立即探测一次 |
| GET | `/api/targets/:id/history` | 历史样本（`range=5m\|30m\|1h\|6h\|24h\|7d`） |
| GET | `/api/incidents` | 告警事件列表 |
| POST | `/api/incidents/:id/ack` | 确认事件 |
| GET/PATCH | `/api/settings` | 读（密钥打码）/ 改设置 |
| GET | `/api/notify/log` | 通知发送日志 |
| POST | `/api/notify/test` | 发送测试通知 |
| GET | `/api/export.csv` | 导出样本 CSV |

## 目录结构

```
client/            Vue 3 前端（vite 构建，产物直接输出到 server/public）
server/index.js    入口（HTTP 服务 + 静态托管）
server/src/        probe(探测) monitor(判定/聚合) store(SQLite) api(路由) settings(配置) notifier(通知)
```
