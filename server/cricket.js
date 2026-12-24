export const DEMO_TEAMS = {
  home: {
    code: 'IND',
    name: 'India',
    color: '#1b5e9c',
    batters: [
      'R. Sharma',
      'Y. Jaiswal',
      'V. Kohli',
      'S. Yadav',
      'H. Pandya',
      'R. Pant',
      'R. Jadeja',
      'A. Patel',
      'J. Bumrah',
      'M. Siraj',
      'A. Singh',
    ],
    bowlers: ['J. Bumrah', 'A. Singh', 'M. Siraj', 'H. Pandya', 'A. Patel', 'R. Jadeja'],
  },
  away: {
    code: 'AUS',
    name: 'Australia',
    color: '#c99700',
    batters: [
      'T. Head',
      'M. Marsh',
      'S. Smith',
      'G. Maxwell',
      'M. Stoinis',
      'T. David',
      'J. Inglis',
      'P. Cummins',
      'M. Starc',
      'A. Zampa',
      'J. Hazlewood',
    ],
    bowlers: ['M. Starc', 'J. Hazlewood', 'P. Cummins', 'A. Zampa', 'G. Maxwell', 'M. Stoinis'],
  },
};

export const SECONDARY_TEAMS = {
  home: {
    code: 'MI',
    name: 'Mumbai Indians',
    color: '#0f4c81',
    batters: [
      'R. Sharma',
      'I. Kishan',
      'S. Yadav',
      'T. Varma',
      'H. Pandya',
      'T. David',
      'N. Wadhera',
      'G. Coetzee',
      'P. Chawla',
      'J. Bumrah',
      'M. Madhwal',
    ],
    bowlers: ['J. Bumrah', 'G. Coetzee', 'M. Madhwal', 'H. Pandya', 'P. Chawla'],
  },
  away: {
    code: 'CSK',
    name: 'Chennai Super Kings',
    color: '#d4a017',
    batters: [
      'R. Gaikwad',
      'D. Conway',
      'A. Rahane',
      'S. Dube',
      'D. Mitchell',
      'R. Jadeja',
      'MS Dhoni',
      'S. Thakur',
      'D. Chahar',
      'M. Pathirana',
      'T. Deshpande',
    ],
    bowlers: ['D. Chahar', 'T. Deshpande', 'M. Pathirana', 'R. Jadeja', 'S. Thakur'],
  },
};

export function formatOvers(legalBalls) {
  const completed = Math.floor(legalBalls / 6);
  const rem = legalBalls % 6;
  return `${completed}.${rem}`;
}

