-- 与 q_*.rq 逐条对应的手写 SQL，用来核对 Ontop 的结果集。class_closure 是手写的类闭包表（schema.sql 里建）。

-- q_r12.rq
SELECT c.customer_id FROM customer c
WHERE c.birth_date <= DATE '1971-12-28'
  AND EXISTS (SELECT 1 FROM holding h JOIN product p ON p.product_id = h.product_id JOIN class_closure k ON k.sub = p.product_class AND k.sup = 'TimeDeposit'
              WHERE h.customer_id = c.customer_id AND h.maturity_date BETWEEN DATE '2026-12-28' AND DATE '2027-01-27')
  AND NOT COALESCE(c.risk_level < 2 OR c.marketing_opt_out
        OR (SELECT count(*) FROM contact t WHERE t.customer_id = c.customer_id AND t.channel = 'phone' AND t.contact_date > DATE '2026-11-28') >= 2, TRUE);

-- q_not_exists.rq
SELECT c.customer_id FROM customer c
WHERE c.birth_date <= DATE '1996-12-28' AND c.marketing_opt_out = false
  AND NOT EXISTS (SELECT 1 FROM holding h JOIN product p ON p.product_id = h.product_id
                  WHERE h.customer_id = c.customer_id AND p.product_class = 'CreditCard');

-- q_sum.rq
SELECT h.customer_id FROM holding h JOIN product p ON p.product_id = h.product_id JOIN class_closure k ON k.sub = p.product_class AND k.sup = 'TimeDeposit'
GROUP BY h.customer_id HAVING sum(h.amount) >= 500000;

-- q_avg.rq
SELECT h.customer_id FROM holding h JOIN product p ON p.product_id = h.product_id
WHERE p.product_class = 'WealthProduct'
GROUP BY h.customer_id HAVING avg(h.amount) >= 400000;

-- q_any.rq
SELECT c.customer_id FROM customer c
WHERE c.marketing_opt_out = false AND (c.birth_date <= DATE '1966-12-28' OR c.risk_level >= 4);

-- q_count_zero.rq
SELECT c.customer_id FROM customer c
WHERE c.marketing_opt_out = false
  AND NOT EXISTS (SELECT 1 FROM contact t WHERE t.customer_id = c.customer_id AND t.channel = 'phone' AND t.contact_date > DATE '2026-11-28');

-- q_evidence_values.rq、q_evidence_inlined.rq（客户 264 的逐条件取值）
SELECT c.birth_date, c.risk_level, c.marketing_opt_out,
  (SELECT count(*) FROM holding h JOIN product p ON p.product_id = h.product_id JOIN class_closure k ON k.sub = p.product_class AND k.sup = 'TimeDeposit' WHERE h.customer_id = c.customer_id AND h.maturity_date BETWEEN DATE '2026-12-28' AND DATE '2027-01-27'),
  (SELECT min(h.maturity_date) FROM holding h JOIN product p ON p.product_id = h.product_id JOIN class_closure k ON k.sub = p.product_class AND k.sup = 'TimeDeposit' WHERE h.customer_id = c.customer_id AND h.maturity_date BETWEEN DATE '2026-12-28' AND DATE '2027-01-27'),
  (SELECT count(*) FROM contact t WHERE t.customer_id = c.customer_id AND t.channel = 'phone' AND t.contact_date > DATE '2026-11-28')
FROM customer c WHERE c.customer_id = 264;

-- 以下对应 rules_forms.toml 和后加的 q_*.rq

-- rules_forms.toml：?c :suitableFor :PensionWeek 用上面 q_r12.rq 的那条；:FirstCard 用 q_not_exists.rq 的那条；:Senior 用 q_any.rq 的那条
-- rules_forms.toml：?c :suitableFor :SmallSaver
SELECT c.customer_id FROM customer c
WHERE c.marketing_opt_out = false
  AND COALESCE((SELECT sum(h.amount) FROM holding h JOIN product p ON p.product_id = h.product_id JOIN class_closure k ON k.sub = p.product_class AND k.sup = 'TimeDeposit' WHERE h.customer_id = c.customer_id), 0) < 50000;

-- q_inverse.rq
SELECT count(*) FROM holding h JOIN product p ON p.product_id = h.product_id JOIN class_closure k ON k.sub = p.product_class AND k.sup = 'TimeDeposit';

-- q_in.rq
SELECT count(*) FROM contact WHERE channel IN ('phone', 'sms');

-- q_not_eq.rq
SELECT count(*) FROM contact WHERE channel <> 'phone';

-- q_count_ge.rq
SELECT c.customer_id FROM customer c
WHERE (SELECT count(*) FROM contact t WHERE t.customer_id = c.customer_id AND t.channel = 'phone' AND t.contact_date > DATE '2026-11-28') >= 2;

-- q_or_exists.rq
SELECT c.customer_id FROM customer c
WHERE EXISTS (SELECT 1 FROM holding h JOIN product p USING (product_id) WHERE h.customer_id = c.customer_id AND p.product_class = 'CreditCard')
   OR EXISTS (SELECT 1 FROM holding h JOIN product p USING (product_id) WHERE h.customer_id = c.customer_id AND p.product_class = 'Fund');

-- q_max.rq
SELECT t.customer_id FROM contact t GROUP BY t.customer_id HAVING max(t.contact_date) <= DATE '2026-10-29';

-- q_sum_window.rq
SELECT h.customer_id FROM holding h JOIN product p ON p.product_id = h.product_id JOIN class_closure k ON k.sub = p.product_class AND k.sup = 'TimeDeposit'
WHERE h.maturity_date BETWEEN DATE '2026-12-28' AND DATE '2027-03-28'
GROUP BY h.customer_id HAVING sum(h.amount) >= 300000;

-- q_int_eq.rq
SELECT customer_id FROM customer
WHERE risk_level = 1 AND birth_date <= DATE '1981-12-28' AND birth_date > DATE '1966-12-28';

-- rules_exists.toml：?c :suitableFor :PensionWeek 用最上面 q_r12.rq 的那条
-- rules_exists.toml：?c a :CardHolder（持有信用卡，且近 30 天没有电话触达）
SELECT c.customer_id FROM customer c
WHERE EXISTS (SELECT 1 FROM holding h JOIN product p USING (product_id) WHERE h.customer_id = c.customer_id AND p.product_class = 'CreditCard')
  AND NOT EXISTS (SELECT 1 FROM contact t WHERE t.customer_id = c.customer_id AND t.channel = 'phone' AND t.contact_date > DATE '2026-11-28');
