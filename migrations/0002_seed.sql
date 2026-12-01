INSERT INTO roles (code, name) VALUES
 ('SUPER_ADMIN','Super Admin'),('ADMIN','Admin'),('ACCOUNTANT','Accountant'),('STAFF','Staff');

-- Chart of accounts (system accounts; control accounts hold party subledgers)
INSERT INTO chart_of_accounts (code,name,type,subtype,is_control,is_system) VALUES
 ('1010','Main Cash','asset','cash',0,0),
 ('1020','Office Cash','asset','cash',0,0),
 ('1110','Bank Account 1','asset','bank',0,0),
 ('1200','Accounts Receivable - Agents','asset','receivable',1,1),
 ('1210','Accounts Receivable - Customers','asset','receivable',1,1),
 ('1900','Other Assets','asset','other_asset',0,0),
 ('2100','Accounts Payable - Suppliers','liability','payable',1,1),
 ('2110','Accounts Payable - Agents (refunds/advances)','liability','payable',1,1),
 ('2900','Other Liabilities','liability','other_liability',0,0),
 ('3100','Owner Capital','equity','capital',0,1),
 ('3200','Retained Earnings','equity','retained_earnings',0,1),
 ('3900','Opening Balance Equity','equity','capital',0,1),
 ('4100','Ticket Revenue','revenue','revenue',0,0),
 ('4200','Commission Income','revenue','revenue',0,0),
 ('4300','Visa Service Income','revenue','revenue',0,0),
 ('4400','Umrah Service Income','revenue','revenue',0,0),
 ('4500','Service Charges','revenue','revenue',0,0),
 ('4900','Other Revenue','revenue','revenue',0,0),
 ('5100','Office Rent','expense','expense',0,0),
 ('5200','Salaries','expense','expense',0,0),
 ('5300','Electricity','expense','expense',0,0),
 ('5400','Internet','expense','expense',0,0),
 ('5500','Marketing','expense','expense',0,0),
 ('5600','Operational Expenses','expense','expense',0,0),
 ('5700','Transport','expense','expense',0,0),
 ('5800','Office Supplies','expense','expense',0,0),
 ('5900','Other Expenses','expense','expense',0,0),
 ('5950','Cost of Services (Supplier Purchases)','expense','expense',0,1);

INSERT INTO cash_accounts (name, account_id) SELECT 'Main Cash', id FROM chart_of_accounts WHERE code='1010';
INSERT INTO cash_accounts (name, account_id) SELECT 'Office Cash', id FROM chart_of_accounts WHERE code='1020';
INSERT INTO bank_accounts (name, kind, account_id) SELECT 'Bank Account 1', 'bank', id FROM chart_of_accounts WHERE code='1110';

-- The single pooled walk-in customer record
INSERT INTO customers (code, name, is_walkin_pool) VALUES ('CUS-0001','Walk-in Customers',1);
INSERT INTO number_sequences (kind, fy, last_value) VALUES ('CU','',1);

INSERT INTO settings (key, value) VALUES
 ('company_name','TABEER TRAVEL & TOURS'),
 ('app_name','TABEER ACCOUNTING'),
 ('currency','PKR'),
 ('fy_start_month','7');
