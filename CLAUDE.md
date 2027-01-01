# Marketing-Assistant

本体营销 Agent 的复现。开发依据是 docs/implementation-plan.md，选型理由和实测在 docs/landing-plan.md。

## 命令

第一次用先装依赖、下载组件（Fuseki、Ontop、JDBC 驱动，放在 .local/tools/）：`pnpm install`，`pnpm tools:fetch`。

| 命令 | 作用 |
|---|---|
| `pnpm stack:up`、`stack:down`、`stack:status` | 起停 PostgreSQL、Fuseki、Ontop。库是空的时先生成默认数据，再把工作目录存成第一个发布 |
| `pnpm release:create --by <经办> --reviewed-by <复核> --use` | 检查 ontology/、rules/、functions/、actions/ 和 campaign_docs/，每个动作照着写一遍再撤销，每个活动限时 10 秒试跑一遍，通过了存成一个发布并切过去。不带 `--use` 只存不切。两个名字必填，不能相同 |
| `pnpm release:use <发布号> --as-of 2027-01-01`、`release:list` | 切换发布或基准日，回滚也用它；列出全部发布和状态。在页面上提交、还没有全部通过的，切不过去 |
| `pnpm draft:create campaign_docs/<活动>.md` | 从活动文档起草口径，草稿在 build/drafts/，评审报告在 build/review/。要密钥，每份 1 到 3 次调用 |
| `pnpm batch:run` | 批量圈客，结果写进 app.match，和上次的校验和比，接着打印规则体检。中间提交过动作的，校验和本来就会不同，会写明提交过几个 |
| `pnpm customer:evaluate <客户号>` | 一位客户该推荐什么，逐条件的证据。加 `--campaign PensionWeek` 看某个活动哪一条没过 |
| `pnpm dev` | 起接口（8787）和两个页面：客户经理工作台 http://127.0.0.1:5173 ，本体平台 http://127.0.0.1:5173/ontology 。要先 `pnpm stack:up`，要密钥。按 Ctrl+C 停 |
| `docker compose --env-file .env.local up --build --wait` | 打镜像，起四个容器（应用、Fuseki、Ontop、数据库），页面在 http://127.0.0.1:8787 。先在 .env.local 里写 DEEPSEEK_API_KEY 和 DB_PASSWORD。停：`docker compose --env-file .env.local down`，数据还在；后面加 `--volumes` 会连数据一起删。和 `pnpm dev` 用同一个端口，不能同时起 |
| `docker compose --env-file .env.local -f compose.yaml -f compose.server.yaml up --build --wait` | 放到服务器上用的：加 Caddy 管 HTTPS 和整站口令，容器有上限，模型每天有费用上限。要多写哪几行 .env.local、步骤，见实施计划第 3.6 节。后面再叠 `-f compose.release.yaml`、去掉 `--build`，就用发布好的镜像，不在服务器上打 |
| `docker compose --env-file .env.local exec app node scripts/release.ts list` | 在容器里执行脚本，别的脚本同理 |
| `pnpm build:web` | 打包页面到 build/web/，有它时 8787 端口也提供页面。容器用，开发不用 |
| `pnpm chat <客户号> [工号]` | 在命令行里模拟一次客户来问：先列能卖的产品和适合的活动，再追问，也可以从管道进问题。助手提议了动作的，输入 `确认` 才写。真的调用模型，一问 1 到 4 次 |
| `pnpm recommendation:replay <推荐编号>` | 编号在 `pnpm chat` 的输出里。把客户的数据倒回当时，用那条推荐自己的发布号和基准日重算，逐条件和记录比；会临时起一个 Ontop，一次只能跑一个。加 `--all` 重放全部。有不一致时退出码为 1，造数之前的报“重放不了” |
| `pnpm action:log [--last 50]` | 最近提交的动作：谁、哪位客户、填了什么、把什么从什么改成什么。默认 20 条 |
| `pnpm feedback:adoption` | 客户经理记的反馈按活动和规则汇总成采纳率 |
| `pnpm online:measure` | 量在线评估和证据查询的耗时 |
| `pnpm eval:rules` | 规则回归：核对规则的测试单独跑一遍，写成报告。不调用模型，约 40 秒 |
| `pnpm eval:draft [--model deepseek-v4-pro]` | 起草回归：27 份文档起草 43 遍，和参考答案比。真的调用模型，43 到 129 次，跑之前先跟用户说次数和费用 |
| `pnpm eval:chat [--model deepseek-v4-pro]` | 对话回归：37 次写好的谈话，27 次主动联系、10 次客户来问，各三遍。真的调用模型，约 440 次，最多 1,344 次，跑之前先跟用户说次数和费用 |
| `pnpm eval:extract [--runs 3] [--no-thinking] [--max-usd 0.12]` | 从活动文档抽本体的候选，和手写的本体比。20 份文档一次全给，默认抽三遍。真的调用模型，4 到 10 次，跑之前先跟用户说次数和费用；可能超过上限的那一遍不会发出去。峰时价格翻倍，要抽满三遍，上限得给到约 0.25。调用记录在 build/evals/extract/<目录>/outputs.json，不写数据库。改了判分用 `--from <目录>` 重新判，不调用模型 |
| `pnpm eval:regrade` | 改了判分标准或参考答案，拿存着的模型输出重新判。不调用模型 |
| `pnpm eval:compare draft` | 最近两次起草回归放在一起，看哪里变差；`rules`、`chat` 同理，也可以写明两次的目录名。不调用模型 |
| `pnpm llm:usage` | 模型调用的次数、token 数、费用、耗时 |
| `pnpm data:generate` | 重新生成合成数据，替换原有业务表，清掉批量结果，并重启 Fuseki 和 Ontop。动作改过的数据和反馈也一起没有了，动作的记录还在。可带 `--customers 1000000 --seed 42 --as-of 2026-12-28`，默认 10 万客户 |
| `pnpm data:check` | 数据质量检查，结果写进 app.dq_result，有不合格时退出码为 1 |
| `pnpm ontology:extract` | 从表结构和现有口径抽本体的候选，和手写的本体比，写到 build/extract/（report.md 给人看，candidates.json 给程序用）。比的是正在运行的发布。只读，不调用模型，约 2 秒。加 `--save` 把本体里没有的存进 app.candidate，在抽取页上处置；再加 `--documents build/evals/extract/<目录>`，连同 `pnpm eval:extract` 存下的文档结果 |
| `pnpm typecheck` | 类型检查 |
| `pnpm test:unit` | 单元测试，不需要起进程 |
| `pnpm test` | 全部测试，要先 `pnpm stack:up` |
| `pnpm exec vitest run --project integration reconcile` | 只跑一个集成测试文件 |

