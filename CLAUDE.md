# Marketing-Assistant

本体营销 Agent 的复现。开发依据是 docs/implementation-plan.md，选型理由和实测在 docs/landing-plan.md。

## 命令

第一次用先装依赖、下载组件（Fuseki、Ontop、JDBC 驱动，放在 .local/tools/）：`pnpm install`，`pnpm tools:fetch`。

| 命令 | 作用 |
|---|---|
| `pnpm stack:up`、`stack:down`、`stack:status` | 起停 PostgreSQL、Fuseki、Ontop。库是空的时先生成默认数据，再把工作目录存成第一个发布 |
| `pnpm release:create --use` | 检查 ontology/ 和 rules/，通过了存成一个发布并切过去。不带 `--use` 只存不切 |
| `pnpm release:use <发布号> --as-of 2027-01-01`、`release:list` | 切换发布或基准日，回滚也用它；列出全部发布 |
| `pnpm batch:run` | 批量圈客，结果写进 app.match，接着打印规则体检 |
| `pnpm customer:evaluate <客户号>` | 一位客户该推荐什么，逐条件的证据。加 `--campaign PensionWeek` 看某个活动哪一条没过 |
| `pnpm online:measure` | 量在线评估和证据查询的耗时 |
| `pnpm data:generate` | 重新生成合成数据，替换原有业务表，清掉批量结果，并重启 Fuseki 和 Ontop。可带 `--customers 1000000 --seed 42 --as-of 2026-12-28`，默认 10 万客户 |
| `pnpm data:check` | 数据质量检查，结果写进 app.dq_result，有不合格时退出码为 1 |
| `pnpm typecheck` | 类型检查 |
| `pnpm test:unit` | 单元测试，不需要起进程 |
| `pnpm test` | 全部测试，要先 `pnpm stack:up` |
| `pnpm exec vitest run --project integration reconcile` | 只跑一个集成测试文件 |

引擎只从发布运行：改了 ontology/ 或 rules/ 下的文件，要 `pnpm release:create --use` 才生效，没切之前集成测试会停下来提示。改了 ontology/，单元测试用的快照也要更新：`pnpm exec vitest run -u --project integration semantic`。日志在 .local/run/ 和 .local/pg/。

## 结构

- 五个进程，都只监听 127.0.0.1：PostgreSQL（实例层）、Fuseki（语义层）、Ontop（推理引擎）、Node 服务、坐席页面。后两个还没有写
- 口径写在 rules/ 的 YAML 里。src/rules/ 把它编译成 Ontop 的规则和查询，src/engine/ 管发布、切换、批量和在线评估。build/ 下都是生成物，不手改
- test/oracle.ts 是 20 个活动口径的手写 SQL，独立于本体和规则，用来核对结果。改了活动口径要同步改它

## 规矩

- 代码只用 TypeScript。不引入 Pellet、Openllet、SWRL、Dify
- 模型不写查询；客户号只由会话注入
- 只用合成数据。DEEPSEEK_API_KEY 只从 .env.local 读，不打印、不提交
- docs/spike/ 是实验证据，不改
- 新加一种条件写法，先加对账用例。对账的 SQL 手写，不从绑定生成
- 活动的权益、披露语、起止日期在 ontology/campaigns.ttl 和 campaign_docs/ 里各有一份，要逐字一致，有测试管着
- 20 个活动里实施计划没给的取值（最低风险等级、权益、披露语、优先级、互斥组、有效期）是 M0 拟的，用户 2026-12-29 定了就按这个来，以 ontology/campaigns.ttl 为准

## 踩过的坑

见 docs/implementation-plan.md 第 17 节；新踩到的写在这里：

- 一个属性只能有一个 rdfs:domain。写两个，Ontop 会把两边的记录都算成同时属于两个类
- pg 默认把 DATE 转成本地时区的 Date 对象。连接一律用 src/db/client.ts，它按字符串取回
- Java 进程退出途中 ps 已经看不到它的命令行，端口却还没放开。判断停没停要看 pid 和端口
- Ontop 查到一半出错时，状态码仍是 200，异常文字直接接在已经发出的内容后面。取大结果用 src/sparql.ts 的 streamKeys，它逐行核对格式
- PostgreSQL 重启后，Ontop 的连接不会自己恢复，要重启 Ontop。`pnpm stack:up` 会处理
- Ontop 对空集合求平均得 0，不是没有值。要另取记录数来判断
- app.match 刚写完时没有统计信息，自连接会选到很慢的执行计划（2 万行跑了 22 秒）。先按客户归拢再配对
