-- 用户行为/漏斗分析(只读)。2026-10-30 首次成稿,口径来自当时的一次排查。
--
-- 运行方式(本机直连生产库,只读):
--   ssh -i ~/.ssh/sigmx_deploy_47_115_144_24.pem root@47.115.144.24 \
--     'PGPASSWORD=$(cat /root/.bodyos_db_pass) /www/server/pgsql/bin/psql -h 127.0.0.1 -U bodyos -d bodyos -P pager=off' \
--     < server/scripts/analytics-funnel.sql
--
-- 口径说明:
--   「记录日」= 当天在 FoodLog/ActivityRecord/BodyMeasurement/WaterLog/SleepLog/TrainingDoc
--   任一表有动作(TrainingDoc/WaterLog/SleepLog 用 updatedAt,代表客户端有写入);
--   「打开过」= 当天有 AnalyticsEvent。两者都按 Asia/Shanghai 分日。
--   2026-10-30 起另有 app_launch(带 scene 场景归因)/session_end(停留秒数)/
--   onboarding_step(引导步骤)/login(服务端落的活跃分母)四个事件可分析。
--   2026-11-08 起 User.isInternal 标记内部号。下面的口径没有自动排除它们,
--   跑完第 0 节后把内部号 userId 记下来,在需要人看的漏斗里手工加
--   `AND "userId" NOT IN (...)`,否则作者自己的测试量会把转化率抬得很高。

\echo === 0. 内部号(分析时默认排除) ===
SELECT id, nickname, "isInternal" FROM "User"
WHERE "isInternal" = true OR id IN (SELECT id FROM "User" WHERE nickname LIKE '%测试%')
ORDER BY "createdAt";

\echo === 1. 用户总览 ===
SELECT count(*) AS 总用户,
       count(*) FILTER (WHERE openid IS NOT NULL) AS 微信注册,
       count(*) FILTER (WHERE "createdAt" > now()-interval '7 days') AS 近7天新增
FROM "User";

\echo === 2. 活跃窗口(近7/14/30天) ===
WITH rd AS (
  SELECT "userId", ("loggedAt" AT TIME ZONE 'Asia/Shanghai')::date d FROM "FoodLog"
  UNION SELECT "userId", ("startedAt" AT TIME ZONE 'Asia/Shanghai')::date FROM "ActivityRecord"
  UNION SELECT "userId", ("measuredAt" AT TIME ZONE 'Asia/Shanghai')::date FROM "BodyMeasurement"
  UNION SELECT "userId", ("updatedAt" AT TIME ZONE 'Asia/Shanghai')::date FROM "WaterLog"
  UNION SELECT "userId", ("updatedAt" AT TIME ZONE 'Asia/Shanghai')::date FROM "SleepLog"
  UNION SELECT "userId", ("updatedAt" AT TIME ZONE 'Asia/Shanghai')::date FROM "TrainingDoc"
), ad AS (
  SELECT "userId", ("occurredAt" AT TIME ZONE 'Asia/Shanghai')::date d FROM "AnalyticsEvent"
)
SELECT '打开过App' 口径,
  count(DISTINCT "userId") FILTER (WHERE d > current_date-7) AS 近7天,
  count(DISTINCT "userId") FILTER (WHERE d > current_date-14) AS 近14天,
  count(DISTINCT "userId") FILTER (WHERE d > current_date-30) AS 近30天
FROM ad
UNION ALL
SELECT '记过数据',
  count(DISTINCT "userId") FILTER (WHERE d > current_date-7),
  count(DISTINCT "userId") FILTER (WHERE d > current_date-14),
  count(DISTINCT "userId") FILTER (WHERE d > current_date-30)
FROM rd;

