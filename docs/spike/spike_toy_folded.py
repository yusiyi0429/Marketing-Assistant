
import json, duckdb
from common import *
con = duckdb.connect()
con.execute("CREATE TABLE customer(customer_id BIGINT, birth_date DATE, risk_level INTEGER, marketing_opt_out BOOLEAN)")
con.execute("CREATE TABLE class_closure(sub VARCHAR, sup VARCHAR)")
con.execute("CREATE TABLE holding(holding_id BIGINT, customer_id BIGINT, product_class VARCHAR, maturity_date DATE)")
con.execute("CREATE TABLE contact(contact_id BIGINT, customer_id BIGINT, channel VARCHAR, contact_date DATE)")
con.executemany("INSERT INTO class_closure VALUES (?,?)", CLOSURE)
con.executemany("INSERT INTO customer VALUES (?,?,?,?)", [
 (417,'1970-05-01',3,False), (1,'1990-01-01',3,False), (2,'1966-01-01',3,False), (3,'1966-01-01',3,True),
 (4,'1966-01-01',None,False), (5,'1966-01-01',3,False), (6,'1966-01-01',3,False), (7,'1966-01-01',3,False),
 (8,'1966-01-01',3,False), (9,'1968-01-01',1,False)])
con.executemany("INSERT INTO holding VALUES (?,?,?,?)", [
 (1,417,'LumpSumDeposit','2027-01-25'), (2,1,'LumpSumDeposit','2027-01-25'), (3,2,'LumpSumDeposit','2027-02-11'),
 (4,3,'TimeDeposit','2027-01-07'), (5,4,'TimeDeposit','2027-01-07'), (6,5,'InstallmentDeposit','2027-01-07'),
 (7,6,'TimeDeposit','2026-12-23'), (8,7,'WealthProduct','2027-01-07'), (9,8,'TimeDeposit','2027-01-07'), (10,9,'TimeDeposit','2027-01-07')])
con.executemany("INSERT INTO contact VALUES (?,?,?,?)", [
 (1,5,'phone','2026-12-20'),(2,5,'phone','2026-12-10'),(3,8,'phone','2026-12-20'),(4,8,'sms','2026-12-21'),(5,8,'sms','2026-12-22'),(6,8,'sms','2026-12-23')])
got = sorted(r[0] for r in con.execute(rule_folded()).fetchall())
cols = ["birth_date","ok_age","n_witness","nearest_maturity","risk_level","excl_risk","excl_opt_out","phone_30d"]
tr = {cid: dict(zip(cols, con.execute(trace_sql(cid)).fetchone())) for cid in (417, 4, 5)}
# match set must equal the set of customers whose trace evaluates to true (fail-closed on unknown exclusions)
def trace_true(t):
    excl = None if (t["excl_risk"] is None or t["excl_opt_out"] is None) and not (t["excl_risk"] or t["excl_opt_out"] or t["phone_30d"] >= 2) else bool(t["excl_risk"] or t["excl_opt_out"] or t["phone_30d"] >= 2)
    return bool(t["ok_age"]) and t["n_witness"] > 0 and excl is False
via_trace = sorted(cid for (cid,) in con.execute("SELECT customer_id FROM customer").fetchall()
                   if trace_true(dict(zip(cols, con.execute(trace_sql(cid)).fetchone()))))
print(json.dumps({"folded_matches": got, "expected": [8, 417], "pass": got == [8, 417], "via_trace": via_trace, "match_equals_trace": got == via_trace, "trace": tr}, ensure_ascii=False, indent=1, default=str))
