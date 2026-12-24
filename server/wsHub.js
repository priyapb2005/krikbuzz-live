import { WebSocketServer, WebSocket } from 'ws';
import { formatBallRow } from './db.js';

/**
 * WebSocket Hub serving /ws?matchId=<id>&since=<seq>
 *
 * Guarantees for reconnecting fans (M3):
 * 1. Client registers into the room *before* querying missed balls so no live event is lost.
 * 2. During replay, incoming live events are buffered in memory per client.
 * 3. Missed balls (seq > since) are streamed strictly in ascending seq order.
 * 4. Buffered events are flushed afterwards, dropping any ball with seq <= lastSentSeq
 *    so there are zero gaps and zero duplicates even under heavy burst traffic.
 */
export class MatchWsHub {
  constructor({ server, db, pubsub, getMatchScorecard }) {
    this.db = db;
    this.pubsub = pubsub;
    this.getMatchScorecard = getMatchScorecard;
    this.rooms = new Map(); // matchId -> Set<clientState>
    this.unsubs = new Map(); // matchId -> unsubscribe fn

    this.selectBallsAfter = db.prepare(
      `SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC`,
    );
    this.matchExists = db.prepare('SELECT id, last_seq FROM matches WHERE id = ?');

    this.wss = new WebSocketServer({
      server,
      path: '/ws',
      perMessageDeflate: false, // lowest CPU/latency for high fan-out
    });

    this.wss.on('connection', (ws, req) => this.handleConnection(ws, req));

    // Heartbeat sweep every 30s to reap dead TCP sockets
    this.heartbeatTimer = setInterval(() => {
      for (const clients of this.rooms.values()) {
        for (const state of clients) {
          if (!state.isAlive) {
            state.ws.terminate();
            this.removeClient(state);
            continue;
          }
          state.isAlive = false;
          try {
            state.ws.ping();
          } catch {
            // socket closed
          }
        }
      }
    }, 30_000);
    this.heartbeatTimer.unref?.();
  }

  ensureRoomSubscribed(matchId) {
    if (this.rooms.has(matchId)) return;
    this.rooms.set(matchId, new Set());
    const unsub = this.pubsub.subscribe(matchId, (event) => {
      this.fanOutLocal(matchId, event);
    });
    this.unsubs.set(matchId, unsub);
  }

  handleConnection(ws, req) {
    const url = new URL(req.url || '/ws', 'http://localhost');
    const matchId = (url.searchParams.get('matchId') || 'demo').trim();
    const rawSince = url.searchParams.get('since');
    const parsedSince = rawSince !== null && rawSince !== '' ? Number(rawSince) : 0;
    const since = Number.isFinite(parsedSince) && parsedSince >= 0 ? Math.floor(parsedSince) : 0;

    const match = this.matchExists.get(matchId);
    if (!match) {
      ws.send(JSON.stringify({ type: 'error', error: `Match '${matchId}' not found` }));
      ws.close(4004, 'Match not found');
      return;
    }

    this.ensureRoomSubscribed(matchId);

    const state = {
      ws,
      matchId,
      isAlive: true,
      replaying: true,
      lastSentSeq: since,
      buffer: [],
    };

    // Add to room BEFORE reading DB so concurrent publishes enter state.buffer
    this.rooms.get(matchId).add(state);

    ws.on('pong', () => {
      state.isAlive = true;
    });

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg?.type === 'ping') {
          this.sendRaw(ws, JSON.stringify({ type: 'pong', ts: Date.now() }));
        }
      } catch {
        // ignore malformed client frames
      }
    });

    ws.on('close', () => this.removeClient(state));
    ws.on('error', () => this.removeClient(state));

    // Send missed balls strictly in order before flushing any live events
    const missedRows = this.selectBallsAfter.all(matchId, since);
    for (const row of missedRows) {
      const ball = formatBallRow(row);
      if (ball.seq > state.lastSentSeq) {
        this.sendRaw(ws, JSON.stringify({ ...ball, replayed: true }));
        state.lastSentSeq = ball.seq;
      }
    }

    // Send connected metadata snapshot AFTER replay (never blocks ball replay order)
    const scorecard = this.getMatchScorecard ? this.getMatchScorecard(matchId) : null;
    this.sendRaw(
      ws,
      JSON.stringify({
        type: 'connected',
        matchId,
        since,
        replayedCount: missedRows.length,
        lastSeq: Math.max(match.last_seq, state.lastSentSeq),
        scorecard,
      }),
    );

    // Flush live events that arrived while we were replaying
    state.replaying = false;
    while (state.buffer.length > 0) {
      const buffered = state.buffer.shift();
      this.deliverToClient(state, buffered);
    }
  }

  deliverToClient(state, { event, serialized }) {
    if (state.ws.readyState !== WebSocket.OPEN) return;
    if (event.type === 'ball') {
      if (event.seq <= state.lastSentSeq) return; // deduplicate overlap
      state.lastSentSeq = event.seq;
    }
    this.sendRaw(state.ws, serialized);
  }

  sendRaw(ws, text) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(text, (err) => {
        if (err) {
          // socket disconnected mid-write
        }
      });
    }
  }

  fanOutLocal(matchId, event) {
    const clients = this.rooms.get(matchId);
    if (!clients || clients.size === 0) return;

    // Strip internal routing tag before sending to fans
    const { _originInstance, ...publicEvent } = event;
    const serialized = JSON.stringify(publicEvent);

    for (const state of clients) {
      if (state.replaying) {
        state.buffer.push({ event: publicEvent, serialized });
      } else {
        this.deliverToClient(state, { event: publicEvent, serialized });
      }
    }
  }

  removeClient(state) {
    const clients = this.rooms.get(state.matchId);
    if (!clients) return;
    clients.delete(state);
  }

  getStats() {
    let total = 0;
    const byMatch = {};
    for (const [matchId, clients] of this.rooms.entries()) {
      byMatch[matchId] = clients.size;
      total += clients.size;
    }
    return { total, byMatch };
  }

  close() {
    clearInterval(this.heartbeatTimer);
    for (const unsub of this.unsubs.values()) unsub();
    this.unsubs.clear();
    this.wss.close();
  }
}
