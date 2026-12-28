-- 运行数据。只建 M0 用到的两张表，其余的由用到它的里程碑加（docs/implementation-plan.md 第 5.2 节）。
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
