-- 产品目录建模检查用的表和合成数据（100 万客户、250 万持有、300 万触达、30 个产品）。
-- 用法：psql -q -h <socket_dir> -p <port> -U spike -d postgres -v ON_ERROR_STOP=1 -f schema.sql

SELECT setseed(0.42);
CREATE TABLE customer(customer_id BIGINT PRIMARY KEY, birth_date DATE NOT NULL, risk_level INTEGER, marketing_opt_out BOOLEAN NOT NULL);
CREATE TABLE product(product_id INTEGER PRIMARY KEY, product_class TEXT NOT NULL, product_name TEXT NOT NULL);
CREATE TABLE holding(holding_id BIGINT PRIMARY KEY, customer_id BIGINT NOT NULL, product_id INTEGER NOT NULL, amount NUMERIC(14,2) NOT NULL, maturity_date DATE);
CREATE TABLE contact(contact_id BIGINT PRIMARY KEY, customer_id BIGINT NOT NULL, channel TEXT NOT NULL, contact_date DATE NOT NULL);
CREATE TABLE class_closure(sub TEXT, sup TEXT);
INSERT INTO class_closure VALUES ('TimeDeposit','TimeDeposit'),('LumpSumDeposit','TimeDeposit'),('InstallmentDeposit','TimeDeposit'),('LumpSumDeposit','LumpSumDeposit'),('InstallmentDeposit','InstallmentDeposit'),('WealthProduct','WealthProduct'),('Fund','Fund'),('CreditCard','CreditCard'),('DemandDeposit','DemandDeposit');
INSERT INTO product SELECT i, (ARRAY['DemandDeposit','LumpSumDeposit','InstallmentDeposit','WealthProduct','Fund','CreditCard'])[1 + (i - 1) % 6], 'P' || i FROM generate_series(1, 30) i;
INSERT INTO customer SELECT i, DATE '2026-12-28' - (18*365 + floor(random()*62*365))::int, CASE WHEN random() < 0.03 THEN NULL ELSE 1 + floor(random()*5)::int END, random() < 0.08 FROM generate_series(1, 1000000) i;
INSERT INTO holding SELECT i, c, p, a, CASE WHEN (p - 1) % 6 IN (0, 5) THEN NULL ELSE DATE '2026-12-28' + d END
  FROM (SELECT i, 1 + floor(random()*1000000)::bigint AS c, 1 + floor(random()*30)::int AS p, round((1000 + random()*500000)::numeric, 2) AS a, (floor(random()*750) - 30)::int AS d FROM generate_series(1, 2500000) i) s;
INSERT INTO contact SELECT i, 1 + floor(random()*1000000)::bigint, (ARRAY['phone','sms','app'])[1 + floor(random()*3)::int], DATE '2026-12-28' - floor(random()*180)::int FROM generate_series(1, 3000000) i;
ALTER TABLE holding ADD FOREIGN KEY (customer_id) REFERENCES customer;
ALTER TABLE holding ADD FOREIGN KEY (product_id) REFERENCES product;
ALTER TABLE contact ADD FOREIGN KEY (customer_id) REFERENCES customer;
CREATE INDEX ON holding(customer_id);
CREATE INDEX ON holding(maturity_date);
CREATE INDEX ON holding(product_id);
CREATE INDEX ON contact(customer_id, channel, contact_date);
ANALYZE;
