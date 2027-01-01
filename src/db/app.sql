-- 运行数据，各表的用途见 docs/implementation-plan.md 第 5.2 节。
-- 每次 stack:up 都会执行，所以都写成 IF NOT EXISTS。旧库缺的列和表在最后补。
CREATE SCHEMA IF NOT EXISTS app;

-- 当前这份合成数据是怎么生成的。只有一行。
CREATE TABLE IF NOT EXISTS app.dataset_info (
  as_of        DATE        NOT NULL,
  seed         INTEGER     NOT NULL,
  customers    INTEGER     NOT NULL,
  generated_at TIMESTAMPTZ NOT NULL
);

-- 数据质量检查的结果，每次运行一批，run_at 相同。
CREATE TABLE IF NOT EXISTS app.dq_result (
  run_at      TIMESTAMPTZ NOT NULL,
  check_name  TEXT        NOT NULL,
  table_name  TEXT        NOT NULL,
  column_name TEXT        NOT NULL,
  status      TEXT        NOT NULL,
  total_rows  BIGINT      NOT NULL,
  bad_rows    BIGINT      NOT NULL,
  detail      TEXT,
  PRIMARY KEY (run_at, check_name)
);

-- 一次发布：本体文件和口径文件的快照。内容相同的只存一份。
CREATE TABLE IF NOT EXISTS app.rule_release (
  release_id   INTEGER     PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  content_hash TEXT        NOT NULL UNIQUE,
  files        JSONB       NOT NULL,                   -- 路径到全文
  created_by   TEXT,                                   -- 经办。第一个发布由 stack:up 存，经办和复核是空的
  reviewed_by  TEXT CHECK (reviewed_by <> created_by), -- 复核
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  against      INTEGER     REFERENCES app.rule_release, -- 在页面上提交时正在运行的发布，改动和人数都和它比。命令行存的是空的
  counts       JSONB                                   -- 提交时算的人数变化，见 src/platform/moves.ts 的 Counted；2027-01-01 以前是一个数组，只有活动的
);

-- 正在运行的发布和基准日。最多一行，切换期间锁着。
CREATE TABLE IF NOT EXISTS app.active_run (
  only_row   BOOLEAN PRIMARY KEY DEFAULT true CHECK (only_row),
  release_id INTEGER NOT NULL REFERENCES app.rule_release,
  as_of      DATE    NOT NULL
);

-- 一次批量运行。同一个发布和基准日只留一条，重跑就覆盖。
CREATE TABLE IF NOT EXISTS app.batch_run (
  run_id      INTEGER     PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  release_id  INTEGER     NOT NULL REFERENCES app.rule_release,
  as_of       DATE        NOT NULL,
  started_at  TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ NOT NULL,
  counts      JSONB       NOT NULL,                    -- 各活动的人数
  checksum    TEXT        NOT NULL,                    -- 这次写进 app.match 的内容的校验和
  UNIQUE (release_id, as_of)
);

-- 批量圈客的结果，是排序和互斥之前的全量。
-- 不声明外键：一次写入上百万行，逐行检查太慢；customer 表每次重新生成数据时还要整个删掉。
CREATE TABLE IF NOT EXISTS app.match (
  run_id       INTEGER NOT NULL,
  campaign     TEXT    NOT NULL,
  customer_id  BIGINT  NOT NULL,
  rule_id      TEXT    NOT NULL,
  rule_version INTEGER NOT NULL,
  PRIMARY KEY (run_id, campaign, customer_id)
);

-- 每次模型调用一行，失败的也记，那时没有 token 数和费用。
CREATE TABLE IF NOT EXISTS app.llm_call (
  call_id           INTEGER     PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  purpose           TEXT        NOT NULL,                   -- 用在哪里，例如 draft
  model             TEXT        NOT NULL,                   -- 请求里写的模型名
  fingerprint       TEXT,                                   -- 接口返回的服务端配置标识。模型名不变、底层版本换过，靠它和时间对照
  started_at        TIMESTAMPTZ NOT NULL,
  duration_ms       INTEGER     NOT NULL,
  cache_hit_tokens  INTEGER,
  cache_miss_tokens INTEGER,
  output_tokens     INTEGER,                                -- 含思考
  reasoning_tokens  INTEGER,
  cost_usd          NUMERIC,                                -- 按调用当时的价格算
  error             TEXT
);

-- 管本体的人。签入的客户经理不在这里，在业务表 manager。这三位是编的，要加人就往里插一行。
CREATE TABLE IF NOT EXISTS app.operator (
  operator_id TEXT PRIMARY KEY,                       -- 工号
  name        TEXT NOT NULL
);
INSERT INTO app.operator VALUES ('1001', '林晓'), ('1002', '周宁'), ('1003', '陈默') ON CONFLICT DO NOTHING;

