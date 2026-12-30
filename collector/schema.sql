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
