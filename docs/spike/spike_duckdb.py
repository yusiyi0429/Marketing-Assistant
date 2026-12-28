
import time, json, sys
import duckdb, sqlglot
from sqlglot.errors import ErrorLevel

AS_OF = "DATE '2026-12-28'"

def rule_sql(min_age=55, cls="TimeDeposit", window=30, min_risk=2, cap=2, as_of=AS_OF):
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

def trace_sql(cid, min_age=55, cls="TimeDeposit", window=30, min_risk=2, cap=2, as_of=AS_OF):
    return f"""
SELECT
  date_part('year', age({as_of}, c.birth_date))                 AS age,
  date_part('year', age({as_of}, c.birth_date)) >= {min_age}    AS ok_age,
  (SELECT count(*) FROM holding h JOIN class_closure k ON k.sub = h.product_class AND k.sup = '{cls}'
    WHERE h.customer_id = c.customer_id AND h.maturity_date - {as_of} BETWEEN 0 AND {window}) AS n_witness,
  (SELECT min(h.maturity_date - {as_of}) FROM holding h JOIN class_closure k ON k.sub = h.product_class AND k.sup = '{cls}'
    WHERE h.customer_id = c.customer_id AND h.maturity_date - {as_of} BETWEEN 0 AND {window}) AS nearest_days,
  c.risk_level                                                   AS risk_level,
  c.risk_level < {min_risk}                                      AS excl_risk,
  c.marketing_opt_out                                            AS excl_opt_out,
  (SELECT count(*) FROM contact t WHERE t.customer_id = c.customer_id AND t.channel = 'phone'
     AND t.contact_date > {as_of} - 30)                          AS phone_30d
FROM customer c WHERE c.customer_id = {cid}
"""

CLOSURE = [("TimeDeposit","TimeDeposit"),("LumpSumDeposit","TimeDeposit"),("InstallmentDeposit","TimeDeposit"),
           ("LumpSumDeposit","LumpSumDeposit"),("InstallmentDeposit","InstallmentDeposit"),
           ("WealthProduct","WealthProduct"),("Fund","Fund"),("CreditCard","CreditCard"),("DemandDeposit","DemandDeposit")]

def ddl(con):
    con.execute("CREATE TABLE customer(customer_id BIGINT, birth_date DATE, risk_level INTEGER, marketing_opt_out BOOLEAN)")
    con.execute("CREATE TABLE class_closure(sub VARCHAR, sup VARCHAR)")
    con.execute("CREATE TABLE holding(holding_id BIGINT, customer_id BIGINT, product_class VARCHAR, maturity_date DATE)")
    con.execute("CREATE TABLE contact(contact_id BIGINT, customer_id BIGINT, channel VARCHAR, contact_date DATE)")
    con.executemany("INSERT INTO class_closure VALUES (?,?)", CLOSURE)

out = {}

# ---------- 1. toy semantics ----------
con = duckdb.connect()
ddl(con)
cust = [
 (417,'1970-05-01',3,False),   # 56, expect MATCH
 (1,'1990-01-01',3,False),     # too young
 (2,'1966-01-01',3,False),     # deposit matures in 45d
 (3,'1966-01-01',3,True),      # opted out
 (4,'1966-01-01',None,False),  # risk unknown -> fail closed
 (5,'1966-01-01',3,False),     # 2 phone contacts in 30d
 (6,'1966-01-01',3,False),     # deposit already matured
 (7,'1966-01-01',3,False),     # only wealth product
 (8,'1966-01-01',3,False),     # 1 phone + 3 sms -> MATCH
 (9,'1968-01-01',1,False),     # risk too low
]
con.executemany("INSERT INTO customer VALUES (?,?,?,?)", cust)
hold = [
 (1,417,'LumpSumDeposit','2027-01-25'), (2,1,'LumpSumDeposit','2027-01-25'), (3,2,'LumpSumDeposit','2027-02-11'),
 (4,3,'TimeDeposit','2027-01-07'), (5,4,'TimeDeposit','2027-01-07'), (6,5,'InstallmentDeposit','2027-01-07'),
 (7,6,'TimeDeposit','2026-12-23'), (8,7,'WealthProduct','2027-01-07'), (9,8,'TimeDeposit','2027-01-07'),
 (10,9,'TimeDeposit','2027-01-07'),
]
con.executemany("INSERT INTO holding VALUES (?,?,?,?)", hold)
cont = [(1,5,'phone','2026-12-20'),(2,5,'phone','2026-12-10'),(3,8,'phone','2026-12-20'),(4,8,'sms','2026-12-21'),(5,8,'sms','2026-12-22'),(6,8,'sms','2026-12-23')]
con.executemany("INSERT INTO contact VALUES (?,?,?,?)", cont)
got = sorted(r[0] for r in con.execute(rule_sql()).fetchall())
out["toy_matches"] = got
out["toy_expected"] = [8, 417]
out["toy_pass"] = got == [8, 417]
cols = ["age","ok_age","n_witness","nearest_days","risk_level","excl_risk","excl_opt_out","phone_30d"]
out["toy_trace"] = {cid: dict(zip(cols, con.execute(trace_sql(cid)).fetchone())) for cid in (417, 4, 5, 2)}
con.close()