\echo === 3. 每周记录人数(近6周) ===
WITH rd AS (
  SELECT "userId", ("loggedAt" AT TIME ZONE 'Asia/Shanghai')::date d FROM "FoodLog"
  UNION SELECT "userId", ("startedAt" AT TIME ZONE 'Asia/Shanghai')::date FROM "ActivityRecord"
  UNION SELECT "userId", ("measuredAt" AT TIME ZONE 'Asia/Shanghai')::date FROM "BodyMeasurement"
  UNION SELECT "userId", ("updatedAt" AT TIME ZONE 'Asia/Shanghai')::date FROM "WaterLog"
  UNION SELECT "userId", ("updatedAt" AT TIME ZONE 'Asia/Shanghai')::date FROM "SleepLog"
  UNION SELECT "userId", ("updatedAt" AT TIME ZONE 'Asia/Shanghai')::date FROM "TrainingDoc"
)
SELECT to_char(date_trunc('week', d),'MM-DD') AS 周一起始,
       count(DISTINCT "userId") AS 记录人数,
       count(*) AS 记录人次
FROM rd
WHERE d > current_date-42
GROUP BY 1 ORDER BY 1;

\echo === 4. 核心漏斗:注册→打开→引导→首记录(全量用户) ===
WITH rd AS (
  SELECT "userId", ("loggedAt" AT TIME ZONE 'Asia/Shanghai')::date d FROM "FoodLog"
  UNION SELECT "userId", ("startedAt" AT TIME ZONE 'Asia/Shanghai')::date FROM "ActivityRecord"
  UNION SELECT "userId", ("measuredAt" AT TIME ZONE 'Asia/Shanghai')::date FROM "BodyMeasurement"
  UNION SELECT "userId", ("updatedAt" AT TIME ZONE 'Asia/Shanghai')::date FROM "WaterLog"
  UNION SELECT "userId", ("updatedAt" AT TIME ZONE 'Asia/Shanghai')::date FROM "SleepLog"
  UNION SELECT "userId", ("updatedAt" AT TIME ZONE 'Asia/Shanghai')::date FROM "TrainingDoc"
)
SELECT
  (SELECT count(*) FROM "User") AS 注册,
  (SELECT count(DISTINCT "userId") FROM "AnalyticsEvent") AS 打开过,
  (SELECT count(DISTINCT "userId") FROM "AnalyticsEvent" WHERE name='onboarding_start') AS 引导开始,
  (SELECT count(DISTINCT "userId") FROM "AnalyticsEvent" WHERE name='onboarding_complete') AS 引导完成,
  (SELECT count(DISTINCT "userId") FROM rd) AS 记过数据,
  (SELECT count(DISTINCT "userId") FROM rd
    WHERE EXISTS (SELECT 1 FROM "Goal" g WHERE g."userId"=rd."userId" AND g."isActive")) AS 有活跃目标且记过;

\echo === 5. 引导死在第几步(onboarding_step 按用户到达最深一步) ===
WITH deepest AS (
  SELECT "userId", max((props->>'to')::int) AS 最深步骤
  FROM "AnalyticsEvent" WHERE name='onboarding_step'
  GROUP BY 1
)
SELECT 最深步骤,
       count(*) AS 人数,
       count(*) FILTER (WHERE EXISTS (
         SELECT 1 FROM "AnalyticsEvent" e
         WHERE e."userId"=deepest."userId" AND e.name='onboarding_complete')) AS 其中完成
FROM deepest GROUP BY 1 ORDER BY 1;

\echo === 6. 启动来源(2026-10-30 起,app_launch 的 ch 字段) ===
SELECT props->>'ch' AS 来源, count(*) AS 次数, count(DISTINCT "userId") AS 人数
FROM "AnalyticsEvent" WHERE name='app_launch'
GROUP BY 1 ORDER BY 2 DESC;

