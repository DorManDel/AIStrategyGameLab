// Multiplayer room for the Sandbox (outside the SRS): one Durable Object per room code, WebSockets with hibernation.
// The room is a relay with a roster: the first player in is the host, whose browser runs the simulation and sends
// the state to everyone; the others send their commands to the host. Chat goes to everyone. Nothing is stored
// after the last player leaves.
//
// client -> room: {t:'hello', name}  {t:'chat', text}  {t:'cfg', ...}  {t:'start', ...}  {t:'state', ...}  {t:'cmd', ...}
// room -> client: {t:'welcome', id, host}  {t:'roster', players, host}  and the relayed messages with `from`

const MAX_PLAYERS = 8, MAX_MSG = 96 * 1024;
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);

export class Room {
  constructor(ctx) { this.ctx = ctx; }

  players() {
    return this.ctx.getWebSockets().map(ws => ws.deserializeAttachment()).filter(Boolean).sort((a, b) => a.joined - b.joined);
  }
  host() { return this.players()[0]?.id ?? null; }
  send(ws, msg) { try { ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg)); } catch { /* closed */ } }
  broadcast(msg, except = null) {
    const text = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) if (ws.deserializeAttachment()?.id !== except) this.send(ws, text);
  }
  roster() { this.broadcast({ t: 'roster', players: this.players().map(p => ({ id: p.id, name: p.name })), host: this.host() }); }

  async fetch(req) {
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('expected a WebSocket', { status: 426 });
    if (this.ctx.getWebSockets().length >= MAX_PLAYERS) return new Response('room full', { status: 409 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    const id = crypto.randomUUID().slice(0, 8);
    server.serializeAttachment({ id, name: 'Player', joined: Date.now() + Math.random() / 1000 });
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > MAX_MSG) return;
    let m; try { m = JSON.parse(raw); } catch { return; }
    const me = ws.deserializeAttachment(); if (!me) return;
    const isHost = this.host() === me.id;
    switch (m.t) {
      case 'hello':
        me.name = clean(m.name, 20) || 'Player'; ws.serializeAttachment(me);
        this.send(ws, { t: 'welcome', id: me.id, host: this.host() });
        this.roster();
        break;
      case 'chat': {
        const text = clean(m.text, 300);
        if (text) this.broadcast({ t: 'chat', from: me.id, name: me.name, text, at: Date.now() });
        break;
      }
      case 'cfg': case 'start': case 'state': case 'end':          // only the host runs the game
        if (isHost) this.broadcast({ ...m, from: me.id }, me.id);
        break;
      case 'cmd': {                                               // a player's order goes to the host only
        const host = this.ctx.getWebSockets().find(w => w.deserializeAttachment()?.id === this.host());
        if (host && !isHost) this.send(host, { ...m, from: me.id });
        break;
      }
    }
  }

  async webSocketClose(ws) { try { ws.close(); } catch { /* already closed */ } ws.serializeAttachment(null); this.roster(); }
  async webSocketError(ws) { ws.serializeAttachment(null); this.roster(); }
}
