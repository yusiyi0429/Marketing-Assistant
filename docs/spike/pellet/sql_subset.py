# 在前 n 个客户的子集上跑手写 SQL，给 M5 对照实验提供同规模的参照。
# 用法（在 docs/spike/ 目录下）：uv run --no-project --with 'psycopg[binary]' python pellet/sql_subset.py <socket_dir> <port> <n>
import json, os, sys, time
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import psycopg
from common import *

sock, port, n = sys.argv[1], sys.argv[2], int(sys.argv[3])
s = f"s{n}"
out: dict = {"n": n}
with psycopg.connect(host=sock, port=port, user="spike", dbname="postgres", autocommit=True) as con:
    cur = con.cursor()
    cur.execute(f"DROP SCHEMA IF EXISTS {s} CASCADE")
    cur.execute(f"CREATE SCHEMA {s}")
    cur.execute(f"SET search_path = {s}")
    cur.execute(f"CREATE TABLE customer AS SELECT * FROM public.customer WHERE customer_id <= {n}")
    cur.execute("ALTER TABLE customer ADD PRIMARY KEY (customer_id)")
    cur.execute(f"CREATE TABLE holding AS SELECT * FROM public.holding WHERE customer_id <= {n}")
    cur.execute(f"CREATE TABLE contact AS SELECT * FROM public.contact WHERE customer_id <= {n}")
    cur.execute("CREATE TABLE class_closure AS SELECT * FROM public.class_closure")
    cur.execute("CREATE INDEX ON holding(customer_id)")
    cur.execute("CREATE INDEX ON holding(maturity_date)")
    cur.execute("CREATE INDEX ON contact(customer_id, channel, contact_date)")
    cur.execute("ANALYZE")
    best, m = float("inf"), 0
    for _ in range(3):
        t = time.perf_counter(); m = len(cur.execute(rule_folded()).fetchall())
        best = min(best, time.perf_counter() - t)
    out["r12"] = {"matches": m, "seconds": round(best, 4)}
    cur.execute("CREATE TABLE match(customer_id BIGINT, rule_id INT)")
    t = time.perf_counter()
    for i, v in enumerate(VARIANTS):
        cur.execute("INSERT INTO match SELECT q.customer_id, %s FROM (" + rule_folded(**v) + ") q", (i,))
    out["materialise_100_rules_s"] = round(time.perf_counter() - t, 3)
    out["match_rows"] = cur.execute("SELECT count(*) FROM match").fetchone()[0]
    out["same_as_full_run"] = cur.execute(f"SELECT count(*) FROM (SELECT * FROM match EXCEPT SELECT * FROM public.match WHERE customer_id <= {n}) d").fetchone()[0] == 0
print(json.dumps(out))
