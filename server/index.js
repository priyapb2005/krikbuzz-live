import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';

import { config } from './config.js';
import { openDatabase } from './db.js';
import { createAuthMiddleware, seedAdminUser } from './auth.js';
import { seedDefaultMatches } from './cricket.js';
import { MatchPubSub } from './pubsub.js';
import { MatchWsHub } from './wsHub.js';
import { createAiService } from './ai.js';
import { createPredictionService } from './predictions.js';
import { createChatService } from './chat.js';
import { createMatchSimulator } from './simulator.js';
import { createApiRouter } from './routes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, '../dist');

export async function createApp(overrides = {}) {
  const dbPath = overrides.databasePath || config.databasePath;
  const db = openDatabase(dbPath);
  seedAdminUser(db);
  seedDefaultMatches(db);

  const pubsub = new MatchPubSub({
    redisUrl: overrides.redisUrl ?? config.redisUrl,
    instanceId: config.instanceId,
  });
  await pubsub.init();

  const ai = createAiService();
  const predictions = createPredictionService(db);
  const simulator = createMatchSimulator({ db, pubsub, ai, predictions });
  const chat = createChatService({ db, ai, pubsub });
  const auth = createAuthMiddleware(db);

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));

  const server = http.createServer(app);
  const wsHub = new MatchWsHub({
    server,
    db,
    pubsub,
    getMatchScorecard: (matchId) => simulator.getScorecard(matchId),
  });

  app.use(
    '/api',
    createApiRouter({
      db,
      auth,
      simulator,
      predictions,
      chat,
      ai,
      wsHub,
      pubsub,
    }),
  );

  // Serve built frontend if present
  if (fs.existsSync(distDir)) {
    app.use(
      express.static(distDir, {
        setHeaders(res, filePath) {
          if (filePath.endsWith('index.html') || filePath.endsWith('sw.js')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          }
        },
      }),
    );
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws')) return next();
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Centralized error handler
  app.use((err, _req, res, _next) => {
    console.error('[server] unhandled error:', err);
    res.status(500).json({ error: 'Internal server error' });
  });

  async function close() {
    simulator.stopAll();
    wsHub.close();
    await pubsub.close();
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }

  return { app, server, db, pubsub, wsHub, simulator, ai, predictions, chat, close };
}

async function main() {
  const instance = await createApp();
  const port = config.port;

  instance.server.listen(port, '0.0.0.0', () => {
    console.log(
      `[krikbuzz-live] Listening on http://0.0.0.0:${port} (instance=${config.instanceId}, pubsub=${instance.pubsub.mode}, llm=${instance.ai.provider})`,
    );
    console.log(`[krikbuzz-live] Admin account ready: ${config.adminEmail}`);
    if (config.simAutostart) {
      // Seed a few initial deliveries if demo match is completely empty so first paint is lively!
      const ballCount = instance.db
        .prepare("SELECT COUNT(*) AS cnt FROM balls WHERE match_id = 'demo'")
        .get().cnt;
      if (ballCount === 0) {
        (async () => {
          for (let i = 0; i < 4; i++) {
            await instance.simulator.bowlNextBall('demo', { allowLoopRestart: true });
          }
          instance.simulator.startLoop('demo', config.simIntervalMs);
        })();
      } else {
        instance.simulator.startLoop('demo', config.simIntervalMs);
      }
      console.log(`[krikbuzz-live] Always-live demo simulator active (${config.simIntervalMs}ms interval)`);
    }
  });

  const shutdown = async () => {
    console.log('\n[krikbuzz-live] Shutting down...');
    await instance.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch((err) => {
    console.error('[krikbuzz-live] fatal startup error:', err);
    process.exit(1);
  });
}