\echo === 7. 零记录用户:走到了哪(事件足迹) ===
WITH rd AS (
  SELECT "userId", ("loggedAt" AT TIME ZONE 'Asia/Shanghai')::date d FROM "FoodLog"
  UNION SELECT "userId", ("startedAt" AT TIME ZONE 'Asia/Shanghai')::date FROM "ActivityRecord"
  UNION SELECT "userId", ("measuredAt" AT TIME ZONE 'Asia/Shanghai')::date FROM "BodyMeasurement"
  UNION SELECT "userId", ("updatedAt" AT TIME ZONE 'Asia/Shanghai')::date FROM "WaterLog"
  UNION SELECT "userId", ("updatedAt" AT TIME ZONE 'Asia/Shanghai')::date FROM "SleepLog"
  UNION SELECT "userId", ("updatedAt" AT TIME ZONE 'Asia/Shanghai')::date FROM "TrainingDoc"
), zero AS (
  SELECT u.id, u."createdAt" FROM "User" u
  WHERE NOT EXISTS (SELECT 1 FROM rd WHERE rd."userId"=u.id)
), ev AS (
  SELECT e."userId", e.name, e."occurredAt" FROM "AnalyticsEvent" e
  WHERE e."userId" IN (SELECT id FROM zero)
)
SELECT to_char(z."createdAt",'MM-DD HH24:MI') 注册,
  (SELECT count(*) FROM ev WHERE ev."userId"=z.id) 事件数,
  (SELECT count(*) FROM ev WHERE ev."userId"=z.id AND name='onboarding_complete') 引导完成,
  to_char((SELECT max("occurredAt") FROM ev WHERE ev."userId"=z.id)-z."createdAt",'MI"分"') 停留,
  (SELECT string_agg(DISTINCT name,',') FROM ev WHERE ev."userId"=z.id) 走过的事件
FROM zero z ORDER BY z."createdAt";

\echo === 8. 逐用户:连续记录天数/连续周数(运营盯人用) ===
WITH rd AS (
  SELECT "userId", ("loggedAt" AT TIME ZONE 'Asia/Shanghai')::date d FROM "FoodLog"
  UNION SELECT "userId", ("startedAt" AT TIME ZONE 'Asia/Shanghai')::date FROM "ActivityRecord"
  UNION SELECT "userId", ("measuredAt" AT TIME ZONE 'Asia/Shanghai')::date FROM "BodyMeasurement"
  UNION SELECT "userId", ("updatedAt" AT TIME ZONE 'Asia/Shanghai')::date FROM "WaterLog"
  UNION SELECT "userId", ("updatedAt" AT TIME ZONE 'Asia/Shanghai')::date FROM "SleepLog"
  UNION SELECT "userId", ("updatedAt" AT TIME ZONE 'Asia/Shanghai')::date FROM "TrainingDoc"
), days AS (
  SELECT DISTINCT "userId", d FROM rd
), islands AS (
  SELECT "userId", d, d - (row_number() OVER (PARTITION BY "userId" ORDER BY d))::int AS grp FROM days
), runs AS (
  SELECT "userId", min(d) s, max(d) e, count(*) len FROM islands GROUP BY "userId", grp
), cur AS (
  SELECT r."userId", r.len FROM runs r
  JOIN (SELECT "userId", max(e) me FROM runs GROUP BY "userId") m
    ON m."userId"=r."userId" AND m.me=r.e
  WHERE r.e >= current_date-1
), wks AS (
  SELECT DISTINCT "userId", date_trunc('week', d)::date w FROM days
), wislands AS (
  SELECT "userId", w, w - (row_number() OVER (PARTITION BY "userId" ORDER BY w))::int * 7 AS grp FROM wks
), wruns AS (
  SELECT "userId", max(w) mw, count(*) len FROM wislands GROUP BY "userId", grp
), wcur AS (
  SELECT r."userId", r.len FROM wruns r
  JOIN (SELECT "userId", max(mw) mm FROM wruns GROUP BY "userId") m
    ON m."userId"=r."userId" AND m.mm=r.mw
  WHERE r.mw >= (date_trunc('week', current_date)::date - 7)
)
SELECT u."nickname" 昵称, u."createdAt"::date 注册,
  (SELECT count(*) FROM days dd WHERE dd."userId"=u.id) 累计记录天数,
  (SELECT count(*) FROM days dd WHERE dd."userId"=u.id AND dd.d>current_date-7) 近7天记录,
  (SELECT max(d) FROM days dd WHERE dd."userId"=u.id) 最后记录,
  COALESCE((SELECT len FROM cur WHERE cur."userId"=u.id),0) 当前连续天数,
  COALESCE((SELECT len FROM wcur WHERE wcur."userId"=u.id),0) 当前连续周数,
  (SELECT count(*) FROM wks WHERE wks."userId"=u.id) 记录过的周数
FROM "User" u ORDER BY u."createdAt";
