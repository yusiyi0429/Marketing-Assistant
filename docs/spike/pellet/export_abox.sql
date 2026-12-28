-- 把客户号在 :lo 到 :n 之间的客户和他们的持有导出成 N-Triples，供 M5 对照实验（Jena + Openllet）装载。
-- 年龄、到期天数、近 30 天电话触达次数按基准日 :asof 预先算好，这一步相当于原方案里的 ETL。
-- 用法：psql -q -At -v lo=1 -v n=1000 -v asof=2026-12-28 -v schema=public -v dates=0 -f export_abox.sql -o abox-1000.nt
--       dates=1 时另外导出 birthDate、maturityDate（给“与日期常量比较”的那种规则写法用）
\set ON_ERROR_STOP on
SET search_path = :schema;
SELECT format('<https://example.org/bank-marketing/customer/%s> <http://www.w3.org/1999/02/22-rdf-syntax-ns#type> <https://example.org/bank-marketing#Customer> .', customer_id)
  FROM customer WHERE customer_id BETWEEN :lo AND :n;
SELECT format('<https://example.org/bank-marketing/customer/%s> <https://example.org/bank-marketing#hasAge> "%s"^^<http://www.w3.org/2001/XMLSchema#integer> .', customer_id, extract(year FROM age(DATE :'asof', birth_date))::int)
  FROM customer WHERE customer_id BETWEEN :lo AND :n;
SELECT format('<https://example.org/bank-marketing/customer/%s> <https://example.org/bank-marketing#riskLevel> "%s"^^<http://www.w3.org/2001/XMLSchema#integer> .', customer_id, risk_level)
  FROM customer WHERE customer_id BETWEEN :lo AND :n AND risk_level IS NOT NULL;
SELECT format('<https://example.org/bank-marketing/customer/%s> <https://example.org/bank-marketing#marketingOptOut> "%s"^^<http://www.w3.org/2001/XMLSchema#boolean> .', customer_id, CASE WHEN marketing_opt_out THEN 'true' ELSE 'false' END)
  FROM customer WHERE customer_id BETWEEN :lo AND :n AND marketing_opt_out IS NOT NULL;
SELECT format('<https://example.org/bank-marketing/customer/%s> <https://example.org/bank-marketing#phoneContacts30d> "%s"^^<http://www.w3.org/2001/XMLSchema#integer> .', c.customer_id,
         (SELECT count(*) FROM contact t WHERE t.customer_id = c.customer_id AND t.channel = 'phone' AND t.contact_date > DATE :'asof' - 30))
  FROM customer c WHERE c.customer_id BETWEEN :lo AND :n;
SELECT format('<https://example.org/bank-marketing/holding/%s> <http://www.w3.org/1999/02/22-rdf-syntax-ns#type> <https://example.org/bank-marketing#%s> .', holding_id, product_class)
  FROM holding WHERE customer_id BETWEEN :lo AND :n;
SELECT format('<https://example.org/bank-marketing/customer/%s> <https://example.org/bank-marketing#holds> <https://example.org/bank-marketing/holding/%s> .', customer_id, holding_id)
  FROM holding WHERE customer_id BETWEEN :lo AND :n;
SELECT format('<https://example.org/bank-marketing/holding/%s> <https://example.org/bank-marketing#daysToMaturity> "%s"^^<http://www.w3.org/2001/XMLSchema#integer> .', holding_id, maturity_date - DATE :'asof')
  FROM holding WHERE customer_id BETWEEN :lo AND :n;
\if :dates
SELECT format('<https://example.org/bank-marketing/customer/%s> <https://example.org/bank-marketing#birthDate> "%s"^^<http://www.w3.org/2001/XMLSchema#date> .', customer_id, birth_date)
  FROM customer WHERE customer_id BETWEEN :lo AND :n;
SELECT format('<https://example.org/bank-marketing/holding/%s> <https://example.org/bank-marketing#maturityDate> "%s"^^<http://www.w3.org/2001/XMLSchema#date> .', holding_id, maturity_date)
  FROM holding WHERE customer_id BETWEEN :lo AND :n;
\endif