引擎只从发布运行：改了 ontology/、rules/、functions/ 或 actions/ 下的文件，要 `pnpm release:create … --use` 才生效，没切之前集成测试会停下来提示。改了 ontology/，单元测试用的快照也要更新：`pnpm exec vitest run -u --project integration semantic`。日志在 .local/run/ 和 .local/pg/。

## 结构

- 五个进程，都只监听 127.0.0.1：PostgreSQL（实例层）、Fuseki（语义层）、Ontop（推理引擎）、Node 服务（src/server/）、客户经理的页面（web/）
- 容器有四个：应用、Fuseki、Ontop 出自 Dockerfile，数据库用官方的 postgres:18，见 compose.yaml 和实施计划第 3.5 节。两个引擎容器里各有一个看护（src/engine/keeper.ts），应用把发布的文件发给它，由它起停引擎。DB_HOST、DB_PORT、DB_PASSWORD、FUSEKI_HOST、ONTOP_HOST、LISTEN_HOST 六个环境变量不写，就是本机开发的样子
- 口径写在 rules/ 的 YAML 里。src/rules/ 把它编译成 Ontop 的规则和查询，src/engine/ 管发布、切换、批量、在线评估和草稿的影响预览。build/ 下都是生成物，不手改
- 口径里的汇总（笔数、合计、平均）是有名字的函数，定义在 functions/，一个函数一个文件，写法见实施计划第 7.4 节。读文件时就展开（src/rules/functions.ts），后面的检查和生成不知道有函数
- 起草流水线在 src/agents/，提示词在 prompts/draft/，模型调用只经过 src/llm/。单元测试用 src/llm/scripted.ts，不联网
- 三套回归在 evals/，结果写到 build/evals/，每次一个目录。重放和采纳率在 src/audit/
- 助手的对话循环、出口检查、固定话术也在 src/agents/，助手替客户填的需要由 needs-check.ts 核对，六个查询工具在 src/tools/，提示词和禁语表在 prompts/assistant/。服务和页面共用的类型在 src/api.ts
- 动作是业务数据唯一的写入口。定义在 actions/，一个动作一个文件，写法见实施计划第 10.3 节；检查、提议、提交在 src/actions/
- 主动联系的首页和名单在 src/outreach/：lists.ts 排名单，standing.ts 管规则管不到的约定、当天没接通几次和名额。推荐的先后在 src/engine/rank.ts
- 客户来问在 src/inquiry/：fit.ts 判断一款产品能不能卖、合不合需要，products.ts 从库里取，shelf.ts 挂上正在做的活动。三样需要存在 app.session.needs，页面和助手填的是同一份
- 一次谈话的状态和请求都在 web/src/call.ts，首页和名单各自取自己的。主动联系分准备、通话、结束三步，在 Desk.tsx，底下的答复在 Dock.tsx，结束和下一位在 Next.tsx；客户来问是 Inquiry.tsx、Needs.tsx、Products.tsx。“打之前”和“客户可能会问”由 src/outreach/guide.ts 从活动文档拼，改了 campaign_docs/ 要更新它的快照。组件是 shadcn/ui 的 Luma 风格，源码在 web/src/ui/，加新的用 `pnpm dlx shadcn@latest add <组件>`；颜色、字体、动画在 web/src/index.css。页面的约定见实施计划第 12.4 节
- 本体平台有四页：抽取、本体、函数和动作、发布。后端在 src/platform/，页面在 web/src/ontology/，约定见实施计划第 12.5 节。关系图由 layout.ts 摆，影响图由 impact.ts 摆，不手调
- 采纳候选、改定义、写进文件在 src/extract/：review.ts 管处置，adopt.ts 拼出改完的文件，changes.ts 管在页面上改的定义（存在 app.change），edit-text.ts 只换一句里要改的地方，write.ts 核对过才写。存着待写的改动在 pending.ts。挪客群的门槛，认门槛在 src/platform/gate.ts，每个门槛的人数在 sweep.ts。发布的提交、复核、启用在 src/platform/releases.ts，每处改动动到谁在 moves.ts，拿不准的算动到人。管本体的人在 app.operator，和客户经理是两份名单
- 抽候选在 src/extract/，约定见实施计划第 16 节的 M7。抽取（tables.ts、rules.ts）不能读手写的本体，只有对比（compare.ts）能读，不然漏抽和多抽就不作数了。文本列的取值只有像编码的才列出来，在 SQL 里判断，备注这样的自由文本不出库
- test/oracle.ts 是 20 个活动口径和 12 个客群的手写 SQL，独立于本体和规则，用来核对结果。改了活动或客群的口径要同步改它

