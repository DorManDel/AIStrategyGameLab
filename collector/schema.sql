CREATE TABLE IF NOT EXISTS games (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  at      TEXT    NOT NULL,             -- ISO time the server received it
  kind    TEXT    NOT NULL,             -- 'auto' (AUTOPLAY, AI vs AI) or 'human' (a person played)
  p0      TEXT, p1 TEXT,                -- policy ids or 'human'
  winner  INTEGER,                      -- 0, 1 or NULL (draw), as reported; verified again by the nightly job
  turn    INTEGER,
  code    TEXT    NOT NULL,             -- the compressed replay (asgl-replay-v1, deflate + base64url)
  client  TEXT                          -- a random id the browser made for itself; no name, no IP
);
CREATE INDEX IF NOT EXISTS games_kind ON games(kind);

-- Counters, so no request has to read the whole games table (D1 free tier: 5 million rows read a day).
CREATE TABLE IF NOT EXISTS counts (k TEXT PRIMARY KEY, n INTEGER NOT NULL);           -- 'games', 'kind:auto', 'kind:human'
CREATE TABLE IF NOT EXISTS pairs (p0 TEXT NOT NULL, p1 TEXT NOT NULL, n INTEGER NOT NULL, w0 INTEGER NOT NULL, w1 INTEGER NOT NULL, PRIMARY KEY (p0, p1));

-- Bug reports and ideas sent from the site's "Report" button (no account, no IP; text the user typed).
CREATE TABLE IF NOT EXISTS feedback (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  at     TEXT NOT NULL,
  type   TEXT NOT NULL,                  -- 'bug', 'idea' or 'other'
  text   TEXT NOT NULL,                  -- at most 2,000 characters
  page   TEXT,                           -- the site view, e.g. 'sandbox'
  replay TEXT,                           -- optional replay code of the current Playground game
  client TEXT,
  status TEXT NOT NULL DEFAULT 'new'     -- 'new', 'seen', 'done'
);