export function round2(num) {
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

export function getInningsTeams(match, innings) {
  const home = JSON.parse(match.team_home_json);
  const away = JSON.parse(match.team_away_json);
  if (innings === 1) {
    return { batting: home, bowling: away };
  }
  return { batting: away, bowling: home };
}

export function computeInningsStats(balls, teamMeta, oversPerInnings) {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let fours = 0;
  let sixes = 0;
  const extrasBreakdown = { wide: 0, noball: 0, bye: 0, legbye: 0, total: 0 };

  const battersMap = new Map();
  const bowlersMap = new Map();
  const oversMap = new Map();
  const fallOfWickets = [];

  function ensureBatter(name) {
    if (!battersMap.has(name)) {
      battersMap.set(name, {
        name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        isOut: false,
        dismissal: 'not out',
      });
    }
    return battersMap.get(name);
  }

  function ensureBowler(name) {
    if (!bowlersMap.has(name)) {
      bowlersMap.set(name, {
        name,
        legalBalls: 0,
        overs: '0.0',
        maidens: 0,
        runs: 0,
        wickets: 0,
        wides: 0,
        noBalls: 0,
        economy: 0,
      });
    }
    return bowlersMap.get(name);
  }

  function ensureOver(overNum) {
    if (!oversMap.has(overNum)) {
      oversMap.set(overNum, {
        over: overNum,
        runs: 0,
        bowlerRuns: 0,
        wickets: 0,
        legalBalls: 0,
        completed: false,
        bowler: '',
        events: [],
      });
    }
    return oversMap.get(overNum);
  }

  let striker = teamMeta.batting.batters[0];
  let nonStriker = teamMeta.batting.batters[1];
  let nextBatterIndex = 2;
  let lastBowler = teamMeta.bowling.bowlers[0];

  if (balls.length > 0) {
    ensureBatter(striker);
    ensureBatter(nonStriker);
  }

  for (const ball of balls) {
    const isLegal = Boolean(ball.isLegal ?? ball.is_legal);
    const runsOffBat = Number(ball.runsOffBat ?? ball.runs_off_bat ?? 0);
    const extras = Number(ball.extras ?? 0);
    const extraType = ball.extraType ?? ball.extra_type ?? null;
    const totalRuns = Number(ball.totalRuns ?? ball.total_runs ?? runsOffBat + extras);
    const isWicket = Boolean(ball.isWicket ?? ball.is_wicket);
    const wicketType = ball.wicketType ?? ball.wicket_type ?? null;
    const overNum = Number(ball.over ?? ball.over_num);
    const batterName = ball.batter;
    const nonStrikerName = ball.nonStriker ?? ball.non_striker;
    const bowlerName = ball.bowler;
    const dismissedName = ball.dismissedBatter ?? ball.dismissed_batter ?? batterName;

    const bat = ensureBatter(batterName);
    ensureBatter(nonStrikerName);
    const bowl = ensureBowler(bowlerName);
    const ov = ensureOver(overNum);

    ov.bowler = bowlerName;
    ov.runs += totalRuns;
    ov.events.push({
      seq: ball.seq,
      label: ball.eventLabel ?? ball.event_label,
      totalRuns,
      isWicket,
      isLegal,
      extraType,
    });

    runs += totalRuns;
    extrasBreakdown.total += extras;
    if (extraType === 'wide') {
      extrasBreakdown.wide += extras;
      bowl.wides += 1;
      bowl.runs += totalRuns;
      ov.bowlerRuns += totalRuns;
    } else if (extraType === 'noball') {
      extrasBreakdown.noball += extras;
      bowl.noBalls += 1;
      bowl.runs += totalRuns;
      ov.bowlerRuns += totalRuns;
      bat.balls += 1;
      bat.runs += runsOffBat;
    } else if (extraType === 'bye') {
      extrasBreakdown.bye += extras;
      bat.balls += 1;
    } else if (extraType === 'legbye') {
      extrasBreakdown.legbye += extras;
      bat.balls += 1;
    } else {
      bat.balls += 1;
      bat.runs += runsOffBat;
      bowl.runs += runsOffBat;
      ov.bowlerRuns += runsOffBat;
    }

    if (runsOffBat === 4) {
      bat.fours += 1;
      fours += 1;
    } else if (runsOffBat === 6) {
      bat.sixes += 1;
      sixes += 1;
    }

    if (isLegal) {
      legalBalls += 1;
      bowl.legalBalls += 1;
      ov.legalBalls += 1;
    }

    striker = batterName;
    nonStriker = nonStrikerName;
    lastBowler = bowlerName;

    if (isWicket) {
      wickets += 1;
      ov.wickets += 1;
      if (wicketType !== 'run out') {
        bowl.wickets += 1;
      }
      const outBat = ensureBatter(dismissedName);
      outBat.isOut = true;
      outBat.dismissal = `${wicketType || 'out'} b ${bowlerName}`;
      fallOfWickets.push({
        wicketNumber: wickets,
        score: runs,
        overs: formatOvers(legalBalls),
        batter: dismissedName,
        bowler: bowlerName,
        wicketType: wicketType || 'out',
      });

      const incoming = teamMeta.batting.batters[nextBatterIndex];
      if (incoming) {
        if (dismissedName === striker) {
          striker = incoming;
        } else {
          nonStriker = incoming;
        }
        nextBatterIndex += 1;
        ensureBatter(incoming);
      }
    }

    // Strike rotation on odd runs
    const swapRuns = extraType === 'wide' ? Math.max(0, extras - 1) : runsOffBat;
    if (swapRuns % 2 === 1) {
      [striker, nonStriker] = [nonStriker, striker];
    }

    // End of over: mark completed, check maiden, rotate strike
    if (isLegal && ov.legalBalls === 6) {
      ov.completed = true;
      if (ov.bowlerRuns === 0) {
        bowl.maidens += 1;
      }
      [striker, nonStriker] = [nonStriker, striker];
    }
  }

  const battingCard = [...battersMap.values()].map((b) => ({
    ...b,
    strikeRate: b.balls > 0 ? round2((b.runs / b.balls) * 100) : 0,
    isAtCrease: !b.isOut && (b.name === striker || b.name === nonStriker),
    isOnStrike: !b.isOut && b.name === striker,
  }));

  const bowlingCard = [...bowlersMap.values()].map((b) => ({
    ...b,
    overs: formatOvers(b.legalBalls),
    economy: b.legalBalls > 0 ? round2(b.runs / (b.legalBalls / 6)) : 0,
  }));

  const overs = [...oversMap.values()].sort((a, b) => a.over - b.over);
  const runRate = legalBalls > 0 ? round2(runs / (legalBalls / 6)) : 0;
  const maxLegalBalls = oversPerInnings * 6;
  const isCompleted = wickets >= 10 || legalBalls >= maxLegalBalls;

  const activeOver =
    overs.length > 0 && !overs[overs.length - 1].completed
      ? overs[overs.length - 1].over
      : Math.min(overs.length + 1, oversPerInnings);

  const startedOvers = new Set(overs.map((o) => o.over));

  return {
    team: teamMeta.batting,
    bowlingTeam: teamMeta.bowling,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    oversPerInnings,
    runRate,
    fours,
    sixes,
    extras: extrasBreakdown,
    battingCard,
    bowlingCard,
    oversBreakdown: overs,
    fallOfWickets,
    isCompleted,
    striker,
    nonStriker,
    nextBatterIndex,
    lastBowler,
    activeOver,
    startedOvers: [...startedOvers],
    currentOverEvents:
      overs.length > 0 && !overs[overs.length - 1].completed
        ? overs[overs.length - 1].events
        : overs.length > 0
          ? overs[overs.length - 1].events
          : [],
  };
}

export function computeMatchScorecard(match, loopBalls) {
  const inn1Balls = loopBalls.filter((b) => (b.innings ?? b.innings) === 1);
  const inn2Balls = loopBalls.filter((b) => (b.innings ?? b.innings) === 2);

  const inn1 = computeInningsStats(inn1Balls, getInningsTeams(match, 1), match.overs_per_innings);
  const inn2 = computeInningsStats(inn2Balls, getInningsTeams(match, 2), match.overs_per_innings);

  const currentInnings = match.current_innings;
  const active = currentInnings === 1 ? inn1 : inn2;
  const target = currentInnings === 2 ? inn1.runs + 1 : match.target || null;
  const totalBallsInInnings = match.overs_per_innings * 6;
  const remainingBalls = Math.max(0, totalBallsInInnings - inn2.legalBalls);
  const runsNeeded = target !== null ? Math.max(0, target - inn2.runs) : null;
  const requiredRunRate =
    currentInnings === 2 && target !== null && remainingBalls > 0 && runsNeeded > 0
      ? round2(runsNeeded / (remainingBalls / 6))
      : 0;

  let statusLine = '';
  if (match.status === 'completed' && match.result_text) {
    statusLine = match.result_text;
  } else if (match.status === 'innings_break') {
    statusLine = `Innings break · ${inn2.team.name} need ${inn1.runs + 1} runs in ${match.overs_per_innings} overs`;
  } else if (currentInnings === 2 && target !== null) {
    statusLine = `${inn2.team.code} need ${runsNeeded} run${runsNeeded === 1 ? '' : 's'} from ${remainingBalls} ball${remainingBalls === 1 ? '' : 's'} (RRR ${requiredRunRate.toFixed(2)})`;
  } else {
    statusLine = `${inn1.team.name} batting · ${match.overs_per_innings}-over match`;
  }

  // Determine next predictable over (first over that has NOT started yet)
  let openPredictionInnings = currentInnings;
  let openPredictionOver = null;
  if (match.status === 'live') {
    const started = new Set(active.startedOvers);
    for (let o = 1; o <= match.overs_per_innings; o++) {
      if (!started.has(o)) {
        openPredictionOver = o;
        break;
      }
    }
    if (openPredictionOver === null && currentInnings === 1) {
      openPredictionInnings = 2;
      openPredictionOver = 1;
    }
  } else if (match.status === 'innings_break') {
    openPredictionInnings = 2;
    openPredictionOver = 1;
  }

  return {
    matchId: match.id,
    title: match.title,
    shortTitle: match.short_title,
    format: match.format,
    venue: match.venue,
    toss: match.toss_text,
    oversPerInnings: match.overs_per_innings,
    status: match.status,
    loopNumber: match.loop_number,
    lastSeq: match.last_seq,
    currentInnings,
    runs: active.runs,
    wickets: active.wickets,
    overs: active.overs,
    legalBalls: active.legalBalls,
    runRate: active.runRate,
    target,
    runsNeeded,
    remainingBalls,
    requiredRunRate,
    resultText: match.result_text || null,
    statusLine,
    battingTeam: active.team,
    bowlingTeam: active.bowlingTeam,
    striker: active.battingCard.find((b) => b.name === active.striker) || null,
    nonStriker: active.battingCard.find((b) => b.name === active.nonStriker) || null,
    currentBowler: active.bowlingCard.find((b) => b.name === active.lastBowler) || null,
    currentOverEvents: active.currentOverEvents,
    openPrediction:
      openPredictionOver !== null
        ? { innings: openPredictionInnings, over: openPredictionOver }
        : null,
    innings: {
      1: {
        team: inn1.team,
        runs: inn1.runs,
        wickets: inn1.wickets,
        overs: inn1.overs,
        legalBalls: inn1.legalBalls,
        runRate: inn1.runRate,
        fours: inn1.fours,
        sixes: inn1.sixes,
        extras: inn1.extras,
        battingCard: inn1.battingCard,
        bowlingCard: inn1.bowlingCard,
        oversBreakdown: inn1.oversBreakdown,
        fallOfWickets: inn1.fallOfWickets,
      },
      2: {
        team: inn2.team,
        runs: inn2.runs,
        wickets: inn2.wickets,
        overs: inn2.overs,
        legalBalls: inn2.legalBalls,
        runRate: inn2.runRate,
        fours: inn2.fours,
        sixes: inn2.sixes,
        extras: inn2.extras,
        battingCard: inn2.battingCard,
        bowlingCard: inn2.bowlingCard,
        oversBreakdown: inn2.oversBreakdown,
        fallOfWickets: inn2.fallOfWickets,
      },
    },
  };
}

export function seedDefaultMatches(db) {
  const now = Date.now();
  const existingDemo = db.prepare('SELECT id FROM matches WHERE id = ?').get('demo');
  if (!existingDemo) {
    db.prepare(
      `INSERT INTO matches (
        id, title, short_title, format, venue, overs_per_innings,
        team_home_json, team_away_json, toss_text, status, current_innings,
        loop_number, last_seq, target, result_text, is_demo, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'live', 1, 1, 0, NULL, NULL, 1, ?, ?)`,
    ).run(
      'demo',
      'India vs Australia · T20 Live Classic',
      'IND vs AUS',
      'T20 (6 ov)',
      'Wankhede Stadium, Mumbai',
      6,
      JSON.stringify(DEMO_TEAMS.home),
      JSON.stringify(DEMO_TEAMS.away),
      'India won the toss and elected to bat first',
      now,
      now,
    );
  }

  const existingSecondary = db.prepare('SELECT id FROM matches WHERE id = ?').get('mi-vs-csk');
  if (!existingSecondary) {
    db.prepare(
      `INSERT INTO matches (
        id, title, short_title, format, venue, overs_per_innings,
        team_home_json, team_away_json, toss_text, status, current_innings,
        loop_number, last_seq, target, result_text, is_demo, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'live', 1, 1, 0, NULL, NULL, 0, ?, ?)`,
    ).run(
      'mi-vs-csk',
      'Mumbai Indians vs Chennai Super Kings · Classic',
      'MI vs CSK',
      'T20 (6 ov)',
      'M. A. Chidambaram Stadium, Chennai',
      6,
      JSON.stringify(SECONDARY_TEAMS.home),
      JSON.stringify(SECONDARY_TEAMS.away),
      'Mumbai Indians won the toss and elected to bat first',
      now,
      now,
    );
  }
}

export function formatMatchListRow(row, scorecard) {
  return {
    id: row.id,
    title: row.title,
    shortTitle: row.short_title,
    format: row.format,
    venue: row.venue,
    oversPerInnings: row.overs_per_innings,
    toss: row.toss_text,
    status: row.status,
    currentInnings: row.current_innings,
    loopNumber: row.loop_number,
    lastSeq: row.last_seq,
    target: row.target,
    resultText: row.result_text || null,
    isDemo: Boolean(row.is_demo),
    homeTeam: JSON.parse(row.team_home_json),
    awayTeam: JSON.parse(row.team_away_json),
    scorecard,
    updatedAt: row.updated_at,
  };
}
