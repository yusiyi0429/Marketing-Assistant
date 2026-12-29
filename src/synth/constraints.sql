-- 装完数据再加外键和索引。Ontop 靠主键和外键消掉多余的连接，少了外键生成的 SQL 会变慢。
ALTER TABLE holding       ADD FOREIGN KEY (customer_id) REFERENCES customer;
ALTER TABLE holding       ADD FOREIGN KEY (product_id)  REFERENCES product;
ALTER TABLE contact       ADD FOREIGN KEY (customer_id) REFERENCES customer;
ALTER TABLE txn           ADD FOREIGN KEY (customer_id) REFERENCES customer;
ALTER TABLE asset_monthly ADD FOREIGN KEY (customer_id) REFERENCES customer;
ALTER TABLE feedback      ADD FOREIGN KEY (customer_id) REFERENCES customer;

CREATE INDEX ON holding (customer_id);
CREATE INDEX ON holding (product_id);
CREATE INDEX ON holding (maturity_date);
CREATE INDEX ON contact (customer_id, channel, contact_date);
CREATE INDEX ON txn (customer_id, kind, txn_date);
CREATE INDEX ON feedback (customer_id);

ANALYZE customer, product, holding, contact, txn, asset_monthly;
