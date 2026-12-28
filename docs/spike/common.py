
from datetime import date, timedelta
AS_OF_D = date(2026, 12, 28)
AS_OF = "DATE '2026-12-28'"

def years_ago(d, n):
    try:
        return d.replace(year=d.year - n)
    except ValueError:
        return d.replace(year=d.year - n, day=28)

def rule_fn(min_age=55, cls="TimeDeposit", window=30, min_risk=2, cap=2, as_of=AS_OF):
    return f"""
SELECT c.customer_id
FROM customer c
WHERE date_part('year', age({as_of}, c.birth_date)) >= {min_age}
  AND EXISTS (
        SELECT 1 FROM holding h
        JOIN class_closure k ON k.sub = h.product_class AND k.sup = '{cls}'
        WHERE h.customer_id = c.customer_id
          AND h.maturity_date - {as_of} BETWEEN 0 AND {window})
  AND NOT COALESCE(
        c.risk_level < {min_risk}
        OR c.marketing_opt_out
        OR (SELECT count(*) FROM contact t
            WHERE t.customer_id = c.customer_id AND t.channel = 'phone'
              AND t.contact_date > {as_of} - 30) >= {cap},
      TRUE)
"""

def rule_folded(min_age=55, cls="TimeDeposit", window=30, min_risk=2, cap=2, d=AS_OF_D):
    birth_cut = years_ago(d, min_age)
    hi = d + timedelta(days=window)
    lo = d - timedelta(days=30)
    return f"""
SELECT c.customer_id
FROM customer c
WHERE c.birth_date <= DATE '{birth_cut}'
  AND EXISTS (
        SELECT 1 FROM holding h
        JOIN class_closure k ON k.sub = h.product_class AND k.sup = '{cls}'
        WHERE h.customer_id = c.customer_id
          AND h.maturity_date BETWEEN DATE '{d}' AND DATE '{hi}')
  AND NOT COALESCE(
        c.risk_level < {min_risk}
        OR c.marketing_opt_out
        OR (SELECT count(*) FROM contact t
            WHERE t.customer_id = c.customer_id AND t.channel = 'phone'
              AND t.contact_date > DATE '{lo}') >= {cap},
      TRUE)
"""

def trace_sql(cid, min_age=55, cls="TimeDeposit", window=30, min_risk=2, cap=2, d=AS_OF_D):
    birth_cut = years_ago(d, min_age); hi = d + timedelta(days=window); lo = d - timedelta(days=30)
    return f"""
SELECT c.birth_date, c.birth_date <= DATE '{birth_cut}' AS ok_age,
  (SELECT count(*) FROM holding h JOIN class_closure k ON k.sub = h.product_class AND k.sup = '{cls}'
    WHERE h.customer_id = c.customer_id AND h.maturity_date BETWEEN DATE '{d}' AND DATE '{hi}') AS n_witness,
  (SELECT min(h.maturity_date) FROM holding h JOIN class_closure k ON k.sub = h.product_class AND k.sup = '{cls}'
    WHERE h.customer_id = c.customer_id AND h.maturity_date BETWEEN DATE '{d}' AND DATE '{hi}') AS nearest_maturity,
  c.risk_level, c.risk_level < {min_risk} AS excl_risk, c.marketing_opt_out AS excl_opt_out,
  (SELECT count(*) FROM contact t WHERE t.customer_id = c.customer_id AND t.channel = 'phone' AND t.contact_date > DATE '{lo}') AS phone_30d
FROM customer c WHERE c.customer_id = {cid}
"""

CLASSES = ["TimeDeposit","WealthProduct","Fund","LumpSumDeposit","InstallmentDeposit"]
VARIANTS = [dict(min_age=30 + (i*7) % 41, cls=CLASSES[i % 5], window=15 + (i*11) % 90, min_risk=1 + i % 4, cap=1 + i % 3) for i in range(100)]
CLOSURE = [("TimeDeposit","TimeDeposit"),("LumpSumDeposit","TimeDeposit"),("InstallmentDeposit","TimeDeposit"),
           ("LumpSumDeposit","LumpSumDeposit"),("InstallmentDeposit","InstallmentDeposit"),
           ("WealthProduct","WealthProduct"),("Fund","Fund"),("CreditCard","CreditCard"),("DemandDeposit","DemandDeposit")]