## 规矩

- 代码只用 TypeScript。不引入 Pellet、Openllet、SWRL、Dify
- 模型不写查询；客户号和工号只由会话注入
- 业务数据只能经动作改。助手只能提议，客户经理确认了才写
- 只用合成数据。DEEPSEEK_API_KEY 只从 .env.local 读，不打印、不提交
- docs/spike/ 是实验证据，不改
- 起草的口径只写到 build/，放进 rules/ 由人来做。抽取的候选，人逐条采纳、看过要写的行、点了“写进文件”，程序才写 ontology/、functions/、rules/（用户 2026-12-31 定的）。采纳只加不改，例外只有提成函数时口径换成引用；在页面上改定义，程序可以改已有的那一句，或者函数、客群的整个文件，同样是人看过、点了才写。策略、活动口径和动作只能改文件。不提交 git，生效还要走发布
- 真人的名字只加进开发库的 app.operator，不写进仓库
- 改了 prompts/draft/，先用 `pnpm eval:draft` 重跑一遍再说好坏，数字记进实施计划第 20 节
- 给客户经理看的文字都要先过出口检查（src/agents/exit-check.ts）。改了检查规则，拿 app.message.drafts 里存着的稿子重放一遍，看有没有多拦或漏拦
- 客户经理的页面的设计要求，用户定的：先看成熟产品怎么做再动手；组件优先用 shadcn/ui 现成的；用户的设计系统 Yoshi 只定基调，在它上面可以放开设计，要优美典雅；不用绿色；按钮圆润灵动，不要四四方方；不放引导性的说明文字；流程一条线，一个功能只放一处
- 口径里的汇总一律引用函数，直接写着的存不了发布。没有现成的，先在 functions/ 里加一个
- 新加一种条件写法或者一个函数，先加对账用例。对账的 SQL 手写，不从绑定生成
- 活动的权益、披露语、起止日期、卖哪几款产品、名额、同一通不讲哪类活动在 ontology/campaigns.ttl 和 campaign_docs/ 里各有一份，要逐字一致，有测试管着
- 20 个活动里实施计划没给的取值（最低风险等级、权益、披露语、优先级、互斥组、有效期）是 M0 拟的，用户 2026-12-29 定了就按这个来，以 ontology/campaigns.ttl 为准
- 提交和推送不用每次问（用户 2026-12-30 定的）：从 main 开分支（`feat/…`、`fix/…`、`docs/…`），一件事一个提交，类型检查和测试过了就推送、开 PR。不直接推 main，不强推；合并、打标签、发版先问用户。仓库是公开的，推送前看一遍有没有密钥和本机路径

