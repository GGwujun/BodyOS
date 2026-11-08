-- 内部测试号/作者号标记。分析指标默认排除,避免一个高频账号把漏斗转化率带偏。
-- 老用户默认 false,不影响现有数据。
ALTER TABLE "User" ADD COLUMN "isInternal" BOOLEAN NOT NULL DEFAULT false;
