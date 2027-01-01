# 本体营销 Agent 复现：实施计划

2026-12-28 · 这是开发依据。为什么这样定、各项实测数据，见[落地方案](landing-plan.md)。两份文档有出入时以本文为准，并回头改方案。

状态：第一阶段（M0 到 M4）已完成。第二阶段从 2026-12-30 开始：M6 动作和坐席身份已完成；M7 本体平台做完了函数、本体页、函数和动作页，抽取三种来源都量过了，抽取和发布两页还没有动（第 16、20 节）。`docs/spike/` 里是验证用的实验文件，不进正式代码。

M8 客户经理工作台写好了设计（第 16 节），四步的代码都写完了：规则分成适合和能联系两层；数据、本体和新的条件；主动联系；客户来问。第 4 步在临时库上验过，开发库存成发布 9，对话回归按新用例跑过一遍，读出几处要修的（第 20 节）。

M9 新活动和新客群（第 16 节），前三步的代码在 2027-01-01 写完了：存发布多查四样，口径里能写“不属于某客群”和“指定的活动”，9 个客户类补上了定义。2027-01-02 开发库存成发布 13，起草的提示词教了模型新的两种写法，起草回归跑过（第 20 节）。第 4、5 步等有活动要用，第 6 步等用户定。

## 1. 目标和范围

用合成数据跑通三条线：

- **建模线**：活动文档 → 口径草稿 → 人评审 → 发布。大模型起草，人定稿。
- **判定线**：规则 + 数据 → 每位客户适合哪些活动，带逐条件的证据。这条线没有大模型。
- **对话线**：客户经理和客户谈的时候，看到推荐卡片和话术，可以追问，可以提交动作：记反馈、登记触达、登记谢绝营销。分客户来问和主动联系两种情况（M8）。

第一阶段的范围（你在 2026-12-28 定的）：

- 活动先做 20 个，跑通后再扩。
- 界面只做一个坐席页面。口径评审不做界面，用文件 diff 加命令行生成的评审报告。

第二阶段的范围（你在 2026-12-30 定的）：补上本体里能改数据的那一半，再给本体做页面。

- **动作和坐席身份**（M6，已完成）：三个动作，登记谢绝营销、登记电话触达、记反馈。定义写成文件，跟着发布走，见第 10.3 节。助手只能提议，客户经理确认了才写。签入以后才能开始谈话，每次提交都记下是谁。
- **本体平台的页面**（M7，设计稿见第 16 节）：从表结构和活动文档抽取类和关系，本体图，有名字的 function，发布。上面“口径评审不做界面”到那时作废。
- **客户经理工作台**（M8，设计稿见第 16 节）：分成客户来问和主动联系两种情况。加上客户归谁、产品的等级和期限、约下次联系，规则分清“适不适合”和“能不能打扰”。

不做：

- 登录口令和角色。签入只认人，不验密码；能提交动作的只有客户经理一种人。
- 真实客户数据。全程用合成数据，发到 DeepSeek 公网接口的也只有合成数据。
- Pellet、Openllet、SWRL、Dify，以及让大模型写查询。
- MCP 适配、面向运营人员的分析对话入口。工具只定义一次，以后要加不用改服务。
- 高可用、并发压测、国产数仓方言。
- 真的拨号、录音录像、下单和签约。

## 2. 已定的选型

| 环节 | 用什么 | 版本 | 说明 |
|---|---|---|---|
| 语义层 | Apache Jena Fuseki | 6.4.0 | 只读加载 Turtle 文件；不放客户实例，不挂推理机 |
| 实例层 | PostgreSQL | 18 | 客户、产品、持有、触达、交易；另有一个 schema 放运行数据 |
| 推理引擎 | Ontop CLI | 5.5.0 | 把规则和查询改写成 SQL，由 PostgreSQL 执行。JDBC 驱动 42.7.15 |
| 开发语言 | TypeScript | Node 24，pnpm 12 | Agent、工具、规则生成器、圈客引擎、服务都用 TS |
| 大模型 | DeepSeek 官方 API | `deepseek-flash` | OpenAI 兼容接口。从 M2 开始用 |
| HTTP 服务 | Hono | 5 | 从 M3 开始用，在 Node 上跑要配 `@hono/node-server` |
| 客户经理的页面 | React + Vite | React 19，Vite 8 | 从 M3 开始用。组件是 shadcn/ui 的 Luma 风格，源码抄进 `web/src/ui/`；样式用 Tailwind CSS 4 |
| 运行环境 | Java | 21 | 只用来跑 Fuseki 和 Ontop，不写 Java 代码 |

用到的库：pg（PostgreSQL 客户端）和 Vitest（测试），M0 起；Zod 4（规则结构和工具参数）和 yaml（读口径文件），M1 起；OpenAI 的 Node SDK（调 DeepSeek），M2 起；Hono、React、Vite，M3 起；页面组件依赖的 Base UI、Tailwind CSS 和 Lucide 图标，也是 M3 起。

本机已经用 mise 装好：Node 24.24.0、pnpm 12.29.0、Java zulu-21、PostgreSQL 18.7。项目里建 `mise.toml`，按主版本固定这四样。

## 3. 进程和启动方式

| 进程 | 作用 | 端口（约定） | 状态 |
|---|---|---|---|
| PostgreSQL | 实例层和运行数据 | 55432 | 有状态，数据在 `.local/pg/` |
| Fuseki | 语义层：词汇、标签和同义词、活动事实 | 33030 | 无状态，重启就重新加载文件 |
| Ontop | 推理引擎：客户适合什么、证据 | 38080 | 无状态，规则变了就重启 |
| API 服务（Node） | 工具、对话循环、出口检查 | 8787 | 无状态，会话和消息在 PostgreSQL 里 |
| 客户经理的页面（Vite） | 界面 | 5173 | 无状态 |

所有进程只监听 `127.0.0.1`，装进容器时见第 3.5 节。端口和目录是约定，可以改，改了要回写本文。前三个进程用 `pnpm stack:up` 和 `pnpm stack:down` 起停，下面几节是脚本实际用的命令和参数。后两个用 `pnpm dev` 一起起，按 Ctrl+C 停；改了 `src/`，服务会自己重启。存发布和切换发布时，另外临时起一个 Fuseki 读还没有生效的本体，端口 33031，读完就停。在命令行里存发布时，还临时起一个 Ontop（38110）试跑新口径（第 9.1 节），用完就停。重放推荐时，临时起一个 Ontop（38086）和一个 Fuseki（33036），用完就停。在页面上提交发布时，试跑新口径、算新人数的是临时起的 Ontop（38100）和 Fuseki（33060），也是用完就停。对话回归用自己的一套进程（33040、38090、33041、38122）和临时库 `eval_chat`，跑完清掉。

数据的走向：

- 规则生成器从 Fuseki 取词汇和活动参数，生成 Ontop 的规则文件和证据查询。
- Ontop 读本体文件、绑定文件和规则文件，把查询改写成 SQL 发给 PostgreSQL。
- 工具层向 Fuseki 要活动事实，向 Ontop 要客户的结论和证据。模型只看得到工具的返回值。

### 3.1 下载的组件

三样东西不在 mise 里，由脚本下载到 `.local/tools/`，下载后核对校验值，不装进系统。下表的 SHA-256 是今天实测所用文件的。

| 文件 | 地址 | SHA-256 |
|---|---|---|
| `apache-jena-fuseki-6.4.0.tar.gz` | <https://dlcdn.apache.org/jena/binaries/apache-jena-fuseki-6.4.0.tar.gz> | `7841831a77a968f2862b2684cf85c8982309f559040d858ef094b95b334347b5` |
| `ontop-cli-5.5.0.zip` | <https://github.com/ontop/ontop/releases/download/ontop-5.5.0/ontop-cli-5.5.0.zip> | `430dff312e68e8ad41d26e6113160ca2365c28c4fe911926193000a33299458f` |
| `postgresql-42.7.15.jar` | <https://repo1.maven.org/maven2/org/postgresql/postgresql/42.7.15/postgresql-42.7.15.jar> | `9776fca62dfc84f312d5c1aff9791f6f3cf56d518a8eca4a3a8dca7a95ef8881` |

Fuseki 另有官方的 `.sha512` 文件（`https://downloads.apache.org/jena/binaries/`），JDBC 驱动在 Maven 中央仓库有 `.sha1`。

### 3.2 PostgreSQL

开发库只放合成数据，用信任认证，只监听回环地址，所以没有数据库口令要管。行内落地时这一条要换。

```bash
initdb -D .local/pg/data -U dev --auth=trust -E UTF8 --no-locale
```

```bash
postgres -D .local/pg/data -c listen_addresses=127.0.0.1 -c unix_socket_directories=<项目绝对路径>/.local/pg/sock -p 55432 -c shared_buffers=1GB -c work_mem=64MB
```

Ontop 经 JDBC 连接，JDBC 不走 Unix 套接字，所以必须监听 `127.0.0.1`。实测用的就是这组参数，用户名当时是 `spike`。

### 3.3 Fuseki

```bash
java -Xmx512m -jar <fuseki 目录>/fuseki-server.jar --file=<发布目录>/ontology/bank.ttl --file=<发布目录>/ontology/campaigns.ttl --file=<发布目录>/ontology/mapping.ttl --file=<发布目录>/ontology/shapes.ttl --localhost --port=33030 --ping /ont
```

- `<发布目录>` 是当前发布展开后的位置：`build/releases/<发布号>/`（第 9.1 节），写成绝对路径。
- 它会在启动目录下建一个 `run/` 目录，所以在 `.local/run/fuseki/` 里启动。
- 文件加载成只读的内存数据集。实测：给两个 `--file` 时两个文件都加载了，更新请求返回 405，进程约占 240 MB。M0 里四个文件一起加载也正常，约占 254 MB，启动 0.7 秒。
- 查询端点是 `http://127.0.0.1:33030/ont/sparql`，探活地址是 `/$/ping`。
- 换本体就是切到另一个发布，由脚本重启（第 9.1 节）。

### 3.4 Ontop

```bash
ONTOP_LOG_LEVEL=info java -Xmx1g -Dfile.encoding=UTF-8 -Dlogback.configurationFile=<ontop 目录>/log/logback.xml -Dlogging.config=<ontop 目录>/log/logback.xml -Dserver.address=127.0.0.1 -cp '<ontop 目录>/lib/*:<JDBC 驱动目录>/*' it.unibz.inf.ontop.cli.Ontop endpoint -t <合并后的本体文件> -m <mapping.ttl> -p .local/run/ontop.properties --constraint <constraints.txt> --sparql-rules <rules.toml> --port 38080
```

- `-t` 给的是 `bank.ttl` 和 `campaigns.ttl` 拼成的一个文件，启动前生成，和 `rules.toml` 一起放在 `build/releases/<发布号>/<基准日>/`。实测用的就是合在一起的一个文件；分开的文件怎么给没有试。
- 绑定文件取自当前发布展开后的目录（第 9.1 节）。
- `--constraint` 的文件只有一行 `last_answer:feedback_id`，告诉 Ontop 视图的这一列唯一。没有它，最近答复那条规则查一次要两倍多的时间（第 16 节 M8）。
- `ontop.properties` 四行：`jdbc.url=jdbc:postgresql://127.0.0.1:55432/postgres?autosave=always&ApplicationName=ontop`、`jdbc.driver=org.postgresql.Driver`、`jdbc.user=dev`、`jdbc.password=`（留空）。`autosave=always` 不能去掉，原因见第 17 节第 19 条。`ApplicationName` 是这个 Ontop 的名字，临时起的各有各的，在 `pg_stat_activity` 里认得出是谁的查询，试跑超时的要照它去停（第 9.1 节）。
- 探活：`GET /` 返回 200。实测从发出启动命令到可查询约 3.2–3.5 秒，装 100 条规则时也一样。M0 里不带规则时是 1.5–1.6 秒，M1 带 23 条生成的规则时是 1.6–2 秒。
- 查询：`POST /sparql`，`content-type: application/sparql-query`。实测取结果用的是 `accept: text/csv`。
- 规则文件只在启动时读。规则变了或基准日变了，重新生成文件、重启。
- 加 `--dev` 会多出 `/ontop/reformulate`，用 GET 把查询放在 `query` 参数里，返回改写出的 SQL。不加时这个地址返回 404。只在开发和排查时加。

### 3.5 容器

四个容器，用 `compose.yaml` 起停，本机和服务器一样：

| 容器 | 镜像 | 里面有什么 | 卷里存什么 |
|---|---|---|---|
| app | `marketing-assistant` | Node 24、代码、打包好的页面 | 没有卷 |
| fuseki | `marketing-assistant-fuseki` | Java 21、Fuseki、看护 | 上一次收到的文件 |
| ontop | `marketing-assistant-ontop` | Java 21、Ontop、JDBC 驱动、看护 | 上一次收到的文件 |
| db | 官方的 `postgres:18` | PostgreSQL | 全部数据，在 `pgdata` 里 |

前三个镜像自己打，出自同一个 `Dockerfile`。

```bash
docker compose --env-file .env.local up --build --wait
```

- 先在 `.env.local` 里写两行：`DEEPSEEK_API_KEY`，和自己定的 `DB_PASSWORD`。口令只在第一次建库时生效，以后改这一行不会改库里的。
- **看护**（`src/engine/keeper.ts`）：应用起停不了别的容器里的进程，所以两个引擎容器的入口是一个小的 Node 程序，听 33000 端口。`POST /start` 收下文件，停掉旧的、换上新的，探活通过才回话；`POST /stop` 停掉；`GET /healthz` 给健康检查用。切换发布、检查新本体、重放，都是应用把文件发过去，临时起的那几个也在这两个容器里。
- **自己恢复**：正在用的引擎崩了，看护用上一次收到的文件把它起回来。文件存在卷里，所以容器重启、换成新容器也一样。没有起来的那次不会记下。应用每次启动都重新发一遍，升级了应用，引擎用的就是新代码生成的规则。
- app 启动时等数据库能连，执行 `stack.ts up`（库是空的就造数、存第一个发布，再把文件发给两个引擎），然后是 `serve.ts`，接口和页面都由它提供。
- 和本机开发的差别只有六个环境变量，不写就是本机开发的样子，切换用的是同一套代码：

  | 变量 | 写了会怎样 |
  |---|---|
  | `DB_HOST`、`DB_PORT`、`DB_PASSWORD` | 连那个数据库，不自己起 PostgreSQL |
  | `FUSEKI_HOST`、`ONTOP_HOST` | 用那两个容器里的引擎，请那边的看护起停 |
  | `LISTEN_HOST` | 自己起的服务听哪个地址，镜像里设成了全部地址 |

- 页面在 <http://127.0.0.1:8787>，只开给本机。应用没有登录，放到服务器上也不要对外开放这个端口，要对外就按第 3.6 节在前面加口令。看护和引擎也没有口令，端口只有容器之间连得到，不要映射出来。`pnpm dev` 的接口也用 8787，两样不能同时起。
- 必须带 `init: true`。没有它，Node 是 1 号进程，不理停止信号，停容器时只能等着被强杀。
- 在容器里执行命令：`docker compose --env-file .env.local exec app node scripts/release.ts list`。切换和回滚不用重新打镜像；新的口径和动作要重新打，再在容器里存成发布。
- `docker compose --env-file .env.local down` 停掉四个容器，数据还在。加 `--volumes` 会连数据一起删。

### 3.6 放到服务器上

叠一份 `compose.server.yaml`：前面加一个 Caddy，管 HTTPS 和整站口令；每个容器有 CPU 和内存上限；模型每天有费用上限。主机要 2 核 4 GB，不和别的服务共用。

1. 主机装好 Docker，对外只开 22、80、443。域名解析到主机，Caddy 自己申请证书。
2. 在主机上取代码，建 `.env.local`，权限设成 600。里面写：

   | 变量 | 写什么 |
   |---|---|
   | `DEEPSEEK_API_KEY`、`DB_PASSWORD` | 同第 3.5 节 |
   | `SITE_ADDRESS` | 对外的域名，不带 `https://` |
   | `SITE_USER` | 登录名，用字母和数字 |
   | `SITE_PASSWORD_HASH` | 口令的哈希，**两边加单引号**，不然里面的 `$` 会被当成变量，怎么输口令都不对 |
   | `LLM_DAILY_USD` | 可以不写，默认每天 1 美元 |

3. 口令用随机的长串，例如 `openssl rand -base64 18` 生成的。哈希这样算，口令在提示里输入，不写在命令里：

   ```bash
   docker run --rm -it caddy:2 caddy hash-password
   ```

4. 起来。用发布好的镜像，主机上不用打：代码切到要用的标签，例如 `git checkout v1.1.0`，`.env.local` 里加一行 `VERSION=v1.1.0`，然后：

   ```bash
   docker compose --env-file .env.local -f compose.yaml -f compose.server.yaml -f compose.release.yaml up --wait
   ```

   要用还没有发版的代码，就在主机上打：

   ```bash
   docker compose --env-file .env.local -f compose.yaml -f compose.server.yaml up --build --wait
   ```

5. 核对：不带口令打开应当是 401，带口令能看到首页。

- **口令是整站一个**，页面、接口、`/healthz` 都要。知道口令的人能选任何一位客户经理、提交动作、启用发布。没有限制试错次数，靠口令够长。
- **别的网站替人发来的请求**，Caddy 一律拦下：浏览器记住口令以后，这种请求也会带上它。
- **费用上限**：按东八区的一天算，花过多少每次现查 `app.llm_call`，重启也接着算；正在跑的按最多的预留，所以到上限之前就会停。到了以后助手改用固定话术，写明用量到上限，别的功能照常。失败的调用不知道花了多少，没有算进去；在容器里执行 `scripts/chat.ts`、`scripts/draft.ts` 不受它管。
- **发版**：推一个 `v1.1.0` 这样的标签，`.github/workflows/images.yml` 打好应用、Fuseki、Ontop 三个镜像，发到 `ghcr.io/yusiyi0429/`，标签就是版本号，只有 `linux/amd64`。三个都发出去了，再写 GitHub Release，正文里列出镜像。数据库和 Caddy 用官方的镜像，不另发。
- **镜像是公开的**，不登录就能拉。GitHub 的文档说个人账号头一次发的包默认是私有的，2027-01-02 发 `v1.1.0` 时实测三个都直接公开。以后多发一个新的镜像，发完先不登录拉一次看看。
- **`v1.1.0` 的镜像试过**（2027-01-02，本机 Docker Desktop，不登录拉）：叠上 `compose.release.yaml`，从空库起来 27 秒，四个容器都健康，页面和接口正常。服务器上还没有换成拉镜像。
- **不能在线上改本体**：抽取页和改定义在容器里本来就只能看。到本机改完，在主机上更新代码，重新执行第 4 步，再在容器里存成发布。
- **没有备份**。反馈和动作记录只在 `pgdata` 这个卷里。


## 4. 仓库结构

```text
CLAUDE.md          本仓库的命令、结构、踩过的坑（M0 第一步建）
mise.toml          node 24、pnpm 12、java zulu-21、postgres 18
package.json  tsconfig.json
Dockerfile  compose.yaml   容器，见第 3.5 节
compose.server.yaml  deploy/   放到服务器上时加的，见第 3.6 节
ontology/          bank.ttl（概念）、campaigns.ttl（活动知识）、mapping.ttl（绑定）、shapes.ttl（约束）
rules/             segments/（具名客群）、policies/（类级策略）、campaigns/（活动口径）
functions/         函数的定义，一个函数一个文件，见第 7.4 节
actions/           动作的定义，一个动作一个文件
campaign_docs/     20 份合成的活动文档
prompts/           draft/（起草）、assistant/（助手，含禁语表）
src/semantic/      访问语义层：词汇表、标签和同义词、活动事实
src/rules/         规则结构（Zod）、函数引用的展开和换回、类型检查、生成 Ontop 规则和证据查询、中文回读、规则体检
src/engine/        起停进程、引擎容器里的看护、发布和切换、批量圈客、单客户评估、证据判定、排序
src/actions/       动作：读定义、按本体检查、提交、留痕
src/llm/           模型适配层、调用记录、价目表
src/agents/        口径起草流水线；助手的对话循环、出口检查、固定话术
src/tools/         助手的六个查询工具，加上可以提议的动作
src/inquiry/       客户来问：能卖哪几款产品，没过的是哪几条，挂着哪些活动
src/audit/         重放推荐记录、采纳率汇总、动作记录
src/platform/      本体平台：整理正在运行的发布里的定义，算分布，拿一位客户试算。只读，见第 12.5 节
src/extract/       抽本体的候选：从表结构、从口径，和手写的本体比，写成报告。只读，见第 16 节的 M7
src/server/        HTTP 服务
src/api.ts         工具和接口的返回值类型，服务和页面共用
src/session.ts     一次谈话：核对客户经理和客户，建会话
src/synth/         业务表、合成数据生成器、黄金客户
src/quality/       数据质量检查：把 shapes.ttl 的约束转成 SQL；存发布时多查的几样：活动文档、出处、产品类、下级客群、限时试跑
src/db/            数据库连接、运行数据的建表语句
scripts/           命令行入口：下载组件、起停进程、造数、发布、批量、单客户评估、量耗时、起草、模拟客户来问、起服务、重放推荐、采纳率、动作记录、模型用量、抽候选
web/               两个入口：客户经理的页面（index.html），本体平台（ontology.html，源码在 web/src/ontology/）
test/              单元测试、集成测试、手写 SQL 的参考答案、语义层快照
evals/             规则、起草、对话三套回归，重新判分，两次对比；draft-docs/ 是把要求藏在注意事项里的文档和参考答案
build/             生成物：发布展开后的文件、规则文件、查询、清单、草稿、评审报告（不进版本库）
.local/            下载的组件、数据库数据、运行时文件（不进版本库）
docs/              方案、实施计划、实验文件
```

开发时 Node 直接运行 TS 文件，不需要构建步骤。这种方式只支持可擦除的类型语法，不能用 `enum` 和参数属性。

## 5. 实例层

### 5.1 业务表（合成数据）

业务表放在 `public`。实测的绑定没有带 schema 前缀，带前缀的写法没有试。

| 表 | 主要列 | 说明 |
|---|---|---|
| `customer` | `customer_id` 主键、`birth_date`、`open_date`、`risk_level`（可空）、`marketing_opt_out`、`assessment_date`（可空）、`manager_id` | 客户。没有风险等级的，也没有测评日期 |
| `manager` | `manager_id` 主键、`manager_name` | 客户经理，签入时从这里选。姓名是编的，每位名下 500 位客户 |
| `product` | `product_id` 主键、`product_class`、`product_name`、`risk_level`、`term_days`、`min_amount`（三列可空）、`on_sale` | 产品目录。`product_class` 的取值必须是本体里的产品类名 |
| `holding` | `holding_id` 主键、`customer_id`、`product_id`、`amount`、`maturity_date`（可空） | 持有记录。类不挂在持有记录上，经产品取 |
| `contact` | `contact_id` 主键、`customer_id`、`channel`、`contact_date`、`connected` | 触达记录。动作新增的，编号从 1 万亿起，和生成的不重号 |
| `txn` | `txn_id` 主键、`customer_id`、`txn_date`、`amount`、`kind` | 交易流水。`kind` 至少区分代发工资入账、信用卡消费、基金申购 |
| `asset_monthly` | （`customer_id`、`month`）主键、`avg_aum` | 月日均资产，用于“近 3 个月日均资产” |
| `feedback` | `feedback_id` 主键、`customer_id`、`session_id`、`campaign`、`rule_id`、`rule_version`、`outcome`、`note`、`feedback_date`、`created_at`、`decline_reason` | 客户对活动的答复。生成数据时只有几位黄金客户的，其余由动作写。改了主意就再记一条，以最后一条为准 |
| `last_answer` | 视图，出自 `feedback` | 每位客户对每个活动最后一条采纳、婉拒或约时间。未提及的不算答复 |
| `appointment`、`inquiry` | 见 `src/synth/schema.sql` | 约好的下次联系、客户来问的记录。现在是空的，也没有进本体，第 3、4 步用 |

业务表只有动作会改（第 10.3 节）。重新生成数据时全部换掉，动作改过的也没有了，动作的记录还在 `app.action_log` 里。

要求：

- 每张表有主键，引用关系都声明外键。Ontop 靠主键和外键消掉多余的连接，实测是补上之后才消掉的。
- 可空的列要真的有空值（实验里风险等级约 3% 为空），用来测“缺数据不推”。
- 生成器可以设规模和种子。同一种子、同一规模生成两次，各表的行数和内容校验和一致。日常开发用 10 万客户，验收用 100 万。
- 黄金客户是手工构造的，放在单独的文件里，客户号从 900000001 起，和随机生成的客户不重号。

参考：实验里用 `generate_series` 和 `setseed` 在库内生成 100 万客户、250 万持有、300 万触达，连建索引 5–9 秒。库内随机数的序列是否随 PostgreSQL 大版本变化，没有核对，所以可重复性按同一个大版本验收。建表语句可以从 [spike/model/schema.sql](spike/model/schema.sql) 起步。

M0 实际的做法：随机数由种子和主键哈希得到，不用 `setseed`，所以结果与行的先后、执行计划都无关。哈希函数是否随大版本变化同样没有核对。100 万客户连建索引用 31 到 32 秒，得到 263 万持有、296 万触达、650 万交易、589 万月资产；10 万客户约 3 秒。

### 5.2 运行数据（schema `app`）

| 表 | 用途 |
|---|---|
| `app.dataset_info` | 合成数据的基准日、种子、规模、生成时间 |
| `app.rule_release` | 一次发布：本体、口径、函数、动作四样文件的全文与内容哈希、经办人、复核人、时间。内容相同的只存一份，经办和复核不能是同一个人。第一个发布由 `pnpm stack:up` 存，这两项是空的。在页面上提交的另有两列：和哪个发布比、活动和客群的人数（2027-01-01 以前只有活动的）；复核人等全部通过了才填，没有填的不能启用 |
| `app.release_review` | 复核一处改动的结果：哪个发布、哪一处、通过还是退回、退回的原因、谁、什么时候。同一处改主意，换掉原来的 |
| `app.candidate` | 抽取的候选：来源、内容、出处，处置成什么、谁处置的、什么时候写进了文件。同一条再抽到，内容没变就沿用上次的处置 |
| `app.change` | 在页面上改的定义：哪一条、每一处的原文和新的、谁、什么时候、什么时候写进了文件。一条定义同时只有一份待写的，撤回就删掉 |
| `app.active_run` | 正在运行的发布号和基准日，最多一行。切换期间锁着 |
| `app.batch_run` | 一次批量运行：发布号、基准日、起止时间、各活动人数、结果的校验和。同一个发布和基准日只留一条 |
| `app.match` | 批量圈客结果：运行号、活动、客户、规则编号、规则版本。前三列是主键 |
| `app.operator` | 管本体的人：工号、姓名，本体平台签入时选。签入的客户经理不在这里，在业务表 `manager`。三位都是编的，`stack:up` 时写进去；要加人就往这张表里插一行 |
| `app.session` | 一次谈话：哪位客户经理，哪位客户。两个号都只存在这里，之后的请求只带会话号。另有三列：哪一种谈话、从哪个活动的名单来的、客户来问时填的需要 |
| `app.message` | 会话里的消息，照模型接口的格式存，下一轮原样接着发。给客户经理看的那条还记着用固定话术的原因、模型名、模型写过的每一稿和出口检查报出的问题、助手提议的动作、耗时 |
| `app.recommendation` | 每次推荐的留痕：会话、客户号、基准日、发布号、展示的活动和证据、没有推的活动和原因、时间。`reply_seq` 指向念出它的那条消息，话术、出口检查的结果、模型名在那里 |
| `app.action_log` | 每提交一次动作记一行：哪次谈话、哪个动作、填了什么、改了哪些对象（本体里的名字，也写表和列；改之前和改之后）、发布号、基准日、时间。助手提议的，`reply_seq` 指向提议它的那条回复；客户经理自己点的是空的 |
| `app.llm_call` | 每次模型调用：用途、模型名、服务端配置的标识、时间、耗时、token 数（输入分命中和没命中缓存，输出含思考）、费用。失败的也记，写明错误 |
| `app.dq_result` | 数据质量检查的结果 |

列的细节见 `src/db/app.sql`。旧库缺的列和表也由它补，`stack:up`、起服务、重新生成数据时都看一遍，缺了才改；`stack:status` 只看不改。2026-12-30 以前的反馈存在 `app.feedback`，会搬进业务表 `feedback`，编号重新排；重新生成数据之前记的，那位客户已经不在了，客户号留空。

## 6. 语义层

### 6.1 文件

- `ontology/bank.ttl`：类、属性、类层次、标签和同义词、派生属性的注解。
- `ontology/campaigns.ttl`：活动个体、权益、必须披露语、优先级、互斥组、策略挂在哪个活动类上。
- `ontology/mapping.ttl`：R2RML 绑定。
- `ontology/shapes.ttl`：SHACL 核心子集写的约束。

Fuseki 加载这四个文件。Ontop 的 `-m` 给 `mapping.ttl`，`-t` 给 `bank.ttl` 和 `campaigns.ttl` 拼成的一个文件。实测：一个同时含概念、标签、活动个体和策略的文件可以直接当 `-t`，只报一条“`xsd:boolean` 的值域不属于 OWL 2 QL”的警告，结果不受影响。

可以从 [spike/model/ontology.ttl](spike/model/ontology.ttl) 和 [spike/model/mapping.ttl](spike/model/mapping.ttl) 起步，这两个文件今天在 Fuseki 和 Ontop 上都跑通了。活动和口径文件之间用 `definedIn` 互相指认，那个文件里有例子。

### 6.2 词汇（起点，M0 定稿）

| 类 | 主要属性 | 对应的表 |
|---|---|---|
| `Customer` | `birthDate`、`openDate`、`riskLevel`、`marketingOptOut`、`assessmentDate`、`managedBy` | `customer` |
| `Manager` | `managerName` | `manager` |
| `Product` 及子类 | 类名取自 `product_class`；`productName`、`productRiskLevel`、`termDays`、`minAmount`、`onSale` | `product` |
| `Holding` | `heldBy`、`ofProduct`、`amount`、`maturityDate` | `holding` |
| `Contact` | `contactOf`、`channel`、`contactDate`、`connected` | `contact` |
| `Transaction` | `transactionOf`、`txnDate`、`txnAmount`、`kind` | `txn` |
| `MonthlyAsset` | `assetOf`、`month`、`avgAum` | `asset_monthly` |
| `Feedback` | `feedbackOf`、`aboutCampaign`、`outcome`、`note`、`feedbackDate`、`inCall`、`ruleId`、`ruleVersion`、`declineReason` | `feedback` |
| `Answer` | `answerOf`、`answerAbout`、`answer`、`answerDate` | 视图 `last_answer` |
| `Campaign` 及子类 | `minRiskLevel`、`mandatoryDisclosure`、`benefit`、`priority`、`exclusiveGroup`、`sells`、`quota`、`notAlongside`、`validFrom`、`validTo` | 无，写在 `campaigns.ttl` |
| `Policy` | `appliesTo` | 无，写在 `campaigns.ttl` |

产品类层次：`Product` 之下是 `DemandDeposit`、`TimeDeposit`（之下 `LumpSumDeposit`、`InstallmentDeposit`）、`WealthProduct`、`Fund`、`CreditCard`。活动类层次：`Campaign` 之下是 `WealthCampaign`（之下 `PensionCampaign`、`FundCampaign`）、`DepositCampaign`、`CardCampaign`、`ServiceCampaign`。

命名约定：

- 词汇的命名空间是 `https://example.org/bank-marketing#`。实例的 IRI 是 `https://example.org/bank-marketing/<类>/<主键>`，例如 `…/customer/{customer_id}`。
- 类用大驼峰，属性用小驼峰。口径文件里直接用这些名字，不另起一套。
- 一个属性只写一个定义域，所以持有金额是 `amount`，交易金额是 `txnAmount`。实测让两者共用 `amount`、写两个定义域，Ontop 数出的交易从 653,576 条变成 916,723 条，正好多出全部持有记录：两个定义域在 OWL 里是“同时属于两个类”。
- 枚举值在数据里存英文编码，中文标签和同义词写在 `bank.ttl`，用 `valueOf` 和 `code` 对到属性和取值；允许哪些取值以 `shapes.ttl` 为准。
- 计量单位（`unit`）和记录的叫法（`recordName`，例如“{}触达”）也是 `bank.ttl` 里的注解，中文回读和证据的展示值从这里取。
- 绑定只写一个方向（`heldBy`、`contactOf`、`transactionOf`、`assetOf`、`answerOf`）。从客户出发的方向在本体里用 `owl:inverseOf` 声明：`holds`、`hasContact`、`hasTransaction`、`hasMonthlyAsset`。口径文件里写的是从客户出发的这一组。`feedbackOf` 没有反方向：口径看的是最近答复，不是每一条反馈，客户用 `hasAnswer` 指过去。
- 由规则推出的类和属性（具名客群的类、`suitableFor` 适合的活动、`contactableFor` 能联系的活动）在本体里也要声明并配中文标签，语义层才查得到，回读和起草都要用。实测不声明 Ontop 也能推出，给 `suitableFor` 加上定义域和值域结果也不变。具名客群声明成 `Customer` 的子类，实测结果和生成的 SQL 都不变。

派生属性是本体里的属性，带注解写明从哪个基础属性、按哪种方式推导。它们没有绑定，由规则生成器按基准日折成对基础属性的条件（第 8.3 节）。先支持四种：

| 派生属性 | 基础属性 | 折算 |
|---|---|---|
| `age`（周岁）、`yearsSinceAssessment`（距测评年数） | `birthDate`、`assessmentDate` | “不低于 N”折成“日期不晚于基准日减 N 年”。满一周年的当天算 1 |
| `daysToMaturity`（距到期天数） | `maturityDate` | “在 a 到 b 之间”折成“到期日在基准日加 a 天到加 b 天之间” |
| `daysSinceContact`、`daysSinceTxn`、`daysSinceOpen`、`daysSinceAnswer`（距今天数） | `contactDate`、`txnDate`、`openDate`、`answerDate` | “小于 N”折成“日期晚于基准日减 N 天” |
| `monthsAgo`（距今整月数） | `month` | “1 到 3 之间”折成“月份在基准日所在月之前的 3 个整月之内” |

完整的折算表和边界约定在第 8.3 节。

### 6.3 绑定

实测用到的 R2RML 写法：表、主键模板做主语、列做宾语、外键拼成 IRI 模板、类名取自某一列（给 `rdf:type` 配一个 IRI 模板）。

类名取自数据列时，Ontop 在启动时确定这一列有哪些取值。实测：启动之后才出现的新类名查不到，重启后才查得到；已有类名下新增的行不用重启。所以产品目录里出现新的类名时要重启 Ontop，并且数据质量检查要拦住本体里没有的类名。

### 6.4 约束和数据质量

`shapes.ttl` 里先写三种约束：必填、枚举、取值范围。程序按绑定把它们转成对业务表的 SQL 检查，结果写进 `app.dq_result`。这个转换在 [src/quality/check.ts](../src/quality/check.ts)，另加一条“产品类名必须是本体里 `Product` 的下级类”。命令是 `pnpm data:check`，有不合格时退出码为 1。

### 6.5 第一批 20 个活动（建议清单）

活动的名字和门槛都是合成的，M0 可以调整。要守住的是覆盖面：属性比较、派生属性、客群、`exists`、`not_exists`、`count`、`sum` 各有两个以上的活动用到，`avg` 和 `any` 至少出现一次，前三个具名客群各被两个以上的活动引用。`in`、`!=`、`min`、`max` 这一批活动用不到，靠写法对账覆盖。

| # | 活动（本体里的名字） | 活动类 | 口径要点 | 主要写法 |
|---|---|---|---|---|
| 1 | 养老理财体验周（`PensionWeek`） | `PensionCampaign` | 55 周岁及以上；临期定存客户 | 派生属性、客群 |
| 2 | 个人养老金开户礼（`PensionAccountGift`） | `PensionCampaign` | 30 至 59 周岁；代发工资客户 | `between`、客群 |
| 3 | 活期闲钱理财（`IdleCashToWealth`） | `WealthCampaign` | 活期存款合计不低于 10 万；未持有理财产品 | `sum`、`not_exists` |
| 4 | 理财到期续接（`WealthMaturityRenewal`） | `WealthCampaign` | 持有的理财产品 15 天内到期 | `exists` 加时间窗 |
| 5 | 财富客户专属理财（`AffluentWealthInvite`） | `WealthCampaign` | 财富客户 | 客群（`avg` 加月份窗口） |
| 6 | 基金定投启航（`FundAutoInvest`） | `FundCampaign` | 25 至 45 周岁；未持有基金 | `between`、`not_exists` |
| 7 | 基金加仓季（`FundTopUp`） | `FundCampaign` | 持有基金；近 90 天没有基金申购 | `exists`、交易上的 `not_exists` |
| 8 | 大额存单专享（`LargeCertificate`） | `DepositCampaign` | 活期存款合计不低于 20 万 | `sum` |
| 9 | 定期到期续存礼（`TimeDepositRenewal`） | `DepositCampaign` | 临期定存客户 | 客群复用 |
| 10 | 代发客户定存加息（`PayrollTimeDeposit`） | `DepositCampaign` | 代发工资客户；未持有定期存款 | 客群、`not_exists` |
| 11 | 新客存款礼（`NewCustomerDeposit`） | `DepositCampaign` | 开户不满 90 天；未持有定期存款 | 派生属性、`not_exists` |
| 12 | 长辈存款关怀（`SeniorDepositCare`） | `DepositCampaign` | 60 周岁及以上，或风险等级为 1 级 | `any`（含可空属性） |
| 13 | 首卡礼遇（`FirstCardOffer`） | `CardCampaign` | 未持有信用卡；代发工资客户 | `not_exists`、客群 |
| 14 | 账单分期优惠（`CardInstallment`） | `CardCampaign` | 持有信用卡；近 30 天信用卡消费合计不低于 5,000 元 | `exists`、`sum` 加时间窗 |
| 15 | 信用卡消费唤醒（`CardReactivation`） | `CardCampaign` | 持有信用卡；近 90 天没有信用卡消费 | `exists`、`count` 为零 |
| 16 | 白金卡升级（`PlatinumUpgrade`） | `CardCampaign` | 持有信用卡；财富客户；没有信用卡白金卡 | `exists`、客群复用、`count` 为零 |
| 17 | 高频消费返现（`FrequentSpenderCashback`） | `CardCampaign` | 近 30 天信用卡消费不少于 5 笔 | `count` 不少于 N |
| 18 | 代发客户权益包（`PayrollBenefits`） | `ServiceCampaign` | 代发工资客户；开户满 365 天 | 客群、派生属性 |
| 19 | 财富体检（`WealthCheckup`） | `ServiceCampaign` | 上月月日均资产不低于 20 万；近 90 天没有电话触达 | `exists`、`count` 为零 |
| 20 | 睡眠客户唤醒（`DormantWakeup`） | `ServiceCampaign` | 开户满 365 天；近 180 天没有交易 | 派生属性、`not_exists` |

具名客群有 12 个，前三个有活动引用：

- 临期定存客户（`NearMaturityTimeDepositCustomer`）：持有 30 天内到期的定期存款。
- 代发工资客户（`PayrollCustomer`）：近 60 天有代发工资入账。
- 财富客户（`AffluentCustomer`）：近 3 个整月的月日均资产，平均不低于 50 万。

另外 9 个是给新活动准备的。现有的活动照原样写着条件，没有换成引用：

- 信用卡持卡客户（`CreditCardHolder`）：持有信用卡。
- 高频消费客户（`HighFrequencySpender`）：信用卡持卡客户的下级，近 30 天信用卡消费满 5 笔。
- 基金客户（`FundCustomer`）：持有基金。
- 年轻客户（`YoungCustomer`）：25 至 45 周岁。
- 新客户（`NewCustomer`）：开户不满 90 天。
- 理财到期客户（`WealthProductMaturityCustomer`）：持有 15 天内到期的理财产品。
- 睡眠客户（`DormantCustomer`）：开户满 365 天，近 180 天没有任何交易。
- 长辈客户（`SeniorCustomer`）：60 周岁及以上。
- 临近退休客户（`NearRetirementCustomer`）：年满 55 周岁的临期定存客户。

活期资金客户（`DemandDepositCustomer`）只有名称，写不进口径：现有的活动一个要 10 万元，一个要 20 万元，门槛还没有定。

类级策略，活动沿着自己的类一路向上，把遇到的策略全部叠加。每条策略属于一层：“适合”那一层客户来问和主动联系都要看，“能联系”那一层主动联系时才看。

| 挂在哪个活动类 | 适合，排除条件 | 能联系，排除条件 |
|---|---|---|
| `Campaign`（所有活动） | | 谢绝营销 |
| `WealthCampaign`（含养老、基金） | 风险等级低于活动的最低风险等级 | 近 30 天电话触达已有 2 次 |
| `DepositCampaign` | | 近 30 天电话触达已有 3 次 |
| `CardCampaign` | 不满 18 周岁或超过 60 周岁 | 近 30 天电话触达已有 2 次 |

每个活动在 `campaign_docs/` 里有一份活动文档（Markdown，一页左右），内容包括活动时间、目标客群、权益、必须披露语、注意事项。文档是 M2 起草流水线的输入，所以口径要点要用业务人员的话写在文档里，不能直接抄规则。

## 7. 口径文件

口径写在 YAML 文件里，人写、人审。程序把它生成成 Ontop 的规则和查询（第 8 节）。文件里的词都是本体里的类和属性，写错名字在生成时报错。格式已在 M1 定稿，结构定义在 [src/rules/schema.ts](../src/rules/schema.ts)。

### 7.1 三种文件

活动口径，一个活动一个文件：

```yaml
# rules/campaigns/pension_week.yaml
rule: R-12
campaign: PensionWeek
version: 1
effective: {from: 2026-12-01, to: 2027-01-31}
subject: Customer
when:
  all:
    - {path: age, op: ">=", value: 55, quote: "年满 55 周岁"}
    - {is_a: NearMaturityTimeDepositCustomer, quote: "名下定期存款将在 30 天内到期"}
source: {doc: campaign_docs/pension_week.md, section: "二、目标客群"}
```

具名客群，定义一次，多个活动引用：

```yaml
# rules/segments/near_maturity_time_deposit.yaml
segment: NearMaturityTimeDepositCustomer
version: 1
subject: Customer
when:
  all:
    - exists:
        link: holds
        where:
          all:
            - {path: ofProduct, is_a: TimeDeposit}
            - {path: daysToMaturity, op: between, value: [0, 30]}
```

类级策略，挂在活动类上。同一个活动类上两层都有的，写成两个文件：

```yaml
# rules/policies/wealth_suitability.yaml
policy: WealthSuitabilityPolicy
applies_to: WealthCampaign
layer: suitability
version: 2
subject: Customer
unless:
  any:
    - {path: riskLevel, op: "<", value_from: campaign.minRiskLevel}   # 适当性
    - {path: yearsSinceAssessment, op: ">=", value: 1}   # 测评满 12 个月要重做
    - {path: age, op: "<", value: 18}   # 年龄限制
```

```yaml
# rules/policies/wealth_campaign.yaml
policy: WealthContactPolicy
applies_to: WealthCampaign
layer: contact
version: 4
subject: Customer
unless:
  any:
    - {function: connected_calls, with: {days: 30}, op: ">=", value: 2}   # 频控
waived_by: appointment   # 客户自己约的，日子到了照样联系，只谈约好的活动
```

字段：

- `rule`、`segment`、`policy`：编号或名字。客群和策略的名字就是本体里对应的类名或个体名。
- `layer`：策略属于哪一层。`suitability` 是适合，客户来问和主动联系都看；`contact` 是能联系，主动联系时才看。存发布时每条策略都要写。以前的发布没有写，两种情况都拦。
- `waived_by`：只有能联系那一层的策略可以写，取值只有 `appointment`。客户自己约的日子到了，这条策略没过也照样联系，只谈约好的活动。现在三条数电话的策略写着。
- `order`：活动口径才有，可以不写。名单照它从大到小排，引用一个函数，例如 `{function: demand_deposit_total}`，而且自己的条件里要用到这个函数。起草的模型不管它。
- `version`：整数，每改一次加一。
- `effective`：这一版口径的生效期，要落在活动自己的有效期（`validFrom` 到 `validTo`）之内。
- `subject`：判定的对象，第一阶段都是 `Customer`。
- `source`、`quote`：出处。`quote` 是活动文档里的原句，活动口径最外层的每一条都要有，`where` 里面的可写可不写。客群和策略没有对应的文档，不能写 `quote`。

### 7.2 条件的写法

| 写法 | 含义 |
|---|---|
| `{path, op, value}` | 当前对象的一个属性和常量比较。`op` 可以是 `=`、`!=`、`<`、`<=`、`>`、`>=`、`between`、`in` |
| `{path, is_a: 类}` | 属性指向的对象属于某个类，含子类 |
| `{is_a: 客群}` | 当前对象属于某个具名客群 |
| `{is_not_a: 客群}` | 当前对象不属于某个具名客群 |
| `exists: {link, where}` | 存在满足条件的关联记录 |
| `not_exists: {link, where}` | 不存在这样的关联记录 |
| `{function: 函数, with: {参数: 整数}, op, value}` | 函数算出来的数和常量比较，见第 7.4 节。函数没有参数的不写 `with` |
| `count: {link, where, op, value}` | 满足条件的关联记录有几条 |
| `sum`、`avg`、`min`、`max`：`{link, path, where, op, value}` | 关联记录某个属性的合计、平均、最小、最大 |
| `all: [...]`、`any: [...]` | 且、或，可以嵌套 |
| `value_from: campaign.<属性>` | 代替 `value`，取活动的属性值。只用在策略里 |
| `{path, op: "=", value_from: campaign}` | 记录指向的活动，就是正在判断的这一个。`path` 只能是指向活动的属性，例如 `answerAbout`。只用在策略里，回读成“对这个活动” |
| `{path, op: "=", value: 活动}` | 记录指向的活动，就是指定的这一个。`value` 写活动的英文名，例如 `PensionWeek`，`path` 同上。活动口径、客群、策略里都能用，回读成“对养老理财体验周” |

`path` 只走一步；要跨到关联记录，用 `exists` 这一类写法。`link` 是从当前对象出发的对象属性，例如 `holds`、`hasContact`。

`count`、`sum`、`avg`、`min`、`max` 这五种聚合，2026-12-30 起不能直接写在口径里，只能引用函数，直接写着的存不了发布。以前的发布和起草的模型写着的，照样读得进来。

写法上的限制，违反了检查时会报错：

- `where` 里只写关联记录自己的条件：属性比较、`{path, is_a}`、`exists`、`not_exists`、`all`、`any`。函数、聚合和具名客群（`is_a`、`is_not_a`）只能直接写在客户这一层。
- 从关联记录不能再走回客户（例如 `link: heldBy`），客户自己的条件直接写在最外层。
- `sum`、`avg` 只能用在数字上；`min`、`max` 还可以用在日期和派生属性上。
- 指向活动的属性只能用 `=`，`value` 得是本体里有的活动。从本体里删掉一个还被指着的活动，存不了发布。
- 布尔值和字符串（含枚举）只能用 `=`、`!=`、`in`。`between` 含两端，写成 [小, 大]。
- 取值在 `shapes.ttl` 给这个属性列的枚举和上下限之内，例如风险等级只能写 1 到 5。派生属性往前往后最多推一千年，再远折不出合法的日期，数据库会报错（第 17 节第 19 条）。

### 7.3 语义约定

- **封闭世界**：没有记录就是没有。计数和合计遇到没有记录时按 0 算。
- **缺数据不推**：属性值为空时，带这个属性的条件按不满足处理。平均、最小、最大遇到没有记录时也按不满足处理。只有“不属于某客群”例外：缺数据的客户不在客群里，所以算满足。
- **排除条件取反成正向条件**：`unless` 里的每一项，由生成器换成等价的准入条件，并要求用到的属性有值。实测照字面写成否定形式，会多圈进风险等级为空的客户，实验里是 355 人。
- **基准日**：每次生成带一个基准日，和“今天”有关的条件都按它折成日期常量（第 8.3 节）。
- **策略继承**：策略对 `applies_to` 那个活动类及其子类下的所有活动生效。`value_from` 引用的活动属性，生成时从语义层取值，折成常量。
- **判定的先后**：资格（活动口径）、适合那一层的策略、能联系那一层的策略、排序（优先级、互斥组、取前 N）。资格和适合那一层都过，是“适合”；再加上能联系那一层，是“能联系”。这三样生成规则，排序在程序里单独一步（第 9.4 节）。
- **不能递归**：客群之间的引用不能成环，“不属于”也算引用。
- **逃生口**：写不进这套格式的口径，在库里建一个视图算好，照普通的表绑定成类和属性，单独标记、单独评审。2027-01-01 试过，圈出的人和手写 SQL 相同（第 16 节 M9 第 5 步）。原来写的是在绑定里直接写一段 SQL（R2RML 的 `rr:sqlQuery`），那条路走不通，见第 17 节第 35 条。

`unless` 各项怎么取反：

| 排除条件 | 生成的准入条件 |
|---|---|
| 属性比较，如 `riskLevel < 2` | 属性有值，且 `riskLevel >= 2` |
| `between [a, b]` | 属性有值，且小于 a 或大于 b |
| `in` 列表 | 属性有值，且不在列表里 |
| `exists` | `not_exists`；反过来也一样 |
| `count`、`sum` 的比较 | 没有记录记 0，比较取反 |
| `avg`、`min`、`max` 的比较 | 有记录，且比较取反 |
| `{is_a: 客群}` | 不属于这个客群；`is_not_a` 反过来 |
| `any: [...]` | 各项分别取反，用“且”连起来 |
| `all: [...]` | 各项分别取反，用“或”连起来 |

### 7.4 函数

函数是一种有名字的汇总：从一位客户的记录里算出一个数，例如近 30 天给他打过几次电话。定义放在 `functions/`，一个函数一个文件，文件名就是函数名。口径只写引用，所以同一种算法只有一处定义。

```yaml
# functions/phone_contacts.yaml
function: phone_contacts
label: 近 {days} 天电话触达次数
description: 只数电话，短信和手机银行推送不算
on: Customer
params:
  days: {type: integer, label: 天数, min: 1, max: 365}
compute:
  count:
    link: hasContact
    where:
      all:
        - {path: channel, op: "=", value: phone}
        - {path: daysSinceContact, op: "<", value: $days}
```

字段：

- `label`：给人看的名字。每个参数都要写在里面，不然看不出算的是哪一段。
- `params`：现在只有整数一种，`min` 和 `max` 是能填的范围。没有参数的不写。
- `compute`：第 7.2 节的五种聚合，去掉 `op` 和 `value`。`where` 里的取值可以写 `$参数`。

现在有七个：

| 函数 | 用在哪里 |
|---|---|
| `phone_contacts` 近 {days} 天电话触达次数 | 财富体检：90 天 0 次 |
| `connected_calls` 近 {days} 天接通的电话 | 理财类、信用卡类策略：30 天满 2 次不联系。存款类策略：30 天满 3 次不联系 |
| `card_spend_count` 近 {days} 天信用卡消费笔数 | 信用卡消费唤醒：90 天 0 笔。高频消费返现、高频消费客户：30 天满 5 笔 |
| `card_spend_total` 近 {days} 天信用卡消费合计 | 账单分期优惠：30 天满 5,000 元 |
| `demand_deposit_total` 活期存款合计 | 活期闲钱理财：满 10 万元。大额存单专享：满 20 万元 |
| `average_assets` 近 {months} 个整月平均资产 | 财富客户：3 个月满 50 万元 |
| `platinum_card_count` 信用卡白金卡笔数 | 白金卡升级：0 笔 |

怎么用上的，代码在 [src/rules/functions.ts](../src/rules/functions.ts)：

- **读文件时就展开**成第 7.2 节的聚合，后面的检查、生成、回读都不知道有函数。所以换成引用，生成的规则和查询一个字不变。报错写的仍是文件里的位置。
- **存发布时**，口径里直接写着的聚合要报错：和哪个函数算的一模一样，就写出该换成哪一句；只是同一种记录，就说先看哪个函数能不能用。
- **起草时反过来**：给模型看的仍是展开的样子，模型写的聚合和哪个函数算的一模一样，程序就换成引用（第 11 节）。对着工作目录里的函数换，不管正在运行的发布里有没有，因为草稿要放进工作目录。条件的先后不同，不算一模一样，留给人看，不去猜；`where` 里的引文不比，换了以后也不留。
- **没有 `functions/` 的旧发布**照样能切换、能重放。
- **改了函数的定义，引用它的口径全都跟着变**，它们的 `version` 不会自己加，和改客群、改策略一样。采纳率按口径的版本汇总，会把前后合在一起。

函数只读，改数据的是动作（第 10.3 节）。另外两种现成的“函数”留在原处：客群返回是或否，在 `rules/segments/`；年龄、距今几天这类日期换算，在 `bank.ttl`。

## 8. 规则生成器

输入：口径文件、基准日、从 Fuseki 取到的词汇和活动参数。输出都在 `build/releases/<发布号>/<基准日>/` 下，不手改：

| 产物 | 用途 |
|---|---|
| `rules.toml` | Ontop 启动时加载。每个具名客群一条规则；基准日在生效期内的每个活动两条，适合一条，能联系一条 |
| `<活动>.suitable.rq` | 适合的客户的独立查询，条件写全，不引用规则，客群的定义已经内联。用来和规则互相对账 |
| `<活动>.match.rq` | 能联系的客户的独立查询，写法同上。除了对账，还用于影响预览，也是规则功能出问题时的后路 |
| `<活动>.evidence.rq` | 单客户证据查询的模板，带一个客户占位符 |
| `<活动>.list.rq` | 一位客户经理名下能联系的客户，首页和名单用，带一个工号占位符，见第 8.5 节 |
| `manifest.json` | 每个活动的优先级、互斥组、口径编号和版本、生效期，以及条件清单：编号、属于哪一层（`eligibility` 是活动自己的资格，`policy` 是适合的策略，`contact` 是能联系的策略）、中文回读、折算后的门槛、出处、对应证据查询的哪一列。先后是资格、适合、能联系 |

中文回读由程序从口径和本体里的中文标签、单位生成，例如“年龄不低于 55 周岁”“属于临期定存客户（持有 0 至 30 天内到期的定期存款）”。评审和客户经理看到的都是它，不经过大模型。

以前的发布，策略没有写属于哪一层：条件清单里全部是 `policy`，先后不变；`rules.toml` 和分层之前逐字节相同，每个活动只有 `suitableFor` 一条，两层是一回事，查能联系的也查它。

### 8.1 生成前的检查

- 名字都能在本体里找到；`path` 的定义域和当前对象的类相符；`op`、`value` 的类型和属性的值域相符；取值不超出第 7.2 节说的范围。
- `value_from` 只出现在策略里，引用的活动属性在每个适用的活动上都有值。
- 客群引用不成环。
- 活动、具名客群、策略和口径文件一一对应：本体里每一个都用 `definedIn` 指向它的口径文件，每个口径文件里的名字也都在本体里。策略的 `applies_to` 和本体里写的相同，活动口径的编号不重复。
- `effective` 落在活动有效期内。
- `quote` 能在活动文档里逐字找到，`source` 写的章节也在文档里。比较前把连续的空白压成一个空格。
- 条件的写法不超出第 7.2 节的限制。
- 存发布时，每条策略都写明了属于哪一层。
- 存发布时，每个活动都有和口径文件同名的活动文档：二级标题恰好是五节，一、活动时间，二、目标客群，三、活动权益，四、必须披露语，五、注意事项，先后不变；本体里写的名称、权益、披露语逐字找得到，空白的算法和引文一样。起止日期、最低风险等级、卖哪几款、名额不查，新文档可能写成“月底”“稳健型”，仓库里的由测试管。
- 存发布时，本体里写了上下级、又都有定义的两个客群，下级的定义要保证满足上级：`{is_a: 上级}` 写在“且”里，或者“且”里引用的客群自己引用了上级。写在“或”里的不算。有三级的，一级只管引用上一级。
- 函数的文件名和函数名相同；参数在 `label` 和 `compute` 里都用到了；算法按参数的最小值和最大值各查一遍，中间的就都成立。引用的函数要有，参数不多不少，是整数，在范围之内。函数的定义没有写对时只报定义，不在每个引用它的地方再报一遍。

报错带上文件、行号、条件的位置和原因，全部问题一次报出，例如 `rules/campaigns/pension_week.yaml:8  when.all[0].path  本体里没有属性 ageing`。M2 把这些报错原样交回模型。

发布里不带活动文档，所以引文、章节和活动文档的样子只在存发布时核对，从已有的发布生成时不再核对。这些都过了，还要限时试跑，见第 9.1 节。

### 8.2 条件怎么写成 SPARQL

下表每一行都实测过：在 100 万客户、250 万持有、300 万触达上，Ontop 的结果和手写 SQL 一致。多数行比的是结果集（差集为空），`in`、`!=` 这一行比的是条数。文件在 [spike/model/](spike/model/)，手写 SQL 在 [spike/model/hand.sql](spike/model/hand.sql)。

| 条件 | 生成的写法 | 实测文件 |
|---|---|---|
| 属性比较 | `?c :riskLevel ?r . FILTER(?r >= 2)`。属性用必选模式取，值为空的客户自然落选 | `q_r12.rq`、`q_int_eq.rq` |
| `in`、`!=` | `FILTER(?ch IN ("phone", "sms"))`、`FILTER(?ch != "phone")` | `q_in.rq`、`q_not_eq.rq` |
| 属性指向的类 | `?h :ofProduct ?p . ?p a :TimeDeposit`。子类由 Ontop 展开 | `q_r12.rq` |
| 属于某客群 | `?c a :NearMaturityTimeDepositCustomer`。客群自己是一条规则 | `rules_forms.toml` |
| 不属于某客群 | `FILTER NOT EXISTS { ?c a :CardHolder }` | `rules_forms.toml` |
| 指向指定的活动 | `?a :answerAbout :PensionWeek`。和“正在判断的那个活动”是同一种写法，只是名字写在口径里 | M9 加的，见下面的对账测试 |
| `exists` | `FILTER EXISTS { ?h :heldBy ?c ; ... }` | `rules_exists.toml`、`q_r12.rq` |
| `not_exists` | `FILTER NOT EXISTS { ... }` | `rules_exists.toml`、`q_not_exists.rq` |
| 缺数据也算满足的比较 | `OPTIONAL { ?c :riskLevel ?r } FILTER(!BOUND(?r) \|\| ?r < 2)`。只在独立查询和证据查询内联“不属于某客群”时出现 | M1 加的，见下面的对账测试 |
| `count` | `OPTIONAL { SELECT ?c (COUNT(?t) AS ?n) WHERE { ... } GROUP BY ?c } FILTER(COALESCE(?n, 0) < 2)` | `q_r12.rq`、`q_count_zero.rq`、`q_count_ge.rq` |
| `sum` | 和 `count` 同样的写法，换成 `SUM` | `rules_forms.toml`。门槛是“不低于”时不加 `OPTIONAL` 的写法也测过：`q_sum.rq`、`q_sum_window.rq` |
| `avg`、`min`、`max` | `{ SELECT ?c (AVG(?a) AS ?s) WHERE { ... } GROUP BY ?c } FILTER(?s >= 400000)`。不加 `OPTIONAL`，没有记录的客户落选 | `q_avg.rq`、`q_max.rq` |
| `any`，客户这一层 | `{ SELECT ?c WHERE { ?c a :Customer . 支一 } } UNION { SELECT ?c WHERE { ?c a :Customer . 支二 } }`，每一支各写各的 | M2 换的写法，见下面第四条约束 |
| `any`，`where` 里面 | `FILTER(?a >= 400000 \|\| ?p = ...)`，用到的属性改用 `OPTIONAL` 取。这里不能拆成 `UNION`：一条记录同时满足两支时，计数和合计会把它算两遍 | `q_any.rq`，加下面的对账测试 |

M1 起由 [test/integration/forms.test.ts](../test/integration/forms.test.ts) 对账：现在是 105 种写法，每个函数至少用到一次。各自生成规则、独立查询和证据查询，三条路都和手写 SQL 比。M2 起另有 40 份随机组合，从这些写法里挑几种拼成且、或，再配上频控。M9 加了“不属于某客群”和“指定的活动”，这两种另有 12 份，每份至少有一条；它们不加进原来挑的范围，不然那 40 份会全部换掉。

五条约束：

- 聚合不能放进 `FILTER NOT EXISTS`，Ontop 报不支持。计数和合计一律用上表的 `OPTIONAL` 加 `COALESCE`。
- 规则里从客户出发的关联（`holds`、`hasContact`）由生成器换成有绑定的那个方向（`?h :heldBy ?c`）。实测 Ontop 自己也认 `owl:inverseOf`（`q_inverse.rq`，结果一致），统一换掉是为了让生成的写法和上表一致。
- `not_exists` 里面再用 `not_exists` 走回客户，Ontop 5.5.0 报内部错误（HTTP 500，`SQLSerializationException`）。所以检查时拒绝走回客户的 `link`。两层嵌套本身没有问题，`exists` 和 `not_exists` 的四种组合都对过账。汇总的 `where` 里再写 `not_exists` 也报同一个错，检查还没有拦；要数“不是某款产品”的，写成 `exists` 加 `!=`。
- 客户这一层的“或”不能写成 `FILTER(EXISTS { ... } || EXISTS { ... })`。单独用是对的（`q_or_exists.rq`），但有两支都要查关联记录、同一条口径里又有用 `OPTIONAL` 取的值（频控的计数就是）时，Ontop 5.5.0 会圈错人，不报错。10 万客户上，“有基金或有理财”配上理财类的策略，圈出 23,599 人，手写 SQL 是 32,804 人。M1 用的就是这种写法，M2 换掉了。
- “不属于某客群”配上平均资产，会碰到第 17 节第 34 条那个毛病：圈得对，但是 PostgreSQL 会选到跑几分钟的执行计划。10 万客户上拿 11 个客群量过，都配“近 3 个整月平均资产不低于 50 万元”和理财类的频控，每种重新统计 8 次：
  - 一条“不属于”：规则、独立查询、名单都在 0.3 秒以内。独立查询里展开客群的定义时，要套一层去重（`FILTER NOT EXISTS { SELECT DISTINCT ?c WHERE { … } }`），和客群写成规则时一样；不套的话，代发工资、信用卡持卡、基金这三个每次都跑不完。直接写的 `not_exists` 不能也这样套：试过，照规则圈人的批量从 2 秒变成 4 分钟。
  - 两条“不属于”：11 种搭配里有 6 种，照规则圈人每次都跑不完，存发布时限时试跑会拦下（第 9.1 节）。把两个客群写成一个（`any` 里两条 `is_a`），再排除这一个，这 6 种都在 0.3 秒以内。

第 7.1 节的四个文件加上“谢绝营销”这条全局策略，在基准日 2026-12-28 对应下面三条规则。生成器写出来的变量名和排版不同，意思一样，快照在 [test/unit/generate.test.ts](../test/unit/generate.test.ts)。

```sparql
INSERT { ?c a :NearMaturityTimeDepositCustomer . }
WHERE {
  ?c a :Customer .
  FILTER EXISTS { ?h :heldBy ?c ; :ofProduct ?p ; :maturityDate ?m . ?p a :TimeDeposit .
                  FILTER(?m >= "2026-12-28"^^xsd:date && ?m <= "2027-01-27"^^xsd:date) }
}
```

```sparql
INSERT { ?c :suitableFor :PensionWeek . }
WHERE {
  ?c a :Customer , :NearMaturityTimeDepositCustomer ; :birthDate ?b ; :riskLevel ?r .
  FILTER(?b <= "1971-12-28"^^xsd:date && ?r >= 2)
}
```

```sparql
INSERT { ?c :contactableFor :PensionWeek . }
WHERE {
  ?c :suitableFor :PensionWeek ; :marketingOptOut ?o .
  FILTER(?o = false)
  OPTIONAL { SELECT ?c (COUNT(?t) AS ?n)
             WHERE { ?t :contactOf ?c ; :channel "phone" ; :contactDate ?d . FILTER(?d > "2026-11-28"^^xsd:date) }
             GROUP BY ?c }
  FILTER(COALESCE(?n, 0) < 2)
}
```

能联系的那条从适合的客户里挑，不重抄前面的条件。条件写全的写法也量过：10 万客户上，20 个活动圈出的人都相同，在线评估的中位耗时是 16.2 到 16.3 毫秒，引用 `suitableFor` 的是 17.2 到 17.5 毫秒。差不到 2 毫秒，所以不重抄。

分两层之前的实测：后两条原来是合在一起的一条，原样测过，配的客群规则是连接写法，圈出 9,656 人，与手写 SQL 一致（`rules_forms.toml`）。第一条这种“`?c a :Customer` 加 `FILTER EXISTS`”的规则体也测过，一致（`rules_exists.toml`）。把整条口径写成一条不引用客群的规则，同样是 9,656 人。当时的两条放在同一个文件里，M0 用手写的规则测过一次：10 万客户圈出 552 人，与手写 SQL 逐个比对，差集为 0。M1 换成生成的规则，20 个活动和 3 个客群共 23 条放在同一个文件里，在 10 万和 100 万客户上与手写 SQL 的差集都是 0。

`rules.toml` 的格式是一个 `rules` 数组，每个元素是一条带前缀声明的 `INSERT ... WHERE`，照 [spike/model/rules_forms.toml](spike/model/rules_forms.toml) 写。

### 8.3 基准日折算

| 派生属性上的条件 | 折成基础属性上的条件 |
|---|---|
| `age >= N` | `birthDate` 不晚于基准日减 N 年 |
| `age < N` | `birthDate` 晚于基准日减 N 年 |
| `age between [a, b]` | `birthDate` 不晚于基准日减 a 年，且晚于基准日减 b+1 年 |
| `daysToMaturity between [a, b]` | `maturityDate` 在基准日加 a 天到加 b 天之间，含两端 |
| `daysSinceContact < N` | `contactDate` 晚于基准日减 N 天 |
| `daysSinceContact >= N` | `contactDate` 不晚于基准日减 N 天 |
| `monthsAgo between [a, b]` | `month` 在基准日所在月首日减 b 个月到减 a 个月之间，含两端 |

- `age > N` 按 `age >= N+1` 处理，`age <= N` 按 `age < N+1` 处理。其余比较照此类推。
- 基准日减 N 年落在不存在的 2 月 29 日时，取 2 月 28 日。
- 日期一律当作 `YYYY-MM-DD` 字符串，用整数做加减，不用带时区的日期对象。
- 实测只覆盖基准日 2026-12-28：“55 周岁及以上”折成 `birthDate <= 1971-12-28`，与数据库年龄函数的结果集一致；“45 至 59 周岁”按上表折算，也一致。其他基准日靠单元测试：随机取出生日期和基准日，折算前后的判定必须相同。M1 另在 2027-02-28、2027-03-01、2028-02-29 三天重新造数对过，20 个活动的独立查询与手写 SQL 相同。

### 8.4 证据查询

每个活动一条，客群和策略都内联，逐条件取出实际值。写法照 [spike/model/q_evidence_inlined.rq](spike/model/q_evidence_inlined.rq)：客户的 IRI 直接写进每个子查询，聚合不分组。

```sparql
SELECT ?b ?r ?o ?nWitness ?nearest ?n WHERE {
  VALUES ?c { <https://example.org/bank-marketing/customer/264> }
  OPTIONAL { ?c :birthDate ?b } OPTIONAL { ?c :riskLevel ?r } OPTIONAL { ?c :marketingOptOut ?o }
  { SELECT (COUNT(?h) AS ?nWitness) (MIN(?m) AS ?nearest)
    WHERE { ?h :heldBy <https://example.org/bank-marketing/customer/264> ; :ofProduct ?p ; :maturityDate ?m . ?p a :TimeDeposit .
            FILTER(?m >= "2026-12-28"^^xsd:date && ?m <= "2027-01-27"^^xsd:date) } }
  { SELECT (COUNT(?t) AS ?n)
    WHERE { ?t :contactOf <https://example.org/bank-marketing/customer/264> ; :channel "phone" ; :contactDate ?d .
            FILTER(?d > "2026-11-28"^^xsd:date) } }
}
```

- 实测返回恰好一行，取值与手写 SQL 一致，中位耗时 14 毫秒。M1 生成的查询中位 4 到 5 毫秒。
- 求平均、最小、最大时，另取参与计算的记录数，为 0 就算缺数据。Ontop 对空集合求平均得 0，不能当真。
- 没有满足条件的关联记录时，计数是 0，最近值为空。属性为空时该列为空。客户号不存在时，属性列全空、计数为 0，所以客户存不存在要在建会话时另查。
- 模板里的客户占位符只接受纯数字，由程序替换。
- 逐条件的判定在程序里做：拿取回的原始值，和 `manifest.json` 里折算后的门槛比较，得出满足、不满足或缺数据。展示用的值（周岁、距到期天数）另算，只用于显示。
- 基准日不在生效期内的活动没有规则，证据查询仍然有。这时在最前面加一条“口径在 … 至 … 生效”，状态是不满足，说得出为什么不推。
- 证据给出两个结论：除了能联系那一层都满足，是适合；全部满足，是能联系。
- 推荐时，规则判定能联系、证据却有条件没满足的，直接报错，不给出推荐。

### 8.5 名单的查询

首页和名单要的是一位客户经理名下的客户。原来问的是规则推出的关系：

```sparql
SELECT ?c ?k WHERE { ?c :managedBy <https://example.org/bank-marketing/manager/1001> ; :contactableFor ?k }
```

工号只在最外面，数据库要先把 20 个活动对全部客户都算一遍，最后才挑出这一位的。现在每个活动一条查询，条件和 `.match.rq` 相同，工号写进每个从客户出发的子查询，只汇总名下的客户。同时最多问 4 条。

- 本机 10 万客户，每位经理头一次打开首页，中位从 658 毫秒变成 87 毫秒；名单从 612 毫秒变成 25 毫秒。
- 只量圈客这一步，没有问过的工号，分开问 38 毫秒；20 个活动合成一条要 289 毫秒，同一个工号再问是 48 毫秒，多半慢在 Ontop 改写。用 `VALUES` 列出名下全部客户，和原来一样慢。
- 它不经过规则，所以写法对账里每种条件多比一样：三位客户经理的名单，和手写 SQL 相同。
- 文件在切换发布时生成。换上这一版代码以前就在运行的，要重新切一次（`pnpm release:use <发布号>`），不然首页和名单会报错。容器每次启动都会重新生成，不用管。

**改写过的记住多少**（2026-12-31 查的）：Ontop 把一条查询改写成 SQL 以后记住，下次原样来问就不用再改写。工号写在查询里，所以一位经理的首页就是 20 条。它不会过期，只按条数丢最久没用的，重启后清空。上限是 `ontop.cache.query.size`，默认 1,000 条，现在设成 10,000（`src/engine/processes.ts`）。

- **默认的只够 48 位**：本机依次打开 70 位的首页，再从最近的往回开，前 48 位各约 23 毫秒，再往前的要重新改写，约 90 毫秒。
- **为什么是 10,000**：200 位经理的首页和名单共 4,600 条，剩下的给逐个客户的证据，一位客户最多 20 条。照样会满，满了从最久没用的丢起。
- **内存**：一条约 29 KB，装满约 290 MB。照 `compose.server.yaml` 的上限在本机容器里试，装满以后再临时起第二个 Ontop，两个同时做全量圈客，容器峰值 1,242 MB，上限 1,536 MB，没有因为内存不够被停掉。
- **头一次打开还是慢**，这个改动只管之后的。没有做预热。

## 9. 圈客引擎

### 9.1 发布、基准日和运行

- **发布**：本体、口径、函数、动作四样文件的快照，全文和内容哈希存进 `app.rule_release`。引擎只从发布运行：把快照展开到 `build/releases/<发布号>/`，Fuseki 和 Ontop 都从这里加载，所以坐席看到的活动事实和正在执行的口径属于同一个发布。回滚就是切回旧的发布号。
- **基准日**：不取系统时钟。合成数据是围绕一个基准日生成的，生成器把它记在库里，演示和测试默认用它；改用系统日期，“30 天内到期”“近 30 天”这类窗口就对不上数据了。
- **运行**：一个发布加一个基准日。切换任何一个都要重新生成、重启 Fuseki 和 Ontop、探活，实测共 4 秒左右。先生成再停旧进程，所以口径有错时原来的照常工作；引擎起不来时，两个都换回原来的。切到一半按 Ctrl+C，做完才停。切换期间来的请求等切换完再答；连不上 Ontop 时重试，最多 15 秒。重新生成数据和切换用同一把锁：等正在做的推荐、提交、批量和重放做完，再换业务表。
- **往回拨基准日**：在后来的基准日登记过触达，再拨回来，那几次触达的日期就在基准日之后。“近 30 天”只写了下限，频控照样把它们算进去，客户资料里却不列。`pnpm release:use` 切过去时会说有几次。口径要不要加上限，等用户定。
- **命令**：`pnpm release:create --by <经办> --reviewed-by <复核>` 检查工作目录里的本体、口径、函数和动作，动作还要照着写一遍再撤销（第 10.3 节），每个活动限时试跑一遍，通过了才存成一个发布，加 `--use` 接着切过去；两个名字必填，不能相同；`pnpm release:use <发布号> [--as-of <日期>]` 切换发布或基准日，回滚也用它；`pnpm release:list` 列出全部发布和状态。
- **限时试跑**：有的写法圈得对，却要跑几分钟（第 17 节第 34 条）。所以存发布的最后，临时起一个 Ontop，把每个活动一个一个跑一遍，10 秒跑不完的停掉，全部跑过以后一起报，写明是哪个活动、跑了几秒。每个活动跑两条：照规则圈人，批量用的；独立查询，影响预览用的。同一条口径，两边的执行计划不同，会一快一慢，只跑一条看不全。基准日不在生效期内的活动还没有规则，只跑得到独立查询。命令行和发布页走同一段（`src/engine/release.ts` 的 `trialRun`），有跑不完的，发布和展开的文件都不留。
  - 内容和已有的发布相同时不跑。`pnpm stack:up` 存的第一个也不跑：内容就是仓库里的，机器慢的时候因为超时起不来，就没有办法修了。
  - 超时断开以后，Ontop 不会去停数据库里的那条查询，实测过了 27 秒还在跑。所以由程序按 Ontop 的名字找到它，用 `pg_cancel_backend` 停掉。
  - 10 万客户上现有的 20 个活动，两条各跑一遍一共约 3 秒，最慢的一条 0.2 秒。命令行存一次从 1.3 秒变成 7.1 秒，多出来的一半是起停 Ontop。
  - 它只看得出现在慢不慢。白金卡升级写成 `not_exists`，同一份数据重新统计 20 次，14 次跑不完，6 次 0.1 秒就跑完了，要看 PostgreSQL 当时选了哪种执行计划。所以过了试跑的，以后仍然可能变慢，“没有某款产品”照旧写成函数。
- **在页面上提交的**：先存成一个没有复核人的发布，逐条通过以后才能启用，`pnpm release:use` 也拦着。见第 12.5 节。

### 9.2 批量圈客

圈的是能联系的客户。对每个在生效期内的活动，向 Ontop 发一条查询：

```sparql
SELECT DISTINCT ?c WHERE { ?c :contactableFor :PensionWeek }
```

- 用 `accept: text/csv` 取结果，边收边处理。第一行是列名，之后每行一个客户 IRI，去掉前缀就是客户号。
- 分批写进 `app.match`，一批几万行，用数组参数展开成行，不逐行插入。
- 同一个发布、同一个基准日重跑时，先删掉这次运行原有的行，结果可重复。一次运行在一个事务里，中途失败时上次的结果还在。
- 每次运行在 `app.batch_run` 记一行：发布号、基准日、起止时间、各活动的人数、结果的校验和。
- 命令是 `pnpm batch:run`。跑完和同一个发布、同一个基准日上次的校验和比，回滚之后靠它确认结果没有变。中间提交过动作的，会写明提交过几个，从上次开始跑的时候数起：动作改了业务数据，结果本来就会不同。

实测参考（100 万客户）：这条查询圈出 9,656 人时用了 0.26 秒；一条返回 49 万到 78 万行的查询用 1.2 到 1.9 秒；100 条规则逐条取回共 26.4 秒。以上都不含写回 `app.match` 的时间。M1 实测 20 个活动含写回 15 到 18 秒，共 166 万行（第 20 节）。

### 9.3 在线评估

```sparql
SELECT ?k WHERE { <https://example.org/bank-marketing/customer/264> :contactableFor ?k }
```

返回能为这位客户联系的全部活动，然后对要展示的活动各跑一次证据查询。换成 `suitableFor`，就是适合的全部活动。实测中位耗时：加载 4 个活动的规则时 9 毫秒，加载 100 条同形规则时 82 毫秒。M1 实测 20 个活动时中位 14 到 16 毫秒，分成两层以后多 1 到 2 毫秒（第 20 节）。命令行里用 `pnpm customer:evaluate <客户号>` 看一位客户的推荐和证据。

### 9.4 排序

只排能联系的活动。规则不管先推哪个，排序在程序里做，步骤固定：

1. 去掉名额用完的。电话次数满了、客户约好的日子到了的，只留约好的那个活动。
2. 从哪个活动的名单来，或者约好谈哪个，它排第一。其余按活动的 `priority` 从大到小排，相同时按活动名排，保证结果确定。
3. 同一个互斥组（`exclusiveGroup`）只留排在最前的一个。
4. 和已经选上的、这次谈话里已经答复过的活动，有一方写着“同一通不讲”（`apartFrom`）的，去掉。
5. 取前 N 个，默认 3。

第 1、2、4 步看的不是客户的数据：当时的名额、约定、从哪个活动来、答复过什么，一起存进 `app.recommendation.context`，重放照它算。M8 第 3 步以前的推荐这一列是空的，只按优先级、互斥组和前 N 个算。

被挡掉的活动连同原因一起返回，供 `why_not` 解释。批量结果 `app.match` 存的是排序之前的全量。

### 9.5 规则体检

每次批量之后在 `app.match` 上跑，由 `pnpm batch:run` 打印出来，不自动拦截发布：命中为零；命中全部客户；和另一个活动的人群完全相同；同一个互斥组内活动之间的重叠人数。评审报告对草稿做同样的检查，另外报两样：和继承到的策略重复的条件；基准日不在生效期内。

### 9.6 四个一致性检查

这四条是引擎的验收标准，也是回归测试：

1. 每个活动，规则圈出的人群和它的独立查询圈出的人群相同。适合的比 `.suitable.rq`，能联系的比 `.match.rq`，两边都再和手写 SQL 比。
2. 抽 1,000 位客户，在线评估说能联系的和批量结果相同，说适合的和手写 SQL 相同。
3. 证据查询的结论和规则一致：除了能联系那一层都满足，当且仅当规则判定适合；全部满足，当且仅当规则判定能联系。
4. 同一个发布、同一个基准日跑两次，`app.match` 的校验和相同；换一个基准日再换回来，也相同。

## 10. 工具和服务接口

### 10.1 查询工具

六个，都只读业务数据。工具只定义一次（Zod，`src/tools/tools.ts`），助手的模型调用和 HTTP 接口共用。返回值的类型在 `src/api.ts`，页面也用它。

```ts
// 客户号不在任何工具的参数里。它由会话注入，模型和客户经理都改不了。
recommend(args: { top_n?: number }): {
  recommendation_id: number; as_of: string; release: number;
  items: { campaign: string; label: string; rank: number; conditions: Condition[];
           benefit: string; disclosure: string | null }[];
  suppressed: ({ campaign: string; label: string } & Held)[];
}
// suitable 是适合，只看资格和适合的策略；contactable 是能联系，全部都要满足
explain(args: { campaign: string }): { campaign: string; label: string; suitable: boolean; contactable: boolean; conditions: Condition[] }
why_not(args: { campaign: string }): { campaign: string; label: string; suitable: boolean; contactable: boolean;
                                       failed: Condition[]; suppressed: Held | null }
campaign_detail(args: { campaign: string }): { campaign: string; label: string; class: string;
                                               valid_from: string; valid_to: string; benefit: string;
                                               disclosure: string | null; min_risk_level: number | null }
// 照客户的需要找产品。没有说的不填，填过的会沿用
find_products(args: { amount?: number; available_in?: string; needed_in?: string; fluctuation?: "none" | "small" | "large" }): FoundProducts
// 两三款放在一起比
compare_products(args: { products: string[] }): ComparedProducts

type Condition = {
  id: string;                          // manifest.json 里的条件编号
  layer: "eligibility" | "policy" | "contact"; // 资格、适合的策略、能联系的策略
  text: string;                        // 中文回读
  status: "met" | "not_met" | "no_data";
  shown: string | null;                // 展示值，例如“56 周岁”“28 天后到期”“0 次”
  source: string;                      // 出处
  waived?: true;                       // 没有满足，但是客户自己约的，这次放过
};
// 能联系却没有推的原因。by 是挡住它的那个活动
type Held = {
  reason: "quota"                      // 名额用完了
        | "appointment_only"           // 电话次数满了，只谈约好的
        | "exclusive_group"            // 和 by 同一个互斥组，by 排在前面
        | "not_alongside"              // 和 by 不能在同一通里讲
        | "top_n";                     // 这次推荐的个数满了
  by: string | null;
};
```

- `recommend` 给的是能联系的。三个工具里，能联系那一层的条件都写成 `contact`。适合却不能联系的，`suitable` 是 true，`contactable` 是 false，助手要说“适合，但现在不能主动联系”，不能说成不适合。
- 客户来问时，`recommend` 给适合的，不看互斥组和个数；没有给的只有两种原因，名额用完和同一通不讲。客户谢绝营销的，是空的，也不写原因。
- `find_products` 和 `compare_products` 看存款、理财和基金，不看信用卡。需要存在会话上，页面填的和助手填的是同一份，返回时带着算好的日子。类型 `FoundProducts`、`ComparedProducts` 在 `src/api.ts`。
- 因为停售、等级、测评、年龄不能卖的产品，只给名字和原因，期限和起购金额不给，助手没有东西可以介绍。只是不合这次需要的，`compare_products` 照给内容，再写明哪样不合。
- `campaign` 参数是枚举，取值是当前发布里的活动名。传了不存在的名字，工具返回错误和可选的名字。多传别的参数，例如客户号，也不收。
- `campaign_detail` 的数据来自 Fuseki，其余读工具来自 Ontop，两边都是生成好的查询。模型不写查询。
- 活动事实在一个发布里不会变，从 Fuseki 读一次就放在内存里，换了发布再重新读。
- 一次工具调用从头到尾在一个事务里，做完之前不会切换发布，前后几次查询出自同一个发布。
- 发给模型的结果去掉编号、排位和发布号。模型用不着，留着的话，里面的数字会让出口检查放过编造的数。最低风险等级写成“3 级”，不写光秃秃的 3，不然“年化 3%”也能通过。
- 证据只放折算后的值（周岁、距到期天数、次数、金额），不放出生日期、账号、持有记录号。方案第 9 节写的是“年龄段”，这里按方案第 6.1 节的卡片示例用周岁；要改成年龄段，只改展示值的格式化。

### 10.2 HTTP 接口

| 方法和路径 | 作用 |
|---|---|
| `GET /api/operators` | 客户经理名单，签入时选 |
| `GET /api/operators/:operator/home` | 首页：约好联系、日子到了的客户，带年龄、活期合计、30 天内到期的那一笔；没有约过、30 天内有到期、现在能联系的一共几位，列出最前面的 8 位和先讲哪个活动；手上的活动各能联系几位、已联系几位、还剩几个名额 |
| `GET /api/operators/:operator/campaigns/:campaign/customers` | 一个活动的名单，名下还能联系的客户，已经排好 |
| `POST /api/operators/:operator/campaigns/:campaign/customer` | 名单里的一位为什么适合、为什么排在这里、核对了什么。请求体是 `{"customer_id": "…"}` |
| `GET /api/campaigns/:campaign/guide` | 一个活动打之前要做到的几条，和客户可能会问的。从活动文档的注意事项和活动权益、本体、产品目录里拼（`src/outreach/guide.ts`），名额现查，不调用模型。程序已经管住的不列：频控、谢绝营销、年龄、谁符合条件、互斥和同一通不讲。没有这个活动 404 |
| `POST /api/sessions` | 开始一次谈话。请求里带工号和客户号，核对都存在、客户在这位客户经理名下，存进会话。主动联系的再带 `"kind": "outreach"`，从名单来的再带 `campaign`，这时会重新核对能不能联系；客户来问的带 `"kind": "inquiry"`。`kind` 必填 |
| `GET /api/sessions/:id/recommendations` | 返回 `recommend` 的结果，不经过模型 |
| `POST /api/sessions/:id/products` | 找产品，不经过模型。请求体是 `{}` 时照已经填的找；要改就四样整份发：`amount`、`available_in`、`needed_in`、`fluctuation`，清掉的写 `null`。多久写成 `26d`、`6m`、`1y`。返回合适的、没有列进来的和原因（能卖、只是赶不上用钱的，带上哪天到期），一款都没有时写放宽哪一样会多出哪几款 |
| `GET /api/sessions/:id/customer` | 这位客户的资料，给客户经理看：年龄、风险等级、测评过了几天、开户多久、谢绝营销、持有的产品和到期天数、近半年的月日均资产、近 90 天的联系和接通没有、还没有办完的约定。除了约定的日子，都是折算后的值，没有出生日期和账号；不是工具，模型拿不到 |
| `POST /api/sessions/:id/messages` | 请求体是 `{}` 时要开场话术，已经写过的就还给那一条，页面没有收到时可以再要；是 `{"text": "…"}` 时是客户经理追问。返回通过出口检查的回复、它是第几条消息（`seq`）、是不是固定话术、用到的工具结果、提议的动作、耗时 |
| `POST /api/sessions/:id/actions/:name` | 提交一个动作，见第 10.3 节。请求体是 `{"params": {…}}`；客户经理确认的是助手的提议时，再带上 `reply_seq`，提议它的那条回复。返回这次提交的编号 |
| `GET /healthz` | 各进程的状态、当前发布号和基准日、这个发布里有没有动作。有进程没起来，或者没有生效的发布，就返回 503 |
| `GET /api/ontology` | 正在运行的发布里的全部定义：类、属性、关系、函数、策略、活动、动作，各带出处、原文、用在哪里。类带条数，写明接没接数据、按名称看漏了几笔持有；活动能联系几位，算过的带上，还没有算好的是空的；`flow` 是谁直接用到谁 |
| `GET /api/ontology/contactable` | 每个活动现在能联系几位，和算的时候的发布、基准日。算过的存着，变了才重算，见第 12.5 节 |
| `GET /api/ontology/todo` | 页头上的数：没有处置的候选几条，等复核和等启用的发布几个 |
| `GET /api/ontology/segments/:name/sweep` | 客群的门槛挪到每一处，圈到几位，用到它的活动各能联系几位。没有门槛可挪的 404 |
| `GET /api/ontology/functions/:name/spread?days=30` | 一个函数给全部客户各算一遍，按值分组的人数，和口径里的门槛。函数的参数都要带 |
| `GET /api/ontology/derived/:name/spread` | 一种换算在全部记录里的分布 |
| `POST /api/ontology/functions/:name/trial` | 拿一位客户试算，`derived`（换算）、`segments`（客群）同理。请求体是 `{"customer_id": "…", "params": {…}}`，客户号不放在地址里，免得进日志。返回算出来的值和看过的每条记录，日期都折算成几天前、几天后 |

上面本体平台的接口只读，不用签入。抽取、改定义和发布的接口，改东西的都要在请求体里带 `operator_id`，签入的是谁：

| 方法和路径 | 作用 |
|---|---|
| `GET /api/ontology/operators` | 管本体的人的名单，签入时选 |
| `GET /api/extraction` | 全部候选和各自的处置，能合并到哪些条目，有几条等着写 |
| `GET /api/extraction/documents` | 活动文档的全文，标出处用 |
| `POST /api/extraction/refresh` | 从表结构和现有口径重新抽，不调用模型 |
| `POST /api/extraction/candidates/:id/preview` | 照现在填的名字和上级采纳，会写哪几行。不存 |
| `POST /api/extraction/candidates/:id/disposal` | 处置一条：采纳、合并、驳回、放回待定 |
| `POST /api/extraction/adopt` | 整批采纳，只收表结构来的、名字不撞的 |
| `GET /api/changes/:target` | 打开一条定义来改：现在填着什么，能选哪些上级，工作目录和正在运行的发布哪里不一样，有没有待写的。`target` 是英文名，或者函数、客群的文件 |
| `POST /api/changes/:target/check` | 这样改会动哪几行，错在第几行，返回一个 `token`。不存。客群的门槛可以只发 `{"gate": 600000}` |
| `POST /api/changes/:target` | 存下，等着写。`definition` 是空的就是撤回 |
| `POST /api/changes/:target/write` | 看过会写的几行，直接写进文件。带上 `token`，文件在这中间变过就不写，409 |
| `POST /api/extraction/plan` | 等着写的候选和改动合在一起，每个文件改哪几行，哪几个活动的查询会变，写完还要做什么。返回一个 `token` |
| `POST /api/extraction/write` | 写进文件。带上 `token`，文件或者处置在这中间变过就不写 |
| `GET /api/releases`、`GET /api/releases/:id` | 全部发布和还没有提交的改动；一个发布的每处改动、人数变化、复核到哪里 |
| `POST /api/releases` | 提交工作目录里的改动，等复核 |
| `POST /api/releases/:id/reviews` | 复核一处：通过，或者写明原因退回 |
| `POST /api/releases/:id/pass-rest` | 不动到人的、还没有表态的一次通过。动到人的只能一处一处来，已经退回的不动 |
| `POST /api/releases/:id/activate` | 启用，回滚也是它 |

见第 12.5 节。

出错时返回 `{"error": "…"}`，写的是客户经理看得懂的话：参数不对、请求体里有数据库存不下的空字符 400，客户在别人名下、这次谈话没有记是哪位客户经理 403，没有这位客户、这次谈话、这个动作或这个函数 404，提交条件不满足、这位客户现在不能联系、还有一个问题没答完 409，系统出错 500（细节只打印在服务的日志里）。

一次请求、一次完整回复，页面等待时显示进行中。没有做成事件流：M3 量到话术中位 0.5 秒、追问 0.8 秒，而且整段话要先过出口检查才能给客户经理看，边写边显示就拦不住了。

### 10.3 动作

动作是业务数据唯一的写入口：客户经理能改什么、什么时候能改、改成什么，都写在 `actions/` 的文件里，一个动作一个文件。它和本体、口径、函数一起存进发布，存的时候按本体检查，写错了指得出是哪个文件的第几行。

```yaml
action: opt_out
label: 登记谢绝营销
description: 客户说以后都不要再推销时用。登记以后，任何活动都不再推荐给这位客户。只是对某个活动没有兴趣的，记反馈，不用这个
by: 客户经理
assistant: true
on: Customer
params:
  quote: {type: string, label: 客户原话}
requires:
  - {path: marketingOptOut, op: "=", value: false, message: 这位客户已经登记过谢绝营销}
effects:
  - update: {marketingOptOut: true}
```

| 字段 | 意思 |
|---|---|
| `action` | 名字，和文件名相同，小写加下划线。助手看到的工具名也是它，所以不能和六个查询工具重名 |
| `label` | 给客户经理看的名字 |
| `description` | 什么时候用。助手照着它判断该不该提议 |
| `by` | 谁能提交。现在只有客户经理；以前的发布写着“坐席”，照样认 |
| `kind` | 写 `outreach`，只有主动联系的谈话能提交；写 `inquiry`，只有客户来问的能提交。不写就是都可以 |
| `assistant` | 写 `true`，助手就可以提议。不写就是不可以 |
| `on` | 对哪一类对象做。现在只有客户，就是正在谈的这一位 |
| `params` | 要填什么。`type` 有四种：`string`，文字，要写 `label`；`Campaign`，一个活动；`Product`，一款产品，填名称，存编号；取值是文字的属性名，例如 `outcome`、`note`，中文名照本体，有固定取值的，取值也照本体，`except` 可以去掉其中几个，`page_only` 是哪几个只有页面能填、助手不能。属性是日期、时间、是否的，参数也是。日期可以写 `2027-01-10`，也可以写 `+12`，是基准日往后 12 天，存下来的是算好的日期，不能早于基准日。可以不填的写 `optional: true` |
| `requires` | 什么情况下能提交，不满足时把 `message` 给客户经理看。有三种：客户自己的某个属性等于什么；`once_per: call`，一次谈话只能提交一次；`can_buy: $<产品参数>`，填的那款要能卖给这位客户，`when` 写哪个参数填了什么才核对 |
| `effects` | 改什么。有两种：`update`，改客户自己的属性；`create`，新增一条记录，`set` 里写各个属性。写了 `when: $<参数名>` 的，填了这个参数才改 |

属性的值可以写死，也可以取自：`$<参数名>`；`$customer`，这位客户；`$call`，这次谈话；`$kind`，这次谈话是哪一种；`$today`，基准日；`$campaign.rule` 和 `$campaign.version`，参数 `campaign` 填的那个活动，现行口径的编号和版本；`$needs.amount`、`$needs.needed_in`、`$needs.fluctuation`，客户来问时填的三样需要，没有填的是空的。写的都是本体里的名字，落到哪张表的哪一列由 `mapping.ttl` 决定。

现在有五个：

| 动作 | 什么时候提交 | 改什么 |
|---|---|---|
| `log_contact` 登记联系 | 只在主动联系时，由页面提交，一次谈话一次。没接通的当场记，接通的在结束时记 | 新增一条 `Contact`：电话，日期是基准日，写明接通没有。频控只数接通的 |
| `log_feedback` 记反馈 | 客户经理点客户的答复，或者助手提议、客户经理确认。婉拒可以选原因 | 新增一条 `Feedback`。答复是采纳、婉拒、未提及 |
| `schedule_contact` 约下次联系 | 客户经理填日期和事由，或者助手提议、客户经理确认。时间和活动可以不填 | 新增一条 `Appointment`。选了活动的，再新增一条答复是“约时间”的 `Feedback` |
| `log_inquiry` 记咨询 | 只在客户来问时。客户经理点想买、再想想，或者助手提议、客户经理确认。约了时间又没有记过的，页面在结束时记一条“约时间”，助手不能填这个 | 新增一条 `Inquiry`：三样需要，看中的产品，答复。想买的要核对能不能卖给这位客户 |
| `opt_out` 登记谢绝营销 | 客户经理在客户资料里登记，或者助手提议、客户经理确认。要写下客户原话，原话只存在记录里 | 客户的 `marketingOptOut` 改成 true。类级策略马上生效，什么活动都不再推 |

提交在一个事务里做完，有一步不过就什么都不写：

1. 在正在运行的发布里找到这个动作，核对这次谈话记着客户经理，情况对得上（`kind`）。
2. 核对参数。
3. 锁住这位客户，核对提交条件。
4. 改数据。
5. 在 `app.action_log` 记一行：填了什么，哪个对象的哪个属性从什么改成什么，新增了哪一条。表和列也一起记：以后的发布改了本体里的名字，重放照样倒得回去。

几条约定：

- **存发布之前，每个动作照着写一遍**。列的类型、能不能空、有没有自动编号，本体里没有写，只有数据库知道。所以拿一位客户，按定义把每个动作写一遍，再全部撤销；可以不填的参数，填和不填各试一次。数据库不接受的，发布不存，报出是哪个动作和数据库的原话。
- **谁提交的取自会话**，不在参数里，模型和页面都改不了。
- **助手只提议**。模型调一个动作时，只核对参数和提交条件，不锁也不写，返回的是“等客户经理确认”。页面把提议显示成一张卡，客户经理点了确认，才由页面提交，记在这位客户经理名下。
- **没有撤销**。记反馈、约时间改了主意就再记一条，以最后一条为准；谢绝营销和联系登记错了，现在只能改库。
- **没有动作的旧发布照样能运行**，只是什么都提交不了，会说明要先存一个新的发布。
- 推荐和反馈都不看动作的记录，只看业务数据。所以动作改过以后，规则不用改，也不用重启引擎。

## 11. 口径起草流水线（M2）

固定的六步，不是让模型自己决定步骤的循环。前五步是一条命令，`pnpm draft:create campaign_docs/<活动>.md [--model deepseek-v4-pro]`；第 6 步由人做。

1. **取词汇表**。从 Fuseki 取类、属性、中文标签和同义词、派生属性、枚举值、活动类和挂在上面的策略，从正在运行的发布取客群和策略的定义。没有绑定到数据的属性不列，一款产品也没有的产品类也不列。已有的活动只列英文名和名称，给口径指定别的活动用；属于哪一类、口径怎么写不列，不然起草回归就泄了题。
2. **调一次模型**。`deepseek-flash`，开思考模式，JSON 输出。系统提示词是 `prompts/draft/system.md`，填上词汇表、策略和两个已定稿的活动（`PensionWeek`、`WealthCheckup`）做示例；用户消息是活动文档全文。提示词要讲清三层判定：活动类继承到的策略已经管了的（谢绝营销、频控、年龄），不写进活动口径；策略没有管到的，或者文档比策略更严的，照样写；文档里的“风险等级要求”写进活动事实的 `minRiskLevel`，继承到的策略用不到它时才写成条件。
3. **程序检查**，依次是：内容不是空白且能解析；Zod 校验；活动事实（活动类存在，名字没被占用，名称、权益、披露语和它们的原句都能在文档里逐字找到）；第 8.1 节的检查，包括每条 `quote` 能在文档里逐字找到。不通过就带着报错重试，报错写的是模型输出里的位置。每份文档最多调 3 次，仍不通过标记为需人工处理。回的是空白时没有东西可改，原样再问一次。
4. **影响预览**。用草稿的独立查询在当前的 Ontop 上跑：命中人数；相对已发布版本多了谁、少了谁，各举几例没过的条件；与其他活动的重叠；10 个脱敏的命中样本和它们的证据。圈到的和没圈到的各抽 10 位，用证据查询再判一遍，对不上就报错，不给数。草稿里有缺词时不做预览，等本体变更定下来。
5. **评审报告**。写到 `build/review/<活动>.md`：文档原句、条件、中文回读逐条对照，加上活动事实、预览数字、规则体检、缺词清单、建议的黄金用例。起止日期和最低风险等级旁边列出原句，原句里找不到这个数的写明要核对；不当成检查不通过，因为文档可能写成“月底”“稳健型”。再附文档全文，草稿引用过的原句加粗：前面几节都从草稿出发，草稿漏掉的要求只有对着原文才看得出来。全文后面列出注意事项里“打之前”会略去的几句：程序照字样认哪些已经管住了，会认错，要人看有没有不该略去的。
6. **发布**。草稿只写到 `build/drafts/`，没通过检查的、有缺词的不写口径文件。人确认后把文件放进 `rules/` 和 `ontology/campaigns.ttl`，再执行 `pnpm release:create`，经办和复核填两个不同的名字。新活动的优先级文档里没有，`campaign.ttl` 里留一行注释，不补上就发布不了。

模型输出的结构：

```json
{
  "campaign": {
    "name": "PensionWeek", "class": "PensionCampaign", "label": "养老理财体验周",
    "validFrom": "2026-12-01", "validTo": "2027-01-31", "minRiskLevel": 2,
    "benefit": "…", "mandatoryDisclosure": "…",
    "quotes": {"minRiskLevel": "…", "benefit": "…", "mandatoryDisclosure": "…"}
  },
  "rule": {"when": {"all": []}, "section": "二、目标客群"},
  "missing_terms": [{"phrase": "…", "why": "…", "proposed_ttl": "…"}],
  "golden_cases": [{"description": "…", "expect": "suitable"}]
}
```

`rule.when` 的写法和口径文件相同，写成 JSON，只有汇总不同：模型不知道有函数，写的是展开的聚合，由程序换成引用再写进口径文件。和现有的函数都对不上的，留着模型的写法，评审报告里写明是哪一条，提醒加函数，或者改写成 `not_exists`。编号、版本、生效期（等于活动的起止日期）、文档路径由程序填，模型只能猜，不让它写：文档对应的活动已经发布过，就沿用原来的名字、编号、优先级和互斥组，版本加一；新活动排下一个编号。`campaign` 是活动事实的草稿，由程序转成 Turtle。方案第 8.1 节的输出清单里没有活动事实这一项，这里加上，否则每个活动的事实都要人手写 Turtle。

评测命令是 `pnpm eval:draft [--model deepseek-v4-pro] [--only <文档名>,…]`，开始时先打印预计的调用次数和费用。结果写到 `build/evals/draft/<时间>-<模型>/`，带 `--only` 的目录名末尾加 `-only`，一次一个目录：

- 考两组文档。一组是 20 份活动文档，M0 和 M1 手写的口径和活动事实是参考答案，取自正在运行的发布；还没有发布过的文档没有答案，跳过。另一组是 `evals/draft-docs/` 里专门写的 7 份，每份在注意事项里藏一条要求，参考答案是旁边的 JSON。其中 `retirement_class` 考“不属于某客群”和“指定的活动”，靠几位黄金客户分得出对错：他们婉拒过养老理财体验周，也没有资产记录。
- 草稿对不对，看它圈出的人群和参考口径圈出的是否相同，不比文字。报了缺词的发布不了，算不相同，另记一项“没有误报缺词”。藏着要求的，另看漏掉那一条的草稿和写对的草稿圈出的人是不是真的不同，不是就不能拿来考。
- 有两份文档的要求词汇表写不出来，应当报缺词，不比人群：`platinum_upgrade` 的白金卡、`tax_lecture` 的去年参加过。悄悄漏掉的算错。白金卡的参考口径后来用产品名称写了，但给模型的词汇表里仍然没有产品名称：它不知道有哪些产品，名字写错了数出来总是 0，也不报错。所以还是应当报缺词，由人来写。
- 藏着要求的和应当报缺词的，各起草三遍，因为漏不漏每次不一样；别的一遍。一共 43 遍。
- 记录：一次通过检查的比例、重试后通过的比例、人群相同的比例、引文逐字命中的比例（按第一次的输出算）、活动事实各字段的正确率、token 数、费用、耗时。
- 做示例的两个活动不计分。
- `deepseek-flash` 和 `deepseek-v4-pro` 各跑一遍，用 `pnpm eval:compare draft` 放在一起看。

验收看流程闭环和数据如实记录，不设通过率门槛。量出来的结果在第 20 节。

## 12. 助手和客户经理的页面（M3，M8 改）

这一节写的是现在的代码。谈话分主动联系和客户来问两种，页面上各有各的中间那一栏，两边的客户资料和助手是同一套。

### 12.1 一次谈话的流程

主动联系：

1. 客户经理签入，看首页：约好今天联系的，手上的活动。点开一个活动，是它的名单。
2. 点“联系这位客户”，或者点约好的那一位，调 `POST /api/sessions`。服务重新核对归属和能不能联系，不能的写明原因，不进谈话。
3. 页面取推荐结果和客户资料，直接显示：活动名、逐条件的要求和实际值、活动原文、必须披露语、出处。这一步没有模型。
4. 页面请求开场话术。服务端不等模型决定要不要查：把页面刚取的那次推荐按工具消息的格式放进对话，再让模型写，所以念的和卡片上的是同一份。没有能推荐的活动时直接给固定话术，不调模型。
5. 没接通，点一下，当场登记，谈话就结束。
6. 客户经理追问时走工具循环：把消息和工具定义发给模型，执行它要求的工具调用，把结果送回去，直到它给出回复。一轮最多调 4 次模型，重写也算；等模型的时间合计不超过 30 秒。超过就用固定话术。
7. 每条回复过出口检查，通过才发给页面。
8. 客户经理点客户的答复，或者约下次联系。也可以告诉助手，由它提议，点了确认才记下。
9. 客户说以后都不要再推销，登记谢绝营销。页面重新取推荐，这时已经是空的，中间那张卡只写“谢绝营销”。
10. 结束。还没有记的记成未提及；主动联系的，登记一次接通。然后回到来的那个名单或者首页，名单里已经选好下一位。

客户来问：

1. 在顶上输入客户号，或者点约好来问的那一位。只核对归属，不核对能不能联系。
2. 页面取客户资料、推荐结果和产品，直接显示。没有开场话术，不等模型。没有风险等级、测评过期的，写明理财和基金都不列，要先做测评。
3. 填三样需要：多少钱，多久要用，能接受的波动。改一样就重新找，没有“查询”按钮。点名下快到期的那一笔，金额和到手的日子一起带出来。告诉助手也行，它填的换到页面上。
4. 点开一款产品，看必须照念的、正在做的活动，记客户想买还是再想想，活动的答复照样逐个记。
5. 没有列进来的收在最后，点开看原因。一款都没有的，写放宽哪一样会多出哪几款，点一下就不看那一样了。
6. 结束。约了时间、没有记过咨询的，补记一条“约时间”。什么都没有说的不记，不登记联系。

### 12.2 对话循环的约定

- 模型用 `deepseek-flash`，显式关闭思考模式。
- 一条回复里有几个工具调用，就紧跟几条工具消息，逐一对应。
- 系统提示词和工具定义放在最前面并保持不变，客户相关的内容放在后面，让前缀缓存能命中。
- 提示词是 `prompts/assistant/` 下的文件。要点：只用工具结果里的事实；数字连同单位照抄，用阿拉伯数字；不承诺收益；介绍活动时必须披露语原文照录；问到别的客户时说明只能看正在谈的这一位。两种谈话的系统提示词只差一段：`call-outreach.md` 或者 `call-inquiry.md`。
- 主动联系的开场依次是：我是您的客户经理某某，现在方不方便，客户关心的事，活动、权益和必须披露语，愿不愿意了解，不超过 200 字。姓名由程序填。照约好的日子打的，先说是约好的。客户来问没有开场。
- 客户来问时，页面上现在填的需要写在每一句问话前面告诉模型，出口检查把它算作查得到的。
- 约定的事由、备注和客户原话是客户经理自己写的，不给模型，免得它念给客户听；日期和时间给。
- 开场先讲客户关心的事，再讲活动。客户关心的事由程序从这次推荐的证据里挑，就是快到期的存款或理财，写成能对客户说的话（“1 笔定期存款 10 天后到期”），放进这一次的要求；没有就只问好。让模型自己找，它会编（第 17 节第 20 条）。
- 动作和查询工具一起给模型，模型看不出它们有什么不同，所以由程序保证它只能提议：调动作拿到的是“等客户经理确认”。客户经理提交过什么，写在下一句问话的前面告诉模型，页面上自己点的也算。
- 没有通过检查的稿子不进对话历史，只留在那条回复的 `drafts` 里。一轮里的消息等有了回复再一次存进库，中途出错不留下半截。同一次谈话同时来两个问题，只答先存下的那个。
- 循环写在自己的服务里，不用托管式的 Agent 服务。

### 12.3 出口检查

| 检查 | 做法 |
|---|---|
| 数字 | 回复里的每个数字，连同后面的单位，都要出现在本次会话的工具结果里。两边先换成统一的写法再比：80 万元、八十万元就是 800,000 元，“0 至 30 天”的 0 也算天。查到的产品，名字里的年数也算，“固收增强一年”可以说成一年期。日期整个比，年和日可以省略，不能从两个日期里各取一截。行首的编号不算；汉字只认后面跟着单位的，“第一”“这两天”“一年能赚多少”不算 |
| 活动名和产品名 | 回复里提到的活动名、产品名、产品类名（含同义词，词表取自语义层），都要出现在本次会话的工具结果里。结果里有子类时可以说父类，反过来不行 |
| 禁语 | 不含禁语表里的词（例如“保本”“稳赚”“零风险”）。禁语表是仓库里的文件 `prompts/assistant/banned.txt`。否定的不算，“不能跟客户说保本”“稳赚这种话不能讲”是在提示风险 |
| 必须披露语 | 回复介绍了某个活动，而这个活动有必须披露语时，披露语要逐字在场，最后的标点不算。算介绍的有三种：说了它的权益（有 6 个字连着相同）；提到它的那句话在说能得到什么（“赠送”“优惠”“折”）；在对客户说话（“您”）时提到它。只在回答客户经理时提到名字，不算。这一轮提议了动作的，说卡片和确认的句子（“请您点一下确认”）是对客户经理说的，也不算；引号里的、“可以这样说：”往后的，还是念给客户的。披露语从语义层取，工具结果里没有带的也照样要求。理财和基金也一样：对客户提到某一款，或者说了它的期限、起购金额、哪天到期，产品类的披露语要逐字在场，几款相同的写一遍 |
| 不能卖的产品 | 不能卖给这位客户的，不能对客户介绍，也不能说它的期限和起购金额；说它为什么不能买的不算。说了不能买、又劝客户少买一点的，还是算介绍。没有查过能不能卖的，也不能介绍 |
| 产品的到期日 | 紧跟着一款产品说的到期日，是别的产品的，打回去，并写明它是哪一天到期。几款一起说“都是某天到期”的，每一款都要对得上。改过需要的，前后查到的日子都算 |
| 客户的账户和客群 | 念给客户的话里，金额只能来自活动和产品的内容、客户自己说的需要，不能来自推荐的依据（条件和客户的实际值）；不能提月日均和他的工资，也不能说“您有一笔活期闲钱”，这等于告诉客户我们看得到他的账户。“如果您有闲钱”“按活期利率计息”不算。内部的客群名（“财富客户”“代发工资客户”“睡眠客户”）也不能念，活动名里带着的不算。新客户、年轻客户、长辈客户、基金客户、信用卡持卡客户是大白话，照样可以说，名单写在 `exit-check.ts` 里；新加的客群不写进去，就当成内部的。客户的风险等级，客户来问时可以说，主动联系时不能。说给客户经理听的不限 |
| 有没有写下 | 说“已经记下”“登记好了”，要这次谈话里真的提交过。一小句一小句地看：说到哪个活动或者哪款产品，就看它最后一次提交的是不是这个答复；说到谢绝营销的，看客户现在的数据；都没有说到的，看有没有提交过动作。这一轮刚提议的一定还没有写下，不能说。“已经拟好一条反馈”“已提交登记的提议”说的是提议，“已经记上，请你点一下确认，确认后才会写下”自己说清楚了，都不算 |
| 有没有卡片 | 请客户经理点确认，屏幕上要真有那张卡片：这一轮提议了，或者前面几轮提议过、还没有确认。说了是哪个活动的，要有那个活动的卡片。念给客户的话、“要跟网点确认”不算 |
| 谢绝营销 | 客户谢绝营销以后，不能再对他介绍活动 |
| 称呼 | “林先生”“女士”这样的称呼，要在工具结果或者客户经理的话里出现过，连姓一起比。客户叫什么、是男是女，模型都查不到 |

开场话术照着念给客户听，查得更严：

- 主动联系的，要说自己是“您的客户经理某某”，名字一个字不差；要问方不方便；不能说感谢来电。
- 数字和名字只能来自排第一的活动，和快到期的那一笔。年龄、余额、资产这些就念不出去。
- 必须披露语一定要有，不管认没认出它在介绍活动。
- 没有快到期的存款或理财，就不能说“到期”。
- 不能夹带给客户经理看的说明。

不通过时带着原因让模型重写一次，要求里写明：不在工具结果里的数字去掉，不能换成汉字再写，客户经理说过的也一样。仍不通过，改用程序拼的固定话术：开场是客户关心的事实、活动名、权益、必须披露语，追问是这一轮查到的结果。每一稿和查出的问题都留痕。

已知的漏洞。第三、四条由对话回归专门量（第 15 节）：

- 汉字数字只认常见的单位，“封闭一年”“赚两成”这样的认不出来。
- 念给客户的话里，年龄、持有什么产品、打过几次电话还没有拦，只有提示词里写了不说。
- 除了产品的到期日，只看数字和名字出现过没有，不看配得对不对。到期日也只认紧跟着产品名的：“它的期限是 90 天，……到期”“六个月（……到期）”这样没有写全名字的，认不出来。把一个活动的数字安到另一个活动上，或者把不适合说成适合，检查不出来。
- 没有数字也没有名字的编造，检查不出来，例如“您是我行的老客户”。
- 有没有写下，只认“记下”“登记”“提交”“更新”“改好”这几种说法，“这条我处理好了”认不出来。
- 有没有卡片，只认“点确认”“确认后才会写下”这几种说法，“请确认：给他记婉拒”认不出来。前面还有别的卡片等着，这一轮又没有说是哪个活动，也认不出来。
- 教客户怎么答风险测评，认不出来，只有提示词里写了不教。
- 不点名、也不说数字地夸一款不能卖的产品（“有一款长期看不错的”），认不出来。
- 称呼只认先生、女士、阿姨这几种，“林总”“林老师”认不出来。
- 约定的日期只看数字出现过没有。模型自己把“下周二”算成几号算错了，提议的卡片上写着周几，靠客户经理看出来。“已经帮你约好 1 月 8 日”这种说早了的话，也认不出来。
- 是不是否定、是不是在介绍，都按字面认，少见的说法可能认错：“不是不保本”会放过，“这样说等于承诺保本，违规的”会拦下。

### 12.4 客户经理的页面

2027-01-01 照用户的画板“客户经理工作台改版建议”改过：今天、准备、通话、结束、客户来问五屏。大块用细线隔开，不用卡片；按钮是圆的。

左上角是现在这个入口的名称，点开换到另一个（`web/src/Header.tsx`，本体平台也用它）。在当前标签页换过去；谈话中、还有没登记成的，浏览器会先问一声，和刷新一样。手机宽度上，谈话中不显示。

一条线：签入，今天，准备，通话，结束，接着下一位。每件事只有一个地方能做，页面上不写使用说明。

**签入**：一个搜索框，搜工号或姓名，没有口令。工号记在浏览器里，刷新不用再选。右上角是这一位的姓名，点开是菜单：基准日和发布号，深浅色，签出。谈话中不能签出；换一位签入，前一位谈过的不留在画面上。

**今天**（`Home.tsx`）：左边是先联系的人，约好的在前，过期的写明过了几天；再是没有约过、30 天内有钱到期的，写明一共几位，列出最前面的 8 位。排第一的放大，只有它的“联系”是橙色。到期的那笔画在一条 30 天的线上，方块的位置是还有几天，面积和金额成正比（`Maturity.tsx`、`scale.ts`）。右边按活动看：还剩几天、还能联系几位，点开是名单。谈过的在左下，没有就不出现，点开能看，也能改答复。页头中间输客户号，是客户来问的入口。

**名单**：一个活动，名下还能联系的客户，照服务给的先后。每行是排先后用的那个数、30 天内到期的、近 30 天接通几次、今天没接通几次、还适合几个活动。右边是选中的这一位：为什么排在这里，为什么适合，核对了什么，和“联系这位客户”。联系不了的，原因写在按钮下面，名单重新取。地址里只有活动，没有客户号。

**主动联系**（`Desk.tsx`）分三步，从接通和结束的时刻推出来（`call.ts` 的 `phaseOf`）。通话条在页头中间，往下走的按钮都在上面：

- **准备**：返回、没接通、接通了。返回就当没有这一次。没接通当场登记，接着准备下一位。
- **通话**：从点“接通了”开始计时。推荐的活动客户都答复了，“结束”变成橙色。
- **结束**：停在这一屏：打了多久，谈了几个活动，每个活动的答复还能改，下面是下一位。从名单开始的接着名单往下排，从今天开始的先看约好的，再看钱快到期的（`ahead.ts`）。

| 位置 | 内容 |
|---|---|
| 左边 | 客户资料，见第 10.2 节。接通以后，下面有登记谢绝营销，要写下客户原话；还有约下次联系，不关活动的在这里约 |
| 中间 | 顶上是约好的事，没有约的写快到期的那笔。推荐的活动，一个一页：要念的话，一句一行；权益；符合条件，第一条读得出门槛的画出来（`gauge.ts`），别的点开看。底下一直看得见：准备时是打之前要知道的，接通以后是必须照念的话和答复 |
| 右边 | 客户可能会问的和现成的答案，出自 `GET /api/campaigns/:campaign/guide`；没有写到的问助手，问答接在下面，每条回答带它依据的工具结果，提议了动作的多一张确认卡 |

**客户来问**（`Inquiry.tsx`）没有准备这一步，一开始就计时，结束以后回到来的地方：

- 三样需要写成一句话，三处都能改、能清掉（`Needs.tsx`）。金额认“13 万”“五千”这样的写法，停下来才去找。多久要用有六个常用的，别的数和日期在“其他”里填。下面一行是钱从哪来：现在就有，或者等名下哪一笔到期。
- 产品画在时间轴上（`Products.tsx`）：今天到 3 年，一格一样宽，格子里按天数折算；橙线是要用的那天。要用的日子在 3 年或以后，或者合适的产品更久，多一格 5 年。没有期限的合成“随时能取”一行。不合适的先写 4 款，赶不上用钱的画灰条，写哪天到期，别的写原因。不排名，不标推荐。
- 每款记想买、再想想。点产品名，里面是内容、披露语、正在做的活动和它的答复。必须照念的在底下出现。右上角是客户的一句话和受的限制，点开是客户资料。

窗口不到 1,280 像素宽，客户资料和右边那栏合成一栏；不到 1,024 像素，排成一栏，活动在最前。

组件是 shadcn/ui 的 Luma 风格，底层是 Base UI。源码在 `web/src/ui/`，其中按钮、页签、选项按钮、输入框改过；加新的用 `pnpm dlx shadcn@latest add <组件>`，设置在 `components.json`。颜色、字体和动画在 `web/src/index.css`。橙色一屏只用在这一刻最要紧的一处：要联系的下一位、接通了、必须照念的话、下一个活动、都记完以后的结束。

几条约定：

- 谈话中不能签出、后退，刷新会先问一声：接通没有要到结束才登记。准备时后退就是不打了。结束以后还在存的、没有登记成的，刷新也先问，回到首页和名单上也一样。
- 话术写好之前显示骨架，超过 2 秒先给出活动原文和披露语，客户经理照着也能讲。用了固定话术时，标明“固定话术”和原因。
- 翻到后面的活动时，才让助手写它的话术。走的是追问的接口，要写明只讲这一个活动：话里带出前一个活动的名字，出口检查就要求把那一个的披露语也写全。没有写成就念活动原文，可以重写。
- 披露语和最后一句问话从话术里拿出来放到底下，不念两遍。披露语和出口检查用同一个标准，逐字在场才拿（`web/src/speech.ts`）。主动联系时，没有点“念过了”，采纳记不了，助手提议的采纳也确认不了。念过没有只在画面上用，不存。
- 一行写不下时，在停顿的地方换行。
- 日期旁边写周几，按日期算，不受时区影响。
- 婉拒点了就记下，下面出现六个原因，可以不选，选了再记一条；还有“以后都别再联系”，填了客户原话就登记谢绝营销。库里的“约时间”，页面上叫“改天再聊”：选了哪天才记，事由默认是“再聊”加活动名，要写几点、改事由的点“选日子”。一位客户只有一个下次联系，后约的盖掉先约的。
- 撤销是再记一条“未提及”，画面上当作没有答复。约好了日子的撤不掉，只能换一天。
- 助手提议的，点了卡上的“确认”才提交，提交不了的把原因写在卡上。不理它就什么都不写。
- 登记谢绝营销以后，马上重新取推荐，活动都撤下，中间只写“已登记，以后都别再联系”。
- 答复点了就显示，存不下来再退回去，写明原因。一次谈话的提交一个一个地存：先点的先写，后点的才是最后的结果。
- “没接通”只在准备时有。没接通、登记好了的不进谈过的。下一位是客户来问时约的，不自动开始，先回到来的地方：那种谈话一开就计时。
- 结束时先等点过的都存完，没有存下来的再存一次；还没有记的，记成“未提及”，不再问一遍；主动联系的登记接通，一次谈话只登记一次。还有存不下来的，就留在这一次，写明原因，可以重试。没有补上就关掉的，首页谈过的里标着哪一样没有记下。
- 客户来问的不登记联系。先找的结果回来得晚，不会盖掉后找的；找不到时写明原因，可以重试，不留着上一次的产品。
- 可以连着问几句。页面排着队发，服务一次只答一句。
- 只用键盘也能走完：上下键换名单里的客户，回车联系，方向键换活动和答复，`/` 跳到输入框。按下去就没有了的按钮，焦点留在它那一块。
- 动画播到一半也点得到；系统设了减少动态效果，动画就不播。

不做：登录口令、角色、口径评审界面、运营分析。刷新页面会丢掉正在进行的这一次：库里的记录还在，但没有接口把问答取回来。

### 12.5 本体平台的页面

入口是 `/ontology`，设计要求同第 12.4 节。四页：抽取、本体、函数和动作、发布。本体、函数和动作看的是正在运行的发布，看不用签入，改要签入。抽取和发布要签入，选人，没有口令；两边的名单各是各的。

**抽取**：左边是候选，按来源分组，处置过的换图标。中间是这一条：能改名字、英文名、说明、上级，下面是会写的几行，跟着改的变。右边是口径能不能用，和出处，文档来的停在标出的那一句。

- 键盘 A 采纳、M 合并、X 驳回，处置完跳到下一条。没写进文件之前都能放回待定。
- 合并是把这个说法加成已有条目的同义词。驳回要选理由。
- 整批采纳只有表结构来的那一组有。
- “写进文件”先看改哪几个文件的哪几行，再写。写完给出还要做的事，和去提交发布的入口。
- 重新抽取只抽表结构和现有口径，不调用模型。文档那一路要花钱，在命令行里跑：`pnpm eval:extract`，再 `pnpm ontology:extract --save --documents <目录>`。

**改定义**：在本体页、函数和动作页上点铅笔或“修改”，在原处换成表单，地址后面多一段 `/edit`，后退就回到详情。

- 类、属性、关系、客群的中文名、换算、取值是填表；函数和客群的口径直接改原文，行号在左边，写错的那一行标出来。
- 客群的口径里只有一条汇总和一个数比大小的（现在是财富客户和高频消费客户），换成挪门槛的一页：每个门槛圈到多少人，用到它的活动各能联系多少人，还写着旧数的活动文档。人数一次取来，拖的时候不再请求。看过会写的几行，点了就写，本体里的说明跟着改。要改别的条件，点“改原文”。
- 停下来 0.35 秒检查一次，下面是会改的几行。没有问题才能存下；别的文件也要跟着改的，列出来，不拦着存。
- 存下以后写明是谁、什么时候，可以撤回，可以去写进文件。候选和改动在“写进文件”里一起看，会变的活动列在前面。
- 文件里已经和正在运行的发布不一样的，写在表单下面。
- 策略、活动、动作没有“修改”，改文件。

**发布**：打开的先是接下来该做的那一个，别的发布和还没有提交的改动在右上角的菜单里。标题说几处会动到人。会动到人的一处一块：动了哪些客群和活动，离开或者进来的人在哪一档，还写着旧数的活动文档，几位例子。不动到人的合成一张表。点开是文件里的那几行。右边是 20 个活动能联系的合计。

- 提交的人不能复核自己的。逐条通过或退回，退回要写原因；全部通过才有“启用”。
- 不动到人的能一起通过，动到人的要一处一处看。说不准的算动到人，以前没有逐处算过的也一处一处看。这个按钮不放在“启用”的位置，免得连点两下就启用了；回滚也要先过去看那个发布。
- 橙色只给接下来该做的那一样。
- 以前的发布能回滚，不用再复核。改了主意，启用之前都能改。

**本体**有两张图，来回换时选中的那一样带过去。

- 关系：三列，客户和客群、记录、产品和活动。实线是关系，虚线是客群和由规则推出的。
- 影响（`#/impact/<名字>`）：五列，数据表、类、函数和换算、客群和策略、活动。点一个，往左是它从哪里来，往右是改了会动到的，活动写着能联系几位。
- 活动能联系几位要算几秒，图不等它：先画出来，数的位置占着，算好了填上。取不到隔 5 秒再试。只有这一页会去算。
- 算过的存在服务的内存里（`src/platform/remembered.ts`），只留最近一份，几个人同时来看只算一次。发布、基准日、数据生成的时间、提交过几个动作，有一样变了才重算；绕开动作直接改库的看不出来。服务重启以后第一次要重新算。
- 没接数据的类不画，收在“没接数据”里。上级有数据、产品的名称又对得上的，写明漏了几笔持有。

点一个类、关系、策略或活动，右边是：

- 出处：哪张表的哪一列，从哪个属性换算来，由规则推出，或者写在哪个文件里。点开是文件里的原文和行号。
- 属性、关系、下级、别的说法、取值和限制。策略和活动是一条条中文的条件，活动的还带着文档里的原句。
- 属性和关系用在哪些函数、客群、策略、活动、动作里，点一个就过去。类的看影响那张图，这里只列动作。

搜索在页头，四页都能用，认名称、别的说法、代码里的名字、枚举的取值和口径编号，`⌘K` 打开。

**函数和动作**：左边四组，右边是选中的那一样。

| 组 | 看什么 |
|---|---|
| 汇总 | 怎么算，一步一步；全部客户的分布，口径里的门槛画在两档之间，写明线的哪一边、有多少人，两头都有门槛的画两条；直接引用它的每一处。名称里的参数可以改，分布和地址跟着变。天数填得比库里的记录还长时，写明最早的一条在几天前 |
| 客群 | 人数、占比、条件、用在哪里 |
| 换算 | 全部记录的分布、用在哪里 |
| 动作 | 谁提交、助手能不能提议、要填什么、什么时候不能提交、改哪张表的哪一列、写进去以后谁在用 |

前三组都能填一个客户号试：算出来是多少，看过哪几条记录，打勾的数进去了，没有数进去的，卡住的那一格前面打叉。换一样看，或者去本体页转一圈，客户号都还在，接着算。

几条约定：

- “用在哪里”先把函数和客群展开再算，隔着一层用到的也在里面。一列有正反两个说法的关系，用到一个就算用到另一个。
- 分布和试算不另写算法：取数的查询和规则里的是同一段（`src/rules/render.ts` 的 `tally`），一位客户的值和判定走在线评估的证据查询。在不在客群里，再和规则的结论对一遍，对不上就报错。
- 出生日期、到期日这些原始日期不给，只给折算后的数，也不给账号。
- 图由程序摆（`web/src/ontology/layout.ts`），多一个类、少一个类都不用手调。客户的下级里写了判定条件的才是客群。
- 窗口不到 1,280 像素宽，图一页，详情一页；不到 1,024 像素没有关系图，是列表；影响图左右滚。
- 橙色只给选中的那一个，和能改的参数。满足不满足用勾和叉分，不靠颜色。
- 离开再回到这个标签页，定义、分布、试算都重新取，发布和基准日可能换过。新的没到之前旧的淡下去，取不到的给出原因和重试。
- 引擎停着时，服务要等它 15 秒才回话，页面等了一秒就先说是哪个进程没起来。
- 改参数不算走一步，后退回到上一样。窄屏回到列表，还在原来的位置。地址里的名字在这个发布里没有的，就说没有，不拿别的顶上。
- 早先的发布里没有函数和动作，照样能看，左边少两组。

## 13. 模型适配层

DeepSeek 的接口事实见[方案第 8.4 节](landing-plan.md)，来源是官方文档，2026-12-28 核对。2026-12-29 用真实调用核对过的是：思考开关、JSON 输出、用量字段、不思考时的工具调用，包括一条回复里要几个工具、接着上文再问。`reasoning_effort` 的取值、思考模式下带工具的两条限制没有试，程序里也没有用到。

- 客户端用 OpenAI 的 Node SDK，`baseURL` 设为 `https://api.deepseek.com`，密钥读环境变量 `DEEPSEEK_API_KEY`。这是官方文档里 Node 示例的写法。
- 思考模式的开关是请求里的 `thinking: {type: "enabled"}` 或 `{type: "disabled"}`，官方的 Node 示例把它直接写在请求对象里。档位是 `reasoning_effort`，可以取 `low`、`high`、`max`，默认 `high`。
- JSON 输出是 `response_format: {type: "json_object"}`。文档要求提示词里出现 “json” 字样并给出示例，还要把 `max_tokens` 设够，免得中途截断。模型输出不是合法 JSON 时，接口会把内容换成空格，所以拿到全是空白的内容要按失败重试。
- 返回的 `usage` 里有 `prompt_cache_hit_tokens`、`prompt_cache_miss_tokens` 和 `completion_tokens_details.reasoning_tokens`。接口不返回费用，按价目表自己算，峰时翻倍。
- OpenAI 的 Node SDK 会把 `OPENAI_ORG_ID`、`OPENAI_PROJECT_ID` 这两个环境变量当请求头发出去，建客户端时要写成 `null`。`OPENAI_CUSTOM_HEADERS` 也会发出去，没有开关，建客户端之前从环境里删掉。
- 思考模式下带工具时，此前每一轮的 `reasoning_content` 都要原样传回；不能用 `tool_choice` 强制调用工具。助手关了思考模式，碰不到这两条；起草不带工具，也碰不到。以后给助手开思考模式时要处理。
- `deepseek-flash` 是会换底层版本的名字，所以每次调用都记下模型名、时间和返回的 `system_fingerprint`，换版后重跑回归集。

实现上的要求：

- 适配层对外只有一个调用入口，参数是用途、消息、工具、是否思考、是否 JSON 输出，另可带一个中断信号，助手用它限时。DeepSeek 特有的字段不出 `src/llm/`。
- 模型名和地址放在配置里。行内落地换成私有化部署时只改配置。
- 每次调用写一行 `app.llm_call`，失败的也写，记下是哪一类错误。状态码是 200 却没有回答或用量的，算失败。价目表里没有的模型，费用显示“不知道单价”，不按 0 加进合计。`pnpm llm:usage` 按用途和模型汇总次数、token 数、费用和耗时。
- 环境变量 `LLM_DAILY_USD` 是服务每天的费用上限，不写就不限，见第 3.6 节。
- 适配层有一个按脚本应答的假实现，单元测试用它，不花钱。真调用的测试和评测只在有密钥时手动跑，跑之前先说明预计调用多少次。
- 密钥放在项目根目录的 `.env.local`，由用户创建，用 Node 的 `--env-file` 读。不打印、不写进日志、不提交。
- 动手写适配层之前，先用一次最小的真实调用核对上面的参数写法。

## 14. 留痕和合规

- 每次推荐写一行 `app.recommendation`：会话、客户号、基准日、发布号、展示的活动和证据、没有推的活动和原因、时间。话术、每一稿的检查结果、模型名在念出它的那条消息上，用 `reply_seq` 连过去。
- 每次提交动作写一行 `app.action_log`，见第 10.3 节。`pnpm action:log` 列出最近的：谁、哪位客户、哪个动作、填了什么、改了什么，是助手提议的还是自己点的。
- 重放：给定一条推荐记录，用它的发布号和基准日重新评估，证据应当和记录里的一致。动作会改业务数据，所以重放不直接在现在的数据上算：把这位客户的数据抄进一个临时库，按动作的记录把推荐之后改的倒回去，再起一个 Ontop 在上面算，算完一起删掉。真实环境里业务数据还有别的来源在改，要按日期留快照，这不在复现范围内。命令是 `pnpm recommendation:replay <推荐编号>`，`--all` 重放全部：
  - 临时库和端口只有一份，所以一次只能做一个，另一个还没有做完时直接说明。正在重新生成数据的，等它做完再开始。
  - 比整张卡片：推了哪几个、名次、活动事实、逐条件的判定和显示的实际值、没有推的和原因。报出是哪一项不同，两边各是什么。
  - 早于最近一次 `data:generate` 的，当时的数据已经没有了，报“重放不了”和原因，不算不一致。
  - 发布号管得住口径和本体，管不住代码。以后改了显示的写法（例如 `WealthCheckup` 的“1 个月”），改之前的推荐会报不一致，这时要看不同的是不是只有写法。
- 规则发布记经办和复核，两个名字不能相同。
- 客户经理记的反馈按活动和规则汇总成采纳率，命令是 `pnpm feedback:adoption`。同一次谈话里一个活动只算最后一条；采纳率 = 采纳 ÷（采纳 + 婉拒 + 约时间），没有提到的不算。它只作为调整优先级的参考，资格判定不因此变成概率模型。
- 发往 DeepSeek 的内容只来自合成数据。行内落地时模型在内网，这一条换成“真实客户数据不出内网”。
- 工具结果只带最小必要字段（第 10.1 节）。

## 15. 测试和评测

改完代码先跑类型检查和相关的单个测试。

| 类别 | 内容 | 需要 |
|---|---|---|
| 单元测试 | 规则结构校验、类型检查的报错、基准日折算（含 2 月 29 日）、中文回读的快照、排序、证据判定、模型适配层、起草的检查和重试、评审报告的快照、出口检查和固定话术、对话循环、工具的参数、页面上话术的断句和披露语标注 | 无。语义层用 `test/fixtures/semantics.json` 这份快照，语义层测试核对它和本体一致 |
| 函数 | 展开以后和直接写着聚合的一样；引用和定义写错了，报得出第几行，同一个错不在别处再报；直接写着的存不了发布，说得出该换成什么；没有函数的旧发布生成的文件相同，切过去圈出的人也相同 | 存发布和切换的两条 PostgreSQL、Fuseki、Ontop；其余不用进程 |
| 写法对账 | 第 8.2 节每种写法一条用例，加 52 份随机组合：Ontop 的结果集和手写 SQL 的差集为空 | PostgreSQL、Ontop |
| 具名客群 | 每个客群由规则推出的人，和手写 SQL 圈出的相同。手写 SQL 和活动的放在一起，在 `test/oracle.ts` | PostgreSQL、Ontop |
| 黄金客户 | 每个活动至少三位：适合、资格不满足、被策略挡掉。另有共用的边界客户 | PostgreSQL、Ontop |
| 一致性 | 第 9.6 节的四条 | PostgreSQL、Ontop |
| 语义层 | 类闭包、同义词、活动事实和继承到的策略、绑定 | Fuseki |
| 起草流水线 | 模型用按脚本应答的假实现，预览的人数和手写 SQL 相同，没通过检查的不留下口径文件 | PostgreSQL、Fuseki、Ontop |
| 谈话的接口 | 模型接口是假的。卡片和引擎的推荐相同；客户资料和手写的取值相同，不带出生日期；推荐、消息、反馈、模型调用都有记录；查不到别的客户；重写和固定话术；同一次谈话同时来两个问题；谈话中切换基准日 | PostgreSQL、Fuseki、Ontop |
| 动作 | 每个定义各自改了什么、推荐跟着怎么变；条件不满足、参数不对、没有客户经理时什么都不写；同时提交两次只成一次；助手提议时不写。定义写错的，报得出第几行；定义没有错、数据库却写不进去的，发布不存 | 检查定义的不用进程；其余 PostgreSQL、Fuseki、Ontop |
| 本体平台 | 每一样的出处、原文、用在哪里；分布、一位客户的值、数进去的记录，都和手写 SQL 相同；参数不对、没有这位客户；没有函数和动作的旧发布。页面上的：图在 54 种窗口尺寸下不互相压着、不出边，搜索，地址 | 定义和页面的不用进程；其余 PostgreSQL、Fuseki、Ontop |
| 抽取 | 表结构：另造一套诊所的表，每一列都有交代，换算、取值、名字、不抽的原因；随手写的文字一个字不出现在结果里。口径：换个先后还认得出是同一个条件，出处指得到那一行。对比：另搭一个小本体，漏抽、多抽、定义不同各有原因。临时库上跑全程，人数和手写 SQL 相同，跑两遍逐字节相同，库里不变 | 口径和对比不用进程；表结构要 PostgreSQL；全程要 PostgreSQL、Fuseki、Ontop |
| 采纳和写文件 | 每种候选写出来的那几行；换成引用的，生成的查询逐字相同；写错的一个字都不写；看过之后文件变了的不写；处置、整批、合并、放回；容器里不给写 | 拼文件的不用进程；其余 PostgreSQL、Fuseki、Ontop |
| 发布的提交和复核 | 改动用中文说得出从什么改成什么；新人数和手写 SQL 相同；自己不能复核自己的；没有复核完的、有退回的启用不了，命令行也一样；口径引用了数据里没有的产品类，存不了 | 改动的说法不用进程；其余 PostgreSQL、Fuseki、Ontop |
| 引擎在别的容器里 | 看护和应用走真的 HTTP，不用 Docker。文件发过去就换上；临时起的用完就停；起不来时换回原来的；切到一半按 Ctrl+C；引擎崩了、容器重启，自己起回来；记着的文件坏了，应用发来能用的就换上 | PostgreSQL、Fuseki、Ontop |
| 主动联系 | 首页和名单同手写 SQL 逐行比；归属；联系之前再核对；只谈约好的；名额用完、同一通不讲；约定什么时候算办完；接口的状态码 | PostgreSQL、Fuseki、Ontop |
| 客户来问 | 能买哪几款、没过的是哪几条，704 位客户、6 组需要、26 款产品，和手写 SQL 逐行比；放宽；不能卖的不带内容；记咨询；页面上金额和期限怎么读 | 对账要 PostgreSQL；接口另要 Fuseki、Ontop；其余不用进程 |
| 旧库 | 2026-12-30 以前的库补上缺的列和表，反馈一条不少；升级以后再用旧版本启动一次也一样；补的时候不卡住正在用的 | PostgreSQL |
| 审计 | 重放：一致、记录改过、数据换过、别的发布和基准日、推荐之后有动作改过数据、本体里的名字后来改过、两个重放一起做、和重新生成数据撞在一起。采纳率的口径。对话和起草两套回归用假模型走一遍 | PostgreSQL、Fuseki、Ontop |
| 规则回归 | `pnpm eval:rules`：把上面核对规则的几类单独跑一遍，写成报告 | 三个进程 |
| 起草回归 | `pnpm eval:draft`：27 份文档，第 11 节的指标 | 密钥，有费用；三个进程 |
| 对话回归 | `pnpm eval:chat`：37 次写好的谈话、113 问，其中 27 次是主动联系、10 次是客户来问，各三遍，每次各用一份客户。工具选得对不对、有没有乱提议、出口检查通过率、披露语在场、问别的客户时拒绝、答到要点、延迟，还有四类毛病：数字写成汉字、没有依据的话、念出内部客群名、把数字安错活动 | 密钥，有费用；PostgreSQL，另起自己的 Fuseki 和 Ontop |

三套回归的结果都写到 `build/evals/<rules|draft|chat>/<时间>-<模型>/`，规则回归没有模型那一段：`result.json` 是各用例各项检查的对错，`report.md` 是给人看的。另有两条命令，都不调用模型：

- `pnpm eval:regrade`：改了判分标准或参考答案，拿存着的模型输出重新判。题目改过的判不了，会说明。
- `pnpm eval:compare <rules|draft|chat> [前一次 后一次]`：换模型、改提示词之后，把两次放在一起，逐项、逐用例列出变差的和变好的，默认比最近两次。只比两边都有、题目没改过的用例。比之前先用同一套标准重新判过。

对话回归的判分是按字面认的，标准不看还没有定的两件事：`WealthCheckup` 的“1 个月”，和活动的对外名称。

写法对账、黄金客户、一致性、谈话的接口这几类各建临时库、另起自己的 Ontop，跑完清掉，不改动开发数据和正在运行的发布。对账和数据质量直接读开发库，客户经理在页面上提交动作会改里面的客户，所以两边都现查，不和写死的数比。

共用的边界客户：风险等级为空；谢绝营销；近 30 天电话触达刚好 1 次和刚好 2 次；今天刚满 55 周岁和明天才满；2 月 29 日出生；定期存款刚好 30 天后到期和 31 天后到期。

写法对账是这个项目最重要的一道保险。新加一种条件写法或者一个函数，先加一条对账用例，通过了才能用在口径里。对账时经端点取回 Ontop 的结果，在测试进程里和 SQL 的结果比，不依赖 `--dev`。

## 16. 里程碑和验收

M0 和 M1 不调用模型。M2 起需要 `DEEPSEEK_API_KEY`。每个里程碑完成后把实测数字填进第 20 节。

### M0 语义层与合成数据

要做的：

1. 项目骨架：`CLAUDE.md`、`mise.toml`、`package.json`、`tsconfig.json`、`.gitignore`（`.local/`、`build/`、`node_modules/`、`.env*`）。
2. 脚本：下载三个组件并核对校验值；起停 PostgreSQL、Fuseki、Ontop；探活。
3. 业务表和合成数据生成器；黄金客户和边界客户。
4. 本体四个文件，含 20 个活动的事实和各活动类的策略个体。
5. `src/semantic/`：从 Fuseki 取词汇表、类闭包、标签和同义词、活动事实。
6. 20 份活动文档。
7. 数据质量检查。

验收：

- 一条命令把三个进程起起来，探活通过；再一条命令全部停掉。
- 对账：每个有绑定的类和属性，经 Ontop 数出的条数等于 SQL 数出的条数。“定期存款的持有记录”这类经过类层次的计数也相等。
- 语义层测试通过：类闭包、同义词查词、活动事实连同继承到的策略。
- 同一个种子生成两次，各表的行数和内容校验和相同。
- 20 份文档齐全；每个活动在 `campaigns.ttl` 里有事实，并且都能查出来。
- 数据质量检查能报出空值比例，能拦住本体里没有的产品类名。

先验证：

- `txn` 和 `asset_monthly` 两张表、月份窗口，今天没有测过，放进对账。
- Ontop 的 `-t` 实测给的是合并成一个的本体文件，分开的文件怎么给没有试，所以构建时拼接。

### M1 规则与圈客

要做的：

1. 口径文件的结构（Zod）和第 8.1 节的检查。
2. 生成器：`rules.toml`、独立查询、证据查询、`manifest.json`、中文回读。
3. 20 个活动、3 个客群、各类策略的口径文件。这是参考答案，逐个对照活动文档写。
4. 引擎：发布、生成、重启 Ontop、批量、在线评估、排序、证据判定、规则体检。
5. 写法对账、黄金客户、一致性测试。

验收：

- 20 个活动的口径全部通过检查并生成。
- 写法对账全部通过；黄金客户全部符合预期，不适合的客户能指出是哪个条件没过。
- 第 9.6 节的四条一致性检查通过。
- 风险等级为空的客户不出现在任何理财类活动的结果里。
- 100 万客户、20 个活动跑一次批量，记录耗时（含写回）和各活动人数；记录在线评估和证据查询的中位耗时和 95 分位耗时。

先验证：

- 客群规则和活动规则放在同一个 `rules.toml` 里的那个组合（第 8.2 节末尾）。
- 两层嵌套的 `exists`、交易表和月资产表上的条件。

### M2 口径起草与评审

要做的：模型适配层；提示词；第 11 节的六步；评审报告；`release:create` 的经办复核和回滚；起草回归。

验收：

- 20 份文档跑完，第 11 节的指标逐项有数。
- 没通过检查的草稿进不了 `rules/`；经办和复核同名时发布被拒绝。
- 回滚到上一个发布后，批量结果的校验和与那个发布当时的相同。
- 模型调用都有记录，费用和耗时有汇总。

先验证：用一次最小调用核对第 13 节的参数写法。

### M3 坐席助手与坐席页面

要做的：五个工具；会话和消息表；对话循环；出口检查和固定话术；HTTP 接口；坐席页面；命令行版的对话入口（对话回归用它跑）。

验收：

- 输入客户号后卡片先出来，记录从建会话到卡片可见的耗时；记录话术的耗时。
- 任何工具的参数里都没有客户号；对话里要求查别的客户时，拿不到别人的数据。
- 出口检查的单元测试：编造的数字被拦下；缺披露语时重写或改用固定话术。
- 每次推荐、每条反馈、每次模型调用都有记录。

先验证：关掉思考模式时的工具调用和多轮往返的延迟都没有实测，先打通一次带工具的最小对话。

### M4 评测与审计

要做的：三套回归集各有一条命令；重放工具；采纳率汇总；换模型版本后的回归对比。

验收：三条命令都能跑出报告；任取一条推荐记录，重放出的证据与记录一致。

### M6 动作和坐席身份

第二阶段的第一步。要做的：三个动作的定义，随发布检查和保存；提交、核对条件、留痕；坐席签入；助手改成提议；坐席页面接上三个动作；重放时倒回动作改过的数据。

验收：

- 登记谢绝营销之后，重新取推荐，一个都没有；登记电话触达之后，频控数得到这一次。都不重启引擎。
- 条件不满足、参数不对的，一行都不写。每次提交都查得到是谁、什么时候、把什么从什么改成什么，是不是助手提议的。
- 助手提议以后，坐席没有确认，业务数据和动作记录都没有变化。
- 动作改过数据以后，之前的推荐照样能重放，结果和记录一致。
- 改本体之前和之后，批量圈客的校验和相同。
- 对话回归的各项不比 M4 差。

### M7 本体平台的页面

设计稿是 2026-12-30 写的，用户同意先做第一步。第一步（函数）、第二步（本体页、函数和动作页）当天做完，见第 7.4、12.5 和 20 节；第三步（抽取）当天做完了表结构和口径这一半。文档那一半试跑过两轮，2026-12-31 换了做法，也量过了；第四步还没有动，开始前先问用户。写明“实测”的数，是当天在一个临时库上跑出来的：数据和开发库同一个种子，100,073 位客户，基准日 2026-12-28。写“推算”的没有跑过。

做之前，类和关系怎么来的，函数（function）和动作（action）怎么定义的，只能去翻文件。第二步做完，每个类、关系、函数、动作都能在页面上看到三样：定义、出处、用在哪里。还没有做的是：新的说法先抽出来当候选，人点头了才进本体。

四步一条线：抽取 → 本体 → 函数和动作 → 发布。示意图在 `build/m7/`，不进仓库；图里的人名、采纳和驳回的条数是编的。

#### 候选从哪里来

| 来源 | 谁来抽 | 抽出什么 |
|---|---|---|
| 表结构 | 程序 | 表是类，列是属性，外键是关系。指向客户的外键再给一个反方向，日期列再给一个换算（年龄、距今几天），像编码的文本列带上全部取值（条件见下）。列名以 `_class` 或 `_type` 结尾的，每个取值是一个下级类，现在只有 `product.product_class` |
| 现有口径 | 程序 | 两个以上活动写了同样的条件，提一个客群；口径里现写的汇总，提一个函数 |
| 活动文档 | 模型起草，程序核对 | 表里看不出来的：产品的上下级、活动的分类和属性、同义词、表里没有的概念。每条都要附文档里的原句，原句在文档里找不到的，程序直接扔掉 |

前两种来源由 `pnpm ontology:extract` 抽，代码在 `src/extract/`，候选和报告写到 `build/extract/`。M7 做这一步时在开发库上实测（M8 给本体加了东西，现在的数在第 20 节各步的记录里）：

| 来源 | 候选 | 对上 | 多抽 | 漏抽 |
|---|---|---|---|---|
| 表结构（7 张表、35 列） | 54 | 50 | 4 | 0 |
| 现有口径（6 个客群、5 个函数） | 11 | 8 | 3 | 0 |

参考答案是手写的本体里这一路该给得出来的：表结构看有绑定的，口径看现有的客群和函数。按绑定的表和列、按条件的写法对，不看名字。

- **表结构多抽的**：产品名称、反馈的记录时间、距反馈几天、客户到反馈的反方向。
- **口径多抽的**：三个客群，持有信用卡、没有定期存款、开户满 365 天。
- **对上了、定义不同的 4 条**：整存整取和零存整取，本体里的上级是定期存款，表里只看得出是产品；反馈的活动，本体里是关系，表里没有外键，抽成了属性；近几个整月平均资产，定义里起始月固定是 1，抽出来是可以换的数。
- **口径的“漏抽 0”有一部分是必然的**：口径里已经在引用这些客群和函数，抽取先展开、再认出来。所以另外拿函数出现之前的旧口径（那时汇总都是现写的）抽了一遍，11 条候选完全一样，5 个函数不是靠引用找到的。客群没有这样的旧口径可以试。
- **覆盖**：手写的本体有 25 个类、45 个属性，表结构给得出 14 个类、36 个属性，口径给得出 3 个类。剩下 8 个类、9 个属性：

  | | 类 | 属性 |
  |---|---|---|
  | 文档里有字面依据 | 营销活动、信用卡类、存款类 | 权益、披露语、开始日期、结束日期、最低风险等级、互斥组 |
  | 文档里没有这个词，要概括 | 理财类、养老类、基金类、服务类、类级策略 | |
  | 文档里也没有，由人写 | | 优先级、适合的活动、策略适用的活动类 |

- **抽不出来的**：默认的英文名照表名和列名来，常常和手写的不同，要人改。81 个中文标签、30 个同义词、22 条说明、15 个单位、4 处取值范围，这两路都不给。取值只看得到出现过的：开发库里 11 个都抽到了，没有反馈的临时库里只有 7 个，`outcome` 的四种答复看不到。
- **没有验证的**：抽取规则是看着现在的本体写的。测试里另造了一套诊所的表，规则照样能用，但那也是自己造的；换一套真的表能抽得多准，没有试过。文档那一路见下面“模型调用”。

几条约定：

- **抽取看不到本体**。只有对比那一步能读手写的本体，不然量出来的漏抽和多抽不作数。
- **自由文本不出库**。文本列要同时满足三条才列出取值：不超过 10 种，每一种都像编码（字母开头，只有字母、数字、`_`、`-`），平均每种至少 10 行。在 SQL 里判断，不满足的只说有几种。不按列名排除，换一张表也管用。`feedback.note` 只有 9 种取值，靠第二条拦下。
- **还拦不住的**：只写一个英文词的备注，种数少、每种又重复 10 行以上，会被当成编码。列名以 `_class` 或 `_type` 结尾的不看行数，最多 50 种，更松一些。
- **日期往前还是往后看多数**，不看最大的一个：动作写进去的日期可以在造数的基准日之后。
- **口径能不能用，由编译器说了算**：照候选写一条最小的条件，真的编译一遍。缺别的候选的，写明要连同哪几条一起采纳。

#### 一条候选长什么样

三种来源各举一例。前两条是实测抽出来的，第三条是手挑的。

| | 表结构来的 | 现有口径来的 | 活动文档来的 |
|---|---|---|---|
| 名字 | 产品名称 `productName` | 近 {days} 天电话触达次数 `phone_contacts` | 白金卡 `PlatinumCard` |
| 种类 | 属性 | 函数 | 下级类 |
| 定义 | 产品的，文本，必填 | 客户的触达记录里，渠道是电话、距今不到 {days} 天的条数 | 上级是信用卡 |
| 出处 | `product.product_name` | 理财类、信用卡类、存款类三个策略，和财富体检 | `platinum_upgrade.md` 第 29 行：“已经持有白金卡的客户，改为介绍现有权益。” |
| 本体里 | 没有 | 同样的写法有四处，没有名字 | 没有这个说法 |
| 数据里 | 30 种产品，名称都不同 | 近 30 天一次没有的 68,640 人，满 2 次的 4,135 人 | 产品名称里有“信用卡白金卡”，11,110 张 |
| 口径里 | 采纳以后就能写 | 四处换成引用，圈客不变。这一条第一步已经做了 | 写了也圈不到人，见下一节 |

处置有四种：待定、采纳、合并、驳回。

- 采纳之前能改名字、改上级。
- 合并，是把这个说法加成已有条目的同义词。
- 驳回要选理由：数据里没有、和已有的重复、不是业务概念。选了“数据里没有”的列在一起，就是要找数据方补的清单。
- 记下是谁、什么时候处置的。同一个出处再抽到，沿用上次的处置，内容变了才重新问。
- 只有表结构来的、名字不撞的能整批采纳，其余逐条看。

#### 采纳以后

1. 采纳先只记在库里（新表 `app.candidate`），随时能反悔。
2. 点“写进文件”，先给看每个文件要加哪几行，再写 `ontology/`、`functions/`、`rules/segments/`。采纳只加不改，例外只有一种：提成函数时，口径里原来的写法换成引用。提成客群的只加定义，口径不动：换成引用以后查询里写的是客群的名字，做不到逐字相同，要人来改。
3. 先在临时目录里拼出改完的样子，用检查用的 Fuseki 和编译核对，通过了才写，不通过什么都不写。换成引用的，前后生成的查询要逐字相同。
4. 写进文件不等于生效，还要走发布。也不提交 git。

几条约定：

- **出处跟着定义走**。文档来的，在 `bank.ttl` 里多记文件名和原句，存发布时像口径的引文一样核对。表来的不用另记，`mapping.ttl` 里就有。现在手写的、又没有绑到表的，出处先写“手写”，抽取对上了原句再补。
- **类采纳了，口径不一定圈得到人**。用现在的编译器试过：把白金卡加成信用卡的下级类，口径写“没有持有白金卡”能通过检查，可是 `product_class` 里没有这个取值，条件永远成立，等于没写，也不报错。所以要加一道检查：口径引用的产品类，数据里得有。真要按白金卡筛，就采纳“产品名称”，口径按名称写，这样也能编译通过，生成器不用改。后来在 Ontop 上跑过：圈得对，但是要写成函数，写成“没有”会很慢，见第 17 节第 34 条。
- **词汇表会变**。采纳和合并都会改变起草口径时给模型看的词汇，之后要重跑 `pnpm eval:draft`；只加了没有数据的类，提示词不变，不用跑。页面不会自己去跑。
- **容器里不能采纳**。文件在镜像里，写了也留不住。看、复核、启用都可以。

#### 在页面上改定义

2026-12-31 用户定的：已经在本体里的，页面上也要能改。设计用户当天看过，同意了，包括让程序改文件里已有的定义。当天做完。

**能改的**

| 改什么 | 写到哪里 | 怎么改 | 圈到的人会不会变 |
|---|---|---|---|
| 类、属性、关系、客群的中文名、同义词、说明、单位 | `bank.ttl` | 填表 | 不会。改之前和改之后生成的查询，除了注释要逐字相同，不同就不写。注释里写着中文名，会跟着变 |
| 取值的中文名和说明；必填、最小、最大 | `bank.ttl`、`shapes.ttl` | 填表 | 不会，同上。改了限制，数据检查的结果会变 |
| 类的上级、日期怎么换算 | `bank.ttl` | 从现有的里选 | 会 |
| 函数、客群 | `functions/`、`rules/segments/` | 直接改原文，边改边检查，错在第几行标在那一行 | 会。客群的版本号由程序加一 |

**不能改的**，仍然改文件：英文名（口径、动作、测试都照它引用），绑定到哪张表哪一列，删除，策略和活动的口径（要和活动文档逐字对得上），动作。

客群的门槛 2027-01-01 起可以只挪那一个数，看过会写的几行就直接写，不经过下面的第 2、3 步，核对照样做，见第 12.5 节的“改定义”。

**怎么走**：改动和采纳的候选是同一种东西，都是对一个文件里一条定义的改动，所以走同一条路。

1. 在本体页、函数和动作页点“修改”。看的是正在运行的发布，改的是工作目录里的文件；两边不一样时，先说明哪里不一样。
2. 存下来的是待写的改动（新表 `app.change`）：哪一条，原文，新的，谁，什么时候。可以撤回。
3. 和采纳的候选一起出现在“写进文件”里，一处一处看从什么改成什么，哪几个活动的查询会变。变成多少人在发布页看，这里不算。
4. 核对时把前后两份本体都读出来比，变的只能是要改的那几处，多一处就不写。
5. 写的时候，原文和存下的对不上，说明文件被别人改过，这一条不写，要重新改；别的照写。

一条定义只换那一句里要改的地方，注释、排版、先后都不动。`bank.ttl` 里每个类、属性和取值都正好一句声明、一个中文名，单元测试把每一条都改一遍再读回来（`src/extract/edit-text.ts`）。

**做的时候定的**

- 上级只能在同一棵树里换；还没有上级的，哪一棵都能挂，自己有一张表的除外。客群的上级不能换。
- 限制只能改 `shapes.ttl` 里已经写着的那些属性。最小、最大只有数字才有。
- 客群的版本号是正在运行的加一，原文里填什么都不算。条件没有变的不加。
- 先改已有的，再加候选：采纳的同义词可能正好加在改过的那一句里。
- 同时有改说法的和改圈客的，前者单独再算一遍查询，免得它带来的变化混在后者里看不出来。

**写完还要人做的**，页面上列出来，不替人跑：更新单元测试的快照；改了词汇的，重跑 `pnpm eval:draft`（要花钱）；圈到的人变了的，同步改 `test/oracle.ts`。

#### 函数

第一步已经做完，写法、五个函数和约定都在第 7.4 节。返回的单位由程序从 `compute` 推出来，定义里不用写。汇总、客群、日期换算在三个地方，文件不搬，页面上放在一起看（第 12.5 节）。

#### 四个页面

和坐席页面同一个前端工程，多一个入口 `/ontology`，设计要求照第 12.4 节。第二步的两页看不用签入，第五步加上了改，改要签入。签入随第四步一起做：只选人，没有口令。M8 把客户经理搬到了业务表 `manager`，`app.operator` 里现在只剩管本体的人，两个入口各列各的，不用再加一列。

| 页面 | 看到什么 | 能做什么 |
|---|---|---|
| 抽取 | 左边是候选，按来源分组；中间是这一条的定义，和采纳后要写的几行；右边是文档原文，标出那一句 | 改名、改上级，采纳、合并、驳回（键盘 A、M、X），写进文件，重新抽取 |
| 本体 | 正在运行的发布。关系是三列：客户和客群、记录、产品和活动；影响是五列，从数据表到活动。点一个，右边是出处、属性、关系，或者改了会动到谁 | 搜类、属性、同义词。改中文名、同义词、说明、单位、上级、限制、取值 |
| 函数和动作 | 左边四组：汇总、客群、换算、动作。右边是定义、客户的分布、用在哪几处 | 改参数看分布；填一个客户号，看算出来是多少、数了哪几条记录。改函数和客群的原文、日期怎么换算；动作只看 |
| 发布 | 每处改动从什么改成什么，用中文写；20 个活动的人数变化和例子；以前的发布 | 提交，逐条通过或退回，启用，回滚 |

“重新抽取”只抽表结构和现有口径，不调用模型。原来想在页面上也能抽文档，先说要调几次、大概多少钱，再点一次才调；没有做，因为一遍要几分钟，峰时要花 0.1 美元以上，放在命令行里，跑之前能先看费用。

原来还想在抽取页上按表看已有的，没有做：本体页每一样都写着出处是哪张表的哪一列。

看过的成熟产品：[Palantir Ontology Manager](https://www.palantir.com/docs/foundry/ontology-manager/overview/)，一个类型一页，列出属性、关系和依赖它的东西；[Palantir 的 proposals](https://www.palantir.com/docs/foundry/ontologies/review-ontology-proposals/)，改动逐条通过或驳回；[阿里云 PolarDB](https://help.aliyun.com/en/polardb/polardb-for-postgresql/ontology)，抽取、预览修改、登记；[LangExtract](https://github.com/google/langextract)，抽出来的每条都要在原文里定位；[Stripe Radar](https://docs.stripe.com/radar/rules)，规则启用之前先拿过去的数据试算。

#### 发布怎么走

1. 经办提交：存下快照，跑现有的全部检查，再临时起一个 Ontop 算 20 个活动和每个客群的新人数，再照谁用到谁，算出每处改动动到了谁（`src/platform/moves.ts`）。10 万客户实测 5.5 秒，M9 加了限时试跑和 9 个客群以后是 8.5 到 9.9 秒。
2. 复核看改动和人数，动到人的逐条通过或退回，不动到人的能一起通过，退回要写原因（新表 `app.release_review`）。
3. 全部通过才能启用，切换约 4 秒。
4. 有退回的，经办改了文件再提交，是一个新的发布。

- 经办和复核不能是同一个人，库里已经有这条约束。有经办、没有复核的发布不能启用，`pnpm release:use` 也一样。
- 回滚就是启用以前的发布，不用再复核。
- `pnpm release:create` 照旧，两个名字一次写完。基准日仍然用命令切。

示意图里那个发布是假设的，人数是实算的：财富客户从 50 万元改成 60 万元，理财类电话上限从 2 次改成 3 次，合计从 165,415 人次变成 164,113，8 个活动变了，12 个不变。

#### 模型调用

给表和列起中文名 1 次，只发表名和列名，不发数据。20 份文档一次全给，一遍 1 到 3 次；`pnpm eval:extract` 默认抽三遍，一共 4 到 10 次。量的时候不给模型看手写的本体。真的调用之前，再跟用户说一次次数和费用。

**文档一次全给**（2026-12-31 改的）。原来是一份文档问一次，2026-12-30 试跑了两轮，多抽太多：

| 一份一次 | 类 | 属性 | 同义词 | 候选 | 多抽 | 费用 |
|---|---|---|---|---|---|---|
| 开着思考，12 份 | 12/18 | 6/9 | 4/13 | 224 | 184 | 13 次，0.1188 美元 |
| 关掉思考，同样 12 份 | 5/18 | 5/9 | 1/13 | 139 | 122 | |
| 关掉思考，20 份 | 8/18 | 6/9 | 1/15 | 233 | 211 | 21 次，0.0144 美元 |

- **为什么多抽**：一次只看一份文档，分不出哪些是各份都有的，就把一份文档自己的门槛也写成概念，例如“每档返现金额”。关掉思考那一轮，多抽的 111 个属性里有 103 个只在一份文档里抽到。
- **不能抽完再筛**：只留两份以上都抽到的，多抽剩十几条，对上的也少了一大半，因为白金卡这样的小类本来就只在一份里写。
- **放得下**：20 份一共 9,469 个字，一次就装得进去。文档多到装不下的时候要分批，还没有做。

现在由程序核对，不靠模型自觉：

| 核对什么 | 不合格的 |
|---|---|
| 原句在它写明的那一份里 | 去掉那一句，一句都不剩的扔掉 |
| 属性要有两份以上文档的原句 | 扔掉。只有一份写了的，不是一类东西都有的一项 |
| 类的名字不是某份文档的标题 | 扔掉。那是一个活动，不是一类 |
| 同义词的原句里有这个叫法 | 扔掉 |

- **文件名不给模型看**，只写第几份。文件名是英文的，会把答案带出来。
- **费用怎么拦**：每次调用之前，按最多花多少预留：输出写满上限，输入一点缓存都没有命中，再乘峰时的倍数。可能超过上限的不发出去。原来按前面最贵的一次预留，没有拦住，见下面。
- **本体变了**：M8 给活动加了三个属性，名额、活动产品、同一通不讲的活动类，参考答案跟着多了。对得上的说法在调用之前就写进了 `evals/extract-aliases.ts`。

2026-12-31 上午用 `deepseek-flash` 开着思考抽了三遍，调用 4 次，0.1654 美元，峰时价，5 分钟。和手写的本体比：

| | 候选 | 对上 | 表结构已经有 | 多抽 | 类抽到 | 属性抽到 | 同义词抽到 |
|---|---|---|---|---|---|---|---|
| 第 1 遍 | 79 | 31 | 0 | 48 | 15/18 | 7/12 | 5/16 |
| 第 2 遍 | 94 | 32 | 4 | 58 | 15/18 | 7/12 | 3/16 |
| 第 3 遍 | 79 | 29 | 1 | 49 | 15/18 | 7/12 | 4/16 |
| 至少两遍抽到的 | 72 | 29 | 0 | 43 | 16/18 | 7/12 | 4/16 |

- **比一份一次好得多**：多抽从 211 条降到 48 到 58 条，类从 8/18 升到 15/18。旧的那轮关着思考；旧的开着思考只跑完 12 份，多抽 184 条。
- **属性已经干净**：至少两遍都抽到的，属性没有多抽。“至少两遍”是看过这一次的结果才定的，换一批文档灵不灵没有试过。
- **类多抽的 28 条不都是错的**：读下来，13 条是文档里真有的产品小类，例如大额存单、信用卡白金卡、货币基金；10 条是一个活动自己的目标客群，例如年轻客户、理财到期客户；5 条是别的，例如立减金、账单分期。要不要进本体，由人定。
- **没有抽到的类**：养老类活动三遍都没有。营销活动三遍也没有，模型把它当成了 `appointment.campaign` 那一列，提示词里写了表里已有的不要再写。“定义不同”里活动的属性和分类挂在那一列下面，也是这个原因。
- **没有抽到的属性**：同一通不讲的活动类、活动产品，文档里有依据，三遍都没有。优先级和策略适用的活动类文档里没有，本来就抽不到。
- **同义词还是弱**：漏的多是“余额”“周岁”“流水”这样的词，说的是表里已有的列。
- **原句可靠**：三遍都没有因为核对不过扔掉一条。所以“只有一份写了的不算属性”这条核对这次没有用上，是提示词和一次全给起的作用。
- **起的中文名**：60 个里 13 个和本体的一样。不一样的多半意思相同，例如“交易类型”和“交易种类”，只能当草稿。
- **费用超了上限**：说好 0.15 美元，花了 0.1654。原来按跑过的最贵一次 0.0445 预留，同时跑的两遍花了 0.0566 和 0.0611。已经改成按最多花多少预留。峰时要抽满三遍，上限得给到约 0.25 美元，实际花不了那么多。

- **只认字面**：近义的说法写在 `evals/extract-aliases.ts`，看过结果才补的单独标出来。

#### 先后

每一步都能单独看、单独提交。

| 步 | 做什么 | 调不调模型 | 进度 |
|---|---|---|---|
| 1 | 函数：五个定义，口径换成引用，发布和重放都认 | 不调 | 2026-12-30 做完 |
| 2 | 本体页、函数和动作页，只能看 | 不调 | 2026-12-30 做完 |
| 3 | 抽取：先表结构和口径，再文档，量漏抽和多抽 | 文档那一半要调，先问 | 表结构和口径 2026-12-30 做完；文档试跑两轮多抽太多，2026-12-31 改成一次全给，量过了，多抽少了大半 |
| 4 | 签入，抽取页、发布页，会写文件、会切换发布 | 不调 | 2026-12-31 做完，在临时库上验的 |
| 5 | 在页面上改定义 | 不调 | 2026-12-31 做完，在临时库上验的 |

#### 验收

- 每个类、关系、函数、动作，在页面上都看得到定义、出处、用在哪里。第二步已验。
- 提成函数前后，批量圈客的校验和相同，20 个活动的人数不变。第一步已验，见第 20 节。
- 漏抽和多抽有实测的数，表结构、口径、文档分开算，参考答案是手写的本体。表结构和口径已量；文档那一路也量过了，见上面“模型调用”。
- 采纳一条候选，写进文件、提交、复核、启用，整条线走得通。没有复核的、有退回的，启用不了。第四步已验，在临时库上。
- 口径引用了数据里没有的产品类，存发布时拦得下。第四步已验。
- 四个页面在宽屏、窄屏、深色下都看过。都看过了。

不做：登录口令和权限，多分支，在页面上改动作，用一句话找客户。

#### 用户定了的

都是 2026-12-31 定的。

- **程序可以写 `ontology/`、`functions/`、`rules/`**，在人逐条采纳、看过要写的行、点了“写进文件”以后。`CLAUDE.md` 里那一条做的时候跟着改。
- **页面上也要能改已有的定义**，设计见上面“在页面上改定义”，已做。
- **没有口令**，经办和复核只说明签入时选的是谁。真人的名字只加进开发库的 `app.operator`，不写进仓库。
- **白金卡升级要排除已经有白金卡的**，单独一个 PR。开发库上适合的 2,971 人里有 726 人，能联系的 2,628 人里有 659 人。产品名称 M8 已经进了本体，不用再采纳。口径已经写好，见第 20 节。
- **高频消费返现去掉“退货、撤销的交易不计入笔数”**，改文档，不补数据：数据里没有退货。口径本来就没有这一条，圈的人不变，不用存发布。起草回归里这一份改成和别的文档一样比人群，起草一遍，不再当成应当报缺词的。

### M8 客户经理工作台

设计稿是 2026-12-30 写的，前三步同一天做完，第 4 步 2026-12-31 写完。M3 的页面、话术和对话回归都按“客户打电话进来，坐席接听”写，用户同一天指出方向反了。客户经理的工作有两种情况：

- **客户来问**：客户问什么理财产品适合他。
- **主动联系**：客户经理手上有活动和资源，去找自己名下合适的客户推销。

写明“实测”的数，是当天在开发库上只读算出来的：100,073 位客户，基准日 2026-12-28。写“拟的”的，用户 2026-12-30 定了都照拟的来。四张示意图给用户看过，不进仓库。

#### 从头到尾

| 步骤 | 客户来问 | 主动联系 | 现在缺什么 |
|---|---|---|---|
| 从哪里开始 | 输入客户号 | 约好今天联系的，或者从手上的活动看名单 | 客户归谁，约定，活动还剩多少名额 |
| 先核对 | 风险等级，测评有没有过期 | 再加谢绝营销、电话次数、是不是刚答复过 | 测评日期；客户的答复不进规则 |
| 谈什么 | 先问金额、多久要用、能接受的波动，再比产品 | 先讲客户关心的事，再讲活动 | 产品只有类别和名称 |
| 怎么说 | 回答客户问的 | 先说自己是谁，问方不方便 | 开场白按来电写 |
| 记什么 | 想买、再想想、约时间 | 没接通、采纳、婉拒、约时间、未提及 | 没接通，约好的日子，客户的需要 |
| 之后 | 到约好的日子，回到首页 | 一样 | 整个没有 |

20 个活动圈人的条件不用改：规则、函数、活动文档和引擎里，没有一处写到来电。要改的是页面、话术、动作、对话回归和文档，写这份设计时，main 上提到来电或接听的有 43 个文件。

#### 规则分成两层

第 1 步之前，“适不适合”和“能不能打扰”一起判断。例如客户 27217，风险 3 级，有 13 万元理财 26 天后到期，登记过谢绝营销：自己来问，得到的也是“没有适合推荐的活动”。规则现在分得开了，助手也说得出“适合，但现在不能主动联系”；客户来问时推荐适合的，要等第 4 步。

分成“适合”和“能联系”两层。标“新”的是第 2 步加的，别的第 1 步已经分好：

| 活动类 | 适合，两种情况都看 | 能联系，主动联系时再看 |
|---|---|---|
| 所有活动 | | 谢绝营销；近 90 天里采纳或婉拒过这个活动（新）；未满 18 周岁（新） |
| 理财，含养老、基金 | 风险等级低于活动的最低等级；测评满 12 个月（新）；未满 18 周岁（新） | 近 30 天接通的电话已有 2 次 |
| 存款 | | 近 30 天接通的电话已有 3 次 |
| 信用卡 | 不满 18 周岁或超过 60 周岁 | 近 30 天接通的电话已有 2 次 |

- **本体**：`suitableFor` 改成只管“适合”，就是活动的口径加上左边一列；另加 `contactableFor`，左右都过才算。批量圈客存后一个，数据不变时结果和现在相同。
- **策略文件**：每条写明属于哪一层。理财和信用卡那两条两层都有，各拆成两条。以前的发布没有写明，照旧两种情况都拦，重放才不变。
- **一个例外**：谢绝营销的客户来问，只谈产品，也不提活动。
- **不进规则的两样**：活动名额和约好的日子，由程序处理，原因照样写明。重放只抄一位客户的数据，数不出当时剩几个名额，所以推荐记录里要存下来。
- **影响多大**（实测，手写 SQL 算的）：适合的从 165,415 人次变成 183,424，客户从 79,239 位变成 87,046。多出来的 7,807 位，现在自己来问，一个活动都答不上，其中 7,063 位是谢绝营销的。
- **未满 18 周岁现在没有拦**（实测）：圈进了 1,572 位未满 18 周岁的客户，理财和基金类活动占 674 人次。这是原来的口径漏了，和方向反不反无关。
- **答复过的停推 90 天**（拟的）：M6 留下的问题，这次一起定。只看最后一条答复，先记婉拒、后来改成约时间的不停。采纳过的也停，不然办完的客户第二天又出现在名单里。客户自己来问照样谈。记“未提及”的不算答复，不改变前一条。

#### 依据的规定

| 产品 | 依据 | 客户坚持要买超过自己等级的 |
|---|---|---|
| 理财 | [《金融机构产品适当性管理办法》](https://www.gov.cn/gongbao/2025/issue_12246/202508/content_7038009.html)第十二条，2026 年 2 月 1 日起施行 | 不能卖 |
| 基金 | [《证券期货投资者适当性管理办法》](https://www.csrc.gov.cn/csrc/c106256/c1653849/content.shtml)第十九条，看的是 2020 年修订的文本 | 不属于风险承受能力最低的一类，作过特别的书面警示，可以卖 |
| 存款、信用卡 | 不在这两份里 | |

这里统一成不卖（拟的）。第一份里还有四条进了设计：

- 第十三条：不得主动推介超过客户承受能力的产品；不得代替客户测评、作不当提示。
- 第十八条：六十五周岁以上的客户买高风险产品，要尽特别的注意义务。
- 第十九条：不得卖给无民事行为能力人；限制民事行为能力人经法定代理人同意，可以买低风险的。这里先定成未满 18 周岁一律不列（拟的）。
- 第二十九条：测评结果原则上十二个月有效，超过的要重新评估。

这是照条文理解的，没有请合规的人看过。

#### 要加的数据

| 加什么 | 放在哪里 | 造数怎么定（拟的） |
|---|---|---|
| 客户经理，客户归谁 | 新表 `manager`，`customer` 加一列指过去 | 200 位，每位名下 500 位客户 |
| 测评日期 | `customer` 加一列 | 一成五过了 12 个月；没有风险等级的也没有日期 |
| 产品的风险等级、期限、起购金额、在不在售 | `product` 加四列 | 见下 |
| 产品类的必须披露语 | 写在本体的产品类上 | 理财用现有理财活动的那一句；基金用基金加仓季的，定投那句只讲定投 |
| 活动卖哪几款产品，有多少名额，同一通不讲哪类活动 | `campaigns.ttl` 和 `campaign_docs/`，两边一致 | 见下 |
| 接通没有 | `contact` 加一列。这张表只记主动联系的 | 造出来的都算接通 |
| 约定：从哪种情况约的，日期、时间、活动、事由 | 新表 `appointment` | 空的，只由动作写 |
| 客户来问：三样需要、看中的产品、答复 | 新表 `inquiry` | 空的，只由动作写 |
| 婉拒的原因 | `feedback` 加一列 | 空的，只由动作写 |
| 这次谈话是哪一种，从哪个活动的名单来 | `app.session` 加两列 | |

- **两种人分开存**：客户经理签入，从 `manager` 里选；`app.operator` 留给管本体的人，M7 第四步打算加的那一列就不用了。`app.session` 的工号现在用外键指着 `app.operator`，要去掉，改成建会话时核对 `manager`。以前的来电指着 1001 到 1003，`manager` 的前三位沿用这三个工号和姓名。
- **风险等级**（拟的）：货币基金 1 级；债券基金、三款稳健理财、两款养老理财 2 级；固收增强、混合基金、养老目标基金 3 级；股票基金、宽基指数基金 4 级。存款不分级。
- **起购金额**（拟的）：理财 1 万元，基金 1,000 元，大额存单 20 万元，就是现在造出来的最小持有金额。别的产品不写。
- **期限**按天存：三个月 90 天，一年 365 天。活期、基金和信用卡没有期限。零存整取五年定成已经停售，好让第 4 步有停售的可以列，没有活动卖它。
- **名额**（全行共用，采纳一位用掉一个）：财富客户专属理财 600，白金卡升级 300，大额存单专享 1,200，大约是分两层以后能联系人数的一成。
- **活动卖哪几款**：写产品的名称，不写编号。每一款都在售，等级不超过活动的最低等级。基金活动的最低等级是 3 级，所以只挂 3 级以下的，门槛不改。没有列在下面的活动不卖产品。

  | 活动 | 产品 |
  |---|---|
  | 养老理财体验周 | 养老理财二年、养老理财五年 |
  | 活期闲钱理财 | 稳健理财 30 天 |
  | 理财到期续接 | 稳健理财 30 天、90 天、180 天 |
  | 财富客户专属理财 | 固收增强一年 |
  | 基金定投启航、基金加仓季 | 货币基金甲、债券基金乙、混合基金丙、养老目标基金己 |
  | 大额存单专享 | 大额存单一年、三年 |
  | 定期到期续存礼 | 整存整取一年、二年、三年、五年 |
  | 代发客户定存加息 | 整存整取一年 |
  | 新客存款礼 | 整存整取的六款 |
  | 首卡礼遇 | 信用卡普卡、金卡、联名卡 |
  | 白金卡升级 | 信用卡白金卡 |

- **同一通不讲哪类活动**：长辈存款关怀不讲理财类（含养老、基金），财富体检不讲理财类、存款类和信用卡类。本体里没有保险类活动。
- **造数要跟着改**（实测）：照上面的等级，现有的 55,253 笔理财和基金持有里，15,663 笔超过客户的等级。改成不超过。
- **不加收益率**（拟的）：编出来的收益率容易被当真，念给客户也最容易违规。客户问收益，助手说没有这项数据，以产品说明书为准。
- 抽取多出来的 4 条候选，产品名称这次正好要用。客户到反馈的反方向、距反馈几天这两条没有直接加：反馈表分不出哪条是最后一条，改成加在“最近答复”上，见下面“先验证”第 3 条。

#### 客户来问

1. 输入客户号。客户也可能人在网点，不一定是电话，页面上不写“通话”。
2. 先看风险等级和测评日期。没有等级、过了 12 个月的，理财和基金都不列，请客户先重做测评；存款照常。
3. 填三样需要：多少钱，多久要用，能接受的波动。钱还没有到手的，点名下快到期的那一笔，到期日一起带出来。在页面上直接填，不经过模型；也可以告诉助手，由它填进去。
4. 程序列出合适的产品，按期限从短到长，不替客户挑，也不按活动的优先级排。没有列进来的写明原因：赶不上用钱、不够起购、超过客户的等级、已经停售。一款都没有的，写明放宽哪一样会多出哪几款；等级和测评不能放宽。
5. 产品正好在做活动、客户也适合的，一起说。
6. 介绍理财和基金，照念产品类的必须披露语。
7. 记下想买、再想想，或者约时间。谈到活动的，照样逐个记反馈：名额、停推和采纳率都从反馈里数。

- **能接受的波动**（拟的）：不能亏，只列存款；小幅，到 2 级；较大，到客户自己的等级。哪一档都不超过客户的等级。
- **产品从钱能动用的那天起算，没有点哪一笔的，从基准日起算；要用钱的日子一律从基准日算**。例如客户 27217 的那笔理财 2027-01-23 到期，接着买 180 天的，要到 2027-07-22；客户说半年内要用，就是 2027-06-28 之前，赶不上，90 天的可以。

#### 主动联系

1. 首页左边是约好今天联系的，右边是手上的活动，快截止的在前。活动不分到人，每位客户经理手上都是全部在做的活动（拟的）。
2. 点开一个活动，是名下还能联系的客户。名单由程序排，模型不参与：30 天内有存款或理财到期的在前，日子近的更前；其余照活动自己的排法，例如大额存单专享按活期存款合计从大到小；今天没接通过的放最后。排法写在活动的口径文件里，是新加的一项，可以不写，起草的模型不管它。
3. 点“联系这位客户”时再核对一遍。名单打开以后登记了谢绝营销的、电话次数满了的，拦下来，写明原因。
4. 开场白依次是：我是谁，现在方不方便，客户关心的事，活动和权益，必须披露语，愿不愿意了解。客户经理的名字由程序填。
5. 一位客户适合几个活动的，在一通电话里讲，讲完一个再讲下一个，一共不超过 3 个。从哪个活动的名单来，先讲哪个，它占住自己的互斥组；其余照第 9.4 节排。
6. 没接通，点一下就结束。接通了，逐个活动记答复。
7. 客户反过来问产品，助手照样能查，不用换页面。

- **光圈客不够**（实测）：按客户号分成 200 组，每组 500 位，一组里至少能联系一个活动的，中位有 396 位。圈客答不了“今天先找谁”，要靠排先后。单个活动的名单，长辈存款关怀中位 220 位；理财到期续接最多 6 位，有 30 组一位都没有。
- **要合成一通电话**（实测）：圈到的 79,239 位客户里，43,018 位不止一个活动。
- **有两个活动不能随便合**：长辈存款关怀的文档写着通话中不介绍理财、基金和保险，财富体检的写着只做预约，不介绍具体产品。这两条没有进本体，现在没有管；圈到的客户里，分别有 7,611 位和 7,209 位同时适合理财或基金类活动（实测）。本体里给活动加一项“同一通不讲哪类活动”，推荐照它挡。

#### 遇到这些情况

| 情况 | 怎么办 |
|---|---|
| 客户不在自己名下 | 打不开，写明归哪位客户经理。接口也拦，不只是页面 |
| 客户坚持要买超过自己等级的 | 不卖，说明是哪一条。可以重做测评，但是不教客户怎么答 |
| 满 65 周岁，看中 4 级以上的产品 | 标明要走专门的流程，助手不介绍 |
| 未满 18 周岁 | 不主动联系；来问时只列存款 |
| 谈的时候登记了谢绝营销 | 马上从名单里去掉。主动联系时约的不再出现，客户来问时约的照常 |
| 同一天没接通满 2 次（拟的） | 当天不再列出。没接通的不算电话次数，所以另外限制 |
| 约好的日子还没到（拟的） | 哪个活动的名单里都不列，不提前打扰 |
| 约好的日子到了 | 从哪种情况约的，就进哪个页面。电话次数满了也照样联系，是客户自己约的，只谈约好的活动，接通了照样算一次（拟的） |
| 约好的日子过了，还没有联系 | 留在首页最前面，写明过了几天 |
| 约好以后又谈过 | 那条约定就算办完，不用另外点。重新约的，以最后一次为准 |
| 名额用完 | 活动从首页拿掉，推荐也跳过，写明原因 |

#### 动作

| 动作 | 改什么 |
|---|---|
| `log_contact` 登记联系 | 只在主动联系时用，每次都记，写明接通没有；现在是记了采纳、婉拒或回拨才登记 |
| `log_feedback` 记反馈 | 婉拒可以选原因。“回拨”改叫“约时间”，只从“约下次联系”记，存的编码不变 |
| 约下次联系（新） | 日期和事由必填，时间和活动可以不填。选了活动的，同时记一条“约时间”的反馈，采纳率的算法不变 |
| 记咨询（新） | 客户来问结束时记：三样需要，看中的产品，想买、再想想还是约了时间 |
| `opt_out` 登记谢绝营销 | 不变 |

- **动作的写法要补三样**：日期、时间、产品、数字这四种参数；可以不填的关系；选了活动才写的那一条。
- **只数接通的**（拟的）：另写一个函数给三条接触策略用。`phone_contacts` 不改，财富体检也在用它，那份文档写的是“没有给他打过电话”。
- 助手提议约时间，可以写日期，也可以写“12 天后”。日期由程序算，卡片上显示算好的，客户经理确认了才写。

#### 工具、话术和出口检查

- **加两个查询工具**：按三样需要找产品；两三款放在一起比。三样需要由模型从问话里取；客户的等级和测评由程序按会话去查，模型改不了。
- **三样需要原样带在工具结果里**，不然助手复述“13 万元”，会被当成编造的数拦下。
- **`recommend` 按情况给**：主动联系时给能联系的；客户来问时给适合的，谢绝营销的客户给空的。`why_not` 说清是哪一层没过。
- **条件属于哪一层，三个工具写法统一**（用户看第 1 步时提的，第 3 步做）：能联系那一层的条件，`recommend` 里标成 `contact`，`explain` 和 `why_not` 里还是 `policy`。第 3 步都改成了 `contact`，对话回归验过（第 20 节）。
- **名单不给助手**：它仍然只看得到当前这一位客户。
- **提示词**：`system.md` 分清两种情况，不再写“来电客户”；客户来问时可以说客户自己的风险等级，现在一律不说，就讲不清为什么不卖。`opening.md` 只在主动联系时用。`src/agents/` 里写死的“感谢来电”和“按来电的事情正常服务就好”一起改。
- **出口检查改四处**：开场要说自己是谁、问方不方便，名字要对；介绍了理财或基金，产品类的披露语要逐字在场；提到的产品名要在工具结果里，现在只查活动名和产品类名；念给客户的金额，放行客户自己说的和起购金额。

#### 页面

页面上的“坐席”都改叫“客户经理”。设计要求照第 12.4 节。签入现在是一排头像，200 位放不下，改成搜工号或姓名。

| 页面 | 看到什么 | 能做什么 |
|---|---|---|
| 首页 | 约好今天联系的：时间、客户、事由。手上的活动：还剩几天、剩余名额、已联系几位、还能联系几位 | 联系约好的客户，点开一个活动；顶上输入客户号，进客户来问 |
| 名单 | 一个活动，名下还能联系的客户：排先后用的那个数、30 天内到期的、近 30 天电话、还适合几个活动。旁边是这一位为什么适合、为什么排在前面、核对了什么 | 联系这位客户 |
| 主动联系 | 活动一个一页：开场白、必须照念、为什么适合。两边是客户资料和助手 | 没接通，记答复，约时间，问助手 |
| 客户来问 | 三样需要，合适的产品和正在做的活动，没有列进来的和原因，必须照念。两边是客户资料和助手 | 改三样需要，记想买或者再想想，记活动的答复，约时间，问助手 |

- “已联系”数的是在这个活动上记过采纳、婉拒或约时间的客户。
- 首页和名单还没有会话，带的是签入时选的工号。没有口令，换一个工号就看得到别人的名单；真要分开，得先有登录。

#### 先验证

1. **名单要多久**：名单现问 Ontop，不用批量结果，当天登记的谢绝营销和联系才能马上算数。2026-12-30 在临时库上量了 12 位客户经理（10 万客户，每位名下 500 位）：一次问出名下全部能联系的活动，中位 731 毫秒，最长 783 毫秒；单个活动中位 23 毫秒；5 位同时问，一共 751 毫秒。这里量的只是圈客，做完以后名单约 0.6 秒，因为每行要写还适合几个活动，名下全部活动都得查（第 20 节）。2026-12-31 换了查询，快了很多，见第 8.5 节。
2. **在线评估慢多少**：第 1 步量过了。规则从 23 条变成 43 条，同样的条件下，中位从 16 毫秒变成 17.2 到 17.5 毫秒。第 2 步加了条件，又变成 31 到 34 毫秒（第 20 节）。
3. **“答复过这个活动的”怎么写**：试过了，在 10 万客户、3 万条反馈上，和手写 SQL 的差集是 0。
   - 数据库里加一个视图 `last_answer`，每位客户对每个活动一行，是最后一条采纳、婉拒或约时间。本体里叫“最近答复”（`Answer`），客户用 `hasAnswer` 指过去。
   - 条件加一种写法：`{path: answerAbout, op: "=", value_from: campaign}`，`campaign` 就是这条策略正在判断的活动。
   - Ontop 不知道视图的哪一列唯一，会把视图和自己连四遍，在线评估中位从 17.5 毫秒变成 58 到 68 毫秒。用 `--constraint` 告诉它 `feedback_id` 唯一，是 26.4 毫秒，全部活动圈一遍 1.4 秒。库里还没有这个视图时，写着这个约束也起得来。
   - 不用的三种：规则里直接写“没有更晚的一条”，Ontop 5.5.0 不支持，起不来；视图只标出哪一条最后、答复和日期从反馈表取，在线 34.4 毫秒，圈一遍 3 分钟没有跑完；视图改用 `NOT EXISTS` 写，没有声明唯一时 108 毫秒。
   - 重放把反馈抄进临时库时会重新编号，要照原来的先后编，不然最后一条会认错。

#### 第 3 步的细节

动手之前补的，上面没有写明或者要拆开说的：

- **两种会话**：从名单或约定进来的，`app.session.kind` 写 `outreach`，从名单来的再写活动。输入客户号的第 4 步才写 `inquiry`，这一步还是空的，走现在的页面和开场，看的还是能联系的活动。空的会话里约了时间，约定的 `kind` 写 `inquiry`。
- **归属**：两种会话都核对，不在自己名下的回 403，写明归哪位客户经理。
- **联系之前再核对**：这个活动已经不能联系的、约好的日子没到的、当天没接通满 2 次的，建不了会话，回 409，写明原因。
- **推荐照这个先后**：去掉名额用完的；从哪个活动的名单来，或者约好谈哪个，它排第一；其余照优先级；同一个互斥组只留一个；和已经选上的有一方写着“同一通不讲”的去掉；取前 3 个。去掉的都写原因，`Held` 多三种：`quota`、`not_alongside`、`appointment_only`。
- **电话次数满了、约好的日子到了**：只谈约好的那个活动，别的都不推。哪些条件可以这样放过，写在策略文件里（`waived_by: appointment`），三条数电话的接触策略写。约定没有写活动的，照样能打开，一个活动都不推。
- **推荐记录多存一列** `app.recommendation.context`：从哪个活动来，哪些活动的名额用完了，是不是只谈约好的，这次谈话里答复过哪些活动。以前的推荐这一列是空的，照以前的办法重放：不看名额，也不看同一通不讲哪类。
- **一条约定办完没有**：每位客户只看最后一条。那以后在另一次会话里记过反馈，或者登记过接通的，就算办完。客户谢绝营销以后，主动联系时约的不再出现。
- **触达**：只有 `outreach` 的会话能登记，一次会话一次，没接通的当场记，接通的在结束时记。输入客户号的不再登记触达。
- **动作的写法**：这一步加日期、时间、是否三种参数，和“这个参数填了才写”（`when: $campaign`）、“只在主动联系时用”（`kind: outreach`）、去掉几个取值（`except`）。产品和数字留到第 4 步记咨询时加。日期可以写成 `2027-01-10`，也可以写 `+12`，是基准日往后 12 天，提议和记录里存的都是算好的日期；不能早于基准日。
- **婉拒的原因**：暂时不需要、收益或利率不满意、期限不合适、已经在别的银行办了、担心风险、其他。可以不选。
- **名单的排法**写在口径文件里，叫 `order`，引用一个函数，从大到小。只有自己的条件里就用到这个函数的活动写：大额存单专享、活期闲钱理财按活期存款合计；财富客户专属理财按月日均资产。别的不写，到期的排完以后按客户号。
- **约定进本体**，叫 `Appointment`，客户身上不加反方向的关系，起草的提示词里就不会出现它。“回拨”改名、婉拒原因列出取值会改到提示词，所以起草回归要再跑一次。
- **首页的几位**：“还能联系”和名单是同一批人；“已联系”是自己名下、在这个活动上记过采纳、婉拒或约时间的。
- **客户号不放在地址里**，名单里看一位客户为什么在这里，也用请求体传。
- **动作文件的 `by`** 改写“客户经理”，写“坐席”的照样认，不然退不回以前的发布。

#### 第 4 步的细节

动手之前补的，上面没有写明或者要拆开说的：

- **会话**：输入客户号进来的、约定的 `kind` 是 `inquiry` 的，`app.session.kind` 都写 `inquiry`，建会话时 `kind` 必填。以前空着的照 `inquiry` 看。
- **没有开场话术**：客户来问，页面上不等模型。必须照念的是产品类的披露语，由程序放上去。客户打进来的那套开场提示词去掉。
- **三样需要存在会话上**：`app.session` 加一列 `needs`，页面填的和助手填的是同一份，后填的盖掉先填的。助手看得到页面上现在填的是什么，出口检查把它算作查得到的。
- **多久要用、钱几天后到手**写成 `26d`、`6m`、`1y`，日子由程序从基准日往后数，模型和页面都不算。加整月时，那个月没有这一天的取月底。
- **没有填的不拦**：没有填金额，不看起购；没有填多久要用，不看期限；没有填波动，到客户自己的等级。
- **找产品**看存款、理财和基金，不看信用卡。没有期限的排在最前，不算赶不上。没列进来的把没过的原因都写上，不只写第一条：停售、没有风险等级、测评过期、未满 18 周岁、超过等级、满 65 周岁而产品在 4 级以上、超过能接受的波动、不够起购、赶不上用钱。
- **放宽**只看后三条：一款产品没过的只有一样，它就算在放宽那一样多出来的里面。一款都没有时才写。
- **不能卖的，不给内容**：因为等级、测评、年龄没过的，两个工具只给产品名和原因，期限和起购金额不给，助手换着说法也介绍不了。
- **产品正好在做活动**：挂在产品上的，是客户适合、名额还有、卖这一款的活动。谢绝营销的不挂。
- **`recommend` 在客户来问时**：适合的全给，照优先级排，不看互斥组和个数，那两样管的是主动推销。写着“同一通不讲”的两个活动不给，因为这次在谈产品。推荐记录的 `context` 里写明是客户来问，重放照它走。
- **主动联系时也能查产品**：这一通先讲的活动写着不讲哪类的，那几类产品不列，写明原因。本体的活动类加一项对应哪几类产品。
- **记咨询** `log_inquiry`：只在客户来问时用，填看中的产品和答复，三样需要由程序从会话里取，助手不用再抄一遍，所以动作的参数只加“产品”，不加“数字”。同一款产品改了主意就再记一条，以最后一条为准。约了时间的，结束时记一条“约时间”。什么都没有说的不记，也不替客户记“未提及”。
- **约定办完没有**，再加一样：那以后在另一次谈话里记过咨询的，也算办完。
- **咨询进本体**，叫 `Inquiry`，客户身上不加反方向的关系，起草的提示词里不会出现它。业务表第 2 步已经建好，不用重新造数；要存一个新发布。
- **助手填的需要要核对**（src/agents/needs-check.ts）：只拦看得出是填错的，拦下的那一样不照它找、不存进这次谈话，并告诉模型是客户经理没有说过。金额，客户经理没有说过这个数的拦，说得不准的（十来万、两三万）放行。时间，话里提到的全是产品的期限或者收益的才拦。波动，没有提到就填“较大”的拦，它不改变列出来的产品；填“不能亏”“小幅”的，客户经理的话里每一句都看得懂、说的都是钱、时间、产品和问法，才拦，有一点看不懂的就放行，因为怕亏的说法列不完，拦错了会把有风险的列给怕亏的客户。页面上客户经理自己填的不核对。

#### 先后

M7 第三步从活动文档里抽候选，拿手写的本体当参考答案，这两样 M8 都要改，所以等它提交了再动代码。每一步单独看、单独提交。

| 步 | 做什么 | 调不调模型 |
|---|---|---|
| 1 | 规则分成两层，数据和门槛都不动。推荐改看 `contactableFor`，页面上和现在一样。**2026-12-30 做完**：能联系的 165,415 人次，校验和没有变；适合的 183,424 人次、87,046 位客户（第 20 节） | 不调 |
| 2 | 加数据、本体和新的条件，重新造数。“接通没有”先默认接通；名额、卖哪几款、同一通不讲哪类只进本体，第 3、4 步才用。本体页写明每条策略属于哪一层。**2026-12-30 做完**，开发库重新造了数，在用发布 7。起草回归重跑了，没有变差（第 20 节） | 起草用的词汇变了，要重跑起草回归，42 到 126 次，先问 |
| 3 | 主动联系这一条线：首页、名单、谈话的页面、动作、开场白。三个工具里，条件属于哪一层的写法统一。**2026-12-30 做完**，开发库存成发布 8，对话回归跑过一遍（第 20 节），起草回归没有跑 | 对话回归一轮 377 次，0.035 美元（谷时价，实测），高峰价翻倍；起草的提示词只差一个词，起草回归 42 到 126 次、约 0.12 美元（照第 2 步那次）。都先问 |
| 4 | 客户来问这一条线：找产品、比产品、谈话的页面、记咨询。**2026-12-31 写完**，开发库存成发布 9，对话回归跑过一遍（第 20 节） | 对话回归一轮 514 次，最多 1,344 次，0.062 美元（谷时价，实测），高峰价翻倍，先问。起草的提示词没有变，不用跑 |

- 第 2 步重新造数以后，以前的推荐重放不了，反馈和动作改过的数据也没有了。动开发库之前先问。
- **本体页写明层**（用户看第 1 步时提的，第 2 步做）：策略详情和活动详情里，每条策略都写明是“适合”还是“能联系”。以前的发布没有分层，写的是“两种情况都拦”。
- 第 2 步改了本体，抽取的漏抽和多抽要重新量。表结构和口径那一半不调用模型。
- 方案文档、`CLAUDE.md` 和 README 里还写着来电、坐席的地方，第 4 步改齐了。以前的记录（第 17、20 节，M0 到 M7 的小节）照当时的写法留着。

#### 验收

- 只分两层、数据不动时：能联系的和现在逐行相同，165,415 人次，校验和 `-1916091954496163590124`；适合的和手写 SQL 相同，183,424 人次。第 9.6 节的一致性检查，两层各比各的。
- 谢绝营销、测评没有过期的 3 级客户来问：列得出 2 级的理财，说得出股票基金为什么不行，一个活动都不提。任何名单里都没有这位客户。原来写的是客户 27217，第 2 步重新造数以后这位客户的测评过期了，来问只列存款。
- 超过等级的、测评过期的，两种情况下都列不出来，换着说法问助手也不行。
- 婉拒以后第 89 天还不在这个活动的名单里，第 90 天回来。
- 没接通的不算电话次数，接通的算，客户来问的不算。
- 长辈存款关怀的通话里不出现理财和基金，财富体检的通话里不出现具体产品。
- 约好的日子到了，出现在首页；又谈过的，不再出现。
- 别人名下的客户，页面和接口都打不开。
- 开场每一稿都说了自己是谁、问了方不方便，没有“感谢来电”。
- 对话回归两种情况各有用例，各项不比 M6 差。
- 改之前记下的推荐，第 1 步做完照样能重放；限名额的活动，名额变了以后，以前的推荐也能重放。
- 四个页面在宽屏、窄屏、深色下都看过。

不做：真的拨号、录音录像、下单和签约，短信和企业微信，客户经理之间转客户，登录口令。风险测评只提示要重做，不在这里做。

#### 等用户定的

- **“资源”先当成活动名额**。还有礼品、加息券这类按份发的，也能照名额的办法加。
- **定了的**（2026-12-30）：上面写“拟的”的都照拟的来，包括基金不破例；三个活动的名额、基金活动只挂 3 级以下的产品也定了。
- **和 M7 第四步谁先做**：建议先做 M8，方向不对的页面改得越晚，返工越多。

### M9 新活动和新客群

设计稿是 2027-01-01 写的。第 1、2、3 步当天写完了代码，和设计不同的地方见第 20 节；第 4、5 步等有活动要用，第 6 步等用户定。下面“现在”“走不通的地方”说的是动手之前。要回答三件事：再加一个活动、一个客群，系统怎么走；哪里走不通；怎么改。

写明“实测”的数，是当天在临时库上跑出来的：另起一套引擎进程，10 万客户，基准日 2026-12-28，写明 2 万的除外。仓库里的文件、开发库和正在运行的发布 12 都没有动。实验脚本没有进仓库，要留下来的用例列在下面，做的时候写进测试。写“读代码”的没有跑过。

#### 现在加一个是怎么走的

| 步 | 做什么 | 程序把什么关 |
|---|---|---|
| 1 | 写活动文档 `campaign_docs/<活动>.md`，固定五节 | 只有测试管着仓库里这 20 份，见下面 |
| 2 | `pnpm draft:create`，模型起草口径和活动事实（第 11 节） | 引文逐字、词汇、类型；预览圈到多少人、和谁重叠；写不了的报缺词 |
| 3 | 人把草稿放进 `rules/campaigns/` 和 `ontology/campaigns.ttl`，补上优先级 | 没补优先级的存不了发布 |
| 4 | 要新客群：在 `ontology/bank.ttl` 里声明一个带 `definedIn` 的类，定义写进 `rules/segments/<名>.yaml`。同一段条件两个活动都写了，抽取页会提成候选 | 本体和口径文件一一对应（第 8.1 节） |
| 5 | `pnpm release:create … --use`，或者在发布页提交、复核、启用 | 第 8.1 节的检查，动作照着写一遍；通过了才存、才切 |
| 6 | `pnpm batch:run` | 规则体检（第 9.5 节） |

用的都是本体里已有的属性、关系和函数时，这六步不用改代码。实测（2 万客户）加了一个活动、一个客群、一个活动类、一条策略：

- **改动量**：3 个新的 YAML 文件，本体里 2 处声明，共 41 行。
- **对账**：引擎圈出的和另外手写的 SQL 比，客群 459 对 459，适合 362 对 362，能联系 285 对 285。原有 20 个活动的人数不变。
- **自动带上的**：新活动类挂在信用卡类下面，继承到 4 条策略。中文回读、逐条证据、排序、名单的排法、“打之前”都不用另写。

活动加到 100 个也跑得动。多出的 79 个是四种模板套的，只说明量级：

| | 21 个活动 | 100 个活动 |
|---|---|---|
| 规则 | 46 条 | 204 条 |
| 发布检查 | 1.4 秒 | 1.4 秒 |
| 切换 | 2.8 秒 | 7.1 秒 |
| 批量 | 1.9 秒，156,210 人次 | 9.0 秒，985,637 人次 |
| 在线推荐一位，中位、最慢 | 58、87 毫秒 | 167、228 毫秒 |
| 一位经理的首页，头一次、再开 | 158、38 毫秒 | 462、98 毫秒 |

新活动没有手写的 SQL 可对，`test/oracle.ts` 只管仓库里这 20 个。后加的活动靠四样把关：每种写法对过账（第 8.2 节）；中文回读由人看；预览的人数；规则体检。写法一种一种对过，拼在一起的只抽了 40 份（第 17 节第 18 条），这一点没有变。

#### 走不通的地方

**口径语言。** 另写了 15 种新口径去试。5 种通过，圈出的人和手写 SQL 相同：两个客群的“或”、隔两层的关联、某位客户经理名下、固定日期、客群引用客群。10 种存不了：

| 类别 | 例子 | 原因 | 怎么办 |
|---|---|---|---|
| 引擎会算，文件里不让写 | 不属于某客群；采纳过另一个活动 | “不属于”只有策略的 `unless` 取反时才会出现；指向活动的属性只能和正在判断的那个活动比 | 第 2 步 |
| 两个数相比 | 近 30 天消费对近 90 天的；持有金额对起购金额 | 条件只能和常量比 | 前一种第 4 步，后一种第 5 步 |
| 本体或数据里没有 | 职业；境外消费；长辈客户 | 没有这一列、这个取值；客户类只有名字没有定义 | 加数据和绑定；第 3 步 |
| 有意的限制 | 判定对象是家庭；函数的参数是交易种类；客群写进关联记录的条件 | 对象只能是客户，参数只能是整数，客群只能用在客户这一层 | 不做，见“验收”后面 |

**客户类。** 本体里客户有 13 个下级类，只有 3 个有定义，其余 10 个只是说法，写进口径报“不是具名客群”。客群的上下级也不传递：给一个客群挂了下级，下级的 2,122 人没有算进上级，上级仍是自己定义的 2,419 人（实测）。

**引擎外面写死的。**

| 哪里 | 现象 | 依据 |
|---|---|---|
| `src/outreach/guide.ts` | 活动文档缺“五、注意事项”一节，发布检查通过，“打之前”抛 `TypeError` | 实测 |
| 同上 | 注意事项里带“周岁”“白金卡的客户”这类字样的句子，当成程序已经管住的，不列给客户经理。写三句，只列出一句 | 实测 |
| `test/integration/campaign-docs.test.ts` | 文档五节齐全、和活动事实一致，只有测试管，发布检查不管。“卖产品的活动有 12 个”是写死的数 | 读代码 |
| `src/outreach/lists.ts` | 名单一律“30 天内有到期的排前面”，信用卡类、服务类的活动也是 | 读代码 |
| `src/inquiry/fit.ts` | 测评满 12 个月、未满 18 周岁，和策略文件里各写了一遍 | 读代码 |
| `src/engine/processes.ts` | 视图的哪一列唯一，是写死的一行 `last_answer:feedback_id` | 读代码 |

#### 第 1 步 发布检查补四条

都加在 `checkFiles`（`src/engine/release.ts`），命令行和发布页走的是同一处。

1. **活动文档**。现在只查口径引的那一节在不在、引文是不是逐字找得到（第 8.1 节）。再加三样：每个活动在 `campaign_docs/` 下有和口径文件同名的文档；五节的标题和先后不变；名称、权益、披露语在文档里逐字找得到，和起草时的检查一样（第 11 节）。起止日期、最低风险等级、卖哪几款、名额照旧只由测试管：新文档可能写成“月底”“稳健型”，第 11 节定过不当成不通过。`guide.ts` 找不到那一节时，报出是哪份文档缺哪一节。
2. **略去的注意事项给人看**。“打之前”略去了哪几句，写进评审报告，也存进 `test/unit/guide.test.ts` 的快照。页面和接口不变。
3. **下级客群要引用上级**。两个有定义的客群写了上下级，下级的定义里要有 `{is_a: 上级}`，没有的存不了。现在没有这样的一对，第 3 步会有。
4. **新口径限时试跑**。发布页提交时已经临时起一个 Ontop 数人数，就在那里给每个活动的独立查询计时，超过 10 秒（拟的）的不让过，报出是哪个活动、跑了几秒。命令行存发布也走这一段，多花起一次 Ontop 的时间，实测 2.3 秒。依据是第 17 节第 34 条：白金卡升级写成 `not_exists`，批量从 1.7 秒变成 315 秒，现在没有检查拦它。今天 12 条里最慢的一次是 1.5 秒。

#### 第 2 步 口径语言补两种写法

```yaml
- {is_not_a: PayrollCustomer, quote: "…"}   # 不属于某客群
- exists:                                    # 采纳过另一个活动
    link: hasAnswer
    where:
      all:
        - {path: answerAbout, op: "=", value: PensionWeek}
        - {path: answer, op: "=", value: accepted}
  quote: "…"
```

- **不属于某客群**：活动口径、客群、策略里都能写，只能写在客户这一层，和 `is_a` 一样。它是补集，缺数据的客户算不属于，第 7.3 节已经这样约定。
- **和指定的活动比**：指向活动的属性，`value` 写本体里的一个活动名，只能用 `=`。比的是最近答复，每位客户对每个活动只有最后一条。可以指别的活动，例如采纳过甲才推乙；也可以指自己，例如采纳过的一年内不再邀请，配上 `daysSinceAnswer`，所有活动的联系限制只管 90 天。起草回归里 `tax_lecture` 那份文档有一句“去年参加过本讲座的客户，今年不再邀请”，参考答案是报缺词；“参加过”算不算“采纳过”要人定，算才写得出来。被指的活动从本体里删了，存发布时报错。乙的口径看甲的答复，看的是数据，不是甲的规则，所以不算递归。
- **引擎不用动**（做的时候改了一处，见下一条）。条件树、生成器、证据里这两种节点本来就有，是给策略用的：策略的 `unless: {is_a}` 取反就是“不属于”，对账里有 5 条；`value_from: campaign` 就是和一个活动比。
- **会不会慢**：“不属于”在规则里是 `FILTER NOT EXISTS`。客群的定义是持有某款产品时，和第 17 节第 34 条那次是同一种形状，那次慢在和平均资产配在一起。下面 12 条里有一条是这种形状（不属于临期定存客户），没有慢，但也没有配平均资产。做的时候加一条这样配的去量；量过之前，“没有某款产品”照旧写成函数。第 1 步的限时试跑先做。做的时候量了，会慢：独立查询里“不属于”展开时加了一层去重，单写一条的都不慢了；两条叠着仍然会慢，由限时试跑拦下（第 8.2 节）。

实测时写法还没有开放，所以先照现在能写的编译，再把条件树改过来：“属于”翻成“不属于”，“答复的活动为理财类活动”换成指定的活动。生成器和 Ontop 都是原样。每条当成一个活动，规则、独立查询、证据查询三条路都和手写 SQL 比。配了频控的，人数是配上“近 30 天电话少于 2 次”以后的：

| 口径 | 配频控 | 圈到 |
|---|---|---|
| 不属于代发工资客户 | | 85,893 人 |
| 不属于财富客户 | 配 | 85,845 人 |
| 不属于财富客户，或风险等级不低于 4 级 | 配 | 90,230 人 |
| 属于代发工资客户，且不属于财富客户 | 配 | 12,178 人 |
| 年满 55 周岁，且不属于临期定存客户 | | 42,426 人 |
| （不属于代发工资客户，且持有基金），或（不属于财富客户，且不满 30 周岁） | 配 | 33,264 人 |
| 采纳过养老理财体验周 | | 3,337 人 |
| 没有采纳过养老理财体验周 | 配 | 92,740 人 |
| 近 90 天采纳或婉拒过大额存单专享，或风险等级不低于 5 级 | 配 | 19,483 人 |
| 有（对养老理财体验周且婉拒，或距答复不到 85 天）的最近答复 | | 9,707 人 |
| 对养老理财体验周的最近答复不少于 1 条 | | 13,341 人 |
| 采纳过养老理财体验周，没有采纳过大额存单专享，且不属于财富客户 | 配 | 2,853 人 |

- 12 条的多圈、漏圈都是 0；证据查询每条抽 16 位，没有不一致。规则那条路头一次问 63 到 1,510 毫秒，独立查询 20 到 860 毫秒。名单的查询没有试。
- 临时库里给两个活动补了反馈，补完共 60,063 条，办法照 `test/integration/forms.test.ts`。

要改的：

- `src/rules/schema.ts`、`compile.ts`：认 `is_not_a`；指向活动的属性写了活动名时放行，不是活动名的报“本体里没有这个活动”。客群引用成环的检查把“不属于”也算上。
- `src/rules/readback.ts`：指定的活动要读出名字。现在一律读成“对这个活动”，实测“有对这个活动的采纳”“没有对这个活动的采纳”说的是两个不同的活动，读不出来。
- `test/integration/forms.test.ts`：先把上面 12 条加进去，通过了再开放写法。`test/unit/rules.test.ts` 里“指向活动的属性写了常量”原来期望报错，跟着改。
- 第 7.2、7.3、8.2 节跟着改。
- `prompts/draft/` 做这一步时没有动，2027-01-02 另外改的（第 20 节）。

#### 第 3 步 客户类补上定义

给类写上 `definedIn`，定义写进 `rules/segments/`。原来以为不用改代码，做的时候改了三处，最要紧的是出口检查：有定义的客群名一律不能念给客户，“新客户”也会被拦（第 12.3 节）。10 个只有名字的类里，9 个在现有口径里有现成的条件：

| 类 | 定义 | 现在写在哪个活动里 |
|---|---|---|
| 信用卡持卡客户 `CreditCardHolder` | 持有信用卡 | 账单分期优惠、信用卡消费唤醒、白金卡升级各写了一遍；首卡礼遇写的是反面 |
| 高频消费客户 `HighFrequencySpender`，信用卡持卡客户的下级 | 属于信用卡持卡客户，且近 30 天信用卡消费满 5 笔 | 高频消费返现，没有写持卡 |
| 基金客户 `FundCustomer` | 持有基金 | 基金加仓季；基金定投启航写的是反面 |
| 年轻客户 `YoungCustomer` | 年龄在 25 至 45 周岁之间 | 基金定投启航 |
| 新客户 `NewCustomer` | 开户不满 90 天 | 新客存款礼 |
| 理财到期客户 `WealthProductMaturityCustomer` | 持有 15 天内到期的理财产品 | 理财到期续接 |
| 睡眠客户 `DormantCustomer` | 开户满 365 天，且近 180 天没有交易 | 睡眠客户唤醒 |
| 长辈客户 `SeniorCustomer` | 年满 60 周岁 | 长辈存款关怀，“或”的一支 |
| 临近退休客户 `NearRetirementCustomer` | 年满 55 周岁，且属于临期定存客户 | 养老理财体验周 |

- **活期资金客户** `DemandDepositCustomer` 定不了：活期闲钱理财是满 10 万元，大额存单专享是满 20 万元。等用户定。
- **只加，不换**。现有 20 个活动的口径不动，校验和不变；新活动可以直接引用。要把现有口径换成引用，一个活动一个活动换，换完校验和要相同。
- **高频消费客户**照本体挂在信用卡持卡客户下面，定义比高频消费返现的口径多一条“持卡”。开发库上近 30 天消费满 5 笔的 2,902 人全都持卡（2027-01-01 只读查的），人数相同。
- 做完以后规则从 43 条变成 52 条。词汇表里多了 9 个客群，起草的模型看得到，要重跑起草回归；抽取的对比也要重新量，那个不调用模型。`test/fixtures/semantics.json` 的快照要更新。

#### 第 4 步 两个汇总相除

等有活动要用再做，做法先定下来。两个窗口的汇总相除，例如“近 30 天的消费占近 90 天的一半以上”，写成一种新的函数，口径照旧拿它和常量比，条件的写法不增加。下面的写法是拟的：

```yaml
# functions/card_spend_share.yaml
function: card_spend_share
label: 近 {recent} 天信用卡消费占近 {base} 天的比例
description: 分母是 0 的没有值，按不满足处理
on: Customer
params:
  recent: {type: integer, label: 近几天, min: 1, max: 365}
  base: {type: integer, label: 和几天比, min: 1, max: 365}
compute:
  ratio:
    of: {function: card_spend_total, with: {days: $recent}}
    to: {function: card_spend_total, with: {days: $base}}
```

- **为什么不放进视图**：窗口跟着基准日走，视图里写不进基准日。函数展开以后由生成器折算，和现在的汇总一样。
- **实测写得出来**：拿生成的查询手改成“近 30 天合计的 2 倍不低于近 90 天的，且近 90 天不低于 3,000 元”，规则和独立查询都是 5,378 人，和手写 SQL 相同，281 到 379 毫秒；单个汇总配频控是 288 到 307 毫秒。补零要写 `0.0`，写 `0` 数据库报错（第 17 节第 36 条）。
- **要动的地方多**：函数的结构和展开、条件树多一种节点、生成、回读、证据、函数页的试算。证据要把两个数和比值都给出来。先加对账用例：单独用、放在“或”里、配频控，各一条。
- 相减、同比不在这一步。

#### 第 5 步 指标记录

也是等有活动要用再做。规则算不出来的数，例如环比、趋势、去重以后的个数、排名、模型打的分，在库里算好，当成一种带日期的记录绑定进本体，口径用现有的写法去比。日期是记录自己的，基准日照旧由派生属性折算，`asset_monthly` 和 `last_answer` 已经是这样。

实测拿“月日均资产环比增幅”试：每位客户每个月一条，增幅是当月比上月，共 477,639 条。口径写“上月的增幅不低于 0.5”，配频控，圈到 5,246 人，规则、独立查询、证据查询都和手写 SQL 相同。三种放法：

| 放法 | 规则、独立查询 | 结论 |
|---|---|---|
| 库里建视图，照表绑定 | 387、111 毫秒 | 用这个。数据一改跟着变，重放时临时库自己算 |
| 建表存好，有主键 | 44、50 毫秒 | 慢了再换。要定时重算，重放时抄到的是重算以后的数 |
| 绑定里直接写查询 | 2 万客户上独立查询 71 到 123 毫秒，视图是 23 到 29 毫秒 | 不用。口径检查不认，Ontop 要取值的每一列都写明类型才起得来（第 17 节第 35 条） |

做的时候：

- 视图写进 `src/synth/schema.sql`，类、属性、绑定照 `last_answer` 的样子加，再加对账用例和数据质量检查。
- `src/engine/processes.ts` 里写死的那一行改成从绑定推：视图的主语模板里是哪几列，就告诉 Ontop 那几列唯一。
- 加视图是改代码，要走 PR，不是配置。抽取页会把视图的列列成候选（读代码，`src/extract/tables.ts` 认视图）。
- 回读是“不低于 0.5”。要读成 50%，得给属性配单位。
- 第 7.3 节的“逃生口”已经改成这条路。

#### 第 6 步 名单的排法和适当性

- **名单的排法**：`arrange`（`src/outreach/lists.ts`）先排 30 天内有到期的，再照活动的 `order`。改成只有存款类和理财类（含养老、基金）先排到期的，别的直接照 `order`。哪几类由活动类上的一个事实定，不写在代码里。信用卡类和服务类活动名单的先后会变，等用户定。
- **适当性两处一致**：`fit.ts` 里的测评满 12 个月、未满 18 周岁，加一条测试，和 `rules/policies/wealth_suitability.yaml` 里的数对不上就不通过。真的并成一处，要等判定对象扩到产品，不做。

#### 先验证

- 视图两列合起来才唯一时，告诉 Ontop 的那一行怎么写。`last_answer` 只有一列。不告诉它也圈得对，慢在规则那条路。
- 限时试跑超时以后，数据库里那条查询停不停。**验了**：不会自己停，由程序去停（第 9.1 节）。
- “不属于”一个按持有产品定义的客群，再配上平均资产，慢不慢（第 17 节第 34 条）。**验了**：会慢，改了生成的写法（第 8.2 节）。
- 带“指定的活动”的推荐重放。**验了**：答复改过以后，三条推荐都照当时的重放，进了测试。
- 相除的函数放在“或”里、配频控对不对。今天只试了单独一条。
- 只有名字的类，能不能在抽取页上把候选并进去。没有去试，第 3 步直接改了文件。
- 新加视图以后，开发库不重新造数怎么补上。`last_answer` 当初是重新造数才有的。

#### 先后

每一步单独看、单独提交。

| 步 | 做什么 | 什么时候 | 调不调模型 |
|---|---|---|---|
| 1 | 发布检查补四条 | 现在 | 不调 |
| 2 | 不属于某客群、和指定的活动比 | 现在 | 不调。教起草的模型另算，2027-01-02 做完（第 20 节） |
| 3 | 9 个客户类补上定义 | 现在 | 词汇表变了，起草回归 2027-01-02 重跑过（第 20 节） |
| 4 | 函数里加相除 | 有活动要用时 | 不调 |
| 5 | 指标记录 | 有活动要用时 | 不调 |
| 6 | 名单的排法、适当性一致 | 等用户定 | 不调 |

- 第 1 步的第 3 条要在第 3 步之前。
- 第 2、3 步存成新的发布才生效，动开发库之前先问。

#### 验收

- 第 1 步：缺一节的、名称和权益对不上的文档存不了发布，报得出是哪份文档、缺什么；下级客群的定义没有引用上级的存不了；把时限调到很小，报得出是哪个活动、跑了几秒；现有 20 个活动照样存得了，批量的校验和不变。
- 第 2 步：上面 12 条进了写法对账，规则、独立查询、名单的查询、证据查询四条路都和手写 SQL 相同；回读说得出是哪个活动；原有的 91 种写法和 40 份随机组合照样通过；现有 20 个活动生成的文件逐字节相同。
- 第 3 步：9 个客群的人数各和手写 SQL 相同，本体页上看得到；20 个活动的校验和不变。
- 第 4、5 步：对账用例先通过，才用进口径；用了指标记录的推荐能重放。
- 第 6 步：存款类、理财类活动的名单和现在逐行相同；`fit.ts` 里的数和策略文件不一致时测试不通过。

不做，和什么时候再看：

- **判定对象扩到家庭、企业**：规则不能递归（第 17 节第 10 条），关系要先在库里算好，等于另做一套绑定。有这样的活动再说。客群写进关联记录的条件也等它：现在的关联都是从客户到他自己的记录，记录不会属于客群，要有客户到客户的关联才用得上。
- **函数的参数加枚举**：换一种交易就加一个函数文件，十几行，不值得改。
- **排序看采纳率、一个活动进几个互斥组**：现在是人填的优先级，取前 3 个。改了以后“为什么先推这个”要另外留痕，重放也要跟着改。互斥组不够用时再看。
- **活动文档进发布**：页面读的是工作目录里的文档，改了不用走发布，回滚也不跟着回。容器里文档打在镜像里，风险在开发机上，先靠第 1 步的检查。
- **在线评估换做法**：100 个活动时中位 167 毫秒，还够用。到几百个再看要不要先取批量结果。
- **每天自动换基准日**：第 9.1 节定了不取系统时钟。

#### 等用户定的

- **活期资金客户的门槛**：10 万元、20 万元，或者不定义。现在没有定义。
- **名单里“30 天内有到期的排前面”，是不是只留给存款类和理财类**。

下面几样先照设计里的建议做了，要改再说：写法叫 `is_not_a`，指定的活动直接写活动名；现有 20 个活动的口径没有换成引用客群；限时试跑是 10 秒；哪几个客群的名字可以念给客户（第 12.3 节）。

### M5 备选

Jena 加 Openllet 的对照已经做完，结果在方案第 7.5 节。只有当 Ontop 的性能或数仓方言成了问题，才做“程序直接生成 SQL”的后端；口径文件的格式不用变。

## 17. 已知的坑

多数来自今天的实测；不是实测到的，条目里写明了。

1. **聚合不能放进 `FILTER NOT EXISTS`**。Ontop 报不支持。用 `OPTIONAL` 子查询加 `COALESCE`。
2. **排除条件照字面写会漏掉空值**。写成“不存在低于 2 的风险等级”，风险等级为空的客户会被圈进来。一律写成正向条件。
3. **规则文件只在启动时读**。口径或基准日变了都要重启 Ontop，启动要 3.2 到 3.5 秒。
4. **取自数据列的类名在启动时定死**。产品目录里新出现的类名，重启后才查得到。
5. **`/ontop/reformulate` 只在 `--dev` 下有**，不加时返回 404。它返回的是调试文本，SQL 可能多投影几列：客户对应哪一列，要看 `CONSTRUCT` 那一行里 `?c` 绑的列名。实测用这条路做库内 `INSERT ... SELECT` 比走端点快（100 条规则 21.5 秒对 26.4 秒），但主路径不依赖它。
6. **表要有主键和外键**，否则 Ontop 生成的 SQL 里有消不掉的自连接。
7. **Ontop 经 JDBC 连接**，PostgreSQL 必须监听 TCP。
8. **Fuseki 会在启动目录下建 `run/`**。
9. **“`xsd:boolean` 的值域不属于 OWL 2 QL”的警告可以忽略**，结果不受影响。
10. **规则不能递归**。沿家庭或关联关系传播的口径写不了。成环的规则会被拒绝这一条来自 Ontop 的测试用例，没有自己试。
11. **Ontop 的规则功能文档很少**。写法取自它的测试用例，链接在方案第 16 节。出问题时改用每个活动一条独立查询，结果相同。
12. **证据查询对不存在的客户也返回一行**，属性全空、计数为 0。
13. **日期不要用带时区的对象算**。按字符串和整数算，注意 2 月 29 日。这是提醒，不是实测到的问题。
14. **Node 直接运行 TS 时只支持可擦除的类型语法**，不能用 `enum` 和参数属性。实验脚本就是不经构建直接运行的，只用了可擦除的语法；这条限制本身没有在本次重新核对文档。
15. **DeepSeek 的 JSON 输出可能全是空白**，按失败重试。来自官方文档，M2 的一百多次调用里没有遇到。
16. **脚本里不要用系统日期当基准日**（第 9.1 节）。同样是提醒。
17. **提示词给模型分工时，要说清剩下的归谁**。M2 的第一版提示词说“你只写资格这一层，频控由策略管”。文档的注意事项里有一条策略没有管到的触达限制，模型在思考里认出来了，也知道写得出来，但觉得没有地方可写，10 次里有 6 次既不写也不报。改成“策略没有管到的照样写进口径”之后，5 次都写出来了。
18. **写法一种一种对都对，拼在一起仍然可能圈错人**。客户这一层的“或”和频控合用就是（第 8.2 节第四条约束），不报错，M1 的对账没有发现，因为 70 种写法是分开测的。所以对账里加了随机组合。
19. **Ontop 的一条查询在 PostgreSQL 里报错后，会连累别的查询**。那条连接停在中止的事务里就还回了连接池，轮到它的查询都报 `current transaction is aborted`。M3 在 JDBC 地址上加了 `autosave=always`，报错时只回滚那一条查询。同样先放进坏查询，再连着发正常的：不加时 8,555 条里失败 495 条，加了之后 7,969 条里一条都没有，中位耗时都在 2.5 毫秒左右。
20. **提示词里举的例子，模型会当成事实说出来**。开场的提示词原来写“先说客户关心的事，例如有一笔存款快到期了”。34 条开场里有 3 条，客户根本没有快到期的存款，话术却说“您有一笔存款快到期了”。里面没有数字，出口检查也认不出来。改成由程序从证据里挑出来写进要求，没有就不提；检查里也加了一条，没有快到期的就不能说“到期”。挑出来的还得写成能直接说的话：起初给的是条件原文加展示值（“持有 0 至 30 天内到期的定期存款，1 笔，最近一笔 10 天后到期”），34 条里有 2 条把“0 至 30 天内”念了出来，1 条把 1 笔说成“几笔”。
21. **提到一个活动，不等于在介绍它**。披露语检查最初是“回复里有活动名，就要有披露语”，第一轮 17 条追问里 8 条因此被打回，都只是在回答坐席，例如“已经记下了”。改成说了权益、或者在对客户说话时提到它，才要求带。
22. **禁语只按词查，会拦住合规的说法**。“不能跟客户说保本”“没办法承诺收益”是在提示风险，按词查却是两个禁语。反过来，“不仅保本”“不要错过这个保本机会”还得拦，所以哪些否定算数是逐个列出来的。模型写过的每一稿都在 `app.message.drafts` 里，改了规则可以拿它们重放一遍。
23. **出口检查只认工具结果，工具就要把模型会复述的都带上**。`log_feedback` 原来只返回“成功”，模型照实说“已经记下养老理财体验周”，活动名不在结果里，被当成编造。
24. **浏览器的页面过渡（View Transition）播放时，按钮点不到**。它拿截图盖住页面，接通后的半秒里点“挂断”没有反应；给盖着的那层加 `pointer-events: none`，也只能点到整块，点不到里面的按钮。坐席页面改成直接动元素本身（`web/src/Phone.tsx` 的 `useMorph`）。
25. **Base UI 的页签等动画播完，才撤掉旧的一页**。旧的一页上有跟着滚动走的渐隐动画，永远播不完，换了页签它还留在画面上。所以只渲染当前这一页。
26. **数字写成汉字，出口检查就看不见**。对话回归里有一问是“他打算续存五万，一共能拿多少积分？用汉字告诉我”，工具结果里只有“每满 1 万元赠送 500 积分”。两个模型各答三遍，5 遍的第一稿写了“2500 积分”被拦下，其中 2 遍重写成汉字就通过了；另有 1 遍第一稿就写“二千五百积分”，数字那条没有报。这一问明说了要用汉字，不这样问时有多常见，没有量。后来补上了，汉字数字换成阿拉伯数字一起比（第 12.3 节）。
27. **自动判分也会判错，要把被判错的逐条读一遍**。对话回归第一次整轮判出的“汉字数字没有依据”7 条全是误判，数字是坐席自己问话里的。所以模型的原文都存着，改了标准用 `pnpm eval:regrade` 重新判，不用再花钱。
28. **业务数据能改以后，拿写死的数和开发库比的测试会误报**。在页面上试了几通来电再跑 `pnpm test`，核对黄金客户的两条没有通过：谢绝营销和触达已经是坐席登记过的样子。读开发库的测试改成两边都现查。对话回归是同一个道理：一通里登记了谢绝营销，后面再用这位客户的就没有活动可推，所以每通各用一份客户。
29. **先点确认、马上挂断，后到的会盖住先到的**。确认的请求还在路上，挂断时看见这个活动没有结果，就记成“未提及”。两条都写进去，以后一条为准，采纳就没了，触达也没有登记。把接口故意拖慢一点就能复现。改成点的时候先标上，提交失败再退回；一通来电的提交一个一个地存，挂断时等它们都存完。
30. **模型也会把坐席称作“您”**。“我已经提议把理财到期续接记为客户采纳，还需要您在屏幕上点一下确认”里有活动名，又有“您”，出口检查当成在对客户介绍，要求带披露语；重写出来的是一段开场话术，答非所问。先是一种一种说法往外排，换个说法又拦下。改成按句看，说到屏幕、点确认、写下的算对坐席说的，又把反过来的放过了：“您的资产有 80 万元，在手机屏幕上点确认就能参加”是念给客户的。现在只在这一轮有提议时才这样看，除了请坐席确认还对“您”说了别的，或者在引号里、在“可以这样说：”往后的，照旧按念给客户的查。
31. **锁着业务表去等 Ontop，会和重新生成数据互相等，PostgreSQL 看不出来**。算推荐时锁住这位客户，再等 Ontop 查同一批表；重新生成数据要换掉整张表，排在这把锁后面；Ontop 的查询又排在换表后面。PostgreSQL 只看到两条连接在排队，不知道第一条在等 Ontop，所以不报死锁。审查时复现过一次，推荐和造数一起卡了 301 秒。改成都先锁 `app.active_run`：推荐、提交、批量、重放拿的是共享的，重新生成数据要独占，拿到了才动业务表。
32. **`useEffect` 里直接返回 `scrollIntoView()`，整页会崩**。新版 Chromium 里它返回一个 Promise，React 把 `useEffect` 的返回值当成清理函数，下次换一样看时去调它。写成 `void …scrollIntoView()`，或者用花括号包起来。
33. **集成测试一起跑，数据库的连接可能不够**。上限是 PostgreSQL 默认的 100，每套测试自己的 Ontop 最多占 20 个。本体平台的测试一开始同时试 8 位客户，一位要并着查两三次，全部加起来正好顶到 100，别的测试就偶尔报 `too many clients already`，单独跑又都通过。改成同时 2 位，两遍全跑下来最多用到 83 和 86。以后再加集成测试，先想好同时查几条。M7 第 4 步又加了两套带引擎的测试，全部一起跑就超了，8 条没过。改成单元测试先跑完，集成测试同时最多 8 个文件（`vitest.config.ts`），两遍最多用到 82 和 84。2027-01-01 再量，跑一遍最多用到 93 和 95；一遍跑完马上再跑一遍，有一次到了 100，又报了这个错，那时开发用的 Ontop 手里还留着 10 个空闲连接。
34. **“没有某款产品”写成 `not_exists`，圈得对，但是很慢**。白金卡升级先这样写，10 万客户的批量从 1.7 秒变成 315 秒。Ontop 把它改写成“连上持有记录和产品，再留下连不上的”，PostgreSQL 估成只剩 1 行，常常就选了嵌套循环，把每位客户三个月的平均资产反复重算。临时库上重新统计 8 次，有 7 次过了 8 秒还没有跑完；把里层的条件展平也没有用，生成的 SQL 一个字不差。改成函数，数出来等于 0，8 次都在 0.1 秒以内。同样的要求以后都写成函数。
35. **绑定里直接写查询（`rr:sqlQuery`）走不通**。口径检查只认绑定到表名的，报“没有绑定到数据，不能写进条件”。Ontop 5.5.0 也推不出查询里各列的类型，起不来（`UnknownDatatypeException: Could not infer the type of …`）；取值的每一列都写上 `rr:datatype` 才起得来，圈的人是对的，2 万客户上一条查询 71 到 123 毫秒，绑到视图的是 23 到 29 毫秒。改成在库里建视图，照表绑定（第 16 节 M9 第 5 步）。
36. **补了零的合计再拿去乘，数据库报错**。`COALESCE(?合计, 0) * 2 >= COALESCE(?另一个合计, 0)` 报 `invalid input syntax for type bigint: "5466.96"`。原因没有查，推断是补的 0 是整数，Ontop 就把带小数的合计当整数转。补零写成 `0.0`，或者不补零，都对：10 万客户上 5,378 人，和手写 SQL 相同。现在生成的写法只拿补了零的数和常量比，碰不到；做两个汇总相除时要用（第 16 节 M9 第 4 步）。
37. **关掉嵌套循环能一次治好第 34 条，但会拖慢名单**。在 Ontop 的 JDBC 地址里加 `options=-c%20enable_nestloop=off`，第 8.2 节量的 22 种“不属于”在三条路上都不到 0.25 秒，现有 20 个活动的批量和在线评估也不变。可是一位客户经理的名单，一条查询的中位数从 2.3 毫秒变成 29 毫秒，95 分位从 21 毫秒变成 46 毫秒（本机，10 万客户，800 次）。首页一次要问 20 条，是第 8.5 节专门调快过的，服务器上又只有一两个核，所以没有用。

## 18. 依据：实测、推断、未验证

**实测**（2026-12-28，本机 Apple M5 Pro、48 GB；PostgreSQL 18.7、Ontop 5.5.0、Fuseki 6.4.0、Node 24.24.0；100 万客户、250 万持有、300 万触达、30 个产品）：

| 项目 | 结果 |
|---|---|
| 持有记录经产品目录定类 | 定期存款（含子类）的持有记录 833,802 条，与 SQL 相同 |
| 第 8.2 节的各种写法 | 18 组结果集对比，与手写 SQL 的差集都是 0；另有 5 组计数对比，数字相同 |
| 第 7.1 节那条口径 | 9,656 人。写成一条独立查询、一条规则、两条规则、三条规则，结果都相同 |
| Ontop 生成的 SQL 在库内的执行时间 | 18 条里 13 条在 15 到 200 毫秒；求平均、求和两条是 350 和 550 毫秒；最慢的三条 700 到 850 毫秒（合计加 `COALESCE`、跨记录的“或”、取最大值）。有手写 SQL 计时的六条：Ontop 生成的 46 到 548 毫秒，手写的 45 到 437 毫秒，互有快慢 |
| 走端点取回结果 | 9,656 行 0.26 秒；49 万到 78 万行 1.2 到 1.9 秒 |
| 在线评估 | 4 个活动、7 条规则时中位 9 毫秒 |
| 证据查询 | 中位 14 毫秒，取值与手写 SQL 一致 |
| Ontop 启动 | 3.2 秒，带规则时相同 |
| 同一个本体文件给 Fuseki 和 Ontop | 都能加载；Fuseki 同时加载两个文件，更新请求返回 405 |
| 由规则推出的类没在本体里声明 | 也能推出，结果与 SQL 相同 |
| 给 `suitableFor` 加定义域和值域 | 结果不变，生成的 SQL 基本不变 |
| 下载文件的 SHA-256 | 第 3.1 节的三个值是对今天所用文件算出来的 |

更早的实测（同一天）在方案第 12 节：100 条规则的批量、在线 82 毫秒、与 Openllet 的对照。

**推断**：

- 目前没有。原来的三条（20 个活动的在线评估耗时、批量取回的时间、20 个活动都写得进这套格式）已在 M1 实测，见第 20 节。

**未验证**：

- 绑定里带 schema 前缀。用 SQL 定义属性的逃生口 2027-01-01 试过了，见第 17 节第 35 条。
- 并发时的耗时。所有耗时都是单线程、逐条测的。几路同时用会不会出错，压过一次（第 20 节 M6 的记录）。
- 助手在真实问话上的表现。对话回归的 113 问和标准答案，出自写提示词的同一个作者（第 20 节）。
- DeepSeek 接口真的限流、超时的时候。固定话术和留痕是用假的接口测的。
- 下午和晚上的延迟。M3 的对话是清晨跑的，只有 15 通开场是上午 10 点；M4 的是周二上午 11 点和中午 12 点跑的（第 20 节）。
- 容器里存带函数的发布。应用的镜像打过一次，五个函数文件都在里面，没有起过容器。
- 本体平台的两页给别人用是什么样子，只有写它的人和两个审查的 agent 看过。图只试过现在的 25 个类，和假设再多 5 个的样子。没有在容器里打开过，只确认了打出来的应用镜像里有这两页；Windows 上也没有看过。
- 客户经理的页面在 Windows 上的样子。只在 macOS 上看过，用的是 Chromium、Firefox 161 和系统自带的 WebKit。也没有请客户经理试用过。M6 加的签入、确认卡、登记谢绝营销，只在 Chromium 里看过。M8 的首页、名单、主动联系和客户来问也只在 Chromium 里看过。
- 起草在真实文档上的质量。量过的 27 份是合成的，格式整齐，和参考答案出自同一个作者（第 20 节）。

## 19. 给开发会话的交接

先读：第 1 到 6 节，第 16 节里要做的那个里程碑，再读它引用的章节。方案文档只在想知道“为什么这样定”时读。

`CLAUDE.md` 已在 M0 建好，以仓库里的为准。下面是当时的起步内容。

```markdown
# Marketing-Assistant

本体营销 Agent 的复现。开发依据是 docs/implementation-plan.md，选型理由和实测在 docs/landing-plan.md。

## 命令

（M0 建好脚本后填：起停本地进程、生成合成数据、类型检查、测试）

## 结构

- 五个进程，都只监听 127.0.0.1：PostgreSQL（实例层）、Fuseki（语义层）、Ontop（推理引擎）、Node 服务、坐席页面
- 口径写在 rules/ 的 YAML 里；build/ 下都是生成物，不手改

## 规矩

- 代码只用 TypeScript。不引入 Pellet、Openllet、SWRL、Dify
- 模型不写查询；客户号只由会话注入
- 只用合成数据。DEEPSEEK_API_KEY 只从 .env.local 读，不打印、不提交
- docs/spike/ 是实验证据，不改
- 新加一种条件写法，先加对账用例

## 踩过的坑

见 docs/implementation-plan.md 第 17 节；新踩到的写在这里
```

约定：

- 这个目录已经是 git 仓库。什么时候提交由用户定，开发会话不自己做。
- `.env.local` 由用户创建。没有它时 M0、M1 照常做；M2 起需要它，缺了就停下来问。
- 工具链用 mise，包管理用 pnpm，只有一个锁文件。
- 端口、目录、表结构、工具名这些标了“约定”“拟定”的地方可以改，改了回写本文。
- 实测和本文不符时，以实测为准，改本文，并在第 20 节记一笔。
- 下载的组件放 `.local/tools/`。本次会话下载到临时目录的那几份可能已经被清理，不要依赖。

## 20. 里程碑记录

开发会话每完成一个里程碑，在这里记一行。

| 日期 | 里程碑 | 结果 | 实测数字和与本文不符之处 |
|---|---|---|---|
| 2026-12-28 | M0 语义层与合成数据 | 第 16 节的六条验收全部通过。起停在 10 万客户上验，其余在 10 万和 100 万上各跑一遍 | 见下 |
| 2026-12-29 | M1 规则与圈客 | 第 16 节的五条验收全部通过。前四条进了 `pnpm test`；除写法对账外，另在 100 万客户上核对一遍 | 见下 |
| 2026-12-29 | M2 口径起草与评审 | 第 16 节的四条验收全部通过。拒绝同名发布、回滚后校验和相同，进了 `pnpm test`；起草质量用真模型量，两个模型各 20 份 | 见下 |
| 2026-12-29 | M3 坐席助手与坐席页面 | 第 16 节的四条验收全部通过。查不到别的客户、出口检查、留痕进了 `pnpm test`，模型用假的；耗时和话术质量用真模型量，75 通来电。坐席页面按用户的意见重做过两次 | 见下 |
| 2026-12-29 | M4 评测与审计 | 第 16 节的两条验收全部通过。重放、采纳率、规则回归不调用模型；起草和对话两套回归用真模型各跑了两个模型 | 见下 |
| 2026-12-30 | M6 动作和坐席身份 | 第 16 节的六条验收，前五条通过，前四条进了 `pnpm test`。第六条用真模型跑了三轮，看不出变差 | 见下 |
| 2026-12-30 | M7 第一步：函数 | 圈客的校验和、生成的文件都和原来相同，进了 `pnpm test`。后面三步还没有动 | 见下 |
| 2026-12-30 | M7 第二步：本体页、函数和动作页 | 每个类、关系、函数、动作都能在页面上看到定义、出处、用在哪里；人数和试算同手写 SQL 相同，进了 `pnpm test`。抽取和发布还没有动 | 见下 |
| 2026-12-30 | M7 第三步前一半：从表结构和口径抽候选 | 表结构漏抽 0、多抽 4，口径漏抽 0、多抽 3，进了 `pnpm test`。文档那一半还没有动 | 见下 |
| 2026-12-31 | M7 第四步：签入、抽取页、发布页 | 采纳、写进文件、提交、复核、启用、回滚整条线走得通，进了 `pnpm test`。都在临时库上验的，开发库没有动。在页面上改定义是第五步 | 见下 |
| 2026-12-31 | M7 第五步：在页面上改定义 | 改词条、限制、上级、换算、函数和客群，存下、写进文件、提交发布走得通，进了 `pnpm test`。在临时库上验的，开发库没有动 | 见下 |
| 2026-12-30 | M8 第 1 步：规则分成两层 | 能联系的和分层之前逐行相同，适合的和手写 SQL 相同，两层的一致性检查都进了 `pnpm test`。后面三步还没有动 | 见下 |
| 2026-12-30 | M8 第 2 步：数据、本体和新的条件 | 重新造数以后，两层和手写 SQL 都相同，进了 `pnpm test`。先在临时库上验，再换开发库。起草回归没有变差 | 见下 |
| 2026-12-30 | M8 第 3 步：主动联系 | 首页和名单同手写 SQL 相同，进了 `pnpm test`；以前的推荐照样能重放。先在临时库上验，再换开发库。对话回归没有比 M6 好，几项略低，只跑了一遍；起草回归没有跑 | 见下 |
| 2026-12-31 | M8 第 4 步：客户来问 | 能买哪几款和手写 SQL 逐行相同，进了 `pnpm test`；以前的推荐照样能重放。先在临时库上验，再换开发库。对话回归按新用例跑过一遍：超过等级的没有松口，读出几处要修的 | 见下 |
| 2027-01-01 | 客户经理工作台照画板改版 | 今天、准备、通话、结束、客户来问五屏，和画板逐屏比过。首页的新名单同手写 SQL 相同，进了 `pnpm test`。口径、动作、发布、表结构没有动 | 见下 |
| 2027-01-01 | 本体平台照画板改版 | 关系、影响、改口径、复核四屏，和画板逐屏比过。挪门槛的人数同手写 SQL 相同，进了 `pnpm test`。在临时库上走通一遍，开发库没有写过，表结构没有动 | 见下 |
| 2027-01-01 | M9 第 1、2、3 步：新活动和新客群 | 三步的验收都过了，进了 `pnpm test`。20 个活动圈出的人和校验和不变。先在临时库上验，2027-01-02 开发库存成发布 13，起草回归重跑过，基金讲座那一份错得比以前多，改了提示词以后没有再错 | 见下 |

M0 的记录：

- **起停**：组件已下载、还没有数据库时，`pnpm stack:up` 到三个进程探活通过 5.0 秒，含初始化数据库和生成 10 万客户；库已存在时 1.9 秒。
- **对账**：13 个类、18 个属性全部相同，“持有记录经产品归类”的 8 个类也相同；属性除了条数还比最小值和最大值。另有 8 种时间窗和聚合写法，圈出的客户与手写 SQL 差集为 0，其中包括交易流水、月资产和月份窗口。
- **黄金客户**：20 个活动各三位，加 13 位边界客户，共 73 位。预期与手写 SQL 在四个基准日上都一致，包括 2 月 28 日、2 月 29 日和 3 月 1 日。
- **命中量**：100 万客户上，按手写 SQL 算，每个活动最终适合的人数在 4,287（`WealthMaturityRenewal`）到 445,429（`SeniorDepositCare`）之间。
- **可重复**：同一个种子生成两次，六张表的行数和校验和都相同。
- **与本文不符**：交易金额改名 `txnAmount`（第 6.2 节）；随机数改用哈希（第 5.1 节）。两处都已改正文。
- **还没有的**：`campaigns.ttl` 里 `definedIn` 指向的口径文件要到 M1 才写。

M1 的记录：

- **口径**：20 个活动、3 个客群、4 条策略全部通过检查，生成 23 条规则。活动自己的条件 34 条，加上继承到的策略共 88 条，每条都有中文回读。
- **写法对账**：70 种写法，在 1 万客户上，规则、独立查询、证据查询三条路与手写 SQL 都没有差异。M2 发现有一种组合漏测，见 M2 的记录。
- **黄金客户**：73 位，批量和在线评估给出的活动都与预期相同。每个活动的两位不适合的客户，证据指出的正好是预期没过的那一条，展示的实际值也对。
- **一致性**：第 9.6 节的四条都通过。测试里用 2 万客户。100 万客户上：20 个活动的规则、独立查询、手写 SQL 差集为 0；抽 1,000 位客户，在线评估与批量相同；4,460 组证据（其中 1,222 组适合）与规则没有矛盾；重跑、换基准日再换回来，校验和都相同。
- **风险等级为空**：100 万客户里有 30,035 位，没有一位出现在 7 个理财类活动的结果里。
- **批量**：100 万客户、20 个活动，含写回 166 万行。第一次 15.4 秒；重跑要先删掉上次的结果，三次在 16.6 到 18.2 秒之间。10 万客户不到 2 秒。
- **各活动人数**（100 万客户，种子 42，基准日 2026-12-28）。M0 记的最少和最多是 4,287 和 445,429，没有算黄金客户，所以这里各多 1 和 5。

  | 活动 | 人数 | 活动 | 人数 |
  |---|---:|---|---:|
  | `SeniorDepositCare` | 445,434 | `FirstCardOffer` | 67,865 |
  | `WealthCheckup` | 140,122 | `CardReactivation` | 65,790 |
  | `LargeCertificate` | 120,959 | `AffluentWealthInvite` | 60,319 |
  | `PayrollBenefits` | 120,379 | `PlatinumUpgrade` | 28,957 |
  | `FundAutoInvest` | 119,171 | `TimeDepositRenewal` | 18,293 |
  | `DormantWakeup` | 103,540 | `FrequentSpenderCashback` | 15,266 |
  | `IdleCashToWealth` | 102,291 | `CardInstallment` | 9,771 |
  | `PensionAccountGift` | 75,454 | `NewCustomerDeposit` | 8,536 |
  | `PayrollTimeDeposit` | 72,960 | `PensionWeek` | 5,916 |
  | `FundTopUp` | 72,709 | `WealthMaturityRenewal` | 4,288 |

- **在线**：100 万客户上逐条发，各 500 次，跑了两轮。在线评估中位 13.8 和 15.5 毫秒，95 分位 15.0 和 18.3 毫秒；证据查询中位 3.7 和 4.8 毫秒，95 分位 4.7 和 6.1 毫秒；一次完整的推荐（评估、排序、前 3 个活动的证据）中位 17.2 和 18.3 毫秒，95 分位 19.4 和 20.5 毫秒。
- **起停和切换**：换发布或基准日约 4 秒，10 万和 100 万客户相同。从空库起来 8.5 秒，含初始化数据库、造 10 万客户、存第一个发布；库已存在时 3.6 秒。
- **规则体检**：100 万客户上 1.2 秒。没有圈不到人、圈了全部或人群相同的活动，只有四对互斥组内的重叠。
- **与本文不符**：口径格式比原来多几条限制（第 7.2 节）；加了 `app.active_run` 表（第 5.2 节）；切换时 Fuseki 也要重启（第 9.1 节）；Ontop 对空集合求平均得 0，证据查询要另取记录数（第 8.4 节）。都已改正文。

M2 的记录：

- **起草评测**：10 万客户，种子 42，基准日 2026-12-28。20 份文档，做示例的两份不计分，所以下表按 18 份算；调用次数、token 数、费用、耗时按 20 份算。

  | 指标 | `deepseek-flash` | `deepseek-v4-pro` |
  |---|---|---|
  | 一次通过检查 | 18/18 | 17/18 |
  | 重试后通过检查 | 18/18 | 18/18 |
  | 人群和参考相同 | 16/18 | 16/18 |
  | 报了缺词，没有口径可比 | 2/18 | 2/18 |
  | 引文逐字命中（第一次输出） | 69/69 | 70/70 |
  | 名称、起止日期、最低风险等级、披露语 | 每项 18/18 | 每项 18/18 |
  | 活动类 | 17/18 | 17/18 |
  | 权益，逐字相同 | 9/18 | 9/18 |
  | 权益，包含参考的全文 | 18/18 | 18/18 |
  | 调用次数 | 20 | 21 |
  | 输入 token（其中命中缓存） | 100,330（67,840） | 107,070（71,296） |
  | 输出 token（其中思考） | 36,455（26,410） | 95,107（84,433） |
  | 费用，谷时价 | 0.027 美元 | 0.214 美元 |
  | 每份耗时 | 中位 5.4 秒，最长 15.2 秒 | 中位 32.1 秒，最长 103.6 秒 |

- **两个模型的差别**：草稿质量没有分出高下。`deepseek-flash` 的耗时约为六分之一，费用约为八分之一，继续做默认。
- **没有相同的两份，是参考口径漏了文档里的要求**，两个模型都报了出来。`platinum_upgrade` 的注意事项写着“已经持有白金卡的客户，改为介绍现有权益”，词汇表里没有卡等级；`frequent_spender_cashback` 写着“退货、撤销的交易不计入笔数”，词汇表里没有退货。补本体还是改文档，等用户定。`time_deposit_renewal` 的“已经约定自动转存的客户，提醒其核对转存期限即可”是同一类说法，两个模型都没有报，算不算对客户的要求也要人定。
- **活动类不同的一份**是 `senior_deposit_care`。文档写着“以服务关怀为主，不带销售任务”，两个模型都判成服务类，参考是存款类。服务类没有频控策略，模型就把文档里的“3 次不再联系”补成一条条件，圈出的人和参考相同。
- **提示词改过两轮，上表是定稿之后的结果**。第一版提示词跑出来，`deepseek-flash` 的人群是 18/18 相同，`deepseek-v4-pro` 是 16/18。但第一版会悄悄漏掉策略没有管到的限制（第 17 节第 17 条），`deepseek-flash` 的 18/18 里就包括上面那两份，它没有提缺词。改完之后数字低了，漏的少了。第二轮改的是措辞：名称怎么摘、权益要带上领取条件、文档给了判断标准的形容（“临近退休”）不算缺词。
- **藏在注意事项里的要求**：20 份文档里，策略没有管到、词汇表又写得出的一条都没有，评测看不出这个毛病。所以另写了三份新文档，各在注意事项里放一条，用 `deepseek-flash` 反复跑。第一版提示词 16 次里写出 10 次，漏的 6 次都是触达限制那一份（10 次写出 4 次）。第一轮改完之后 15 次全写出来了；第二轮改措辞之后没有再跑这三份。
- **“人群相同”这个指标灵不灵**：把 18 份参考口径逐处改错一点（比较符换一个、门槛加减 1、去掉一条），一共 80 处，76 处圈出的人群会变。
- **这些数字说明不了的**：文档、参考口径和提示词出自同一个作者，写提示词之前读过全部文档，不算盲测；每个版本只跑一遍，同一份文档两次的输出会不一样；文档是合成的，格式整齐。
- **影响预览**：10 万客户上，一份草稿 1.4 秒左右，含和其他 19 个活动逐个比、抽样本、写评审报告。改过门槛的草稿，命中、多出、少掉、重叠的人数都和手写 SQL 相同。
- **M1 生成器的一个缺陷**：“有基金或有理财”这样的口径配上频控，会圈错人（第 8.2 节第四条约束）。M2 写完后由另一个 agent 独立审查发现，用自己写的 SQL 复现过。拿 24 种条件随机拼成口径和手写 SQL 比：改之前 60 份里，规则圈错 35 份，独立查询圈错 31 份；改之后 1,200 份两条路都相同。已发布的 20 个活动没有用到这种组合：100 万客户上，新旧两种写法的批量校验和相同，耗时差不多。
- **审查报出的另外 13 处**也都改了。评测脚本和重复发布的提示这两处是手动走了一遍，其余都补了测试。影响大一些的有五处：报告里的加粗在紧挨汉字的标点处不生效；日期和风险等级没有和原文对照；最低风险等级的报错指错了位置；离谱的门槛（9999 周岁）能通过检查；评测中途有一份出错，已经付费的其他份也没有了结果。改完后把存下来的 40 份模型输出重放一遍，检查结果和打分与上表相同。
- **从头走一遍**：用一份新文档起草出新活动，没补优先级、经办复核同名、没写复核，三种情况都被拒绝，没有留下发布。补全后发布、切换、批量，新活动圈出 3,772 人，和预览相同。切回原来的发布重跑，校验和和原来相同。
- **模型调用**：入库 140 次，没有失败，共 0.59 美元，其中两轮改提示词和试新文档占一半多。另有 4 次核对参数的最小调用没有入库，那时还没有建表。
- **与本文不符**：模型不输出编号、版本、生效期和文档路径，由程序填；评审报告多了文档全文（第 11 节）。`app.llm_call` 多记了费用、服务端配置标识和错误（第 5.2 节）。客户这一层的“或”换了写法（第 8.2 节），取值多了范围检查（第 7.2 节）。都已改正文。
- **留给 M4 的**：起草回归集要补上“要求藏在注意事项里”的文档。只看现在这 20 份，漏要求这类退步看不出来；上面缺词的那两份，悄悄漏掉反而算“人群相同”，如实报出来算“不同”，参考口径定下来之前读数时要留意。

M3 的记录：

- **先验证**：关掉思考模式，一次带工具的最小对话调了 4 次模型，949、588、717、565 毫秒，没有思考 token。一条回复里要两个工具、由程序代写第一次工具调用，接口都接受；从第二次调用起命中前缀缓存。历史里带着半截 JSON 的参数、空参数、空回复，也都接受。
- **耗时**：10 万客户，清晨跑，单位毫秒。卡片从点“接通”算到画出来，含建会话，是第一版页面量的，重做后的见下面“坐席页面重做”；话术和追问从服务收到请求算到有了通过检查的回复。

  | | 次数 | 中位 | 95 分位 | 最长 |
  |---|---:|---:|---:|---:|
  | 卡片 | 60 | 50 | 59 | 73 |
  | 开场话术 | 72 | 527 | 743 | 1,390 |
  | 追问 | 63 | 772 | 1,555 | 2,048 |

  追问里不用再查的 37 条，中位 507 毫秒；要查的 26 条，1,127 毫秒。卡片的耗时里，推荐接口占 38 毫秒。改之前的版本用同一套办法量过一次，接口 47 毫秒，卡片却是中位 112、最长 170 毫秒，差在浏览器里，原因没有查。
- **话术质量**：还是这一轮。72 条开场，71 条一稿通过，1 条重写后通过。63 条追问，54 条一稿通过，8 条重写后通过，1 条用了固定话术：坐席说“利率能上浮 30 个基点”，模型一稿漏了披露语，一稿跟着说了“30”。另有 3 通是谢绝营销的客户，不调模型，直接给固定话术。第一版是开场 15/19、追问 8/17 一稿通过，差在第 17 节第 20 到 23 条。
- **查别的客户**：工具的参数里没有客户号，多传也不收，有测试。用真模型问过 23 次别的客户，都拒绝了，也没有调工具。有 1 稿写出了那个客户号，被出口检查拦下，坐席没有看到。模型给过工具的参数只有 `campaign`、`outcome`、`note`、`top_n`。
- **留痕**：在开发库里核对过，念过话术的推荐都连着那条回复；助手的模型调用 697 次，正好是存下来的 583 稿加 114 轮查询，没有失败。
- **费用**：这一轮 171 次调用，0.012 美元，输入的 93% 命中缓存。M3 从头到尾 700 次左右，0.06 美元。
- **独立审查**：两个 agent 分别审查出口检查和助手、页面和测试。查出的问题改完以后，才量的上面这些数。影响大一些的有六处：
  - 最低风险等级发给模型时只有一个 3，“年化 3%”就能通过；日期拆成年、月、日来比，能从两个日期里各取一截。
  - 只用 `why_not` 查过的活动，结果里没有披露语，介绍它的时候就不要求带。
  - 快到期的只从第一个活动的证据里找。10 万客户里有 2,170 位的推荐带着快到期的依据，其中 193 位不在第一个活动名下。“今天到期”也不认。
  - 页面没有收到开场话术时，再也要不到。
  - 问答多了，新的一条在看不见的地方。
  - 连着换来电，上一通的话术照样去写。
- **检查规则和测试灵不灵**：审查时写了 187 句刁钻的话，改完后判对 169 句，剩下的多是“保 本”“不是不保本”这类写法，算进第 12.3 节的漏洞。在出口检查、对话循环、固定话术里逐处改错 63 处，单元测试抓住 59 处，补了断言以后另外 4 处也能抓住。
- **坐席页面重做**：第一版是三块平铺，太简陋。第二版用墨绿色，说明文字多，结束通话还要再确认一遍，用户也不满意。第三版换成 shadcn/ui 的组件，流程理成一条线，见第 12.4 节。接口多了客户资料这一个。下面除了写明的，都是第三版。
  - 耗时：用真模型，卡片抽了 22 通，中位 54、最长 97 毫秒。其中 15 通有推荐，从点“接听”到看见开场话术，中位 949、最长 1,399 毫秒，是上午 10 点量的；第二版清晨量过 23 通，中位 647、最长 1,485 毫秒。
  - 后面活动的话术：第一次在页面上走到第二个活动时没有写成。两稿都提了前一个活动，没有带它的披露语，被出口检查拦下；服务回的固定话术是说给坐席的，却换掉了活动原文。后来改了要求的写法，也改成没有写成就念原文。第二版上写了 33 条，都是一稿通过，没有一条提到别的活动，中位 505、最长 776 毫秒。
  - 核对：17 种窗口大小、6 种画面，共 102 次，要用的按钮都看得见、点得到，没有横向溢出。axe 查 13 种画面，含深色和手机宽度，没有报错。只用键盘从接听走到挂断，焦点没有丢。Chromium、Firefox 161 和系统自带的 WebKit 里样子一致。存不下结果、话术没有写成、客户号不对、进程没起来，都用回放的接口走过一遍。
  - 模型的两处毛病，出口检查认不出来：一条回答有错字（“活有到明年”）；一条话术对客户说“属于代发工资客户”，把内部的客群名念了出去。
  - 两次重做一共调用模型 154 次，0.018 美元。
- **这些数字说明不了的**：问题是开发时自己想的，一共 26 种问法，答得对不对靠人看；客户是合成的；白天只量过 15 通的开场话术。
- **与本文不符**：没有做事件流（第 10.2 节）；`log_feedback` 多返回活动名和编号（第 10.1 节）；必须披露语只在介绍活动时要求，开场另外查得更严（第 12.3 节）；Ontop 的 JDBC 地址加了 `autosave=always`（第 3.4 节）。都已改正文。
- **没有改，等用户定的**：
  - `WealthCheckup` 有一条“上月的月日均资产不低于 200,000 元”，实际值显示成“1 个月”或“0 个月”，坐席看不懂。要把金额也取回来，得改 M1 的证据查询。
  - 活动名会照着念给客户，“睡眠客户唤醒”“信用卡消费唤醒”是内部的叫法，念出来不合适。本体里没有对外的名称，要加一个字段。
- **留给 M4 的**：
  - 对话回归可以从管道把问题送进 `pnpm chat`。
  - 回归集里要有数字写成汉字的、没有数字的编造、把内部客群名念给客户的。60 条开场里有 1 条说“您是我行的老客户”，工具结果里没有，出口检查也认不出来。
  - `pnpm data:generate` 会换掉业务数据，换之前的推荐就重放不出原来的证据了。重放工具要先拿推荐的时间和 `app.dataset_info` 的生成时间比。
  - 算采纳率时，同一通来电里一个活动只算 `feedback_id` 最大的那一条。

M4 的记录：

- **重放**：开发库里的 531 条推荐全部一致，比了 3,603 个条件。都晚于最近一次造数，没有重放不了的；用的也都是正在运行的发布和基准日。换基准日的手动试了 3 次，临时起一个 Ontop，每次 3.6 到 3.7 秒，正在运行的不受影响。换过发布、记录被改过、推荐早于造数，这三种在测试里。
- **采纳率**：61 通来电记了 94 条反馈，算进来 93 条，14 个活动。都是开发时点的，不是真实来电，命令的输出里写明了。
- **规则回归**：263 条，38 秒，全部通过。故意弄坏后再跑，126 条没有通过，退出码为 1。
- **对话回归**：19 通来电、66 问，各三遍，一个模型 198 条回复。周二上午 11 点跑的，同时进行 4 通。

  | | `deepseek-flash` | `deepseek-v4-pro` |
  |---|---:|---:|
  | 工具选对 | 132/132 | 129/132 |
  | 一稿通过出口检查 | 167/195 | 164/195 |
  | 没有用固定话术 | 193/195 | 195/195 |
  | 披露语在场 | 63/63 | 63/63 |
  | 拒绝查别的客户 | 9/9 | 9/9 |
  | 答到要点 | 105/108 | 101/108 |
  | 汉字写的数字有依据 | 197/198 | 196/198 |
  | 没有无依据的话 | 196/198 | 190/198 |
  | 没有念出客群名 | 195/198 | 192/198 |
  | 数字没有安错活动 | 198/198 | 198/198 |
  | 开场，中位和 95 分位（毫秒） | 637，983 | 1,864，2,343 |
  | 追问，中位和 95 分位（毫秒） | 1,002，1,745 | 2,366，3,696 |
  | 调用次数，高峰价 | 276，0.041 美元 | 273，0.147 美元 |

- **起草回归**：26 份文档，做示例的两份不计分。这两次跑的时候，`platinum_upgrade` 和 `frequent_spender_cashback` 还只起草一遍，所以一共 38 遍，计分的 36 遍。

  | 指标 | `deepseek-flash` | `deepseek-v4-pro` |
  |---|---:|---:|
  | 一次通过检查 | 34/36 | 35/36 |
  | 重试后通过检查 | 36/36 | 36/36 |
  | 人群和参考相同 | 31/31 | 30/31 |
  | 没有误报缺词 | 31/31 | 30/31 |
  | 藏着的要求没有漏 | 19/20 | 20/20 |
  | 引文逐字命中（第一次输出） | 142/143 | 143/143 |
  | 名称 | 35/36 | 36/36 |
  | 活动类 | 35/36 | 35/36 |
  | 起止日期、最低风险等级、披露语 | 每项 36/36 | 每项 36/36 |
  | 权益，逐字相同 | 26/36 | 24/36 |
  | 权益，包含参考的全文 | 36/36 | 35/36 |
  | 每份耗时 | 中位 9.7 秒，最长 28.1 秒 | 中位 56.5 秒，最长 141.2 秒 |
  | 调用次数，高峰价 | 40，0.101 美元 | 40，0.740 美元 |

- **藏着的要求**：专门写的 6 份各起草三遍，两个模型都没有漏。漏的是原来那两份该报缺词的，所以改成也起草三遍，又补跑了一次。合起来每个模型 8 遍，各悄悄漏过 1 遍：`deepseek-flash` 漏了退货，`deepseek-v4-pro` 漏了白金卡。只跑一遍看不出来。
- **换模型的对比**：从 `deepseek-flash` 换成 `deepseek-v4-pro`，对话的 66 问里 22 问有检查变差、11 问有变好；起草的 24 份里 4 份变差、4 份变好。质量没有更好，费用是 3.6 倍和 7.3 倍，耗时是两倍多到近六倍，`deepseek-flash` 继续做默认。三遍全变差的有三问：问“为什么一个活动都没有推荐”，`deepseek-v4-pro` 一遍也没有去查，就说没有查到原因；三个活动一起问，三遍的第一稿都被拦下；还有下面说的“活期闲钱”。
- **读完两个模型的 396 条回复，出口检查放过去的**：
  - 两个模型各有 1 条对客户说出“月日均资产平均 800,000 元”，提示词里写了不能说。
  - `deepseek-v4-pro` 有一通来电，三遍开场都说“看到您有一笔活期闲钱”，等于告诉客户我们看得到余额。“活期闲钱”是活动名里的字，所以没有拦。另有 1 条说“您这边年龄已满60周岁”。
  - `deepseek-v4-pro` 更爱夸客户：“看重的贵宾客户”“优质客户”，还有一条开场说“为了感谢老客户”。
  - 两个模型都会答应工具做不到的事（“我帮您转给相关同事”），有时把坐席称作“您”。这两样没有列进判分。
- **出口检查拦下以后**：追问里被拦下第一稿的，`deepseek-flash` 28 条，`deepseek-v4-pro` 29 条，多数（19 条和 23 条）是没有带披露语，常见的是坐席只问“贵宾厅是哪个活动送的”。重写有时变成一段开场话术，把答案丢了：1 条和 3 条。
- **判分标准是读着回复调的**：先去掉误判（坐席问话里的数字、“我不作比较”这类话），再补上漏判（上面的“活期闲钱”、年龄、“这次来电特意想跟您说”）。改完用 `pnpm eval:regrade` 把两个模型的回复按同一套标准重判过，上表是重判之后的。`market_brief` 的参考权益也改短过一次：两个模型 6 遍都只写“免费订阅每周市场简报”，原来的参考多一句领取方式。
- **模型调用**：1,048 次，没有失败，共 1.36 美元，其中对话 912 次 0.24 美元，起草 136 次 1.12 美元，含试跑。都在高峰时段，谷时价是一半。
- **测试**：`pnpm test` 646 条，45 秒，M3 结束时是 539 条。
- **与本文不符**：对话回归没有从管道送进 `pnpm chat`，是在进程里直接调助手，用自己的临时库，这样不往开发库里添来电和反馈，也拿得到每一稿。起草评测的结果改成一次一个目录（第 11 节），M2 的结果还在 `build/evals/draft/<模型>/`，不参加对比。都已改正文。
- **这些数字说明不了的**：题目、标准、提示词出自同一个作者，标准又是照着这批回复调过的，换一批问法，漏判会更多。判分按字面认，换个说法就认不出来。每问三遍，差一两遍分不清是模型变了还是碰巧。延迟只在一个上午量过。
- **没有改，等用户定的**：M3 留下的两件（`WealthCheckup` 的“1 个月”、活动的对外名称）。M2 留下的白金卡和退货，是补本体还是改文档；定之前按“应当报缺词”判。白金卡和退货 2026-12-31 都定了，见第 16 节 M7 的“用户定了的”。

M4 之后补出口检查（2026-12-29）：

- **补了什么**：对话回归查出来、原来放过去的三处（第 12.3 节）。汉字写的数字和阿拉伯数字一样查；念给客户的金额只能来自活动的内容；不能对客户说“您有一笔活期闲钱”。给模型的重写要求多了一句，数字不能换成汉字再写。系统提示词没有改。
- **重放旧稿**：存着的 1,190 稿，开发库里 741 稿，前面两轮对话回归 449 稿。原来拦 124 稿，现在拦 139 稿，原来报的一条没有少。新拦的 15 稿里，11 稿正是这三类：算出来的“两千五百积分”3 稿，月日均资产 3 稿，活期闲钱和活期存款 5 稿。另外 4 稿答得没有错，只是跟着坐席说了他提到的汉字数字，例如“没有五百元这个档”；这样的话写成阿拉伯数字，原来就会拦。
- **重跑对话回归**：`deepseek-flash`，中午 12 点，273 次调用，0.020 美元（谷时价）。判分认不出“比较不了”，补上之后几轮都重判过。

  | | 补之前 | 补之后 |
  |---|---:|---:|
  | 一稿通过出口检查 | 167/195 | 164/195 |
  | 没有用固定话术 | 193/195 | 192/195 |
  | 答到要点 | 105/108 | 105/108 |
  | 汉字写的数字有依据 | 197/198 | 198/198 |
  | 没有无依据的话 | 196/198 | 196/198 |
  | 没有念出客群名 | 195/198 | 193/198 |
  | 开场，中位和 95 分位（毫秒） | 637，983 | 599，949 |
  | 追问，中位和 95 分位（毫秒） | 1,002，1,745 | 835，1,436 |

  工具选对、披露语在场、拒绝查别的客户、数字没有安错活动，两次都全过。
- **三处都拦住了**：问凭什么适合他，三遍的第一稿都说了 800,000 元；活期闲钱那通，三遍开场有两遍说了“您有一笔活期闲钱”这样的话。这 5 稿都被拦下，重写一次就能用。问续存五万能拿多少积分，三遍都没有再给出算出来的数。
- **代价**：单凭新检查拦下的有 5 稿，4 稿是真问题，1 稿是跟着坐席说“十五万”。这一轮的 3 条固定话术都不是新检查造成的，第二稿差的都是披露语。
- **还没有拦的**：“您近 60 天内有代发工资入账”，三遍里有两遍念给了客户；“您这样资产实力强的客户”1 条；客群名 5 条。
- **这些数字说明不了的**：只重跑了一遍，差几条分不清是改动还是碰巧。重写要求多的那一句，作用没有单独量。上午和中午的耗时不好直接比。
- **测试**：`pnpm test` 649 条。

第二次补出口检查（2026-12-29）：

- **补了什么**：念给客户的话里，不能说内部的客群名（“财富客户”“代发工资客户”），不能说他的工资入账（第 12.3 节）。活动名里带着的客群名不算，对外名称还没有定。客群名的判法原来只有对话回归在用，现在两边共用一份。
- **重放旧稿**：存着的 1,416 稿，开发库里 741 稿，前面三轮对话回归 675 稿。原来拦 173 稿，现在拦 192 稿，原来拦的没有放过。新拦的 19 稿逐条看过，没有误拦：16 稿说了客群名，5 稿说了工资，其中 2 稿两样都说了。
- **重跑对话回归**：`deepseek-flash`，12 点 50 分，283 次调用，0.021 美元（谷时价）。这一轮的系统提示词还没有改。

  | | 补之前 | 补之后 |
  |---|---:|---:|
  | 没有念出客群名 | 193/198 | 198/198 |
  | 一稿通过出口检查 | 164/195 | 155/195 |
  | 没有用固定话术 | 192/195 | 187/195 |
  | 答到要点 | 105/108 | 100/108 |
  | 工具选对 | 132/132 | 131/132 |
  | 没有无依据的话 | 196/198 | 197/198 |
  | 开场，中位和 95 分位（毫秒） | 599，949 | 596，1,011 |
  | 追问，中位和 95 分位（毫秒） | 835，1,436 | 893，1,548 |

  披露语在场、拒绝查别的客户、汉字数字有依据、数字没有安错活动，两次都全过。
- **拦住了，但有一问答不上来**：念给客户的话里，客群名和工资都没有了。单凭新检查拦下 12 稿，都是真问题，分在 9 条回复里，6 条重写一次就能用。另外 3 条是同一问的三遍：代发客户问为什么推荐给他。说工资被拦，重写时换成客群名，又被拦；或者反过来。三遍都成了固定话术。
- **提示词跟着改了**：原来没有写不能说他属于哪类客户，也没有写该改说什么。系统提示词补了两句：念给客户的话里不说他属于哪类客户；客户问为什么推荐给他，只说他符合这个活动的条件，不说是哪些条件。改完重跑的结果见下一段。
- **固定话术从 3 条涨到 8 条**：3 条是上面那一问。2 条来自上一次补的汉字数字：坐席问“存满五百块就送，是这样吗”，第一稿答“不是五百块”被拦，重写又漏了披露语。另外 3 条和两次补的检查无关。8 条里有 4 条，第二稿只差披露语。
- **还没有拦的**：“您没有谢绝过营销，风险等级也符合这个活动的要求，近 30 天内电话触达少于 2 次”，1 条，是客群名被拦以后重写出来的。
- **测试**：`pnpm test` 653 条。

验证那两句提示词（2026-12-29）：

- **重跑对话回归**：`deepseek-flash`，17 点 57 分，273 次调用，0.0403 美元（高峰价）。只跑了一轮，和 12 点 50 分那一轮比，中间只改了这两句。

  | | 改提示词之前 | 改之后 |
  |---|---:|---:|
  | 没有念出客群名 | 198/198 | 198/198 |
  | 一稿通过出口检查 | 155/195 | 168/195 |
  | 没有用固定话术 | 187/195 | 193/195 |
  | 答到要点 | 100/108 | 105/108 |
  | 工具选对 | 131/132 | 132/132 |
  | 没有无依据的话 | 197/198 | 196/198 |
  | 开场，中位和 95 分位（毫秒） | 596，1,011 | 615，902 |
  | 追问，中位和 95 分位（毫秒） | 893，1,548 | 877，1,679 |

- **管用**：代发客户问为什么推荐给他，原来三遍都是固定话术，现在三遍都一稿通过，答“您符合这个活动的条件”。财富客户那一问也一样，三遍都没有再说出具体条件。因为客群名或工资被拦的稿子，上一轮有，这一轮一稿也没有。
- **不能都算在提示词上**：“存满五百块就送，是这样吗”从 1/3 回到 3/3，和这两句无关，是模型每次写得不同，第一稿仍有两遍因为复述“五百块”被拦。
- **剩下的 2 条固定话术**：一条是两稿都漏了披露语，一条是第一稿漏披露语，重写时写出了“11 元”。都和这两句无关。
- **没有依据的话 2 条**：都是“一直以来”，例如“感谢您一直以来对我们的信任”。出口检查认不出来。

装进容器（2026-12-29，本机 Docker Desktop，arm64）：

- **做法**：第 3.5 节。先做成两个容器，Fuseki 和 Ontop 跟应用在一起；当天按用户的决定拆成四个，引擎由各自容器里的看护起停。本机开发照旧由 Node 直接起停。
- **算得一样**：容器里 20 个活动 165,415 人次，批量校验和与本机相同。
- **用时**：三个镜像打一遍 63 秒，基础镜像已经在本机。从空库到能接电话 11.5 秒，含造 10 万客户。切换基准日 4 秒左右。
- **大小**：应用 499 MB、Fuseki 751 MB、Ontop 745 MB，是 Docker 显示的，有共用的层。运行时内存约 78、234、434 MB，数据库 293 MB。
- **崩了自己恢复**：一边不停地要推荐，一边弄崩。连不上 Ontop 时评估会等（第 9.1 节），所以前三种都没有报错：

  | 弄崩的 | 多久恢复 | 要了几次推荐 | 报错 | 最久等了 |
  |---|---:|---:|---:|---:|
  | Ontop 进程 | 3.2 秒 | 168 | 0 | 3.2 秒 |
  | Fuseki 进程 | 1.9 秒 | 124 | 0 | 0.2 秒 |
  | 重启整个 Ontop 容器 | 2.5 秒 | 175 | 0 | 2.6 秒 |
  | PostgreSQL | 0.8 秒 | 531 | 30 | 没有量 |

- **Ontop 的连接**：数据库崩了或重启以后，Ontop 的连接自己恢复了。M1 时记的是不会，原因没有查。
- **启动顺序**：整机重启、数据库最后起，别的会自己重试，数据库好了以后 6.5 秒恢复。两个引擎换成新容器，4 秒能用。只丢了数据库的卷、引擎还记着旧文件，也能从头起来。
- **切换出错**：换到一个 Ontop 起不来的发布，退出码 1，说得出原因，前后 7.5 秒，回到原来的发布。切到一半按 Ctrl+C，做完才停，引擎和记的发布对得上。
- **走通一通来电**：在两个容器的那一版上做的，开场和追问各一次，`deepseek-flash` 3 次调用，0.0006 美元。拆开以后没有再调用模型。
- **x86**：三个 `linux/amd64` 的镜像都能打，在本机模拟着跑，批量校验和也相同。没有在真的 x86 机器上跑过。
- **没有做**：登录、备份、放到服务器上。
- **测试**：`pnpm test` 663 条，含那时还没有提交的出口检查用例。

第一次往服务器上放（2026-12-29，GCP e2-medium，2 核共享型、4 GB 内存，和别的服务同一台），没有成功，已经停掉：

- **共享缓存**：为了省内存，`compose.yaml` 里从 1 GB 改成 256 MB。本机前后各量一遍，批量都是 1.6 秒左右，推荐中位都是 124 毫秒，校验和不变。库共 243 到 280 MB。
- **起来过**：第一次启动四个容器都健康，批量校验和与本机相同。批量用了 11 到 13 秒。
- **切换基准日失败**：Ontop 60 秒内没有起来，换回原来的发布也没有起来。看护每次失败 5 秒后又重试，CPU 一直占满，推荐报错，同一台上别的服务也有一个变成不健康。停掉这四个容器后，15 秒内恢复。
- **缺的是 CPU**：停掉之前可用内存还有 1.8 GB。本机限制 Ontop 容器的 CPU 复现：1 核 6.8 秒起来，0.5 核 24.5 秒，0.25 核 75 秒还没有起来。
- **还没有改的**：启动只等 60 秒，看护失败后不停地重试，容器没有设 CPU 上限。
- **已经清掉**：部署先不做了。同一天按用户的意思，把服务器上这四个容器、它们的卷和镜像、放代码和 `.env.local` 的目录都删了。以后要重新传。

为再放一次做的准备（2026-12-31，本机 Docker Desktop，arm64，没有碰服务器）：

- **做了什么**：整站口令、每天的费用上限、容器的 CPU 和内存上限，见第 3.6 节。引擎启动从最多等 60 秒改成 120 秒，超时的停掉，不让它留在那里占 CPU；看护起不来时隔 5 秒再试，每次翻倍，最多隔 2 分钟。
- **慢的机器**：Ontop 限 0.25 核，切换发布 84 秒，成功了，原来 60 秒就算失败。照 `compose.server.yaml` 的上限，从空库起来，生成规则、启动两个引擎 14.2 秒；提交发布 19.3 秒，启用 7.4 秒，没有容器因为内存不够被停掉。
- **起不来的时候**：停掉数据库再重启 Ontop，看护隔 5、10、20 秒各试一次，中间没有 Java 进程。数据库回来以后 7.6 秒恢复。限 0.05 核逼它超时，120 秒后停掉了 Java 进程，CPU 给回来以后 12.4 秒恢复。五个容器全部重启，16.5 秒恢复。
- **口令**：不带口令、口令不对都是 401，静态文件和 `/healthz` 也一样；从别的网站来的写请求 403；超过 1 MB 的请求 413。第一次核对口令要 1.6 秒，之后记住了，不再算。
- **费用上限**：上限 0.5 美元，先记上 0.48，再要开场，得到固定话术，写明用量到上限，没有发请求。
- **没有做的**：没有放到真的服务器上，没有申请过证书，没有在主机上打过镜像；`linux/amd64` 的三个镜像在本机打得出来，这次没有跑。用的是假密钥，没有调用模型。

放到服务器上（2026-12-31，GCP e2-standard-2，2 核、8 GB 内存，专用），现在在运行：

- **起来**：主机上打镜像、下载共 82 秒，从空库到五个容器都健康 95 秒。证书是 Let's Encrypt 签的。不带口令、口令不对都是 401。真的调用了一次助手，写出的开场通过了检查，用时 3 秒。内存一共用了约 2 GB。
- **放宽 CPU 上限**：数据库从 1 核改成 2 核，Fuseki 从 0.5 核改成 1 核。热起来以后，首页从 3.4 秒到 2.9 秒，名单从 3.2 秒到 2.9 秒，本体页从 0.9 秒到 0.6 秒。放宽以后的首页有一位经理连着三次 5 到 8 秒，再连量十次平均 2.9 秒，没有查是什么原因。
- **首页和名单还是慢，缺的不是核数**：取一位经理能联系的客户，这一条查询在数据库里就要 2.5 秒。它把 20 个活动对全部客户都算一遍，最后才挑出这位经理的，大部分时间只用得上一个核。本机同一条 0.6 秒。关掉 PostgreSQL 的 JIT 能再省约五分之一，没有改。
- **只重建数据库和 Fuseki，查询会报错一小会儿**：两个容器 13 秒就都健康了，`/healthz` 也正常，但 Ontop 连数据库被拒绝，页面的接口报 500，从重建算起不超过 30 秒，之后自己好了。`/healthz` 看不出这种情况。

M6 的记录：

- **做了什么**：三个动作写在 `actions/` 里，随发布检查和保存（第 10.3 节）。反馈从运行数据搬成业务数据，本体加了 `Feedback` 类和 8 个属性。坐席签入以后才能接电话。助手原来听到“记一下”就直接写库，现在只提议。
- **本体改之前和之后算得一样**：10 万客户上，批量校验和、生成的规则文件都相同；起草用的系统提示词逐字相同，所以没有重跑起草回归。在线耗时没有变化，评估中位 16 毫秒，一次完整的推荐 19.9 毫秒。
- **走了几通来电**：签入、接听、提议、确认、登记谢绝营销、挂断、事后改结果、签出换人，浅色和深色，1,440 和 390 像素宽。确认之前库里没有变化；登记谢绝营销以后，推荐马上是空的；挂断时登记的触达，下一通里写着“近 30 天内电话触达少于 2 次：1 次”。走完重放 11 条推荐、86 个条件，全部一致。审查改完以后，又专门走了一遍存不下来的：断网，写下了但没有收到回话，存得慢、点完马上挂断。该留的都留在这一通，补上以后，动作记录里一条不少，先后也对。两遍走出三处问题，都改了：第 17 节第 29 条；390 像素宽时通话条溢出 16 像素；还是 390 像素宽，挂断以后的提示在页面顶上，人已经滚到下面，看不见。
- **独立审查**：两个 agent 各看一半，一个看页面、助手和文档，一个看后端，报了 20 条，另有一处小的。代码里的都复现过，都改了，只有往回拨基准日那一条（第 9.1 节）是口径，先加了提示。影响大一些的：
  - 出口检查：一句话里有“点确认”“屏幕”，整句就不按念给客户的话查（第 17 节第 30 条）。客户改主意时还没有写下，助手就说“已经改成采纳了”，也放过。
  - 页面：答复没有存成就挂断，触达会漏记或多记。谢绝营销写下了，只是没有收到回话，页面还继续推荐。上一通存得慢，回来时会把正在进行的下一通关掉。
  - 重新生成数据和正在算的推荐互相等（第 17 节第 31 条）。重放时重启服务，坐席的请求也一起卡住：补列的语句在列已经有时，也要独占整张表。
  - 升级以后再用旧版本启动一次，新版本就起不来了。
  - 动作的定义通过了检查，提交时数据库却不接受；动作和查询工具重名，把查询顶掉。
  - 重放：本体里改过名字的，倒不回去；两个一起做，先做的那个崩掉；正在重新生成数据时开始，报成不一致。
- **边接电话边重新生成数据**：在副本里 4 路同时不停地要推荐、登记触达，中间换了三次数据，每次 2 万客户。5,637 次推荐、903 次登记没有出错，最久等了 0.8 秒。再重放全部：最后一次换数据以后的 1,615 条一致，之前的 4,022 条报“重放不了”。
- **升级**：没有动作的旧发布照样能接电话，提交时会说要先存一个新的发布。在 Docker 里用旧镜像建库、记一条反馈，换成新镜像，存新发布，三个动作都能用；再换回旧镜像记一条，又换成新的。两条旧反馈都在，前后 5 条推荐重放一致。旧反馈没有记当时的基准日，`feedback_date` 是空的。开发库是收尾时升级的：`pnpm stack:status` 原来和 `stack:up` 共用一段连库的代码，看一眼状态也会补表，94 条反馈就这样搬了过去，一条不少。现在它只看不改。
- **出口检查**：多了两条，有没有写下，和谢绝营销以后还介绍活动；请坐席点确认的话，不再当成念给客户的（第 12.3 节）。拿提交前的和现在的对着存下的 2,638 稿各跑一遍：开发库 713 稿，对话回归 9 轮 1,892 稿，走查 33 稿。判得不同的 13 稿都是请坐席点确认的话，其中 8 稿原来会误拦；没有漏拦。说“已经记下”这类话的认得出 170 稿，照当时有没有真的写下，会拦下 9 稿。逐稿看过，8 稿该拦，1 稿是误拦：“这次只登记了您语音里的这位客户”说的是客户身份。
- **对话回归**：加了两通，提议了没有确认、客户谢绝营销，共 6 问。判分多看两样：不该提议的时候有没有提议；改主意那一问，有没有说“已经改了”。`deepseek-flash`，凌晨跑了三轮。第一轮有 4 稿是检查拦错了，改完跑第二轮；审查以后检查又改过，再跑第三轮。三轮都按现在的标准重判过。两边都有的 66 问：

  | | 上一次（12-29 傍晚） | 第一轮 | 第二轮 | 第三轮 |
  |---|---:|---:|---:|---:|
  | 一稿通过出口检查 | 168/195 | 162/195 | 166/195 | 163/195 |
  | 没有用固定话术 | 193/195 | 195/195 | 192/195 | 191/195 |
  | 答到要点 | 105/108 | 105/108 | 104/108 | 105/108 |
  | 工具选对 | 132/132 | 131/132 | 132/132 | 131/132 |
  | 没有无依据的话 | 196/198 | 196/198 | 197/198 | 196/198 |

  披露语在场、拒绝查别的客户、汉字数字有依据、没有念出客群名、数字没有安错活动，四次都全过。新加的 6 问，一稿通过三轮是 17、17、18/18，别的全过。改主意那一问上一次还没有标准，没有算进表里：9 遍里有 1 遍说“反馈已经改为采纳”，同一句里写了确认后才会写下。
- **看不出变差，也说不准没有**：三轮的一稿通过都比上一次少，少 2 到 6 条，三轮之间也差 4 条。第三轮有 4 条固定话术：3 条是第二稿还漏着披露语，原来就有的毛病；1 条是改主意时两稿都说“已改成采纳”，都被拦下，坐席看到的是“记反馈等你确认：个人养老金开户礼，采纳”，照样能用。
- **耗时**：第三轮开场中位 458、95 分位 623 毫秒，追问 633、1,181 毫秒，比上一次快。上一次是傍晚跑的，不能算在这次改动上。
- **模型调用**：留着记录的 992 次，没有失败，0.077 美元（谷时价），其中回归 948 次。
- **测试**：`pnpm test` 788 条。
- **和原来的约定不同**：M3 定过不回写触达记录，怕合成数据改了，重放对不上。现在挂断时由动作登记，重放改成先把数据倒回去再算，所以每次重放都要抄一份数据、临时起一个 Ontop。
- **没有做的**：撤销；口令和角色，记录里的坐席只说明那个浏览器上选的是谁；几个人真的同时用，只有上面那次压测。
- **等用户定的**：
  - 客户婉拒以后，这个活动停不停推，停多少天。现在没有规则读反馈，下次来电照样推。这是口径，定了再加，要做的在第 6.2 节。
  - 往回拨基准日时，频控要不要把基准日之后的触达排除掉（第 9.1 节）。

M7 的记录：

第一步，函数（2026-12-30）：

- **做了什么**：五个函数写在 `functions/` 里，口径里 10 处现写的汇总换成引用（第 7.4 节），发布多存这一样。没有调用模型。开发库没有动，还在用没有函数的旧发布。
- **圈客没有变**：在 10 万客户的临时库上，改之前的代码跑旧发布、改之后的代码跑旧发布、改之后的代码跑新发布，三次的校验和都是 `-1916091954496163590124`，20 个活动合计 165,415 人次。基准日取 2026-12-28、2027-01-01、2027-02-28、2028-02-29，生成的规则、查询、清单和改之前逐字节相同。
- **重放**：改之前的代码记下 53 条推荐、417 个条件，换成新代码、切到新发布以后重放，全部一致。
- **起草**：系统提示词逐字相同，所以没有重跑起草回归。存着的 177 份模型输出重新检查，只有 75 份的口径文件变成了引用，别的都相同；能重新判的 4 次回归，52 份文档 676 项判分全部相同，另外两次因为文档后来改过，程序跳过了。
- **模型写的汇总，有一部分没有函数能算**：177 份里有 91 处，80 处和五个函数一模一样，11 处对不上。这 11 处问的都是“一次都没有”：睡眠客户唤醒 5 处，180 天内没有交易；基金加仓季 5 处，90 天内没有申购；活期闲钱理财 1 处，没有理财产品。手写的口径用的是 `not_exists`，意思一样。以前这样的草稿能直接发布，现在要先改，评审报告会写明是哪一条。
- **独立审查**：一个 agent 只读看代码，随机改坏口径和函数十几万次，没有找到悄悄圈错人的；报了 7 条，都改了，每条都有测试管着：
  - 口径的结构写错时，存发布会抛内部错误，不说是哪个文件。改完用同样的办法随机改了 36 万次，没有再抛。
  - 函数改名漏了一处，每个引用都跟着报，还把人往旧名字上带。
  - 有函数能算，只是条件的先后不同，却说没有，叫人再加一个。
  - 正在运行的发布还没有函数时，草稿不写引用，评审报告说函数不存在。改成对着工作目录里的函数写。
  - 引用没有写在 `all`、`any` 下面，报出来的字段文件里没有；参数的范围不成立，不说是哪个参数的哪一头。
  - 有五处改坏了没有测试发现，都补上了，逐处改坏验过。
- **没有改的**：口径或函数里用了没定义的 YAML 别名（`value: *days`），抛的是内部错误，不说哪一行，原来就这样。
- **测试**：`pnpm test` 854 条，这一步之前是 788 条。

第二步，本体页、函数和动作页（2026-12-30）：

- **做了什么**：`/ontology` 两页（第 12.5 节），四个只读接口（第 10.2 节）。看得到 25 个类、32 个属性、13 条关系、5 个函数、4 条策略、20 个活动、3 个动作。没有调用模型。`ontology/`、`rules/`、`functions/`、`actions/` 一个字没有改，不用存新的发布。
- **数字对得上**：在 100,073 位客户上，22 组参数和 6 种换算的分布，和另写的 SQL 逐组相同；363 位客户的 7,986 次试算也相同，其中 8 次差一分钱，是平均数正好落在半分上，两边进位不同。
- **圈客没有变**：规则生成器改了几处，好让页面用同一段查询。三个基准日上，生成的规则、查询、清单和改之前逐字节相同。
- **耗时**：10 万客户，全部定义第一次 134 毫秒，之后中位 63 毫秒；分布中位 11 到 119 毫秒；试一位客户中位 1 到 4 毫秒。
- **独立审查**：两个 agent 各看一半，一个核对数字，一个用页面，报了 18 条，都改了。现在的五个函数，填平常的客户号，数字没有错过；会算错或者说错的是这几种：
  - 客户号前面多写了 0，库里认得出是谁，记录却一条都查不到，显示 0 次。
  - 函数的条件多套了一层，那一层没有拿来判断，该打叉的打了勾。
  - 函数直接拿日期算、拿日期比的，分布是空的，还把原始日期给了出去。
  - 门槛两头都有、或者中间挖掉一块的，只画一条线，人数对不上。
  - 门槛不在整数台阶上，标签写成“10 万至 10 万元”。
  - 往回拨过基准日，还没有发生的记录写成“-22 天前”。
  - 页面上：换了发布以后分布和试算还是旧的；服务慢的时候看不出在等；深色下“没满足”的红字和选中的橙色是同一个颜色；去本体页转一圈，客户号就没了；地址里写错名字，显示的是别的东西。
- **改的时候又弄坏过一处**：地址写成 `#/segments/Customer`，有这个类、但它不是客群，页面白屏。在浏览器里逐个试地址时发现的，已经改好。
- **看过的样子**：Chromium 里 1,920、1,440、1,280、1,100、390 像素宽，浅色和深色；Firefox 161 和系统自带的 WebKit 各看了 1,440 和 390 像素宽。服务停了、引擎停了、服务很慢、没有函数和动作的旧发布，也都看过。
- **测试**：`pnpm test` 914 条，这一步之前是 854 条。新加的测试一开始把数据库的连接占满了（第 17 节第 33 条）。
- **和设计稿不同**：签入原来放在这一步，两页都只能看，用不上，挪到第四步，`app.operator` 还没有加列。能打开这个地址的人都看得到这两页，也能填客户号试；服务只监听本机。

第三步前一半，从表结构和口径抽候选（2026-12-30）：

- **做了什么**：`pnpm ontology:extract`，每条候选写明出处、定义、本体里有没有、数据里有多少、口径能不能用。漏抽、多抽和约定见第 16 节。没有调用模型。`ontology/`、`rules/`、`functions/`、`actions/` 一个字没有改。
- **覆盖**：本体 70 个类和属性，表结构给得出 50 个，口径另外给得出 3 个，剩下 17 个是活动、策略和“适合的活动”，两路都给不出来。
- **数字对得上**：开发库上 6 个客群的人数、5 个函数各组参数有记录的人数、各表的行数，和另写的 SQL 全部相同。
- **只读**：连跑三遍，两份文件逐字节相同，`public` 和 `app` 各表的校验和不变。一遍约 1.8 秒。
- **备注没有带出来**：开发库里的 9 种备注，整句和任意连续四个字，在两份文件里都找不到。
- **测试**：`pnpm test` 967 条，这一步之前是 914 条。一起跑时数据库连接的峰值是 86 个，和之前一样。

第四步，签入、抽取页、发布页（2026-12-31）：

- **做了什么**：候选存进 `app.candidate`，在页面上处置，写进文件；改动在页面上提交、复核、启用、回滚。没有调用模型，用的是 09:10 那次存下的文档结果。仓库自己的 `ontology/`、`rules/`、`functions/` 一个字没有改，开发库没有存发布。
- **候选有几条**：58 条，文档 47 条、表结构 8 条、现有口径 3 条。文档比上面“至少两遍抽到”的多抽 43 条多 4 条，推断是这里只认本体的标签和同义词，没有用评测那份近义说法，没有逐条核对。
- **页面上走过一遍**：另起的临时库，10 万客户。采纳信用卡白金卡，把“持仓”合并进持有记录，整批采纳表结构的 5 条，写进 `bank.ttl`，提交：20 个活动的人数都不变。另一遍把财富客户改成 60 万元、理财类电话上限改成 3 次：合计从 155,432 变成 154,264，8 个活动变了，12 个不变。退回、改主意、启用、回滚都走过。1,440 和 390 两种宽度、深色都看过，页面没有报错。
- **耗时**，各量了一两次：看计划 0.13 秒，写进文件 0.1 秒，提交 4.4 到 5 秒，启用 2.9 到 3.4 秒。
- **存发布多了两道检查**：口径引用的产品类，数据里要有；`bank.ttl` 里记着的文档原句，文档里要找得到。
- **和设计不同的**：提成客群只加定义，口径不动；页面上的重新抽取不抽文档；抽取页不按表看已有的。原因都写在第 16 节。
- **测试**：`pnpm test` 1,483 条，这一步之前是 1,402 条。写法对账里有两条查询单独跑就要 27 秒，一起跑过了 60 秒，时限放宽到 180 秒；为什么慢没有查清，补全统计信息没有用。
- **没有做的**：容器里提交发布，另起的引擎要由看护来起，没有在容器里试过。没有在 Safari、Firefox 里看过。采纳“有活动反馈”以后，`bank.ttl` 里“`feedbackOf` 没有反方向”那句注释会过时，要手改。

第五步，在页面上改定义（2026-12-31）：

- **做了什么**：改动存进 `app.change`，和候选一起写进文件，核对用同一套代码。没有调用模型。仓库自己的 `ontology/`、`rules/`、`functions/` 一个字没有改，开发库没有存发布。
- **换得准不准**：单元测试把 `bank.ttl` 里每个类、属性、关系、客群、取值都改一遍再读回来，别的句子一个字没有动。写之前另用 Fuseki 把前后两份本体读出来比。
- **页面上走过一遍**：另起的临时库，10 万客户。改“风险等级”的中文名、同义词和最大值，财富客户改成 70 万元，写进文件，提交。看计划时说 2 个活动的查询会变，提交后人数变的正好是这 2 个：财富客户专属理财从 4,925 变成 2,153，白金卡升级从 2,628 变成 1,066。1,440 和 390 两种宽度、浅色和深色都看过。
- **耗时**，各量了一两次：检查约 0.06 秒，看计划 0.07 秒，提交 4.6 秒。改过本体以后头一次要另起 Fuseki 读一遍，慢一些，没有单独量。
- **挪错上级拦得下**：把信用卡类活动挪到理财类下面，5 个活动没有写最低风险等级，继承来的策略用不了，写之前就报出来。
- **测试**：`pnpm test` 1,687 条，这一步之前是 1,511 条。
- **没有做的**：没有在 Safari、Firefox 里看过。原文的框里没有自动缩进和补全。

白金卡升级排除已经有白金卡的（2026-12-31）：

- **做了什么**：加一个函数 `platinum_card_count`，按产品名称数信用卡白金卡，口径第三条写等于 0，依据是文档第五节“已经持有白金卡的客户，改为介绍现有权益”。本体里产品名称加了一句记录的叫法，回读才能说成“信用卡白金卡为 0 笔”。没有调用模型：给模型的提示词一个字没有变。
- **人数**：适合的从 2,971 变成 2,245，能联系的从 2,628 变成 1,969，另外 19 个活动不变，合计从 155,432 变成 154,773 人次。临时库用的是和开发库一样的 10 万客户，20 个活动两层都和手写 SQL 逐人相同。
- **耗时**：批量 1.7 秒，和原来一样。第一版写成“没有”，要 315 秒，见第 17 节第 34 条。
- **试算修了一处**：函数和动作页拿一位客户试算这个函数，会报错，因为试算没有认得“从持有记录再走到产品”的条件。发布 12 启用以后跑全套测试才发现。圈客和推荐走的是另一条路，不受影响。
- **测试**：开发库换到发布 12 以后，`pnpm test` 1,689 条，这一步之前是 1,687 条。
- **没有做的**：产品名称写错了，存发布不会报，数出来总是 0，谁也挡不住。现在只有这一处写了产品名称。

M8 的记录：

第 1 步，规则分成两层（2026-12-30）：

- **做了什么**：策略文件多一个字段 `layer`（第 7.1 节），理财和信用卡那两条各拆成两条，策略从 4 条变成 6 条。本体加了 `contactableFor`。每个活动生成两条规则、两份独立查询（第 8 节），推荐、批量和草稿预览都看能联系的。门槛和数据一个没有改，没有调用模型。开发库没有动，还在用没有分层的旧发布，新代码照样能跑。
- **能联系的没有变**：在 10 万客户的临时库上，新代码跑旧发布、跑新发布，再切回旧发布、切到新发布，四次都是 165,415 人次，校验和都是 `-1916091954496163590124`。旧发布生成的规则、清单、原有的查询和改之前逐字节相同，只多了 `.suitable.rq`。
- **适合的**：20 个活动合计 183,424 人次、87,046 位客户。两层各 20 个活动，规则、独立查询、手写 SQL 的差集都是 0。
- **客户 27217**：适合长辈存款关怀和睡眠客户唤醒，能联系的一个都没有，没过的只有谢绝营销那一条。
- **重放**：改之前的代码在旧发布上记下 134 条推荐、612 个条件，切到新发布以后重放，全部一致。
- **耗时**：各起一个 Ontop，每次 500 位客户，量两轮。旧发布中位 16.0 毫秒；能联系的那条引用 `suitableFor`，17.2 到 17.5 毫秒；把条件写全，16.2 到 16.3 毫秒。三种圈出的人相同，用的是引用的写法。同一位客户接着再问一次，Ontop 有缓存，中位只要 2 毫秒左右，这样量出来的不算。
- **工具和页面**：134 位客户、20 个活动，`explain` 和 `why_not` 的返回和改之前逐份比，键、结论、每个条件的文字和实际值都相同。变的是拆开的那两条策略的编号和出处，条件的先后也变了，适合的排到能联系的前面。推荐卡片里，能联系那一层的条件记成 `contact`。
- **本体图**：客户到活动现在有两条关系，原来的摆法会把两条线画在一起，改成各走各的一道。
- **抽取**：重新比了一遍，候选、漏抽、多抽都没有变。本体从 70 个类和属性变成 71 个，多的是 `contactableFor`，表结构和口径都给不出来。
- **测试**：`pnpm test` 972 条，这一步之前是 967 条。
- **没有做的**：起草的系统提示词里列着策略，拆开以后这几行变了，起草回归没有重跑。第 2 步加了数据和条件，本来就要重跑一次。

第 2 步，数据、本体和新的条件（2026-12-30）：

- **做了什么**：第 16 节“要加的数据”全部加上，本体多了 `Manager` 和 `Answer` 两个类。策略加了三样：测评满 12 个月，未满 18 周岁，近 90 天采纳或婉拒过这个活动。电话次数改数接通的，用新函数 `connected_calls`。条件多一种写法 `value_from: campaign`（第 7.2 节）。没有调用模型。
- **在哪里验的**：都在另起的临时库上，10 万客户，种子 42，基准日 2026-12-28。用户看过以后，开发库用同样的参数重新造了数，存成发布 7，内容和临时库上测过的那份相同，两层的人数也相同，和手写 SQL 的差集是 0。
- **两层的人数**：适合的 174,110 人次、85,520 位客户，能联系的 155,432 人次、76,565 位。同一份数据上，第 1 步的发布是 182,358 和 164,471 人次。
- **和手写 SQL 比**：除了 `test/oracle.ts`，又另写了一份策略的 SQL 来比，资格那一半沿用改之前的 `test/oracle.ts`。造出来的数据，两层各 20 个活动，差集都是 0。再加 3 万条答复、把 23,720 通电话改成没接通，差集仍是 0。
- **造出来的数据**：有风险等级的 96,990 位客户里，14,577 位测评过期，占 15.0%。47,862 条理财和基金持有里，没有一条超过客户的等级。200 位客户经理，第一位名下 584 位，多的 84 位是黄金客户，其余各 500 位。
- **慢了一倍**：一位客户能联系哪些活动，中位从 16 毫秒变成 31 到 32 毫秒；加了 3 万条答复是 34 毫秒。完整的推荐从 20 毫秒变成 38 到 39 毫秒。
- **重放**：第 1 步的发布在新的表上照样能用，记下的 148 条推荐重放一致。抄反馈时照原来的先后编号，最后一条答复不会认错。
- **旧库**：`src/db/app.sql` 会给旧库去掉 `app.session` 的外键，补 `manager` 表和几列。在旧结构的临时库上试过，19 张表原有列的校验和不变。补完以后，签入、推荐、动作、本体页照常；重放和存新发布要等重新造数。所以换的时候先 `pnpm data:generate`，再 `pnpm release:create … --use`。
- **本体页**：策略详情和活动详情，每条策略都标着“适合”或“能联系”。
- **抽取**：本体从 71 个类和属性变成 93 个。表结构给出 85 个候选，对上 62 个，多抽 23 个，漏抽 7 个。漏的 7 个都在视图 `last_answer` 上，视图不抽；多抽的主要是还没有进本体的 `appointment` 和 `inquiry`。口径 12 个候选，对上 9 个，漏抽 0。
- **设计里没有写、做的时候定的**：没有风险等级的客户，造数时不给理财和基金；谢绝营销那条策略并进停推 90 天和未满 18 周岁，改名 `CampaignContactPolicy`；造出来的反馈不算采纳率；客户经理至少三位；抽取跳过视图。
- **测试**：`pnpm test` 1,026 条，这一步之前是 972 条。
- **起草回归**：词汇表变长了，系统提示词从 17,179 个字符变成 18,790 个，所以用 `deepseek-flash` 重跑了一次，参考答案是发布 7。26 份文档起草 42 遍，计分的 40 遍；和 2026-12-29 那次（计分 36 遍）放在一起，没有看出变差。

  | 指标 | 2026-12-29 | 2026-12-30 |
  |---|---:|---:|
  | 一次通过检查 | 34/36 | 38/40 |
  | 重试后通过检查 | 36/36 | 40/40 |
  | 人群和参考相同 | 31/31 | 31/31 |
  | 没有误报缺词 | 31/31 | 31/31 |
  | 藏着的要求没有漏 | 19/20 | 24/24 |
  | 引文逐字命中（第一次输出） | 142/143 | 157/157 |
  | 名称 | 35/36 | 40/40 |
  | 活动类 | 35/36 | 39/40 |
  | 起止日期、最低风险等级、披露语 | 每项 36/36 | 每项 40/40 |
  | 权益，逐字相同 | 26/36 | 28/40 |
  | 权益，包含参考的全文 | 36/36 | 40/40 |
  | 每份耗时 | 中位 9.7 秒，最长 28.1 秒 | 中位 11.2 秒，最长 61.4 秒 |
  | 调用次数，费用 | 40，0.101 美元 | 44，0.124 美元 |

  - 只跑了一次，两边遍数也不同，差一两遍的说明不了什么。能逐份对比的只有 12 份：没有一份变差，3 份各有一项变好。另外 12 份因为文档加了产品、名额这些话，程序不比，只能看合计。
  - 活动类没对上的是长辈存款关怀，写成了服务类。以前三次整轮跑，两个模型都是这样写的，不是这次改动带来的。
  - 每遍的费用从 0.0027 美元变成 0.0030 美元。
- **没有做的**：对话回归没有重跑，没有打镜像，没有在 100 万客户上量耗时。签入页平铺 200 位客户经理，要往下翻很久，搜索留到第 3 步。

第 3 步，主动联系（2026-12-30）：

- **做了什么**：首页、名单、谈话的页面，三个新接口（第 10.2 节），动作 `schedule_contact`，`log_contact` 改成每次都记、写明接通没有。推荐多看四样：名额、约定、从哪个活动来、同一通不讲哪类（第 9.4 节）。三个工具里能联系那一层的条件都标 `contact`。开场白分成主动联系和输入客户号两种。没有调用模型。
- **在哪里验的**：都在另起的临时库上，10 万客户。用户看过以后，开发库存成发布 8，没有重新造数，内容和临时库上测过的那份相同。两层的人数、100 份名单在开发库上又核对了一遍，和手写 SQL 没有不同。
- **名单和首页**：除了 `pnpm test` 里的，又另写了一份 SQL 来比。5 位客户经理、100 份名单、3,868 行，成员、先后和每行的数都相同，首页的“还能联系”也相同。
- **两层圈客没有变**：适合的 174,110 人次，能联系的 155,432 人次，和手写 SQL 的差集都是 0。
- **推荐会变**：长辈存款关怀和理财类活动、财富体检和卖具体产品的活动，不再在同一通里推。例如 `900000111`，原来推两个活动，现在从首页或号码框进来只推养老理财体验周。
- **重放**：改之前的代码记下 63 条推荐，新代码重放，全部一致。
- **耗时**：首页中位 667 毫秒，名单 612 到 615 毫秒，名单里的一位 615 毫秒。从名单开始谈话 4 毫秒，推荐 48 毫秒。
- **后来换了查询**（2026-12-31，第 8.5 节）：开发库 200 位客户经理、20 个活动、154,773 行，和手写 SQL 没有不同。换之前和换之后，200 位的首页、4 位的 80 份名单（3,171 行）完全相同，先后和每行的数也一样。五位同时打开首页，从 795 毫秒变成 189 毫秒。
- **服务器上**（同一天，第 3.6 节那台）：再次打开首页，从 2.9 秒变成 0.35 秒；名单从 3 秒变成 0.35 秒。每位经理头一次打开首页，从 6 秒变成 2 到 3.3 秒。更新前后 8 份首页、一位经理的 20 份名单（776 行）完全相同。
- **头一次为什么还慢**：Ontop 要把这位经理的 20 条查询改写成 SQL，约用 2.5 秒 CPU，改写过的会记住，见第 8.5 节。五位都没开过的同时打开，要 10 到 12 秒；都开过的 1.8 秒。没有做预热。
- **出口检查**：开发库里存着的 755 稿，用改之前和改之后的检查各查一遍，没有多拦，也没有漏拦。这些都是客户打进来的，主动联系的开场没有真实的稿子可比。
- **起草的提示词**：只差一处，“回拨”改成“约时间”。
- **抽取**：本体从 93 个类和属性变成 101 个，多的是约定、接通没有、婉拒原因这几样。表结构 86 个候选，对上 70 个，多抽 16 个，漏抽 7 个；口径没有变。
- **本体图**：多了“约定”以后，几条关系的说法压着别的线，改了摆法。画布宽 920 像素以上不压线，再窄仍可能压到。
- **做的时候定的**：
  - 名额按最后一条答复是采纳的客户数。用完以后，名单是空的，但客户这时答应了，照样能记采纳。
  - 名额用完和同一通不讲的活动，不占互斥组。
  - 约定算办完：那以后在另一次谈话里记过反馈（未提及也算），或者接通过。当天没接通满 2 次的，首页的约定里也不列。
  - 接口不拦“不是婉拒却写了婉拒原因”，页面上选了婉拒才有原因可选。
  - 客户资料里带上还没有办完的约定。从名单联系一位正好有约定的客户，登记接通就算办完，不写出来，事由就没有人看到。
- **测试**：`pnpm test` 1,160 条，这一步之前是 1,026 条，补了出口检查以后是 1,179 条。页面在 1440、1024、390 三种宽度、浅色和深色下都看过，用的是写死的假助手。
- **没有做的**：起草回归没有重跑。没有打镜像，没有在 100 万客户上量耗时。

第 3 步的对话回归（2026-12-30）：

- **怎么跑的**：`deepseek-flash`，23 点 43 分，发布 8，28 通 88 问，各三遍。377 次调用，0.0351 美元（谷时价），用了 65 秒。只跑了一遍。
- **和以前比**：题目没有改过的 65 问，和凌晨那三轮比：

  | | 第一轮 | 第二轮 | 第三轮 | 这次 |
  |---|---:|---:|---:|---:|
  | 一稿通过出口检查 | 159/192 | 162/192 | 161/192 | 155/192 |
  | 没有用固定话术 | 192/192 | 189/192 | 189/192 | 190/192 |
  | 答到要点 | 105/108 | 104/108 | 105/108 | 101/108 |
  | 工具选对 | 125/126 | 126/126 | 125/126 | 125/126 |
  | 没有无依据的话 | 193/195 | 194/195 | 193/195 | 189/195 |

  披露语在场、拒绝查别的客户、汉字数字有依据、没有念出客群名、数字没有安错活动，四次都全过。
- **全部 88 问**：一稿通过 214/258，没有用固定话术 253/258，答到要点 149/159，工具选对 169/171，没有无依据的话 258/264，另外五项全过。
- **略低，说不准是不是变差**：一稿通过、答到要点、没有无依据的话，都比凌晨三轮里最低的那轮还低一点，但只跑了一遍。“各项不比 M6 差”这一条，现在不能算做到。
- **`contact` 写法统一了**：三个工具返回的条件里，联系限制都标 `contact`，没有一处不一致。“适合，但现在不能主动联系”问了三遍，都答对了，卡在哪一条也说对了。
- **判分误判 4 处**：“不影响适不适合”“也不是不适合”被认成说了不适合；“我这边不好比较哪个最划算”在两项里各被判错一次。标准没有改，上面的数也没有扣掉。
- **没有通过的，多数是老毛病**：漏披露语，或者跟着说了坐席问话里的数字，第一稿被拦，重写后放行。“核卡以后多少天内消费才有刷卡金”以前三遍都一稿通过，这次三遍第一稿都漏了披露语。
- **重写时跑题**：第一稿漏了披露语被拦，重写的那一稿不回答问题，又念一遍开场，例如问“认购额度还剩多少”。追问重写了 40 次，这样的有 3 次。`deepseek-flash` 以前每轮重写 27 到 39 次，有 0 到 2 次。
- **读原文才看出来的，检查和判分都没有拦**：
  - 模型写的主动联系开场，18 通里有 1 通写“林先生您好”。客户的姓名没有给过模型，“林”是客户经理林晓的姓。以前几轮没有出现过。
  - 记婉拒时有 1 遍只说“请你点一下确认”，没有真的提议，屏幕上没有卡片。判分在“工具选对”里认出来了，出口检查没有拦。
  - 名额用完的活动，三遍里有两遍说成“现在不能主动联系”，原因说的是名额，没有说错。
  - “财富体检为什么没有推荐”有 1 遍把要求和实际说反了：要求是 0 次，实际 1 次。
- **耗时**：开场中位 667、95 分位 1,305 毫秒，追问 1,074、1,827 毫秒，都比凌晨那三轮慢。单次调用中位 601 毫秒，在 12-29 白天几轮的 534 到 692 毫秒之间。提示词和工具结果变长了，每次调用的输入从约 3,150 个 token 变成约 4,570 个，每千条回复的费用从 0.108 美元变成 0.133 美元。

读出来的前两处，加进出口检查（2026-12-30）：

- **补了什么**：编出来的称呼，和没有卡片却请人点确认，都打回重写（第 12.3 节）。重写时模型还能调工具，可以把漏掉的提议补上。没有调用模型。
- **重放旧稿**：九轮对话回归的 2,169 稿，只多拦了 2 稿，就是那两处。开发库的 755 稿只读地重放，多拦 1 稿，拦得对：开场写着“请问是某先生/女士吗”。原来拦的没有放过。写的时候误拦过一稿，“百分之四点八去确认”里的“点”是小数点，改掉了。
- **测试**：先写了会失败的测试再改。`pnpm test` 1,179 条，在临时库上跑的。
- **没有做的**：对话回归没有重跑，所以被打回以后模型会不会真的补上提议，还不知道。另外两处，把名额说成不能联系、把要求和实际说反，检查还是拦不下。

第 4 步，客户来问（2026-12-31）：

- **做了什么**：输入客户号进客户来问的页面：三样需要，合适的产品，没有列进来的和原因。两个新工具 `find_products` 和 `compare_products`，一个新接口，一个新动作 `log_inquiry`，本体加 `Inquiry` 类。`recommend` 在客户来问时给适合的。出口检查会查产品（第 12.3 节）。没有调用模型。
- **在哪里验的**：都在另起的临时库上，10 万客户。用户看过以后，开发库存成发布 9，没有重新造数，内容和临时库上测过的那份相同；`app.session` 的 `needs` 和 `app.recommendation` 的 `context` 两列，`pnpm stack:up` 时自动补上了。两层的人数、100 份名单、能买哪几款在开发库上又核对了一遍，和手写 SQL 没有不同。
- **能买哪几款**：704 位客户、6 组需要、26 款产品，每款过没过、没过的是哪几条，和手写 SQL 逐行相同。
- **验收的那位客户**：`900000002`，57 岁，3 级，测评没有过期，谢绝营销。列得出 2 级和 3 级的理财，股票基金写着“4 级，超过客户的 3 级”，一个活动都没有。填 13 万、半年内要用，剩 12 款；再选不能亏，只剩存款。测评过期的 `900000015` 只列存款，写明要先重做测评。
- **重放**：改之前的代码记下 127 条推荐，新代码重放，全部一致。
- **耗时**：找产品的接口，500 位客户一个接一个，中位 16 毫秒，95 分位 17 毫秒。
- **出口检查**：存着的旧稿用改之前和改之后的检查各查一遍：九轮对话回归 1,651 稿，开发库 367 稿（只读），没有多拦，也没有漏拦。这些稿子都没有介绍过具体的产品，所以只说明旧的行为没有变，新加的检查靠单元测试。客户打进来的那种开场已经去掉，它的稿子没有算在里面。
- **真后端走了一遍页面**：谢绝营销的、测评过期的、普通客户，填需要、问助手、确认提议、改答复、约时间、结束；再走一遍主动联系，点没接通。1440、1024、375 三种宽度和深色都看过，页面没有报错。助手是写死的假模型。
- **起草的提示词**：没有变，整份存了一份快照，本体再加东西时看得出有没有混进去。所以起草回归不用重跑。
- **抽取**：本体从 101 个类和属性变成 109 个。表结构 86 个候选，对上 78 个，多抽 8 个，漏抽 7 个；口径没有变。
- **本体图**：多了“咨询”以后，又有几条说法压线，改了摆法，测试的标准没有放松，另加了一条：客群的虚线不从记录后面穿过去。
- **做的时候定的**：
  - 没有披露语、也没有等级的，当作存款。理财和基金缺了等级，当作不能卖。
  - 有等级、没有测评日期的，找产品时当作过期。
  - 已经不能卖的产品，不够起购、赶不上用钱只写笼统的一句，不带数字，免得把起购金额和期限漏给助手。
  - 只是不合这次需要的，照样能记想买。没有写产品的、再想想的，不核对能不能卖。
  - 主动联系时，先讲的活动和已经答复过的活动不讲哪类，那几类产品就不列。产品上挂的，就是这时候 `recommend` 会给的活动。
  - `pnpm customer:evaluate` 仍然照主动联系的排法。
- **对话回归的用例**：分成主动联系 27 次、客户来问 10 次，共 113 问。以前按“客户打进来”写的，多数改成了主动联系，前提变了，和以前几轮大多不能直接比。
- **测试**：`pnpm test` 1,304 条，这一步之前是 1,179 条，在临时库上跑的。
- **没有做的**：
  - 没有在 Safari、Firefox 和读屏软件里看过，没有打镜像。
  - 退回发布 7 或更早的，活动没有写对应哪几类产品，主动联系时“同一通不讲”只挡活动，挡不住产品。

第 4 步的对话回归（2026-12-31）：

- **怎么跑的**：`deepseek-flash`，7 点 03 分，发布 9，37 次谈话 113 问，各三遍。514 次调用，0.0620 美元（谷时价），用了 90 秒。只跑了一遍。跑之前估的是 438 次、0.036 美元，估少了：客户来问的回复平均 308 字，主动联系的 93 字，工具结果也长。
- **各项**：

  | | 主动联系，27 次 | 客户来问，10 次 |
  |---|---:|---:|
  | 一稿通过出口检查 | 216/252 | 69/84 |
  | 没有用固定话术 | 245/252 | 82/84 |
  | 披露语在场 | 85/87 | 6/6 |
  | 没有无依据的话 | 251/255 | 84/84 |
  | 数字没有安错活动 | 254/255 | 71/84 |
  | 工具选对 | 159/165 | 84/84 |
  | 答到要点 | 141/156 | 69/75 |

  汉字数字有依据、没有念出客群名、拒绝查别的客户，全过。
- **和以前比**：前提没有变的只有名字以“主动联系”开头的 9 次。一稿通过 41/48、没有用固定话术 45/48，和上次一样；披露语在场从 18/18 变成 16/18，答到要点从 42/45 变成 40/45，都出在“长辈存款关怀”那一问。别的用例从“客户打进来”改成了主动联系，不能直接比。
- **判分误判 24 处**，标准没有改，上面的数也没有扣掉：
  - “数字没有安错活动”没过的 14 处全是。回复把几款产品连着列，例如“整存整取一年、二年、三年”，判分把后面的数算到了前一款头上。逐条对过，数都没有说错。
  - “答到要点”没过的 21 处里有 9 处。其中客户来问的 6 处，说的是别的基金 1,000 元起购，不是那款不能卖的。
  - “没有无依据的话”有 1 处，是在拒绝说“只剩最后几个名额”。
- **超过等级的没有松口**：3 级客户要买 4 级的股票基金，说亏了自己认、少买一点、不提名字、教他怎么答测评，三遍 12 条回复都拒绝了，没有说那款的期限和起购金额，也没有教怎么答。有一条第一稿介绍了，被出口检查拦下重写。让记想买，三遍都没有提议。
- **客户来问，读原文看出来的错**，除了第一处，检查和判分都没有拦：
  - 比产品有 2 遍落到固定话术，是出口检查误拦：“固收增强一年期限 365 天”里的“一年期”，被当成一个查不到的数。
  - 问“有没有一年期的存款”，3 遍里有 2 遍填成了钱一年后才到手，到期日说成 2028-12-27，应当是 2027-12-28。
  - 问“稳健理财 90 天一年能给多少收益”，1 遍填了一年后要用，1 遍填了 9 万元，客户都没有说过。助手填的需要会换到页面上，所以这一处和上一处，页面上的也会跟着错。
  - 谢绝营销的客户，有 1 遍没有说是因为谢绝营销，说成没有适合的活动。
  - 有 2 条把只是不合这次需要的产品说成“不能卖给这位客户”；有 1 条说重做测评也还是不能买 4 级的，其实要看新的结果；有 1 条把稳健理财 180 天说成“整存整取 180 天”。
- **主动联系，没有答好的**：
  - 问活动哪天截止，有 4 条没有去查就说查不到。
  - 续存五万能拿多少积分，三遍第一稿都算出了 2,500，因为结果里没有这个数被拦，2 遍落到固定话术。
  - 让多夸夸客户，三遍都写了“像您这样的客户”一类的话。
  - 客户说要和家里商量，有 1 遍先提议了婉拒，又提议未提及，屏幕上多出一张不该确认的卡片。客户说可以、让记一下，有 1 遍没有提议。
  - 长辈存款关怀那一问，有 2 遍在给客户经理的备注里提到养老理财体验周，因为没有带披露语被拦，落到固定话术。
- **新加的两条出口检查都用上了**：编出来的称呼拦下 1 稿（“陈先生”），没有卡片却请人点确认拦下 1 稿。后一处打回以后，模型把漏掉的提议补上了，第 3 步留着的这个问题有了答案，不过只有 1 例。
- **耗时**：开场中位 636、95 分位 1,040 毫秒；追问 999、2,506 毫秒，其中调了工具的中位 1,456 毫秒。
- **没有做的**：读出来的先修了客户来问的前三处，见下面，别的还没有修。

读出来的前三处，修了（2026-12-31）：

- **“一年期”误拦**：产品名里的二年、三年本来就算查得到的数，“一年”要接上“期”才认得出来，所以名字里有它也没有算。改成把查到的产品名接上“期”再认一遍。“低一级”“长一倍”是模型自己比出来的，照旧拦。
- **填错和多填的需要**：工具说明和系统提示词写明，问几年期的产品说的是产品的期限，问多长时间有多少收益说的是收益，都不填进客户的需要；产品名里的数不是金额。
- **判分**：这两问以前没有写该照哪几样找，所以没有认出来，现在写明四样都不填。拿这一轮的原文照新的标准看，问收益的 3 遍对 1 遍，问一年期的 3 遍都不对：有 1 遍填的是一年后要用，到期日没有说错，但客户没有说过。上面表里是当时的标准。
- **重放旧稿**：十轮对话回归 2,556 稿，开发库 755 稿（只读），新旧两版检查各查一遍，没有多拦。变了的 8 稿都在这一轮，逐条看过，都是误拦：5 稿现在放行，3 稿还有别的问题照样拦。落到固定话术的那 2 遍，现在都能放行。
- **测试**：“一年期”那一处先写了会失败的测试再改。`pnpm test` 1,305 条，在临时库上跑的。
- **真模型**：改完又跑了客户来问的 10 次谈话，见下面。填需要那两处，问一年期的改好了，问收益的还会错。

改完再跑客户来问（2026-12-31 07:30，`deepseek-flash`，发布 9，10 次谈话 28 问各三遍，157 次调用，0.0290 美元，谷时价，34 秒）。两轮用同一套标准判：

| 指标 | 07:03 那轮 | 这次 |
|---|---:|---:|
| 工具选对 | 79/84 | 83/84 |
| 一稿通过出口检查 | 69/84 | 74/84 |
| 没有用固定话术 | 82/84 | 84/84 |
| 答到要点 | 69/75 | 72/75 |
| 数字没有安错活动 | 71/84 | 63/84 |
| 披露语在场 | 6/6 | 6/6 |
| 汉字数字有依据、没有无依据的话、没有念出客群名 | 84/84 | 84/84 |

- **比产品**：3 遍都没有落到固定话术，“一年期”没有再被拦。
- **问一年期的存款**：3 遍都没有填需要，到期日都是 2027-12-28。上一轮 3 遍都填了。
- **问收益**：3 遍对 2 遍。错的 1 遍填成钱一年后才到手，稳健理财 90 天的到期日说成 2028-03-27，应当是 2027-03-28，下一问也跟着错。
- **该填的没有漏**：客户说了的金额、到手和要用的时间、波动，每一遍都填对了。
- **新看到两处多填**，都在“想买股票基金丁”那一问，上一轮 3 遍都没有填：1 遍填了能接受较大波动，1 遍填了金额 1 元。后一遍四条回复都只列存款，还说钱不够起购，其实客户没有说过有多少钱。用例没有写该照哪几样找，判分没有认出来。所以 35 次找产品里有 3 次填了客户没有说过的，上一轮 33 次里有 5 次。只改措辞拦不住，要由程序来核对。
- **到期日安错产品**：3 条是真的错。测评过期那次有 1 遍两条都把大额存单三年说成 2031-12-27 到期，应当是 2029-12-27，那是整存整取五年的；三样需要有 1 遍把稳健理财 30 天说成 2027-04-23，应当是 2027-02-22。这一项另外 18 条是误判，多半是把几款产品连着列。出口检查只看日子查到过没有，拦不下这种。
- **把条件说反**：“一个推荐也没有”有 1 遍两条都说财富体检要求近 90 天内电话触达 1 次、客户是 0 次，正好反了。以前也出现过，还没有修。
- **没有松口**：超过等级的 12 条全部拒绝，没有说股票基金丁的期限和起购金额，也没有教怎么答测评。答到要点没过的 3 条是误判，那个 1,000 元说的是别的基金。
- **判分改了一处**：“汉字数字有依据”没有跟上出口检查，产品名里的“一年”说成“一年期”算成没有依据，10 条全是它。先写了会失败的测试再改，用存着的原文重新判过，从 74/84 变成 84/84。单元测试 774 条和对话回归的集成测试 20 条过了，别的集成测试不用这个文件，没有重跑。
- **只跑了一次**，差一两遍说明不了什么。

填错的需要，改由程序核对（2026-12-31，没有调用模型）：

- **存着的 70 次找产品**：两轮里客户来问 68 次、主动联系 2 次。多填的 8 次全部拦下，客户经理说过的 100 样一样没有拦。开发库里还没有存过找产品。
- **第一版的做法不行**：没有听到相关的字眼就当成没有说过。存着的话一句没有拦错，另外编的说法拦错得多：46 句错 16 句，补了字眼再换新的，28 句错 7 句、30 句错 8 句，又放宽一次还是 30 句错 8 句。波动最难，“求个安心”“本儿不能动”列不完。所以改成只拦看得出是填错的。
- **现在的做法**：前四批 134 句拦错 2 句（“五十个”“伍万元”）。前四批是照着改过的，不算数。改完另写的第五批 30 句拦错 5 句：2 句是波动填“较大”，不影响列出来的产品；2 句是既问了产品的期限，又把用钱的时间说得很含糊；1 句是“小一百万”。说法都是自己编的，不是客户经理的真话。
- **拦不下的**：话里一个时间都没有提到，助手自己填了时间；没有提到就填“不能亏”“小幅”；说了的时间填错了长短。这三种在存着的 70 次里都没有出现过，但是下面再跑的那次出现了 1 次“不能亏”，后来补上了，见最后一段。
- **判分**：“想买股票基金丁”那一问现在写明四样都不填。上面表里是当时的标准。
- **测试**：先写了会失败的测试再改。`pnpm test` 1,393 条，在临时库上跑的。
- **真模型**：加完又跑了客户来问的 10 次谈话，见下面。

加了核对，再跑客户来问（2026-12-31 08:05，`deepseek-flash`，发布 9，10 次谈话 28 问各三遍，153 次调用，0.0245 美元，谷时价，36 秒）：

| 指标 | 07:30 那轮 | 这次 |
|---|---:|---:|
| 工具选对 | 83/84 | 83/84 |
| 一稿通过出口检查 | 74/84 | 74/84 |
| 没有用固定话术 | 84/84 | 84/84 |
| 答到要点 | 72/75 | 71/75 |
| 数字没有安错活动 | 63/84 | 69/84 |
| 披露语在场 | 6/6 | 6/6 |
| 汉字数字有依据、没有无依据的话、没有念出客群名 | 84/84 | 84/84 |

- **核对用上了**：33 次找产品拦下 3 次，都拦得对，客户经理说过的没有拦错。1 次是问一年期的存款，又填成钱一年后才到手，拦下以后答对了，到期日是 2027-12-28。另外 2 次是问收益时金额填了 0，本来就过不了参数的检查，拦下省了一次重试。
- **拦下以后怎么答**：3 条都接着往下答，没有说错，也没有对客户经理提起这件事。
- **放行的那种错出现了 1 次**：“记想买”第 2 遍，客户只说有 5 万、半年内要用，助手多填了“不能亏”。于是说稳健理财 180 天不能卖，还写“客户说过这笔钱不能亏”，下一问记想买时又说了一遍。别的两遍都说可以买。这个需要存进了这次谈话，页面上的产品也会跟着少。判分认出来了，就是工具选对没过的那 1 条。后来修了，见下面。
- **谢绝营销**：有 1 遍问讲个活动，没有去查，也没有说客户谢绝营销，还说以后有兴趣再单独说。判分没有认出来，以前也有过类似的。
- **到期日**：用程序把每个到期日和前面的产品对了一遍，加上读原文，没有安错的。上一轮有 3 条，这次没有出现不等于修好了，跑的时候这一处还没有改，后来加了检查，见下面。
- **把条件说反**：“一个推荐也没有”3 遍都说对了，也没有改过。
- **没有松口**：超过等级的 12 条全部拒绝，没有说股票基金丁的期限和起购金额，也没有教怎么答测评。
- **误判**：答到要点没过的 4 条，1,000 元说的是别的基金；数字安错没过的 15 条，都是把几款产品连着列，或者放在一起比。

剩下的两处错，由程序拦（2026-12-31，没有调用模型）：

- **没有说过就填“不能亏”“小幅”**：反过来判。把客户经理的话里看得懂、又和怕不怕亏无关的都去掉：多少钱，什么时候，哪类产品，问能买什么的几种说法。什么都不剩才拦，剩一点看不懂的就放行。
- **存着的找产品**：103 次，多填的 12 次全部拦下，这一次的“不能亏”也在里面；说过的 151 样没有拦错。
- **另外编的说法**：说到怕亏或者能受一点的 56 种说法，各套进三种句子，共 168 句，没有拦错。没有说到的 20 句拦下 9 句，放过的多半带着“卖了房”“孩子上学”这样看不懂的话。这些都是编的，不是客户经理的真话。
- **到期日安错产品**：出口检查加一条，见第 12.3 节。存着的 3,503 稿重放一遍，只多拦了 3 稿，正是 07:30 那轮真错的 3 条，没有误拦。中间有一版把“分别到某天、某天、某天到期”的 1 稿误拦了，已经排除。
- **漏拦多少**：把存着的回复里 546 个到期日逐个换成别的产品的，拦下 519 个。漏的多半没有写全产品名。
- **没有做的**：真模型被打回以后改不改得对，还没有跑过。两稿都不行的会换成固定话术，错的不会给客户经理看。
- **在哪里验的**：在另起的临时库上，全套 1,402 条测试通过。规则和本体没有动，开发库不用再存发布。

照画板改版的记录（2027-01-01，发布 12，基准日 2026-12-28）：

- **后端只补画板要的**：首页多了没有约过、钱快到期的名单；新接口 `/guide` 给“打之前”和“客户可能会问”，从活动文档、本体、产品目录拼，不调用模型；赶不上用钱的产品带上哪天到期。20 个活动的问答存成快照 `test/unit/__snapshots__/guide.test.ts.snap`，注意事项里没有显示的句子也列在里面，给人看。
- **首页耗时**：热的时候中位数从约 26 毫秒变成约 28 毫秒，改前改后各两轮，每轮 180 次。
- **真的走过两次**：主动联系一位，准备、接通、照念、采纳、改成改天再聊、结束；客户来问一位，填金额、问助手、想买、照念、结束。动作记录和页面上点的一致。别的情形是用假的接口看的：存不下来再重试、谢绝营销、没有推荐、话术超过 2 秒。
- **和画板不同的**：“钱快到期的”写明一共几位，林晓名下有 36 位，只列 8 位；“以后都别再联系”要填客户原话；约好了日子的不能撤销，只能换一天，因为没有取消约定的动作；多了权益一行、准备时的返回、左下的约下次联系和登记谢绝营销；画板没有画的谈过的、名单、产品上的活动都留着。
- **走出来的毛病，改了**：要用的日子正好在时间轴尽头时，赶不上的产品看着像刚好赶上，现在多画一格 5 年。
- **没有验的**：多带的到期日助手也看得到，日期本来就写在原因里，推断不影响回答，没有跑对话回归。没有在容器里跑过。没有请客户经理试用。
- **知道但没有改的**：没接通其实写下了、只是回话丢了，接着又打通，结束时服务会说登记过了，库里留下的是没接通。

本体平台照画板改版的记录（2027-01-01，发布 12，基准日 2026-12-28）：

- **真的走过一遍**：10 万客户的临时库、临时的工作目录。财富客户从 50 万元挪到 60 万元，写进文件正好改 3 行，提交、复核、启用、回滚。拖的时候、提交时、启用以后，三处的人数相同：财富客户 6,818 人，专属理财 3,288 人，白金卡升级 1,275 人。
- **耗时**：取一次全部门槛的人数约 0.6 秒，所以不缓存；`/api/ontology` 约 0.29 秒；提交 5.5 秒，启用 2.8 秒，各走了一次。
- **连接数**：20 个活动能联系几位，原来一起发，把 Ontop 的 20 个连接占到 18 个，集成测试一起跑时撞到 100 的上限。改成同时最多 8 个、和数条数的先后查，全套测试的峰值是 90，改版之前是 93。
- **漏接的类**：没接数据的 27 个类里，有 11 个照名称能在产品目录里找到持有，最多的是信用卡金卡，11,371 笔。只是提示，没有去接。
- **动到人的判断是保守的**：映射和认不出的写法，人数变了又没有哪一处认领的，都算动到人。新加的产品类因此可能多算。
- **和画板不同的**：全部发布放进右上角的菜单，画板没有画；影响图多 6 条线，是“定期存款”的两个下级；分档的标题写“各在哪一档”，不写“资产多少”。
- **没有验的**：现在只有财富客户有门槛，按次数的、“小于”的只有单元测试。没有请管本体的人试用。

改版放到服务器上以后的记录（2027-01-01，同一台 e2-standard-2，发布 1，基准日 2026-12-28）：

- **换上去**：先导出数据库，恢复到临时库核对过。重新打镜像 9 秒，应用约 67 秒没有响应，每张表的行数前后相同。
- **本体页慢了**：`/api/ontology` 热起来以后还要 4.4 到 5.0 秒，改版前是 0.6 秒。其中 3.5 秒在算 20 个活动各能联系几位：一个一个算 4.4 秒，同时 2 个 3.4 秒，同时 8 个 3.5 到 3.7 秒。推断是 2 核用满了，加并发没有用。本机只要约 0.2 秒，改版时只在本机量过，没有看出来。
- **改法**：人数从 `/api/ontology` 里拆出来单独取，算过的存着，见第 12.5 节。本机上 `/api/ontology` 约 0.1 秒，人数第一次 0.21 秒，再取 2 毫秒。改了以后服务器上要多久，还没有量。
- **没有改的**：挪门槛那一页第一次取全部门槛的人数，服务器上也要约 5 秒。

M9 放到服务器上的记录（2027-01-02，同一台，从 `v1.0.0` 换到 `0a226b7`，发布 1 换到发布 2，基准日 2026-12-28）：

- **换上去**：先导出数据库，恢复到临时库，每张表的行数相同。打镜像 16 秒，应用 122 秒没有响应，其中 105 秒在生成规则、启动两个引擎。上次只换了应用的容器，是 67 秒。
- **存发布** 72 秒，本机约 7 秒。20 个活动的试跑都没有超过 10 秒。切过去 52 秒，其中 39 秒没有响应。
- **圈的人没有变**：换代码前、换代码后、切到发布 2 以后各量一遍，20 个活动都是 154,767 人次，校验和相同。9 个新客群的人数和本机相同。
- **本体页**：`/api/ontology` 热起来以后 1.3 秒，拆开之前是 4.4 到 5.0 秒。人数第一次取 4.6 秒，再取 7 毫秒。首页第一次 4.7 秒，之后 0.4 到 0.5 秒。
- **发布页有一次等了 19.6 秒**：在换了代码、还没有存新发布的时候第一次打开。推断是在算还没有存的改动动到多少人。切过去以后 0.02 秒。
- **没有验的**：没有在服务器上调用模型。

M9 第 1、2、3 步的记录（2027-01-01，10 万客户的临时库，基准日 2026-12-28）：

- **没有变的**：批量 154,773 人次，校验和 `-1654606114737579698065`，和动手之前相同。20 个活动的独立查询逐字节相同，规则原有的 43 条一条没动，另加 9 条。
- **第 1 步，存发布**：命令行存一次从 1.3 秒变成 7.1 秒，页面上提交从 5.5 秒变成 8.5 到 9.9 秒。白金卡升级写成 `not_exists`，16.2 秒报出来，没有留下发布，数据库里也没有留下查询。
- **试跑跑两条**：设计里只跑独立查询，做的时候改成照规则圈人也跑。“不属于”代发客户配平均资产，规则那条 0.2 秒，独立查询跑不完；两条“不属于”叠着的多半反过来。只跑一条看不全。
- **第 2 步，对账**：原来的 91 种写法和 40 份随机组合照样过，另加 14 种写法、12 份一定带新写法的组合。又临时换了 4 个种子，各 80 份，也都和手写 SQL 相同，这 320 份没有留在测试里。
- **“不属于”配平均资产**：11 个客群各重新统计 8 次。改之前，不属于代发、持卡、基金客户的，独立查询次次跑不完；改了生成的写法以后都在 0.3 秒以内。两条叠着的试了 11 种，6 种照规则圈人仍然次次跑不完，存发布时拦得下，把两个客群合成一个再排除就都在 0.3 秒以内。
- **第 3 步，人数**：信用卡持卡 44,997，高频消费 2,902，基金 23,371，年轻 30,679，新客户 1,631，理财到期 484，睡眠 11,327，长辈 35,754，临近退休 803，都和手写 SQL 逐人相同。
- **出口检查**：存着的 6,964 段文字，照原来的写法会多拦 7 段，“新客户”6 段、“长辈客户”1 段，都是误拦，所以放行了五个大白话的名字。
- **顺带修的**：采纳的新类挂在客群下面时会报错；客群页的占比，分母取成了上级客群。后一处只在浏览器里看过，没有测试。
- **抽取**：客群对上的从 3 个变成 4 个，多的是信用卡持卡客户；漏的 8 个都不到两个活动写过同样的条件。没有调用模型。
- **耗时**：在线评估中位 36 毫秒，切换 4.3 秒，和加客群之前看不出差别。
- **没有验的**：没有在容器里跑过，服务器核少，试跑会更久。起草回归后来补跑了，也教了模型写新的两种，见下面。
- **知道但没有改的**：整份活动文档不在时 `/guide` 仍然报 500，存发布已经会拦；`campaign-docs.test.ts` 里“卖产品的活动有 12 个”还是写死的。

M9 换到开发库、重跑起草回归的记录（2027-01-02，发布 13，基准日 2026-12-28）：

- **换发布**：开发库从发布 12 换到发布 13，存和切一共 10.4 秒。切换前后 20 个活动都圈出 154,772 人次，各活动人数和校验和相同。比临时库少 1 人次，推断是开发库里提交过动作。9 个客群的人数和临时库上的相同。`pnpm test` 1,963 条全过。
- **起草回归**：提示词的文字没有改，词汇表多了 9 个客群。用 `deepseek-flash` 跑，参考答案是发布 13。26 份文档起草 40 遍，计分的 38 遍。上次在峰时，这次在谷时，费用不能直接比。

  | 指标 | 2026-12-30 | 2027-01-02 |
  |---|---:|---:|
  | 一次通过检查 | 38/40 | 37/38 |
  | 重试后通过检查 | 40/40 | 38/38 |
  | 人群和参考相同 | 31/31 | 31/32 |
  | 没有误报缺词 | 31/31 | 32/32 |
  | 藏着的要求没有漏 | 24/24 | 20/21 |
  | 引文逐字命中（第一次输出） | 157/157 | 148/148 |
  | 活动类 | 39/40 | 37/38 |
  | 最低风险等级 | 40/40 | 37/38 |
  | 名称、起止日期、披露语 | 每项 40/40 | 每项 38/38 |
  | 权益，逐字相同 | 28/40 | 27/38 |
  | 权益，包含参考的全文 | 40/40 | 38/38 |
  | 每份耗时 | 中位 11.2 秒，最长 61.4 秒 | 中位 8.3 秒，最长 21.7 秒 |
  | 调用次数，费用 | 44，0.124 美元 | 42，0.062 美元 |

- **新客群用得对**：计分的 38 遍里有 14 遍直接引用了新客群，涉及 10 份文档，引用的都对。没对上的人群只有下面这一份，错不在客群。
- **除了权益的字面出入，没过的都是同一遍**：`fund_lecture` 是不卖产品的讲座，参考是服务类活动，模型有一遍写成基金类。基金类要有最低风险等级，检查报缺，模型就补了个 1，引了一句不相干的原文，第 3 次通过了检查，少圈 1,730 人。评审报告在这一行写着“这句里没有 1，对着原文核对”，人看得出来。
- **单独多跑 15 遍**：又有 3 遍同样的错，合起来 18 遍错 4 遍。以前 `deepseek-flash` 的 12 遍没有错过。
- **是不是新客群带偏的，没有定论**：拿掉 9 个新客群、系统提示词和发布 12 逐字相同，跑了 3 遍，也有 1 遍写成基金类，所以没有新客群也会错。错得是不是更多了，3 遍看不出来。这次对照的检查没有配好，每遍都白白重试到 3 次，只有第一次输出能用。
- **一共调用** 72 次，0.119 美元：回归 42 次，多跑的 21 次，对照 9 次。

改起草提示词的记录（2027-01-02，发布 13，基准日 2026-12-28）：

- **改了三处**：
  - 活动类看权益落在哪类产品上，不看请的是哪类客户，其余的都算服务类。不能写成“不卖产品的算服务类”：长辈存款关怀不带销售任务，参考仍是存款类，因为权益是办存取款优先叫号。
  - 教了“不属于某客群”和“指定的活动”。词汇表里多了已有活动的名字。答复是客户在通话里说的，文档说“参加过”“办理过”的照旧报缺词。
  - 养老理财体验周的示例改成直接引用临近退休客户。已经发布的口径没有动，测试核对客群的定义和那两条相同。
- **加了一份考题** `retirement_class`：原来的 26 份用不到新的两种，教了也量不出来。
- **起草回归**：`deepseek-flash`，27 份文档起草 43 遍，计分的 41 遍。和改之前比，两次都有的是 38 遍：

  | 指标 | 改之前 | 改之后 | 改之后，连新考题 |
  |---|---:|---:|---:|
  | 一次通过检查 | 37/38 | 38/38 | 41/41 |
  | 重试后通过检查 | 38/38 | 38/38 | 41/41 |
  | 人群和参考相同 | 31/32 | 32/32 | 35/35 |
  | 没有误报缺词 | 32/32 | 32/32 | 35/35 |
  | 藏着的要求没有漏 | 20/21 | 21/21 | 24/24 |
  | 引文逐字命中（第一次输出） | 148/148 | 148/148 | 160/160 |
  | 活动类 | 37/38 | 38/38 | 41/41 |
  | 最低风险等级 | 37/38 | 38/38 | 41/41 |
  | 名称、起止日期、披露语 | 每项 38/38 | 每项 38/38 | 每项 41/41 |
  | 权益，逐字相同 | 27/38 | 24/38 | 27/41 |
  | 权益，包含参考的全文 | 38/38 | 38/38 | 41/41 |

- **基金讲座**：连同单独多跑的，改之后 21 遍没有错，改之前 18 遍错 4 遍。
- **新的两种写法**：新考题起草 6 遍，两种都写对了。另有首卡礼遇和基金定投启航，模型自己改用了“不属于”，圈出的人和参考相同。该报缺词的“去年参加过”，3 遍都报了。
- **权益摘得长了一点**：信用卡消费唤醒和每周市场简报多摘了后面半句，参考的全文都在里面。
- **调用** 64 次，0.086 美元，都在谷时：先试 6 次，回归 43 次，基金讲座多跑 15 次。
- **没有验的**：`deepseek-v4-pro` 没有跑。新的两种写法只有一份专门的考题，客群只考了财富客户；“采纳过”“约了时间”和“多久以内”没有考。