## 踩过的坑

见 docs/implementation-plan.md 第 17 节；新踩到的写在这里：

- `pnpm dev` 开着时，一改 src/ 就重启服务，启动时会对开发库执行 src/db/app.sql。要改表结构的，先停掉它
- 一个属性只能有一个 rdfs:domain。写两个，Ontop 会把两边的记录都算成同时属于两个类
- pg 默认把 DATE 转成本地时区的 Date 对象。连接一律用 src/db/client.ts，它按字符串取回
- Java 进程退出途中 ps 已经看不到它的命令行，端口却还没放开。判断停没停要看 pid 和端口
- Ontop 查到一半出错时，状态码仍是 200，异常文字直接接在已经发出的内容后面。取大结果用 src/sparql.ts 的 streamKeys，它逐行核对格式
- PostgreSQL 重启后，Ontop 的连接会不会自己恢复，两次实测不同：M1 时不会，2026-12-29 在容器里会，原因没有查。`pnpm stack:up` 仍然会重启 Ontop
- Ontop 对空集合求平均得 0，不是没有值。要另取记录数来判断
- 客户这一层的“或”，每一支写一个子查询再 UNION，不要合成 FILTER(EXISTS … || EXISTS …)：旁边有频控这类 OPTIONAL 取的值时，Ontop 5.5.0 会圈错人，不报错（实施计划第 8.2 节）
- “没有某款产品”不要写成 `not_exists`，圈得对，但批量会从 2 秒变成 5 分钟。写成函数，数出来等于 0（实施计划第 17 节第 34 条）。两条“不属于某客群”配平均资产也会这样，把两个客群合成一个再排除（第 8.2 节）
- Ontop 的 JDBC 地址里 `autosave=always` 不能去掉。没有它，一条查询在 PostgreSQL 里报错后，那条连接带着中止的事务回到连接池，别的查询轮到它也会失败
- 断开和 Ontop 的连接，数据库里的那条查询不会停。要停，照 `application_name`（就是那个 Ontop 的名字）用 `pg_cancel_backend`，见 src/quality/speed.ts
- pg 的一个 Client 不能同时跑几条查询。并发时用 src/db/client.ts 的 openPool
- 锁着业务表去等 Ontop，会和重新生成数据互相等，PostgreSQL 看不出来。先锁 app.active_run，再碰业务表（实施计划第 17 节第 31 条）
- 提示词给模型分工时要说清剩下的归谁，不然它看见了也不写、也不报（实施计划第 17 节第 17 条）
- 提示词里不要拿客户的具体情况举例，模型会当成事实说出来（实施计划第 17 节第 20 条）
- 页面切换不要用浏览器的 View Transition，播放时按钮点不到（实施计划第 17 节第 24 条）
- `useEffect` 里不要直接返回 `scrollIntoView()`：新版 Chromium 里它返回一个 Promise，React 当成清理函数去调，整页崩掉（实施计划第 17 节第 32 条）
- 集成测试一起跑，数据库的 100 个连接用得到 95 个，一遍跑完马上再跑一遍可能不够。新加的测试同时查太多，别的测试会偶尔报 `too many clients already`（实施计划第 17 节第 33 条）
- 在页面上提交动作会改开发库里的客户。读开发库的测试两边都要现查，不要和写死的数比（实施计划第 17 节第 28 条）
- 在仓库的副本里核对东西，node_modules 要复制一份（`cp -Rc`），不能用符号链接指回来。在副本里跑 pnpm 会自动重装，把仓库自己的 node_modules 改成指向副本，副本一删就坏
- app.match 刚写完时没有统计信息，自连接会选到很慢的执行计划（2 万行跑了 22 秒）。先按客户归拢再配对
- 连 GCP 的主机不要用 `gcloud compute ssh`：本机没有它专用的密钥时，它会自己生成一对，把公钥加进整个项目的元数据。用已有的密钥，`ProxyCommand` 走 `gcloud compute start-iap-tunnel`
