# Marketing-Assistant

本体营销 Agent 的复现。开发依据是 docs/implementation-plan.md，选型理由和实测在 docs/landing-plan.md。

## 命令

第一次用先装依赖、下载组件（Fuseki、Ontop、JDBC 驱动，放在 .local/tools/）：`pnpm install`，`pnpm tools:fetch`。

| 命令 | 作用 |
|---|---|
| `pnpm stack:up`、`stack:down`、`stack:status` | 起停 PostgreSQL、Fuseki、Ontop。库是空的时先生成默认数据 |
| `pnpm data:generate` | 重新生成合成数据，替换原有业务表，并重启 Ontop。可带 `--customers 1000000 --seed 42 --as-of 2026-12-28`，默认 10 万客户 |
| `pnpm data:check` | 数据质量检查，结果写进 app.dq_result，有不合格时退出码为 1 |
| `pnpm typecheck` | 类型检查 |
| `pnpm test:unit` | 单元测试，不需要起进程 |
| `pnpm test` | 全部测试，要先 `pnpm stack:up` |
| `pnpm exec vitest run --project integration reconcile` | 只跑一个集成测试文件 |

改了 ontology/ 下的文件，要 `pnpm stack:down` 再 `pnpm stack:up` 才生效。日志在 .local/run/ 和 .local/pg/。

## 结构

- 五个进程，都只监听 127.0.0.1：PostgreSQL（实例层）、Fuseki（语义层）、Ontop（推理引擎）、Node 服务、坐席页面。后两个还没有写
- 口径写在 rules/ 的 YAML 里（M1 起）；build/ 下都是生成物，不手改
- test/oracle.ts 是 20 个活动口径的手写 SQL，独立于本体和规则，用来核对结果。改了活动口径要同步改它

## 规矩

- 代码只用 TypeScript。不引入 Pellet、Openllet、SWRL、Dify
- 模型不写查询；客户号只由会话注入
- 只用合成数据。DEEPSEEK_API_KEY 只从 .env.local 读，不打印、不提交
- docs/spike/ 是实验证据，不改
- 新加一种条件写法，先加对账用例。对账的 SQL 手写，不从绑定生成
- 活动的权益、披露语、起止日期在 ontology/campaigns.ttl 和 campaign_docs/ 里各有一份，要逐字一致，有测试管着

## 踩过的坑

见 docs/implementation-plan.md 第 17 节；新踩到的写在这里：

- 一个属性只能有一个 rdfs:domain。写两个，Ontop 会把两边的记录都算成同时属于两个类
- pg 默认把 DATE 转成本地时区的 Date 对象。连接一律用 src/db/client.ts，它按字符串取回
- Java 进程退出途中 ps 已经看不到它的命令行，端口却还没放开。判断停没停要看 pid 和端口
