import crypto from 'node:crypto';
import { config } from './config.js';

export class SlidingWindowRateLimiter {
  constructor(maxRequests, windowMs) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.buckets = new Map(); // userId -> Array<timestamp>
  }

  peek(key, now = Date.now()) {
    const windowStart = now - this.windowMs;
    const timestamps = (this.buckets.get(key) || []).filter((t) => t > windowStart);
    this.buckets.set(key, timestamps);

    if (timestamps.length >= this.maxRequests) {
      const oldest = timestamps[0];
      const retryAfterMs = Math.max(100, oldest + this.windowMs - now);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.ceil(retryAfterMs / 1000),
      };
    }

    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - timestamps.length),
      retryAfterSec: 0,
    };
  }

  record(key, now = Date.now()) {
    const windowStart = now - this.windowMs;
    const timestamps = (this.buckets.get(key) || []).filter((t) => t > windowStart);
    timestamps.push(now);
    this.buckets.set(key, timestamps);
    return Math.max(0, this.maxRequests - timestamps.length);
  }

  check(key, now = Date.now()) {
    const status = this.peek(key, now);
    if (!status.allowed) return status;
    const remaining = this.record(key, now);
    return { allowed: true, remaining, retryAfterSec: 0 };
  }
}

export function createChatService({ db, ai, pubsub }) {
  const limiter = new SlidingWindowRateLimiter(
    config.chatRateLimitMax,
    config.chatRateLimitWindowMs,
  );

  function getHistory(matchId, limit = 50) {
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);
    const rows = db
      .prepare(
        `SELECT * FROM chat_messages
         WHERE match_id = ?
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all(matchId, safeLimit);

    return rows.reverse().map((r) => ({
      id: r.id,
      matchId: r.match_id,
      userId: r.user_id,
      userName: r.user_name,
      userRole: r.user_role,
      text: r.text,
      createdAt: r.created_at,
    }));
  }

  async function postMessage({ matchId, user, text }) {
    const match = db.prepare('SELECT id FROM matches WHERE id = ?').get(matchId);
    if (!match) {
      return { status: 404, error: `Match '${matchId}' not found.` };
    }

    const cleaned = String(text ?? '').trim();
    if (!cleaned) {
      return { status: 400, error: 'Message text cannot be empty.' };
    }
    if (cleaned.length > 400) {
      return { status: 400, error: 'Message must be 400 characters or fewer.' };
    }

    // 1. Sliding window rate limit (5 messages per 10 seconds)
    const rateKey = `${matchId}:${user.id}`;
    const rate = limiter.peek(rateKey);
    if (!rate.allowed) {
      return {
        status: 429,
        retryAfterSec: rate.retryAfterSec,
        error: `Slow down! Rate limit is ${config.chatRateLimitMax} messages per ${Math.round(config.chatRateLimitWindowMs / 1000)} seconds.`,
      };
    }

    // 2. AI moderation (blocks abuse with HTTP 422)
    const mod = await ai.moderateMessage(cleaned);
    if (!mod.allowed) {
      return {
        status: 422,
        flagged: true,
        reason: mod.reason,
        provider: mod.provider,
        error: `Message blocked by moderation: ${mod.reason}.`,
      };
    }

    const remaining = limiter.record(rateKey);

    const message = {
      id: `msg_${crypto.randomUUID().slice(0, 12)}`,
      matchId,
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      text: cleaned,
      createdAt: Date.now(),
    };

    db.prepare(
      `INSERT INTO chat_messages (id, match_id, user_id, user_name, user_role, text, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      message.id,
      message.matchId,
      message.userId,
      message.userName,
      message.userRole,
      message.text,
      message.createdAt,
    );

    await pubsub.publish(matchId, { type: 'chat', matchId, message });

    return {
      status: 201,
      message,
      remaining,
    };
  }

  return { getHistory, postMessage };
}
