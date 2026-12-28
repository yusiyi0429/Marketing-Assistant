
import time, json, sys, duckdb, sqlglot
from sqlglot.errors import ErrorLevel
from common import *
N = 1_000_000
con = duckdb.connect()
con.execute("CREATE TABLE customer(customer_id BIGINT, birth_date DATE, risk_level INTEGER, marketing_opt_out BOOLEAN)")
con.execute("CREATE TABLE class_closure(sub VARCHAR, sup VARCHAR)")
con.execute("CREATE TABLE holding(holding_id BIGINT, customer_id BIGINT, product_class VARCHAR, maturity_date DATE)")
con.execute("CREATE TABLE contact(contact_id BIGINT, customer_id BIGINT, channel VARCHAR, contact_date DATE)")
con.executemany("INSERT INTO class_closure VALUES (?,?)", CLOSURE)
con.execute("SELECT setseed(0.42)")
con.execute(f"""INSERT INTO customer SELECT i, {AS_OF} - CAST(18*365 + floor(random()*62*365) AS INTEGER),
  CASE WHEN random() < 0.03 THEN NULL ELSE 1 + CAST(floor(random()*5) AS INTEGER) END, random() < 0.08 FROM range(1, {N}+1) t(i)""")
con.execute(f"""INSERT INTO holding SELECT i, 1 + CAST(floor(random()*{N}) AS BIGINT),
  (['DemandDeposit','LumpSumDeposit','InstallmentDeposit','WealthProduct','Fund','CreditCard'])[1 + CAST(floor(random()*6) AS INTEGER)],
  {AS_OF} + CAST(floor(random()*750) - 30 AS INTEGER) FROM range(1, CAST({N}*2.5 AS BIGINT)+1) t(i)""")
con.execute(f"""INSERT INTO contact SELECT i, 1 + CAST(floor(random()*{N}) AS BIGINT),
  (['phone','sms','app'])[1 + CAST(floor(random()*3) AS INTEGER)], {AS_OF} - CAST(floor(random()*180) AS INTEGER) FROM range(1, {N}*3+1) t(i)""")
out = {}
diffs = 0; checked = 0
for v in VARIANTS[:20] + [dict()]:
    a = set(r[0] for r in con.execute(rule_fn(**v)).fetchall()); b = set(r[0] for r in con.execute(rule_folded(**v)).fetchall())
    checked += 1; diffs += len(a ^ b)
out["fn_vs_folded"] = {"rules_checked": checked, "symmetric_diff_rows": diffs}
t = time.perf_counter(); tot = 0
for v in VARIANTS: tot += len(con.execute(rule_folded(**v)).fetchall())
out["duckdb_100_rules_folded_s"] = round(time.perf_counter() - t, 2); out["duckdb_total_matches"] = tot
tp = {}
for d in ["postgres","hive","spark","starrocks","doris","oracle","mysql","clickhouse","trino"]:
    try:
        tp[d] = sqlglot.transpile(rule_folded(), read="duckdb", write=d, unsupported_level=ErrorLevel.RAISE)[0]
    except Exception as e:
        tp[d] = "ERR " + str(e)[:200]
out["transpile_folded"] = {k: (not v.startswith("ERR")) for k, v in tp.items()}
out["hive"] = tp["hive"]; out["oracle"] = tp["oracle"]; out["starrocks"] = tp["starrocks"]
print(json.dumps(out, ensure_ascii=False, indent=1, default=str))
