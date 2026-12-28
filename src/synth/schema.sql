-- 业务表。放在 public，绑定里不带 schema 前缀。
DROP TABLE IF EXISTS asset_monthly, txn, contact, holding, product, customer;

CREATE TABLE customer (
  customer_id       BIGINT  PRIMARY KEY,
  birth_date        DATE    NOT NULL,
  open_date         DATE    NOT NULL,
  risk_level        INTEGER,
  marketing_opt_out BOOLEAN NOT NULL
);

-- product_class 的取值必须是本体里的产品类名。数据库不管这件事，由数据质量检查拦。
CREATE TABLE product (
  product_id    INTEGER PRIMARY KEY,
  product_class TEXT    NOT NULL,
  product_name  TEXT    NOT NULL
);

CREATE TABLE holding (
  holding_id    BIGINT        PRIMARY KEY,
  customer_id   BIGINT        NOT NULL,
  product_id    INTEGER       NOT NULL,
  amount        NUMERIC(14,2) NOT NULL,
  maturity_date DATE
);

CREATE TABLE contact (
  contact_id   BIGINT PRIMARY KEY,
  customer_id  BIGINT NOT NULL,
  channel      TEXT   NOT NULL,
  contact_date DATE   NOT NULL
);

CREATE TABLE txn (
  txn_id      BIGINT        PRIMARY KEY,
  customer_id BIGINT        NOT NULL,
  txn_date    DATE          NOT NULL,
  amount      NUMERIC(14,2) NOT NULL,
  kind        TEXT          NOT NULL
);

-- month 记为当月 1 日
CREATE TABLE asset_monthly (
  customer_id BIGINT        NOT NULL,
  month       DATE          NOT NULL,
  avg_aum     NUMERIC(16,2) NOT NULL,
  PRIMARY KEY (customer_id, month)
);
