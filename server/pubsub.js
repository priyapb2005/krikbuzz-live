import { EventEmitter } from 'node:events';
import Redis from 'ioredis';

const CHANNEL_PREFIX = 'krikbuzz:match:';

/**
 * Pub/Sub abstraction supporting G1: scaling WebSocket hub across multiple
 * instances using Redis pub/sub when REDIS_URL is provided, with a zero-config
 * local EventEmitter fallback for single-instance mode.
 */
export class MatchPubSub {
  constructor({ redisUrl = '', instanceId = 'local' } = {}) {
    this.redisUrl = redisUrl;
    this.instanceId = instanceId;
    this.emitter = new EventEmitter();
    this.emitter.setMaxListeners(100);
    this.mode = 'local';
    this.pub = null;
    this.sub = null;
    this.ready = false;
  }

  async init() {
    if (!this.redisUrl) {
      this.mode = 'local';
      this.ready = true;
      return;
    }

    try {
      this.pub = new Redis(this.redisUrl, {
        lazyConnect: true,
        maxRetriesPerRequest: 2,
        enableReadyCheck: true,
      });
      this.sub = new Redis(this.redisUrl, {
        lazyConnect: true,
        maxRetriesPerRequest: 2,
        enableReadyCheck: true,
      });

      this.pub.on('error', (err) => {
        console.warn(`[pubsub] redis pub error: ${err.message}`);
      });
      this.sub.on('error', (err) => {
        console.warn(`[pubsub] redis sub error: ${err.message}`);
      });

      await Promise.all([this.pub.connect(), this.sub.connect()]);
      await this.sub.psubscribe(`${CHANNEL_PREFIX}*`);
      this.sub.on('pmessage', (_pattern, channel, raw) => {
        try {
          const parsed = JSON.parse(raw);
          const matchId = channel.slice(CHANNEL_PREFIX.length);
          this.emitter.emit(matchId, parsed);
        } catch (err) {
          console.warn(`[pubsub] failed to parse message: ${err.message}`);
        }
      });
      this.mode = 'redis';
      this.ready = true;
      console.log(`[pubsub] Redis pub/sub connected (${this.instanceId})`);
    } catch (err) {
      console.warn(`[pubsub] Redis unavailable (${err.message}), falling back to local EventEmitter`);
      this.mode = 'local';
      this.ready = true;
    }
  }

  subscribe(matchId, handler) {
    this.emitter.on(matchId, handler);
    return () => this.emitter.off(matchId, handler);
  }

  async publish(matchId, event) {
    const payload = {
      ...event,
      _originInstance: this.instanceId,
    };

    if (this.mode === 'redis' && this.pub) {
      try {
        await this.pub.publish(`${CHANNEL_PREFIX}${matchId}`, JSON.stringify(payload));
        return;
      } catch (err) {
        console.warn(`[pubsub] Redis publish failed (${err.message}), delivering locally`);
      }
    }

    // Immediate synchronous fan-out in local mode (sub-millisecond)
    this.emitter.emit(matchId, payload);
  }

  async close() {
    if (this.sub) await this.sub.quit().catch(() => {});
    if (this.pub) await this.pub.quit().catch(() => {});
    this.emitter.removeAllListeners();
  }
}
