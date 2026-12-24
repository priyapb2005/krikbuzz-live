import test from 'node:test';
import assert from 'node:assert/strict';

import { hashPassword, verifyPassword, signToken, verifyToken } from '../server/auth.js';
import { formatOvers, computeInningsStats, DEMO_TEAMS } from '../server/cricket.js';
import { bucketForRuns, scorePredictionBucket } from '../server/config.js';
import { SlidingWindowRateLimiter } from '../server/chat.js';
import { createAiService, verifyGroundedNumbers } from '../server/ai.js';

test('auth: scrypt password hashing and verification', () => {
  const hash = hashPassword('Cricket@2026');
  assert.ok(hash.includes(':'));
  assert.equal(verifyPassword('Cricket@2026', hash), true);
  assert.equal(verifyPassword('wrong-password', hash), false);
});

test('auth: HMAC JWT sign, verify, and tamper rejection', () => {
  const token = signToken({ sub: 'usr_1', role: 'fan', name: 'Aarav' }, 'secret-key', 60);
  const payload = verifyToken(token, 'secret-key');
  assert.equal(payload.sub, 'usr_1');
  assert.equal(payload.role, 'fan');
  assert.equal(verifyToken(token, 'different-secret'), null);
  assert.equal(verifyToken(token + 'x', 'secret-key'), null);
});

test('cricket: legal balls only advance overs, extras add runs accurately', () => {
  assert.equal(formatOvers(0), '0.0');
  assert.equal(formatOvers(5), '0.5');
  assert.equal(formatOvers(6), '1.0');
  assert.equal(formatOvers(11), '1.5');
  assert.equal(formatOvers(12), '2.0');

  const balls = [
    { seq: 1, over: 1, isLegal: true, runsOffBat: 4, extras: 0, extraType: null, totalRuns: 4, isWicket: false, batter: 'R. Sharma', nonStriker: 'Y. Jaiswal', bowler: 'M. Starc', eventLabel: '4' },
    { seq: 2, over: 1, isLegal: false, runsOffBat: 0, extras: 1, extraType: 'wide', totalRuns: 1, isWicket: false, batter: 'R. Sharma', nonStriker: 'Y. Jaiswal', bowler: 'M. Starc', eventLabel: 'Wd' },
    { seq: 3, over: 1, isLegal: true, runsOffBat: 1, extras: 0, extraType: null, totalRuns: 1, isWicket: false, batter: 'R. Sharma', nonStriker: 'Y. Jaiswal', bowler: 'M. Starc', eventLabel: '1' },
    { seq: 4, over: 1, isLegal: true, runsOffBat: 6, extras: 0, extraType: null, totalRuns: 6, isWicket: false, batter: 'Y. Jaiswal', nonStriker: 'R. Sharma', bowler: 'M. Starc', eventLabel: '6' },
    { seq: 5, over: 1, isLegal: true, runsOffBat: 0, extras: 0, extraType: null, totalRuns: 0, isWicket: true, wicketType: 'bowled', dismissedBatter: 'Y. Jaiswal', batter: 'Y. Jaiswal', nonStriker: 'R. Sharma', bowler: 'M. Starc', eventLabel: 'W' },
    { seq: 6, over: 1, isLegal: true, runsOffBat: 0, extras: 1, extraType: 'legbye', totalRuns: 1, isWicket: false, batter: 'V. Kohli', nonStriker: 'R. Sharma', bowler: 'M. Starc', eventLabel: 'LB1' },
    { seq: 7, over: 1, isLegal: true, runsOffBat: 2, extras: 0, extraType: null, totalRuns: 2, isWicket: false, batter: 'V. Kohli', nonStriker: 'R. Sharma', bowler: 'M. Starc', eventLabel: '2' },
  ];

  const stats = computeInningsStats(balls, { batting: DEMO_TEAMS.home, bowling: DEMO_TEAMS.away }, 6);
  assert.equal(stats.runs, 15);
  assert.equal(stats.wickets, 1);
  assert.equal(stats.legalBalls, 6);
  assert.equal(stats.overs, '1.0');
  assert.equal(stats.runRate, 15);
  assert.equal(stats.fours, 1);
  assert.equal(stats.sixes, 1);
  assert.equal(stats.extras.wide, 1);
  assert.equal(stats.extras.legbye, 1);
  assert.equal(stats.extras.total, 2);

  // Leg-bye does not count against bowler runs
  const starc = stats.bowlingCard.find((b) => b.name === 'M. Starc');
  assert.equal(starc.runs, 14);
  assert.equal(starc.wickets, 1);
  assert.equal(starc.overs, '1.0');
  assert.equal(starc.wides, 1);
  assert.equal(stats.fallOfWickets.length, 1);
  assert.equal(stats.fallOfWickets[0].batter, 'Y. Jaiswal');
});

test('predictions: bucket boundaries and scoring rules (10 exact, 3 adjacent, 0 far)', () => {
  assert.equal(bucketForRuns(0), '0-5');
  assert.equal(bucketForRuns(5), '0-5');
  assert.equal(bucketForRuns(6), '6-10');
  assert.equal(bucketForRuns(10), '6-10');
  assert.equal(bucketForRuns(11), '11+');
  assert.equal(bucketForRuns(24), '11+');

  assert.equal(scorePredictionBucket('6-10', '6-10'), 10);
  assert.equal(scorePredictionBucket('0-5', '6-10'), 3);
  assert.equal(scorePredictionBucket('11+', '6-10'), 3);
  assert.equal(scorePredictionBucket('0-5', '11+'), 0);
  assert.equal(scorePredictionBucket('11+', '0-5'), 0);
});

test('chat: sliding window rate limiter enforces 5 messages per 10s', () => {
  const limiter = new SlidingWindowRateLimiter(5, 10_000);
  const t0 = 1_000_000;
  for (let i = 0; i < 5; i++) {
    assert.equal(limiter.check('u1', t0 + i * 100).allowed, true);
  }
  const blocked = limiter.check('u1', t0 + 1000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 1);

  // Other user unaffected
  assert.equal(limiter.check('u2', t0 + 1000).allowed, true);

  // After window expires, allowed again
  assert.equal(limiter.check('u1', t0 + 10_500).allowed, true);
});

test('ai: moderation blocks abuse and allows normal cricket banter', async () => {
  const ai = createAiService();
  const abusive = await ai.moderateMessage('You are a total idiot and loser');
  assert.equal(abusive.allowed, false);

  const profanity = await ai.moderateMessage('what the fuck was that shot');
  assert.equal(profanity.allowed, false);

  const banter = await ai.moderateMessage('What a smash from Kohli!! Come on India!');
  assert.equal(banter.allowed, true);

  const banter2 = await ai.moderateMessage('Terrible wide ball, pressure is on the bowler!');
  assert.equal(banter2.allowed, true);
});

test('ai: numeric grounding verifier catches hallucinated stats', () => {
  const ctx = { batter: 'V. Kohli', runs: 42, balls: 21, strikeRate: 200 };
  assert.equal(verifyGroundedNumbers('V. Kohli scored 42 off 21 balls (SR 200).', ctx).valid, true);
  const bad = verifyGroundedNumbers('V. Kohli scored 42 off 21 balls with career avg 58.3.', ctx);
  assert.equal(bad.valid, false);
  assert.ok(bad.unverified.includes(58.3));
});