-- 一次谈话。客户经理和客户都只存在这里，后面的请求和工具都只认会话号。
-- 两样都不声明外键：customer 和 manager 每次重新生成数据时要整个删掉。
CREATE TABLE IF NOT EXISTS app.session (
  session_id  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id BIGINT      NOT NULL,
  operator_id TEXT,                                   -- 客户经理的工号，见 manager。2026-12-30 以前的会话没有记，是空的
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  kind        TEXT,                                   -- 哪一种谈话：inquiry 客户来问，outreach 主动联系。M8 第 4 步以前输入客户号的是空的，当作 inquiry
  campaign    TEXT,                                   -- 从哪个活动的名单来的，不是从名单来的是空的
  needs       JSONB                                   -- 客户的三样需要，见 src/api.ts 的 Needs。页面和助手填的是同一份，没有填过的是空的
);

-- 会话里的消息，照模型接口的格式存，下一轮原样接着发。
CREATE TABLE IF NOT EXISTS app.message (
  session_id  UUID        NOT NULL REFERENCES app.session,
  seq         INTEGER     NOT NULL,                   -- 从 1 起。两个请求同时答一个会话时，后存的会撞上主键
  body        JSONB       NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- 下面几列只有给客户经理看的回复才有
  fixed       TEXT,                                   -- 用了固定话术的原因，模型写的是空的
  model       TEXT,                                   -- 没有调模型的是空的
  drafts      JSONB,                                  -- 模型写过的每一稿，和出口检查报出的问题
  duration_ms INTEGER,                                -- 从收到请求到有了回复
  proposals   JSONB,                                  -- 助手提议的动作，等客户经理确认
  PRIMARY KEY (session_id, seq)
);

-- 每次推荐一行。用它的发布号和基准日重新评估，证据应当相同。
CREATE TABLE IF NOT EXISTS app.recommendation (
  recommendation_id INTEGER     PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  session_id        UUID        NOT NULL REFERENCES app.session,
  customer_id       BIGINT      NOT NULL,
  as_of             DATE        NOT NULL,
  release_id        INTEGER     NOT NULL REFERENCES app.rule_release,
  items             JSONB       NOT NULL,             -- 展示的活动，带逐条件的证据
  suppressed        JSONB       NOT NULL,             -- 能联系但没有推的活动和原因
  reply_seq         INTEGER,                          -- 配的是哪条回复：话术、出口检查的结果、模型名都在那条消息上
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  context           JSONB,                            -- 客户的数据以外还看了什么，见 src/engine/rank.ts 的 RankContext。M8 第 3 步以前的是空的
  FOREIGN KEY (session_id, reply_seq) REFERENCES app.message
);

-- 每提交一次动作一行。谁提交的看会话，业务数据从什么改成什么看 edits，重放推荐时照着它倒回去。
CREATE TABLE IF NOT EXISTS app.action_log (
  action_id  INTEGER     PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  session_id UUID        NOT NULL REFERENCES app.session,
  action     TEXT        NOT NULL,
  params     JSONB       NOT NULL,
  edits      JSONB       NOT NULL,                    -- 见 src/actions/submit.ts 的 Edit
  release_id INTEGER     NOT NULL REFERENCES app.rule_release,
  as_of      DATE        NOT NULL,
  reply_seq  INTEGER,                                 -- 助手在哪条回复里提议的。客户经理自己点的是空的
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (session_id, reply_seq) REFERENCES app.message
);

-- 抽出来的候选，和人怎么处置的。同一个出处再抽到是同一行：内容没有变就沿用上次的处置，变了才重新问。
CREATE TABLE IF NOT EXISTS app.candidate (
  candidate_id TEXT        PRIMARY KEY,               -- 出处加种类，见 src/extract/candidate.ts
  source       TEXT        NOT NULL,                  -- tables、rules、documents
  content      JSONB       NOT NULL,                  -- 抽出来的原样
  fingerprint  TEXT        NOT NULL,                  -- 内容的哈希，看变没变。数据的条数不算
  extracted_at TIMESTAMPTZ NOT NULL,                  -- 最近一次抽到
  disposal     JSONB,                                 -- 见 src/api.ts 的 Disposal，待定的是空的
  decided_by   TEXT        REFERENCES app.operator,
  decided_at   TIMESTAMPTZ,
  written_at   TIMESTAMPTZ,                           -- 写进文件的时间，没有写的是空的
  CHECK ((disposal IS NULL) = (decided_by IS NULL) AND (disposal IS NULL) = (decided_at IS NULL)),
  CHECK (written_at IS NULL OR disposal IS NOT NULL)
);

-- 在页面上改的定义，一条一行，一条定义同时只有一份待写的。撤回就删掉，写进文件的留着。
CREATE TABLE IF NOT EXISTS app.change (
  change_id  INTEGER     PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  target     TEXT        NOT NULL,                     -- 英文名，或者函数、客群的文件
  pieces     JSONB       NOT NULL,                     -- 改哪几处，原文和新的，见 src/extract/edit-text.ts
  changed_by TEXT        NOT NULL REFERENCES app.operator,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  written_at TIMESTAMPTZ                               -- 写进文件的时间，没有写的是空的
);
CREATE UNIQUE INDEX IF NOT EXISTS change_waiting ON app.change (target) WHERE written_at IS NULL;

