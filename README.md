# Marketing-Assistant

银行客户经理的营销助手：告诉客户经理，这位客户适合哪个活动、为什么适合、怎么开口。

适不适合由本体和规则判定，每条结论都带逐条件的证据。大模型只负责起草口径、从活动文档里抽本体的候选、写话术和答客户经理的追问，不参与判定，也不写查询。

全部使用合成数据：默认 10 万位客户，20 个活动。

## 有什么

**客户经理工作台**（`/`）

- **今天**：先联系谁。约好的在前，再是 30 天内有钱到期的；也可以从活动的名单里挑。
- **主动联系**：分准备、通话、结束三步。一屏里有推荐的活动、符合的条件、要念的话和客户可能会问的。
- **客户来问**：照金额、多久要用和能接受的波动找产品，画在时间轴上，不合适的写明原因。
- 助手只能提议动作，客户经理确认了才写库。

**本体平台**（`/ontology`）

- **抽取**：从表结构、现有口径和活动文档抽出本体的候选，由人采纳、合并或驳回，看过要写的行才写进文件。
- **本体**：关系图看类和活动怎么连，影响图看改一处会动到哪些活动。定义可以在页面上改。
- **函数和动作**：怎么算、全部客户的分布、用在哪里，可以拿一位客户试算。客群的门槛可以拖着看人数。
- **发布**：改动要提交、由另一个人复核，才能启用。复核时看得到每处改动动到了谁，以前的发布可以回滚。

**命令行**：从活动文档起草口径，批量圈客，重放以前的推荐，规则、起草、对话的回归。

## 怎么跑

需要 Node 24、pnpm 12、Java 21、PostgreSQL 18，用 [mise](https://mise.jdx.dev) 可以一次装好。对话用的是 DeepSeek，先在 `.env.local` 里写一行 `DEEPSEEK_API_KEY=你的密钥`。

```bash
mise install
pnpm install
pnpm tools:fetch   # 下载 Fuseki、Ontop 和 JDBC 驱动
pnpm stack:up      # 起数据库和两个引擎，第一次会生成数据
pnpm dev
```

打开 <http://127.0.0.1:5173>，本体平台在 <http://127.0.0.1:5173/ontology>。两边都是选一个名字签入，没有口令。

也可以用容器，见 [compose.yaml](compose.yaml) 开头的说明。应用自己没有登录口令，不要直接对外开放；要放到服务器上，用 [compose.server.yaml](compose.server.yaml) 在前面加 HTTPS 和整站口令。发布好的镜像在 `ghcr.io/yusiyi0429/`，只有 linux/amd64，用法见 [compose.release.yaml](compose.release.yaml) 开头的说明。

## 怎么组成的

| 部分 | 用什么 | 在哪里 |
|---|---|---|
| 语义层 | Apache Jena Fuseki | `ontology/` |
| 规则和函数 | YAML，编译成 Ontop 的规则和查询 | `rules/`、`functions/` |
| 动作 | YAML，业务数据唯一的写入口 | `actions/` |
| 推理引擎 | Ontop，查询改写成 SQL，由 PostgreSQL 执行 | `src/engine/` |
| 助手和服务 | TypeScript、Hono、DeepSeek | `src/` |
| 本体平台的后端 | 抽候选、改定义、算影响、复核发布 | `src/extract/`、`src/platform/` |
| 页面 | React、shadcn/ui | `web/` |
| 测试和回归 | Vitest，用手写 SQL 核对圈客结果 | `test/`、`evals/` |

全部命令见 [CLAUDE.md](CLAUDE.md)，设计和实测数据见[实施计划](docs/implementation-plan.md)，选型理由见[落地方案](docs/landing-plan.md)。

## 协议

[MIT](LICENSE)。`web/src/fonts/` 里的字体用 [OFL](web/src/fonts/OFL.txt)，`web/src/ui/` 的组件源码来自 [shadcn/ui](https://ui.shadcn.com)（MIT）。