# ---------- 2. scale ----------
N = int(sys.argv[1]) if len(sys.argv) > 1 else 1_000_000
con = duckdb.connect()
ddl(con)
con.execute("SELECT setseed(0.42)")
t0 = time.perf_counter()
con.execute(f"""INSERT INTO customer
  SELECT i, {AS_OF} - CAST(18*365 + floor(random()*62*365) AS INTEGER),
         CASE WHEN random() < 0.03 THEN NULL ELSE 1 + CAST(floor(random()*5) AS INTEGER) END,
         random() < 0.08
  FROM range(1, {N}+1) t(i)""")
con.execute(f"""INSERT INTO holding
  SELECT i, 1 + CAST(floor(random()*{N}) AS BIGINT),
         (['DemandDeposit','LumpSumDeposit','InstallmentDeposit','WealthProduct','Fund','CreditCard'])[1 + CAST(floor(random()*6) AS INTEGER)],
         {AS_OF} + CAST(floor(random()*750) - 30 AS INTEGER)
  FROM range(1, CAST({N}*2.5 AS BIGINT)+1) t(i)""")
con.execute(f"""INSERT INTO contact
  SELECT i, 1 + CAST(floor(random()*{N}) AS BIGINT),
         (['phone','sms','app'])[1 + CAST(floor(random()*3) AS INTEGER)],
         {AS_OF} - CAST(floor(random()*180) AS INTEGER)
  FROM range(1, {N}*3+1) t(i)""")
out["gen_seconds"] = round(time.perf_counter() - t0, 2)
out["rows"] = {t: con.execute(f"SELECT count(*) FROM {t}").fetchone()[0] for t in ("customer","holding","contact")}
out["threads"] = con.execute("SELECT current_setting('threads')").fetchone()[0]

def timed(sql):
    t = time.perf_counter(); n = len(con.execute(sql).fetchall()); return n, time.perf_counter() - t

n, s = timed(rule_sql()); out["r12_first"] = {"matches": n, "seconds": round(s, 3)}
n, s = timed(rule_sql()); out["r12_second"] = {"matches": n, "seconds": round(s, 3)}

# 100 rule variants
import itertools
classes = ["TimeDeposit","WealthProduct","Fund","LumpSumDeposit","InstallmentDeposit"]
variants = []
for i in range(100):
    variants.append(dict(min_age=30 + (i*7) % 41, cls=classes[i % 5], window=15 + (i*11) % 90, min_risk=1 + i % 4, cap=1 + i % 3))
t = time.perf_counter(); tot = 0; per = []
for v in variants:
    n, s = timed(rule_sql(**v)); tot += n; per.append(s)
out["hundred_rules"] = {"total_seconds": round(time.perf_counter() - t, 2), "total_matches": tot,
                        "min_s": round(min(per), 3), "max_s": round(max(per), 3)}
# single-customer trace latency (no index in DuckDB; scan-based)
ts = []
for cid in (417, 99_999, 500_000, 765_432, 1_000_000)[: 5]:
    cid = min(cid, N)
    t = time.perf_counter(); con.execute(trace_sql(cid)).fetchone(); ts.append(time.perf_counter() - t)
out["trace_ms"] = [round(x*1000, 1) for x in ts]
con.close()

# ---------- 3. dialect transpile ----------
canon = rule_sql()
tp = {}
for d in ["postgres","duckdb","hive","spark","starrocks","doris","oracle","mysql","clickhouse","trino"]:
    try:
        res = sqlglot.transpile(canon, read="duckdb", write=d, unsupported_level=ErrorLevel.RAISE, pretty=False)[0]
        tp[d] = {"ok": True, "sql": res}
    except Exception as e:
        tp[d] = {"ok": False, "err": str(e)[:300]}
out["transpile"] = {k: (v["ok"] if v["ok"] else v["err"]) for k, v in tp.items()}
out["hive_sql"] = tp["hive"].get("sql", "")
out["postgres_sql"] = tp["postgres"].get("sql", "")
out["starrocks_sql"] = tp["starrocks"].get("sql", "")
out["versions"] = {"duckdb": duckdb.__version__, "sqlglot": sqlglot.__version__, "python": sys.version.split()[0]}
print(json.dumps(out, ensure_ascii=False, indent=1, default=str))
