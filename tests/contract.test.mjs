import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createApp } from '../server/index.js';
import { config } from '../server/config.js';

function openWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages = [];
    ws.on('message', (data) => {
      try {
        messages.push({ msg: JSON.parse(data.toString()), receivedAt: Date.now() });
      } catch {
        // ignore
      }
    });
    ws.once('open', () => resolve({ ws, messages }));
    ws.once('error', reject);
  });
}

async function run() {
  console.log('Starting Krikbuzz Live contract & load test suite...');
  const instance = await createApp({ databasePath: ':memory:', redisUrl: '' });
  await new Promise((resolve) => instance.server.listen(0, '127.0.0.1', resolve));
  const { port } = instance.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsBase = `ws://127.0.0.1:${port}`;

  async function req(path, { method = 'GET', body, token } = {}) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    return { status: res.status, json };
  }

  try {
    // 1. Health contract
    const health = await req('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.status, 'ok');
    console.log('✓ GET /api/health -> { status: "ok" }');

    // 2. Auth signup + login + role escalation protection
    const signup = await req('/api/auth/signup', {
      method: 'POST',
      body: {
        email: 'fan1@example.com',
        password: 'password123',
        name: 'Rohan Fan',
        role: 'admin', // attempted privilege escalation must be ignored!
      },
    });
    assert.equal(signup.status, 201);
    assert.ok(signup.json.token);
    assert.equal(signup.json.user.role, 'fan');
    const fanToken = signup.json.token;

    const fanLogin = await req('/api/auth/login', {
      method: 'POST',
      body: { email: 'fan1@example.com', password: 'password123' },
    });
    assert.equal(fanLogin.status, 200);
    assert.ok(fanLogin.json.token);

    const adminLogin = await req('/api/auth/login', {
      method: 'POST',
      body: { email: config.adminEmail, password: config.adminPassword },
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.json.user.role, 'admin');
    const adminToken = adminLogin.json.token;
    console.log('✓ Auth signup/login + role escalation blocked');

    // 3. RBAC enforcement on POST /api/matches/demo/simulate
    const unauthSim = await req('/api/matches/demo/simulate', { method: 'POST' });
    assert.equal(unauthSim.status, 401);
    const fanSim = await req('/api/matches/demo/simulate', { method: 'POST', token: fanToken });
    assert.equal(fanSim.status, 403);
    console.log('✓ Simulate RBAC enforced (401 unauth, 403 fan)');

    // 4. Matches contract
    const matches = await req('/api/matches');
    assert.equal(matches.status, 200);
    assert.ok(matches.json.matches.some((m) => m.id === 'demo'));
    console.log('✓ GET /api/matches includes demo match');

    // 5. Predictions: submit for over 1 before match starts, block duplicate, verify locking
    const pred1 = await req('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 1, bucket: '6-10' },
    });
    assert.equal(pred1.status, 201);

    const dupPred = await req('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 1, bucket: '11+' },
    });
    assert.equal(dupPred.status, 409);

    // Trigger ball 1.1 -> over 1 must now be locked
    const ball1 = await req('/api/matches/demo/simulate', {
      method: 'POST',
      token: adminToken,
      body: { action: 'four' },
    });
    assert.equal(ball1.status, 200);
    assert.equal(ball1.json.ball.seq, 1);

    // Fan 2 tries to predict over 1 after it started -> 409 locked
    const fan2 = await req('/api/auth/signup', {
      method: 'POST',
      body: { email: 'fan2@example.com', password: 'password123', name: 'Priya Fan' },
    });
    const latePred = await req('/api/matches/demo/predictions', {
      method: 'POST',
      token: fan2.json.token,
      body: { innings: 1, over: 1, bucket: '0-5' },
    });
    assert.equal(latePred.status, 409);

    // Complete over 1 (5 more legal balls, e.g., dot/four) -> verify prediction scored
    for (let i = 0; i < 5; i++) {
      await req('/api/matches/demo/simulate', {
        method: 'POST',
        token: adminToken,
        body: { action: i === 0 ? 'four' : 'dot' },
      });
    }
    // Over 1 runs = 4 + 4 + 0 + 0 + 0 + 0 = 8 -> bucket '6-10' -> exact 10 pts for fan1!
    const lb = await req('/api/matches/demo/leaderboard');
    assert.equal(lb.status, 200);
    assert.equal(lb.json.leaderboard.length, 1);
    assert.equal(lb.json.leaderboard[0].points, 10);
    assert.equal(lb.json.leaderboard[0].exactHits, 1);
    console.log('✓ Predictions lock, block duplicates, score exact 10 pts, update leaderboard');

    // 6. GET /api/matches/demo/balls?since=<seq>
    const replayApi = await req('/api/matches/demo/balls?since=3');
    assert.equal(replayApi.status, 200);
    assert.deepEqual(
      replayApi.json.balls.map((b) => b.seq),
      [4, 5, 6],
    );
    console.log('✓ GET /api/matches/demo/balls?since=3 returns seq [4, 5, 6]');

    // 7. 50 concurrent WebSocket clients fan-out < 1s
    const CLIENT_COUNT = 50;
    const clients = await Promise.all(
      Array.from({ length: CLIENT_COUNT }, () => openWs(`${wsBase}/ws?matchId=demo&since=6`)),
    );

    const triggerStart = Date.now();
    const sim7 = await req('/api/matches/demo/simulate', {
      method: 'POST',
      token: adminToken,
      body: { action: 'six' },
    });
    assert.equal(sim7.json.ball.seq, 7);

    // Wait until all 50 clients receive seq 7
    const latencies = await Promise.all(
      clients.map(
        (c) =>
          new Promise((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error('Client missed seq 7 within 1s')), 1000);
            const check = () => {
              const hit = c.messages.find((m) => m.msg.type === 'ball' && m.msg.seq === 7);
              if (hit) {
                clearTimeout(timeout);
                resolve(hit.receivedAt - triggerStart);
              } else {
                setTimeout(check, 5);
              }
            };
            check();
          }),
      ),
    );
    const maxLat = Math.max(...latencies);
    assert.ok(maxLat < 1000, `Expected max latency < 1000ms, got ${maxLat}ms`);
    console.log(`✓ 50 WS clients received ball #7 in max ${maxLat}ms (< 1000ms)`);

    // 8. Reconnect replay test: disconnect 1 client at seq 7, simulate 3 balls, reconnect with since=7
    const [reconnector] = clients;
    reconnector.ws.close();
    for (let i = 0; i < 3; i++) {
      await req('/api/matches/demo/simulate', {
        method: 'POST',
        token: adminToken,
        body: { action: i === 2 ? 'wicket' : 'dot' },
      });
    }

    const reconnected = await openWs(`${wsBase}/ws?matchId=demo&since=7`);
    // Now emit a live ball #11 immediately after reconnect
    await req('/api/matches/demo/simulate', {
      method: 'POST',
      token: adminToken,
      body: { action: 'four' },
    });

    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Reconnect replay did not reach seq 11')), 1500);
      const check = () => {
        const ballSeqs = reconnected.messages
          .filter((m) => m.msg.type === 'ball')
          .map((m) => m.msg.seq);
        if (ballSeqs.includes(11)) {
          clearTimeout(timeout);
          assert.deepEqual(ballSeqs, [8, 9, 10, 11]);
          resolve();
        } else {
          setTimeout(check, 10);
        }
      };
      check();
    });
    console.log('✓ Reconnect replay delivered missed [8, 9, 10] strictly before live [11]');

    for (const c of clients) {
      try { c.ws.close(); } catch {}
    }
    reconnected.ws.close();

    // 9. Chat moderation (422) + rate limit (5 per 10s -> 429)
    const badChat = await req('/api/matches/demo/chat', {
      method: 'POST',
      token: fanToken,
      body: { text: 'You are an idiot loser' },
    });
    assert.equal(badChat.status, 422);

    for (let i = 1; i <= 5; i++) {
      const okChat = await req('/api/matches/demo/chat', {
        method: 'POST',
        token: fanToken,
        body: { text: `What a match! Cheer #${i}` },
      });
      assert.equal(okChat.status, 201);
    }
    const rateLimited = await req('/api/matches/demo/chat', {
      method: 'POST',
      token: fanToken,
      body: { text: 'One too many!' },
    });
    assert.equal(rateLimited.status, 429);
    console.log('✓ Fan chat moderation (422) & rate limit (5/10s -> 429) verified');

    // 10. Ask the match (grounded stat + explicit refusal of unknown data)
    const askTop = await req('/api/matches/demo/ask', {
      method: 'POST',
      body: { question: 'Who is the top scorer?' },
    });
    assert.equal(askTop.status, 200);
    assert.ok(askTop.json.answer.includes('R. Sharma'));
    assert.equal(askTop.json.refused, false);

    const askWeather = await req('/api/matches/demo/ask', {
      method: 'POST',
      body: { question: 'What is the weather forecast tomorrow?' },
    });
    assert.equal(askWeather.status, 200);
    assert.equal(askWeather.json.refused, true);
    console.log('✓ Ask the match grounded answer + out-of-scope refusal verified');

    console.log('\nALL CONTRACT, REPLAY & LOAD TESTS PASSED!');
  } finally {
    await instance.close();
  }
}

run().catch((err) => {
  console.error('CONTRACT TEST FAILED:', err);
  process.exit(1);
});
