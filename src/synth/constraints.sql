-- 装完数据再加外键和索引。Ontop 靠主键和外键消掉多余的连接，少了外键生成的 SQL 会变慢。
ALTER TABLE customer      ADD FOREIGN KEY (manager_id)  REFERENCES manager;
ALTER TABLE holding       ADD FOREIGN KEY (customer_id) REFERENCES customer;
ALTER TABLE holding       ADD FOREIGN KEY (product_id)  REFERENCES product;
ALTER TABLE contact       ADD FOREIGN KEY (customer_id) REFERENCES customer;
ALTER TABLE txn           ADD FOREIGN KEY (customer_id) REFERENCES customer;
ALTER TABLE asset_monthly ADD FOREIGN KEY (customer_id) REFERENCES customer;
ALTER TABLE feedback      ADD FOREIGN KEY (customer_id) REFERENCES customer;
ALTER TABLE appointment   ADD FOREIGN KEY (customer_id) REFERENCES customer;
ALTER TABLE inquiry       ADD FOREIGN KEY (customer_id) REFERENCES customer;
ALTER TABLE inquiry       ADD FOREIGN KEY (product_id)  REFERENCES product;

CREATE INDEX ON customer (manager_id);
CREATE INDEX ON holding (customer_id);
CREATE INDEX ON holding (product_id);
CREATE INDEX ON holding (maturity_date);
CREATE INDEX ON contact (customer_id, channel, contact_date);
CREATE INDEX ON txn (customer_id, kind, txn_date);
CREATE INDEX ON feedback (customer_id);
CREATE INDEX ON appointment (customer_id);
CREATE INDEX ON inquiry (customer_id);

ANALYZE manager, customer, product, holding, contact, txn, asset_monthly;