-- 复核，一处改动一行，改了主意就换掉。全部通过时才填 app.rule_release.reviewed_by，能不能启用只看那一列。
CREATE TABLE IF NOT EXISTS app.release_review (
  release_id  INTEGER     NOT NULL REFERENCES app.rule_release,
  change_id   TEXT        NOT NULL,                   -- 见 src/api.ts 的 ReleaseChange
  verdict     TEXT        NOT NULL CHECK (verdict IN ('passed', 'returned')),
  reason      TEXT,
  reviewed_by TEXT        NOT NULL,
  reviewed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (release_id, change_id),
  CHECK (verdict = 'passed' OR reason IS NOT NULL)
);

-- 旧库补成和新建的一样，业务表见 src/synth/schema.sql。
-- 2026-12-30 以前的：会话没有记客户经理，反馈存在 app.feedback，触达没有自动编号。
-- M8 第 2 步以前的：会话的工号用外键指着 app.operator，没有 manager，触达和反馈各少一列。客户和产品新加的列、
-- 视图 last_answer、约定和咨询两张表不在这里补，重新生成数据时才有。
-- M8 第 3 步以前的：推荐没有存 context。M8 第 4 步以前的：会话没有存 needs。
-- M7 第 4 步以前的：发布没有存 against 和 counts。
-- 改表要等用着它的事务都做完，后来的又都要等它，所以先看缺不缺，缺了才改。
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid = 'app.session'::regclass AND attname = 'operator_id') THEN
    ALTER TABLE app.session ADD COLUMN operator_id TEXT;
  END IF;
  IF EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'app.session'::regclass AND conname = 'session_operator_id_fkey') THEN
    ALTER TABLE app.session DROP CONSTRAINT session_operator_id_fkey;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid = 'app.session'::regclass AND attname = 'kind') THEN
    ALTER TABLE app.session ADD COLUMN kind TEXT, ADD COLUMN campaign TEXT;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid = 'app.session'::regclass AND attname = 'needs') THEN
    ALTER TABLE app.session ADD COLUMN needs JSONB;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid = 'app.message'::regclass AND attname = 'proposals') THEN
    ALTER TABLE app.message ADD COLUMN proposals JSONB;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid = 'app.recommendation'::regclass AND attname = 'context') THEN
    ALTER TABLE app.recommendation ADD COLUMN context JSONB;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid = 'app.rule_release'::regclass AND attname = 'against') THEN
    ALTER TABLE app.rule_release ADD COLUMN against INTEGER REFERENCES app.rule_release, ADD COLUMN counts JSONB;
  END IF;

  IF to_regclass('public.customer') IS NOT NULL AND to_regclass('public.feedback') IS NULL THEN
    CREATE TABLE public.feedback (
      feedback_id   INTEGER     PRIMARY KEY GENERATED BY DEFAULT AS IDENTITY,
      customer_id   BIGINT      REFERENCES customer,
      session_id    UUID        NOT NULL,
      campaign      TEXT        NOT NULL,
      rule_id       TEXT        NOT NULL,
      rule_version  INTEGER     NOT NULL,
      outcome       TEXT        NOT NULL,
      note          TEXT,
      feedback_date DATE,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX ON public.feedback (customer_id);
    ALTER TABLE contact ALTER COLUMN contact_id ADD GENERATED BY DEFAULT AS IDENTITY (START WITH 1000000000000);
  END IF;

  IF to_regclass('public.customer') IS NOT NULL THEN
    IF to_regclass('public.manager') IS NULL THEN
      CREATE TABLE public.manager (
        manager_id   TEXT PRIMARY KEY,
        manager_name TEXT NOT NULL
      );
      INSERT INTO public.manager SELECT operator_id, name FROM app.operator;
    END IF;
    IF NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid = 'public.contact'::regclass AND attname = 'connected') THEN
      ALTER TABLE public.contact ADD COLUMN connected BOOLEAN NOT NULL DEFAULT true;
    END IF;
    IF NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid = 'public.feedback'::regclass AND attname = 'decline_reason') THEN
      ALTER TABLE public.feedback ADD COLUMN decline_reason TEXT;
    END IF;
  END IF;

  -- 旧版本再启动一次，又会建出 app.feedback，所以每次都看，有就搬走，编号接着排。
  -- 数据重新生成过的，那之前的客户已经不在了，不填客户。
  IF to_regclass('app.feedback') IS NOT NULL THEN
    IF to_regclass('public.feedback') IS NOT NULL THEN
      INSERT INTO public.feedback (customer_id, session_id, campaign, rule_id, rule_version, outcome, note, created_at)
      SELECT c.customer_id, f.session_id, f.campaign, rule_id, rule_version, outcome, note, f.created_at
      FROM app.feedback f JOIN app.session s USING (session_id) CROSS JOIN app.dataset_info d
      LEFT JOIN customer c ON c.customer_id = s.customer_id AND f.created_at > d.generated_at
      ORDER BY feedback_id;
    END IF;
    DROP TABLE app.feedback;
  END IF;
END $$;
