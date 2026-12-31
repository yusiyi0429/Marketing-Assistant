# Marketing-Assistant

银行客户经理的营销助手：告诉客户经理，这位客户适合哪个活动、为什么适合、怎么开口。

适不适合由本体和规则判定，每条结论都带逐条件的证据。大模型只负责起草口径和写话术，不参与判定，也不写查询。

全部使用合成数据：默认 10 万位客户，20 个活动。

## 有什么

- **客户经理工作台**：主动联系，从活动的名单里挑客户，看推荐、证据和话术；客户来问，照金额、期限和能接受的波动找产品。助手只能提议动作，客户经理确认了才写库。
- **本体页面**（`/ontology`）：每个类、关系、函数、动作的定义、出处、用在哪里。
- **口径流水线**：从活动文档起草口径，人评审后存成发布，可以切换和回滚。

## 怎么跑

需要 Node 24、pnpm 12、Java 21、PostgreSQL 18，用 [mise](https://mise.jdx.dev) 可以一次装好。对话用的是 DeepSeek，先在 `.env.local` 里写一行 `DEEPSEEK_API_KEY=你的密钥`。

```bash
mise install
pnpm install
pnpm tools:fetch   # 下载 Fuseki、Ontop 和 JDBC 驱动
pnpm stack:up      # 起数据库和两个引擎，第一次会生成数据
pnpm dev
```

打开 <http://127.0.0.1:5173>，本体页面在 <http://127.0.0.1:5173/ontology>。

也可以用容器，见 [compose.yaml](compose.yaml) 开头的说明。应用没有登录，不要直接对外开放；要放到服务器上，用 [compose.server.yaml](compose.server.yaml) 在前面加 HTTPS 和整站口令。

## 怎么组成的

| 部分 | 用什么 | 在哪里 |
|---|---|---|
| 语义层 | Apache Jena Fuseki | `ontology/` |
| 规则和函数 | YAML，编译成 Ontop 的规则和查询 | `rules/`、`functions/` |
| 动作 | YAML，业务数据唯一的写入口 | `actions/` |
| 推理引擎 | Ontop，查询改写成 SQL，由 PostgreSQL 执行 | `src/engine/` |
| 助手和服务 | TypeScript、Hono、DeepSeek | `src/` |
| 页面 | React、shadcn/ui | `web/` |

全部命令见 [CLAUDE.md](CLAUDE.md)，设计和实测数据见[实施计划](docs/implementation-plan.md)，选型理由见[落地方案](docs/landing-plan.md)。

## 协议

[MIT](LICENSE)。`web/src/fonts/` 里的字体用 [OFL](web/src/fonts/OFL.txt)，`web/src/ui/` 的组件源码来自 [shadcn/ui](https://ui.shadcn.com)（MIT）。
