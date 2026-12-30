-- One-off: fill the counter tables from the games already stored (reads the table once).
DELETE FROM counts; DELETE FROM pairs;
INSERT INTO counts (k, n) SELECT 'games', COUNT(*) FROM games;
INSERT INTO counts (k, n) SELECT 'kind:' || kind, COUNT(*) FROM games GROUP BY kind;
INSERT INTO pairs (p0, p1, n, w0, w1) SELECT p0, p1, COUNT(*), SUM(winner = 0), SUM(winner = 1) FROM games GROUP BY p0, p1;
