
import time, json, sys, psycopg
from common import *
sock, port = sys.argv[1], sys.argv[2]
out = {}
with psycopg.connect(host=sock, port=port, user="spike", dbname="postgres", autocommit=True) as con:
    cur = con.cursor()
    out["version"] = cur.execute("SHOW server_version").fetchone()[0]
    out["settings"] = {k: cur.execute(f"SHOW {k}").fetchone()[0] for k in ("shared_buffers","work_mem","max_parallel_workers_per_gather","jit")}
    cur.execute("CREATE TABLE customer(customer_id BIGINT PRIMARY KEY, birth_date DATE, risk_level INTEGER, marketing_opt_out BOOLEAN)")
    cur.execute("CREATE TABLE class_closure(sub TEXT, sup TEXT)")
    cur.execute("CREATE TABLE holding(holding_id BIGINT, customer_id BIGINT, product_class TEXT, maturity_date DATE)")
    cur.execute("CREATE TABLE contact(contact_id BIGINT, customer_id BIGINT, channel TEXT, contact_date DATE)")
    cur.executemany("INSERT INTO class_closure VALUES (%s,%s)", CLOSURE)
    t0 = time.perf_counter()
    cur.execute("SELECT setseed(0.42)")
    cur.execute("""INSERT INTO customer SELECT i, DATE '2026-12-28' - (18*365 + floor(random()*62*365))::int,
        CASE WHEN random() < 0.03 THEN NULL ELSE 1 + floor(random()*5)::int END, random() < 0.08 FROM generate_series(1, 1000000) i""")
    cur.execute("""INSERT INTO holding SELECT i, 1 + floor(random()*1000000)::bigint,
        (ARRAY['DemandDeposit','LumpSumDeposit','InstallmentDeposit','WealthProduct','Fund','CreditCard'])[1 + floor(random()*6)::int],
        DATE '2026-12-28' + (floor(random()*750) - 30)::int FROM generate_series(1, 2500000) i""")
    cur.execute("""INSERT INTO contact SELECT i, 1 + floor(random()*1000000)::bigint,
        (ARRAY['phone','sms','app'])[1 + floor(random()*3)::int], DATE '2026-12-28' - floor(random()*180)::int FROM generate_series(1, 3000000) i""")
    cur.execute("CREATE INDEX ON holding(customer_id)")
    cur.execute("CREATE INDEX ON holding(maturity_date)")
    cur.execute("CREATE INDEX ON contact(customer_id, channel, contact_date)")
    cur.execute("ANALYZE")
    out["load_index_seconds"] = round(time.perf_counter() - t0, 1)
    def timed(sql):
        t = time.perf_counter(); n = len(cur.execute(sql).fetchall()); return n, time.perf_counter() - t
    n, s = timed(rule_fn());      out["r12_fn"] = {"matches": n, "seconds": round(s, 3)}
    n, s = timed(rule_fn());      out["r12_fn_2"] = {"matches": n, "seconds": round(s, 3)}
    n, s = timed(rule_folded());  out["r12_folded"] = {"matches": n, "seconds": round(s, 3)}
    n, s = timed(rule_folded());  out["r12_folded_2"] = {"matches": n, "seconds": round(s, 3)}
    a = set(r[0] for r in cur.execute(rule_fn()).fetchall()); b = set(r[0] for r in cur.execute(rule_folded()).fetchall())
    out["fn_vs_folded_diff"] = len(a ^ b)
    t = time.perf_counter(); tot = 0; per = []
    for v in VARIANTS:
        n, s = timed(rule_folded(**v)); tot += n; per.append(s)
    out["hundred_rules_folded"] = {"total_seconds": round(time.perf_counter() - t, 1), "total_matches": tot, "min_s": round(min(per), 3), "max_s": round(max(per), 3)}
    t = time.perf_counter(); per = []
    for v in VARIANTS[:20]:
        n, s = timed(rule_fn(**v)); per.append(s)
    out["twenty_rules_fn"] = {"total_seconds": round(time.perf_counter() - t, 1), "max_s": round(max(per), 3)}
    # materialise: INSERT ... SELECT for all 100 rules into a match table
    cur.execute("CREATE TABLE match(customer_id BIGINT, rule_id INT)")
    t = time.perf_counter()
    for i, v in enumerate(VARIANTS):
        cur.execute("INSERT INTO match SELECT q.customer_id, %s FROM (" + rule_folded(**v) + ") q", (i,))
    out["materialise_100_rules_s"] = round(time.perf_counter() - t, 1)
    out["match_rows"] = cur.execute("SELECT count(*) FROM match").fetchone()[0]
    # online: single customer, all 100 rules' trace queries
    lat = []
    for cid in (417, 99999, 500000, 765432, 1000000):
        t = time.perf_counter()
        for v in VARIANTS:
            cur.execute(trace_sql(cid, **v)).fetchone()
        lat.append((time.perf_counter() - t) * 1000)
    out["online_100_rules_one_customer_ms"] = [round(x, 1) for x in lat]
    one = []
    for cid in (417, 99999, 500000):
        t = time.perf_counter(); cur.execute(trace_sql(cid)).fetchone(); one.append((time.perf_counter() - t) * 1000)
    out["online_single_trace_ms"] = [round(x, 2) for x in one]
    out["explain_r12"] = [r[0] for r in cur.execute("EXPLAIN " + rule_folded()).fetchall()][:14]
print(json.dumps(out, ensure_ascii=False, indent=1, default=str))
