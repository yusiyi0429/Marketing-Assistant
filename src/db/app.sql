-- 运行数据。会话、推荐留痕这些表由用到它的里程碑加（docs/implementation-plan.md 第 5.2 节）。
-- 每次 stack:up 都会执行，所以都写成 IF NOT EXISTS。
CREATE SCHEMA IF NOT EXISTS app;

-- 当前这份合成数据是怎么生成的。只有一行。
CREATE TABLE IF NOT EXISTS app.dataset_info (
  as_of        DATE        NOT NULL,
  seed         INTEGER     NOT NULL,
  customers    INTEGER     NOT NULL,
  generated_at TIMESTAMPTZ NOT NULL
);

-- 数据质量检查的结果，每次运行一批，run_at 相同。
CREATE TABLE IF NOT EXISTS app.dq_result (
  run_at      TIMESTAMPTZ NOT NULL,
  check_name  TEXT        NOT NULL,
  table_name  TEXT        NOT NULL,
  column_name TEXT        NOT NULL,
  status      TEXT        NOT NULL,
  total_rows  BIGINT      NOT NULL,
  bad_rows    BIGINT      NOT NULL,
  detail      TEXT,
  PRIMARY KEY (run_at, check_name)
);

-- 一次发布：本体文件和口径文件的快照。内容相同的只存一份。
CREATE TABLE IF NOT EXISTS app.rule_release (
  release_id   INTEGER     PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  content_hash TEXT        NOT NULL UNIQUE,
  files        JSONB       NOT NULL,                   -- 路径到全文
  created_by   TEXT,                                   -- 经办。第一个发布由 stack:up 存，经办和复核是空的
  reviewed_by  TEXT CHECK (reviewed_by <> created_by), -- 复核
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 正在运行的发布和基准日。最多一行，切换期间锁着。
CREATE TABLE IF NOT EXISTS app.active_run (
  only_row   BOOLEAN PRIMARY KEY DEFAULT true CHECK (only_row),
  release_id INTEGER NOT NULL REFERENCES app.rule_release,
  as_of      DATE    NOT NULL
);

-- 一次批量运行。同一个发布和基准日只留一条，重跑就覆盖。
CREATE TABLE IF NOT EXISTS app.batch_run (
  run_id      INTEGER     PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  release_id  INTEGER     NOT NULL REFERENCES app.rule_release,
  as_of       DATE        NOT NULL,
  started_at  TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ NOT NULL,
  counts      JSONB       NOT NULL,                    -- 各活动的人数
  checksum    TEXT        NOT NULL,                    -- 这次写进 app.match 的内容的校验和
  UNIQUE (release_id, as_of)
);

-- 批量圈客的结果，是排序和互斥之前的全量。
-- 不声明外键：一次写入上百万行，逐行检查太慢；customer 表每次重新生成数据时还要整个删掉。
CREATE TABLE IF NOT EXISTS app.match (
  run_id       INTEGER NOT NULL,
  campaign     TEXT    NOT NULL,
  customer_id  BIGINT  NOT NULL,
  rule_id      TEXT    NOT NULL,
  rule_version INTEGER NOT NULL,
  PRIMARY KEY (run_id, campaign, customer_id)
);

-- 每次模型调用一行，失败的也记，那时没有 token 数和费用。
CREATE TABLE IF NOT EXISTS app.llm_call (
  call_id           INTEGER     PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  purpose           TEXT        NOT NULL,                   -- 用在哪里，例如 draft
  model             TEXT        NOT NULL,                   -- 请求里写的模型名
  fingerprint       TEXT,                                   -- 接口返回的服务端配置标识。模型名不变、底层版本换过，靠它和时间对照
  started_at        TIMESTAMPTZ NOT NULL,
  duration_ms       INTEGER     NOT NULL,
  cache_hit_tokens  INTEGER,
  cache_miss_tokens INTEGER,
  output_tokens     INTEGER,                                -- 含思考
  reasoning_tokens  INTEGER,
  cost_usd          NUMERIC,                                -- 按调用当时的价格算
  error             TEXT
);
