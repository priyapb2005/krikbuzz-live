import crypto from 'node:crypto';
import express from 'express';
import { config } from './config.js';
import { hashPassword, sanitizeUser, signToken, verifyPassword } from './auth.js';
import { formatMatchListRow } from './cricket.js';
import { formatBallRow, formatInningsSummaryRow } from './db.js';

export function createApiRouter({ db, auth, simulator, predictions, chat, ai, wsHub, pubsub }) {
  const router = express.Router();

  // Health check
  router.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      instanceId: config.instanceId,
      pubsubMode: pubsub.mode,
      llmProvider: ai.provider,
      demoRunning: simulator.isRunning('demo'),
      wsConnections: wsHub.getStats().total,
      uptimeSec: Math.round(process.uptime()),
    });
  });

  // Auth: signup (always assigns 'fan' role server-side)
  router.post('/auth/signup', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const name = String(req.body?.name || '').trim();

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Please provide a valid email address.' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }
    if (!name || name.length < 2 || name.length > 60) {
      return res.status(400).json({ error: 'Name must be between 2 and 60 characters.' });
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const id = `usr_${crypto.randomUUID().slice(0, 12)}`;
    const now = Date.now();
    db.prepare(
      `INSERT INTO users (id, email, name, password_hash, role, created_at)
       VALUES (?, ?, ?, ?, 'fan', ?)`,
    ).run(id, email, name, hashPassword(password), now);

    const user = { id, email, name, role: 'fan', createdAt: now };
    const token = signToken({ sub: id, role: 'fan', name });
    return res.status(201).json({ token, user });
  });

  // Auth: login
  router.post('/auth/login', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!row || !verifyPassword(password, row.password_hash)) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const user = sanitizeUser(row);
    const token = signToken({ sub: user.id, role: user.role, name: user.name });
    return res.json({ token, user });
  });

  // Auth: current user
  router.get('/auth/me', auth.requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  // Matches list
  router.get('/matches', (_req, res) => {
    const rows = db.prepare('SELECT * FROM matches ORDER BY is_demo DESC, created_at ASC').all();
    const matches = rows.map((row) =>
      formatMatchListRow(row, simulator.getScorecard(row.id)),
    );
    res.json({ matches });
  });

  // Single match detail
  router.get('/matches/:id', (req, res) => {
    const matchId = req.params.id;
    const row = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
    if (!row) {
      return res.status(404).json({ error: `Match '${matchId}' not found.` });
    }
    const scorecard = simulator.getScorecard(matchId);
    const summaries = db
      .prepare(
        `SELECT * FROM innings_summaries
         WHERE match_id = ? AND loop_number = ?
         ORDER BY innings ASC`,
      )
      .all(matchId, row.loop_number)
      .map(formatInningsSummaryRow);

    res.json({
      match: formatMatchListRow(row, scorecard),
      scorecard,
      inningsSummaries: summaries,
      simRunning: simulator.isRunning(matchId),
    });
  });

  // Sequenced ball replay: GET /api/matches/:id/balls?since=<seq>
  router.get('/matches/:id/balls', (req, res) => {
    const matchId = req.params.id;
    const match = db.prepare('SELECT id, last_seq, loop_number FROM matches WHERE id = ?').get(matchId);
    if (!match) {
      return res.status(404).json({ error: `Match '${matchId}' not found.` });
    }

    const rawSince = req.query.since;
    const parsedSince = rawSince !== undefined && rawSince !== '' ? Number(rawSince) : 0;
    const since = Number.isFinite(parsedSince) && parsedSince >= 0 ? Math.floor(parsedSince) : 0;

    const rows = db
      .prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC')
      .all(matchId, since);

    res.json({
      matchId,
      since,
      lastSeq: match.last_seq,
      balls: rows.map(formatBallRow),
    });
  });

  // Predictions: submit prediction for upcoming over
  router.post('/matches/:id/predictions', auth.requireAuth, (req, res) => {
    const matchId = req.params.id;
    const { innings, over, bucket } = req.body || {};
    const result = predictions.submitPrediction({
      matchId,
      userId: req.user.id,
      innings,
      over,
      bucket,
    });
    if (result.error) {
      return res.status(result.status).json({ error: result.error });
    }
    return res.status(result.status).json({ prediction: result.prediction });
  });

  // Predictions: current user's history
  router.get('/matches/:id/predictions/me', auth.requireAuth, (req, res) => {
    const matchId = req.params.id;
    const match = db.prepare('SELECT id FROM matches WHERE id = ?').get(matchId);
    if (!match) {
      return res.status(404).json({ error: `Match '${matchId}' not found.` });
    }
    res.json({
      predictions: predictions.getUserPredictions(matchId, req.user.id),
      openPrediction: predictions.getOpenWindow(matchId),
    });
  });

  // Leaderboard
  router.get('/matches/:id/leaderboard', (req, res) => {
    const matchId = req.params.id;
    const match = db.prepare('SELECT id FROM matches WHERE id = ?').get(matchId);
    if (!match) {
      return res.status(404).json({ error: `Match '${matchId}' not found.` });
    }
    res.json({
      matchId,
      leaderboard: predictions.getLeaderboard(matchId),
    });
  });

  // Chat history
  router.get('/matches/:id/chat', (req, res) => {
    const matchId = req.params.id;
    const match = db.prepare('SELECT id FROM matches WHERE id = ?').get(matchId);
    if (!match) {
      return res.status(404).json({ error: `Match '${matchId}' not found.` });
    }
    res.json({
      matchId,
      messages: chat.getHistory(matchId, req.query.limit),
    });
  });

  // Chat post (rate limit + AI moderation -> 422 on abuse)
  router.post('/matches/:id/chat', auth.requireAuth, async (req, res) => {
    const matchId = req.params.id;
    const result = await chat.postMessage({
      matchId,
      user: req.user,
      text: req.body?.text,
    });
    if (result.error) {
      if (result.retryAfterSec) {
        res.set('Retry-After', String(result.retryAfterSec));
      }
      return res.status(result.status).json({
        error: result.error,
        ...(result.flagged ? { flagged: true, reason: result.reason } : {}),
        ...(result.retryAfterSec ? { retryAfterSec: result.retryAfterSec } : {}),
      });
    }
    return res.status(result.status).json({ message: result.message });
  });

  // Ask the match (strictly grounded Q&A)
  router.post('/matches/:id/ask', auth.optionalAuth, async (req, res) => {
    const matchId = req.params.id;
    const match = db.prepare('SELECT id, loop_number FROM matches WHERE id = ?').get(matchId);
    if (!match) {
      return res.status(404).json({ error: `Match '${matchId}' not found.` });
    }
    const question = String(req.body?.question || '').trim();
    if (!question) {
      return res.status(400).json({ error: 'question is required.' });
    }
    if (question.length > 300) {
      return res.status(400).json({ error: 'question must be 300 characters or fewer.' });
    }

    const scorecard = simulator.getScorecard(matchId);
    const recentBalls = db
      .prepare(
        `SELECT * FROM balls WHERE match_id = ? AND loop_number = ? ORDER BY seq DESC LIMIT 12`,
      )
      .all(matchId, match.loop_number)
      .reverse()
      .map(formatBallRow);

    const response = await ai.askMatch({ question, scorecard, recentBalls });
    res.json(response);
  });

  // Admin-only simulator control
  router.post('/matches/:id/simulate', auth.requireRole('admin'), async (req, res) => {
    const matchId = req.params.id;
    const action = String(req.body?.action || 'ball').toLowerCase();

    if (action === 'start') {
      simulator.startLoop(matchId, req.body?.intervalMs || config.simIntervalMs);
      return res.json({ status: 'running', matchId, simRunning: true });
    }
    if (action === 'pause') {
      simulator.pauseLoop(matchId);
      return res.json({ status: 'paused', matchId, simRunning: false });
    }
    if (action === 'reset') {
      const scorecard = simulator.resetMatchLoop(matchId);
      if (!scorecard) return res.status(404).json({ error: `Match '${matchId}' not found.` });
      return res.json({ status: 'reset', matchId, scorecard });
    }

    if (action === 'over') {
      const balls = [];
      let lastScorecard = null;
      for (let i = 0; i < 6; i++) {
        const result = await simulator.bowlNextBall(matchId, { allowLoopRestart: true });
        if (result.error) return res.status(result.status).json({ error: result.error });
        balls.push(result.ball);
        lastScorecard = result.scorecard;
        if (result.ball.isLegal && result.scorecard.legalBalls % 6 === 0) break;
        if (result.matchStatus === 'innings_break' || result.matchStatus === 'completed') break;
      }
      return res.json({ balls, ball: balls[balls.length - 1], scorecard: lastScorecard });
    }

    const forcedMap = {
      wicket: 'wicket',
      six: 'six',
      four: 'four',
      wide: 'wide',
      dot: 'dot',
    };
    const forced = forcedMap[action] || null;
    const count = Math.min(Math.max(Number(req.body?.count) || 1, 1), 12);

    if (count > 1) {
      const balls = [];
      let lastScorecard = null;
      for (let i = 0; i < count; i++) {
        const result = await simulator.bowlNextBall(matchId, { forced, allowLoopRestart: true });
        if (result.error) return res.status(result.status).json({ error: result.error });
        balls.push(result.ball);
        lastScorecard = result.scorecard;
      }
      return res.json({ balls, ball: balls[balls.length - 1], scorecard: lastScorecard });
    }

    const result = await simulator.bowlNextBall(matchId, { forced, allowLoopRestart: true });
    if (result.error) {
      return res.status(result.status).json({ error: result.error });
    }
    return res.json({
      ball: result.ball,
      scorecard: result.scorecard,
      scoredOver: result.scoredOver,
      matchStatus: result.matchStatus,
    });
  });

  return router;
}
