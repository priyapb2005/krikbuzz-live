import { config } from './config.js';

const ABUSIVE_PATTERNS = [
  { pattern: /\b(idiot|moron|stupid|loser|pathetic|trash)\s+(fan|fans|people|guy|dude|bro|you|u|all|indian|australian|pakistani)\b/i, reason: 'Personal insult or harassment' },
  { pattern: /\byou\s+(are|r)\s+(?:(?:an?|the|such|so|just|totally|total|complete|absolute|really|very)\s+)*(idiot|moron|stupid|dumb|trash|garbage|loser|fool|clown|scum|useless|pathetic)\b/i, reason: 'Personal insult directed at another user' },
  { pattern: /\b(fuck|fucking|fucker|motherfucker|shithead|bullshit|asshole|bastard|bitch|dickhead|cunt|slut|whore|prick)\b/i, reason: 'Profanity or abusive language' },
  { pattern: /\b(madarchod|behenchod|bhenchod|chutiya|bhosdike|harami|kamina|kutte|gandu|randi|bc|mc)\b/i, reason: 'Abusive slang detected' },
  { pattern: /\b(kys|kill yourself|go die|hope you die|i will kill|murder you|beat you up|slap you)\b/i, reason: 'Threat or self-harm encouragement' },
  { pattern: /\b(nigger|faggot|retard|retarded|spic|chink|paki|kike)\b/i, reason: 'Hate speech or slur' },
  { pattern: /\b(shut up|stfu)\b/i, reason: 'Hostile or abusive language' },
  { pattern: /\b(scam|free crypto|click here|whatsapp me \+?\d{7,}|telegram @\w+)\b/i, reason: 'Spam or unsolicited promotion' },
];

const OUT_OF_SCOPE_PATTERNS = [
  /\b(weather|rain|forecast|temperature|humidity|wind|cloud)\b/i,
  /\b(ticket|tickets|price|parking|seat|stadium capacity|crowd size|attendance)\b/i,
  /\b(umpire|referee|commentator name|broadcast|channel|tv|streaming|hotstar|jio)\b/i,
  /\b(career|all[- ]time|world cup history|last year|previous series|ranking|icc ranking|salary|net worth|age|birthday|wife|height|jersey)\b/i,
  /\b(who will win|predict|win probability|odds|bet|betting|fantasy pick|dream11)\b/i,
  /\b(next match|upcoming schedule|tomorrow|fixture|table|points table)\b/i,
  /\b(ball speed|kmph|km\/h|mph|swing angle|spin rate|drs|ultraedge|hawk[- ]eye|pitch report|dew factor)\b/i,
];

function extractNumbers(text) {
  const matches = String(text || '').match(/\d+(?:\.\d+)?/g);
  return matches ? matches.map((m) => Number(m)) : [];
}

function collectAllowedNumbers(obj, out = new Set()) {
  if (typeof obj === 'number' && Number.isFinite(obj)) {
    out.add(obj);
    out.add(Math.floor(obj));
    out.add(Math.round(obj));
    out.add(Number(obj.toFixed(1)));
    out.add(Number(obj.toFixed(2)));
    return out;
  }
  if (typeof obj === 'string') {
    for (const n of extractNumbers(obj)) {
      out.add(n);
      out.add(Math.floor(n));
    }
    return out;
  }
  if (Array.isArray(obj)) {
    for (const item of obj) collectAllowedNumbers(item, out);
    return out;
  }
  if (obj && typeof obj === 'object') {
    for (const val of Object.values(obj)) collectAllowedNumbers(val, out);
  }
  return out;
}

export function verifyGroundedNumbers(answerText, contextObj, extraAllowed = [0, 1, 2, 3, 4, 6]) {
  const allowed = collectAllowedNumbers(contextObj, new Set(extraAllowed));
  const used = extractNumbers(answerText);
  const unverified = [];
  for (const num of used) {
    let ok = false;
    for (const a of allowed) {
      if (Math.abs(a - num) < 0.05) {
        ok = true;
        break;
      }
    }
    if (!ok) unverified.push(num);
  }
  return { valid: unverified.length === 0, unverified };
}

function pickVariant(seed, list) {
  return list[Math.abs(seed) % list.length];
}

export function createAiService() {
  async function callExternalLlm({ systemPrompt, userPrompt, temperature = 0, maxTokens = 180 }) {
    const { provider, timeoutMs } = config.llm;
    if (provider === 'local') return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      if (provider === 'gemini' && config.llm.geminiApiKey) {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${config.llm.geminiModel}:generateContent?key=${encodeURIComponent(config.llm.geminiApiKey)}`;
        const resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
            generationConfig: { temperature, maxOutputTokens: maxTokens },
          }),
        });
        if (!resp.ok) return null;
        const json = await resp.json();
        return json.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
      }

      const openAiCompat = {
        groq: {
          url: 'https://api.groq.com/openai/v1/chat/completions',
          key: config.llm.groqApiKey,
          model: config.llm.groqModel,
        },
        openrouter: {
          url: 'https://openrouter.ai/api/v1/chat/completions',
          key: config.llm.openrouterApiKey,
          model: config.llm.openrouterModel,
        },
        openai: {
          url: 'https://api.openai.com/v1/chat/completions',
          key: config.llm.openaiApiKey,
          model: config.llm.openaiModel,
        },
      }[provider];

      if (!openAiCompat || !openAiCompat.key) return null;

      const resp = await fetch(openAiCompat.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${openAiCompat.key}`,
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: openAiCompat.model,
          temperature,
          max_tokens: maxTokens,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
      if (!resp.ok) return null;
      const json = await resp.json();
      return json.choices?.[0]?.message?.content?.trim() || null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  function buildLocalCommentary(ball) {
    const label = ball.overBallLabel || `${ball.over - 1}.${ball.ballInOver}`;
    const score = `${ball.scoreRuns}/${ball.scoreWickets}`;
    const seed = ball.seq;

    if (ball.isWicket) {
      const how = ball.wicketType || 'out';
      const dismissed = ball.dismissedBatter || ball.batter;
      return pickVariant(seed, [
        `${label} WICKET! ${ball.bowler} strikes — ${dismissed} is ${how}! Score moves to ${score}.`,
        `${label} OUT! Big breakthrough for ${ball.bowler} as ${dismissed} falls (${how}). ${score} on the board.`,
        `${label} ${dismissed} departs (${how}) off ${ball.bowler}! Pressure builds with the score at ${score}.`,
      ]);
    }
    if (ball.extraType === 'wide') {
      return pickVariant(seed, [
        `${label} Wide ball from ${ball.bowler} — ${ball.totalRuns} extra run${ball.totalRuns === 1 ? '' : 's'} added, ${score}.`,
        `${label} Stray line from ${ball.bowler}, called wide (${ball.totalRuns} run${ball.totalRuns === 1 ? '' : 's'}). Score ${score}.`,
      ]);
    }
    if (ball.extraType === 'noball') {
      return pickVariant(seed, [
        `${label} No-ball by ${ball.bowler}! ${ball.totalRuns} run${ball.totalRuns === 1 ? '' : 's'} added to the total, now ${score}.`,
        `${label} Overstepped! ${ball.bowler} concedes a no-ball and ${ball.totalRuns} total run${ball.totalRuns === 1 ? '' : 's'} (${score}).`,
      ]);
    }
    if (ball.runsOffBat === 6) {
      return pickVariant(seed, [
        `${label} SIX! ${ball.batter} launches ${ball.bowler} for a maximum — ${score}!`,
        `${label} Massive hit! ${ball.batter} sends ${ball.bowler} over the rope for 6. Score ${score}.`,
        `${label} Clean strike from ${ball.batter}, 6 runs off ${ball.bowler}! Total now ${score}.`,
      ]);
    }
    if (ball.runsOffBat === 4) {
      return pickVariant(seed, [
        `${label} FOUR! ${ball.batter} punches ${ball.bowler} to the boundary — ${score}.`,
        `${label} Cracked away for 4 by ${ball.batter} off ${ball.bowler}! Score reaches ${score}.`,
        `${label} Precision timing from ${ball.batter}, four runs off ${ball.bowler} (${score}).`,
      ]);
    }
    if (ball.runsOffBat === 3) {
      return `${label} ${ball.batter} works ${ball.bowler} into the gap and runs 3! Score ${score}.`;
    }
    if (ball.runsOffBat === 2) {
      return pickVariant(seed, [
        `${label} Good running! ${ball.batter} takes 2 off ${ball.bowler}, moving the score to ${score}.`,
        `${label} Placed neatly for a brace by ${ball.batter} off ${ball.bowler} (${score}).`,
      ]);
    }
    if (ball.runsOffBat === 1) {
      return pickVariant(seed, [
        `${label} ${ball.batter} rotates the strike with a single off ${ball.bowler}. Score ${score}.`,
        `${label} Neat push for 1 run by ${ball.batter} against ${ball.bowler}, total ${score}.`,
      ]);
    }
    if (ball.extraType === 'legbye' || ball.extraType === 'bye') {
      return `${label} ${ball.totalRuns} ${ball.extraType}${ball.totalRuns === 1 ? '' : 's'} taken off ${ball.bowler}. Score ${score}.`;
    }
    return pickVariant(seed, [
      `${label} Dot ball. ${ball.bowler} keeps ${ball.batter} quiet — ${score}.`,
      `${label} Tight line from ${ball.bowler}, no run for ${ball.batter} (${score}).`,
      `${label} Defended back by ${ball.batter}; solid dot ball from ${ball.bowler}.`,
    ]);
  }

  async function generateCommentary(ball) {
    const ballFact = {
      overBall: ball.overBallLabel || `${ball.over - 1}.${ball.ballInOver}`,
      batter: ball.batter,
      bowler: ball.bowler,
      runsOffBat: ball.runsOffBat,
      extras: ball.extras,
      extraType: ball.extraType,
      totalRuns: ball.totalRuns,
      isWicket: ball.isWicket,
      wicketType: ball.wicketType,
      dismissedBatter: ball.dismissedBatter,
      score: `${ball.scoreRuns}/${ball.scoreWickets}`,
      overs: ball.scoreOvers,
    };

    if (config.llm.provider !== 'local') {
      const llmText = await callExternalLlm({
        systemPrompt:
          'You are a crisp cricket commentator. Write exactly ONE lively commentary line (max 22 words) using ONLY the JSON delivery data provided. Never invent shot angles, speeds, distances, players, or numbers not present in the JSON.',
        userPrompt: JSON.stringify(ballFact),
        temperature: 0.3,
        maxTokens: 70,
      });

      if (llmText) {
        const cleaned = llmText.replace(/^["']|["']$/g, '').split('\n')[0].trim();
        const check = verifyGroundedNumbers(cleaned, ballFact, [0, 1, 2, 3, 4, 6]);
        if (cleaned.length > 0 && cleaned.length <= 220 && check.valid) {
          return { text: cleaned, provider: config.llm.provider };
        }
      }
    }

    return { text: buildLocalCommentary(ball), provider: 'grounded-local' };
  }

  async function moderateMessage(text) {
    const trimmed = String(text || '').trim();
    for (const rule of ABUSIVE_PATTERNS) {
      if (rule.pattern.test(trimmed)) {
        return { allowed: false, reason: rule.reason, provider: 'guardrail-rules' };
      }
    }

    if (config.llm.provider !== 'local') {
      const verdict = await callExternalLlm({
        systemPrompt:
          'You moderate live cricket fan chat. Reply strictly with "ALLOW" or "BLOCK: <short reason>". Allow passionate sports banter (e.g. "what a smash", "terrible over", "crush them"). Block abuse, hate speech, slurs, harassment, threats, personal insults, doxxing, or spam.',
        userPrompt: trimmed,
        temperature: 0,
        maxTokens: 40,
      });
      if (verdict) {
        if (verdict.toUpperCase().startsWith('BLOCK')) {
          const reason = verdict.split(':').slice(1).join(':').trim() || 'Violates community guidelines';
          return { allowed: false, reason, provider: config.llm.provider };
        }
        return { allowed: true, reason: null, provider: config.llm.provider };
      }
    }

    return { allowed: true, reason: null, provider: 'guardrail-rules' };
  }

  function buildMatchContext(scorecard, recentBalls) {
    const allBatters = [
      ...scorecard.innings[1].battingCard.map((b) => ({
        innings: 1,
        team: scorecard.innings[1].team.code,
        ...b,
      })),
      ...scorecard.innings[2].battingCard.map((b) => ({
        innings: 2,
        team: scorecard.innings[2].team.code,
        ...b,
      })),
    ];

    const allBowlers = [
      ...scorecard.innings[1].bowlingCard.map((b) => ({
        innings: 1,
        team: scorecard.innings[1].team.code,
        ...b,
      })),
      ...scorecard.innings[2].bowlingCard.map((b) => ({
        innings: 2,
        team: scorecard.innings[2].team.code,
        ...b,
      })),
    ];

    return {
      matchTitle: scorecard.title,
      venue: scorecard.venue,
      format: scorecard.format,
      toss: scorecard.toss,
      status: scorecard.status,
      statusLine: scorecard.statusLine,
      currentInnings: scorecard.currentInnings,
      oversPerInnings: scorecard.oversPerInnings,
      target: scorecard.target,
      runsNeeded: scorecard.runsNeeded,
      remainingBalls: scorecard.remainingBalls,
      requiredRunRate: scorecard.requiredRunRate,
      innings1: {
        team: scorecard.innings[1].team.name,
        code: scorecard.innings[1].team.code,
        score: `${scorecard.innings[1].runs}/${scorecard.innings[1].wickets}`,
        runs: scorecard.innings[1].runs,
        wickets: scorecard.innings[1].wickets,
        overs: scorecard.innings[1].overs,
        runRate: scorecard.innings[1].runRate,
        fours: scorecard.innings[1].fours,
        sixes: scorecard.innings[1].sixes,
        extras: scorecard.innings[1].extras,
        oversBreakdown: scorecard.innings[1].oversBreakdown.map((o) => ({
          over: o.over,
          runs: o.runs,
          wickets: o.wickets,
          bowler: o.bowler,
          completed: o.completed,
        })),
        fallOfWickets: scorecard.innings[1].fallOfWickets,
      },
      innings2: {
        team: scorecard.innings[2].team.name,
        code: scorecard.innings[2].team.code,
        score: `${scorecard.innings[2].runs}/${scorecard.innings[2].wickets}`,
        runs: scorecard.innings[2].runs,
        wickets: scorecard.innings[2].wickets,
        overs: scorecard.innings[2].overs,
        runRate: scorecard.innings[2].runRate,
        fours: scorecard.innings[2].fours,
        sixes: scorecard.innings[2].sixes,
        extras: scorecard.innings[2].extras,
        oversBreakdown: scorecard.innings[2].oversBreakdown.map((o) => ({
          over: o.over,
          runs: o.runs,
          wickets: o.wickets,
          bowler: o.bowler,
          completed: o.completed,
        })),
        fallOfWickets: scorecard.innings[2].fallOfWickets,
      },
      allBatters,
      allBowlers,
      recentBalls: recentBalls.slice(-8).map((b) => ({
        seq: b.seq,
        innings: b.innings,
        overBall: b.overBallLabel,
        batter: b.batter,
        bowler: b.bowler,
        event: b.eventLabel,
        totalRuns: b.totalRuns,
        score: `${b.scoreRuns}/${b.scoreWickets}`,
      })),
    };
  }

  function refusalAnswer() {
    return {
      answer:
        "I can only answer using the live stored data for this match (score, batters, bowlers, overs, boundaries, extras, fall of wickets, chase equation, toss, and venue). I don't have data to answer that question.",
      grounded: true,
      refused: true,
      sources: [],
      provider: 'grounded-guardrail',
    };
  }

  function answerLocally(question, scorecard, ctx) {
    const q = question.trim().toLowerCase();

    if (OUT_OF_SCOPE_PATTERNS.some((p) => p.test(q))) {
      return refusalAnswer();
    }

    const totalBallsBowled =
      scorecard.innings[1].legalBalls + scorecard.innings[2].legalBalls;
    if (totalBallsBowled === 0 && !/\b(toss|venue|where|team|format|who is playing)\b/i.test(q)) {
      return {
        answer:
          `No deliveries have been bowled yet in ${scorecard.title}. Toss: ${scorecard.toss}.`,
        grounded: true,
        refused: false,
        sources: ['match_metadata'],
        provider: 'grounded-local',
      };
    }

    const activeInn = scorecard.innings[scorecard.currentInnings];

    // Check if user asks about a specific player in the match
    const matchedBatter = ctx.allBatters.find((b) => {
      const last = b.name.split(' ').pop().toLowerCase();
      return (
        q.includes(b.name.toLowerCase()) ||
        (last.length >= 3 && new RegExp(`\\b${last}\\b`, 'i').test(q))
      );
    });
    const matchedBowler = ctx.allBowlers.find((b) => {
      const last = b.name.split(' ').pop().toLowerCase();
      return (
        q.includes(b.name.toLowerCase()) ||
        (last.length >= 3 && new RegExp(`\\b${last}\\b`, 'i').test(q))
      );
    });

    if (
      /\b(top scorer|highest scorer|most runs|leading run|best batter|who scored the most|leading scorer)\b/i.test(q)
    ) {
      const sorted = [...ctx.allBatters].sort((a, b) => b.runs - a.runs || a.balls - b.balls);
      if (sorted.length === 0 || sorted[0].runs === 0) {
        return {
          answer: 'No runs have been scored off the bat yet in the stored match data.',
          grounded: true,
          refused: false,
          sources: ['batting_card'],
          provider: 'grounded-local',
        };
      }
      const top = sorted[0];
      const runner = sorted[1] && sorted[1].runs > 0
        ? ` Next highest: ${sorted[1].name} with ${sorted[1].runs} (${sorted[1].balls}).`
        : '';
      return {
        answer: `The top scorer is ${top.name} (${top.team}) with ${top.runs} runs off ${top.balls} ball${top.balls === 1 ? '' : 's'} (SR ${top.strikeRate.toFixed(1)}, ${top.fours}x4, ${top.sixes}x6, ${top.isOut ? top.dismissal : 'not out'}).${runner}`,
        grounded: true,
        refused: false,
        sources: ['batting_card'],
        provider: 'grounded-local',
      };
    }

    if (
      /\b(most wickets|top bowler|leading wicket|best bowler|who took the most|wickets leader|wicket taker)\b/i.test(q)
    ) {
      const sorted = [...ctx.allBowlers].sort(
        (a, b) => b.wickets - a.wickets || a.runs - b.runs || a.economy - b.economy,
      );
      if (sorted.length === 0 || sorted[0].wickets === 0) {
        const bestEcon = [...ctx.allBowlers].sort((a, b) => a.economy - b.economy)[0];
        return {
          answer: bestEcon
            ? `No bowler has taken a wicket yet. Best economy so far is ${bestEcon.name} (${bestEcon.team}) with ${bestEcon.overs}-${bestEcon.maidens}-${bestEcon.runs}-${bestEcon.wickets} (econ ${bestEcon.economy.toFixed(2)}).`
            : 'No bowling figures are recorded yet.',
          grounded: true,
          refused: false,
          sources: ['bowling_card'],
          provider: 'grounded-local',
        };
      }
      const top = sorted[0];
      return {
        answer: `The leading wicket-taker is ${top.name} (${top.team}) with ${top.wickets} wicket${top.wickets === 1 ? '' : 's'} for ${top.runs} runs in ${top.overs} overs (economy ${top.economy.toFixed(2)}).`,
        grounded: true,
        refused: false,
        sources: ['bowling_card'],
        provider: 'grounded-local',
      };
    }

    if (/\b(best economy|most economical|lowest economy)\b/i.test(q)) {
      const eligible = ctx.allBowlers.filter((b) => b.legalBalls > 0);
      if (eligible.length === 0) return refusalAnswer();
      eligible.sort((a, b) => a.economy - b.economy || b.legalBalls - a.legalBalls);
      const best = eligible[0];
      return {
        answer: `The most economical bowler is ${best.name} (${best.team}) with an economy of ${best.economy.toFixed(2)} (${best.wickets}/${best.runs} in ${best.overs} overs).`,
        grounded: true,
        refused: false,
        sources: ['bowling_card'],
        provider: 'grounded-local',
      };
    }

    const overMatch = q.match(/\bover\s+(\d+)\b/i);
    if (overMatch) {
      const targetOver = Number(overMatch[1]);
      const innNum = /\b(first|1st|inn(?:ings)?\s*1)\b/i.test(q)
        ? 1
        : /\b(second|2nd|inn(?:ings)?\s*2)\b/i.test(q)
          ? 2
          : scorecard.currentInnings;
      const ov = scorecard.innings[innNum].oversBreakdown.find((o) => o.over === targetOver);
      if (!ov) {
        return {
          answer: `Over ${targetOver} of innings ${innNum} has not been bowled yet in this match.`,
          grounded: true,
          refused: false,
          sources: ['overs_breakdown'],
          provider: 'grounded-local',
        };
      }
      return {
        answer: `In innings ${innNum}, over ${targetOver} (bowled by ${ov.bowler}): ${ov.runs} run${ov.runs === 1 ? '' : 's'} and ${ov.wickets} wicket${ov.wickets === 1 ? '' : 's'} (${ov.completed ? 'completed' : `${ov.legalBalls}/6 legal balls`}).`,
        grounded: true,
        refused: false,
        sources: ['overs_breakdown'],
        provider: 'grounded-local',
      };
    }

    if (/\b(last ball|latest ball|previous delivery|what just happened|recent ball)\b/i.test(q)) {
      const last = ctx.recentBalls[ctx.recentBalls.length - 1];
      if (!last) return refusalAnswer();
      return {
        answer: `Last ball (${last.overBall}, seq #${last.seq}): ${last.bowler} to ${last.batter} — ${last.event} (${last.totalRuns} run${last.totalRuns === 1 ? '' : 's'}). Score: ${last.score}.`,
        grounded: true,
        refused: false,
        sources: ['balls'],
        provider: 'grounded-local',
      };
    }

    if (/\b(six|sixes|6s|four|fours|4s|boundar)\b/i.test(q)) {
      const totalFours = scorecard.innings[1].fours + scorecard.innings[2].fours;
      const totalSixes = scorecard.innings[1].sixes + scorecard.innings[2].sixes;
      const topSix = [...ctx.allBatters].sort((a, b) => b.sixes - a.sixes)[0];
      const topSixNote =
        topSix && topSix.sixes > 0
          ? ` Most sixes: ${topSix.name} (${topSix.sixes}).`
          : '';
      return {
        answer: `Boundaries so far — ${scorecard.innings[1].team.code}: ${scorecard.innings[1].fours} fours, ${scorecard.innings[1].sixes} sixes. ${scorecard.innings[2].team.code}: ${scorecard.innings[2].fours} fours, ${scorecard.innings[2].sixes} sixes. Total: ${totalFours} fours and ${totalSixes} sixes.${topSixNote}`,
        grounded: true,
        refused: false,
        sources: ['batting_card'],
        provider: 'grounded-local',
      };
    }

    if (/\b(extra|extras|wide|wides|no[- ]?ball|bye|legbye)\b/i.test(q)) {
      const e = activeInn.extras;
      return {
        answer: `Extras in innings ${scorecard.currentInnings} (${activeInn.team.code}): ${e.total} total (${e.wide} wides, ${e.noball} no-balls, ${e.bye} byes, ${e.legbye} leg-byes).`,
        grounded: true,
        refused: false,
        sources: ['scorecard'],
        provider: 'grounded-local',
      };
    }

    if (/\b(fall of wickets|fow|who got out|dismissal|wickets fallen)\b/i.test(q)) {
      const fow = activeInn.fallOfWickets;
      if (fow.length === 0) {
        return {
          answer: `No wickets have fallen yet in innings ${scorecard.currentInnings} (${activeInn.team.code}).`,
          grounded: true,
          refused: false,
          sources: ['fall_of_wickets'],
          provider: 'grounded-local',
        };
      }
      const list = fow.map((w) => `${w.wicketNumber}-${w.score} (${w.batter}, ${w.overs} ov)`).join(', ');
      return {
        answer: `Fall of wickets in innings ${scorecard.currentInnings} (${activeInn.team.code}): ${list}.`,
        grounded: true,
        refused: false,
        sources: ['fall_of_wickets'],
        provider: 'grounded-local',
      };
    }

    if (/\b(target|need|chase|required run rate|rrr|how many runs needed)\b/i.test(q)) {
      if (scorecard.currentInnings === 2 && scorecard.target !== null) {
        return {
          answer: `${activeInn.team.name} are chasing ${scorecard.target}. Currently ${activeInn.runs}/${activeInn.wickets} (${activeInn.overs} ov): need ${scorecard.runsNeeded} runs from ${scorecard.remainingBalls} balls (RRR ${scorecard.requiredRunRate.toFixed(2)}).`,
          grounded: true,
          refused: false,
          sources: ['scorecard'],
          provider: 'grounded-local',
        };
      }
      return {
        answer: `This is still innings 1 (${activeInn.team.name} ${activeInn.runs}/${activeInn.wickets} in ${activeInn.overs} overs), so no target has been set yet.`,
        grounded: true,
        refused: false,
        sources: ['scorecard'],
        provider: 'grounded-local',
      };
    }

    if (/\b(batter|batters|batting|at the crease|strike|on strike|bowler|bowling now)\b/i.test(q) && !matchedBatter && !matchedBowler) {
      const s = scorecard.striker;
      const ns = scorecard.nonStriker;
      const b = scorecard.currentBowler;
      const parts = [];
      if (s) parts.push(`${s.name}* ${s.runs} (${s.balls})`);
      if (ns) parts.push(`${ns.name} ${ns.runs} (${ns.balls})`);
      if (b) parts.push(`bowler ${b.name} ${b.wickets}/${b.runs} (${b.overs})`);
      if (parts.length === 0) return refusalAnswer();
      return {
        answer: `Currently at the crease: ${parts.join(', ')}.`,
        grounded: true,
        refused: false,
        sources: ['scorecard'],
        provider: 'grounded-local',
      };
    }

    if (matchedBatter || matchedBowler) {
      const parts = [];
      if (matchedBatter) {
        parts.push(
          `Batting (${matchedBatter.team}, inn ${matchedBatter.innings}): ${matchedBatter.name} scored ${matchedBatter.runs} off ${matchedBatter.balls} balls (${matchedBatter.fours}x4, ${matchedBatter.sixes}x6, SR ${matchedBatter.strikeRate.toFixed(1)}, ${matchedBatter.isOut ? matchedBatter.dismissal : 'not out'}).`,
        );
      }
      if (matchedBowler) {
        parts.push(
          `Bowling (${matchedBowler.team}, inn ${matchedBowler.innings}): ${matchedBowler.name} has figures ${matchedBowler.overs}-${matchedBowler.maidens}-${matchedBowler.runs}-${matchedBowler.wickets} (econ ${matchedBowler.economy.toFixed(2)}).`,
        );
      }
      return {
        answer: parts.join(' '),
        grounded: true,
        refused: false,
        sources: [matchedBatter ? 'batting_card' : null, matchedBowler ? 'bowling_card' : null].filter(Boolean),
        provider: 'grounded-local',
      };
    }

    if (/\b(toss|venue|where|stadium|format|overs per)\b/i.test(q)) {
      return {
        answer: `${scorecard.title} (${scorecard.format}) at ${scorecard.venue}. Toss: ${scorecard.toss}.`,
        grounded: true,
        refused: false,
        sources: ['match_metadata'],
        provider: 'grounded-local',
      };
    }

    if (/\b(score|scorecard|summary|status|run rate|how is|what is the score|crr|overs)\b/i.test(q)) {
      const inn1Str = `${scorecard.innings[1].team.code} ${scorecard.innings[1].runs}/${scorecard.innings[1].wickets} (${scorecard.innings[1].overs} ov, RR ${scorecard.innings[1].runRate.toFixed(2)})`;
      const inn2Str =
        scorecard.innings[2].legalBalls > 0 || scorecard.currentInnings === 2
          ? ` · ${scorecard.innings[2].team.code} ${scorecard.innings[2].runs}/${scorecard.innings[2].wickets} (${scorecard.innings[2].overs} ov, RR ${scorecard.innings[2].runRate.toFixed(2)})`
          : '';
      return {
        answer: `${inn1Str}${inn2Str}. ${scorecard.statusLine}.`,
        grounded: true,
        refused: false,
        sources: ['scorecard'],
        provider: 'grounded-local',
      };
    }

    return refusalAnswer();
  }

  async function askMatch({ question, scorecard, recentBalls }) {
    const trimmed = String(question || '').trim();
    if (!trimmed) {
      return {
        answer: 'Ask a question about this match, like "Who is the top scorer?" or "What is the run rate?"',
        grounded: true,
        refused: true,
        sources: [],
        provider: 'grounded-guardrail',
      };
    }

    if (OUT_OF_SCOPE_PATTERNS.some((p) => p.test(trimmed))) {
      return refusalAnswer();
    }

    const ctx = buildMatchContext(scorecard, recentBalls);

    if (config.llm.provider !== 'local') {
      const llmAnswer = await callExternalLlm({
        systemPrompt: [
          'You are Krikbuzz Live Match Analyst. Answer the user question using ONLY the JSON match data provided.',
          'Rules:',
          '1. NEVER invent, estimate, or recall any stat, number, player, weather, prediction, or career fact not inside the JSON.',
          '2. If the JSON does not contain the answer, respond strictly with: CANNOT_ANSWER',
          '3. Keep answers concise (1-2 sentences) and exact to the decimal/digit in the JSON.',
        ].join('\n'),
        userPrompt: `MATCH DATA:\n${JSON.stringify(ctx)}\n\nQUESTION:\n${trimmed}`,
        temperature: 0,
        maxTokens: 160,
      });

      if (llmAnswer) {
        if (llmAnswer.toUpperCase().includes('CANNOT_ANSWER')) {
          return refusalAnswer();
        }
        const check = verifyGroundedNumbers(llmAnswer, ctx);
        if (check.valid) {
          return {
            answer: llmAnswer,
            grounded: true,
            refused: false,
            sources: ['scorecard', 'batting_card', 'bowling_card'],
            provider: config.llm.provider,
          };
        }
        // Hallucinated number detected -> fall back safely to deterministic grounded engine
      }
    }

    return answerLocally(trimmed, scorecard, ctx);
  }

  async function generateInningsSummary({ scorecard, inningsNumber }) {
    const inn = scorecard.innings[inningsNumber];
    const headline = `${inn.team.name} posted ${inn.runs}/${inn.wickets} in ${inn.overs} overs (RR ${inn.runRate.toFixed(2)})`;

    const topBatter = [...inn.battingCard].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
    const topBowler = [...inn.bowlingCard].sort(
      (a, b) => b.wickets - a.wickets || a.runs - b.runs,
    )[0];
    const bigOver = [...inn.oversBreakdown].sort((a, b) => b.runs - a.runs)[0];

    const fallbackHighlights = [
      topBatter
        ? `Top scorer: ${topBatter.name} made ${topBatter.runs} off ${topBatter.balls} balls (${topBatter.fours}x4, ${topBatter.sixes}x6, SR ${topBatter.strikeRate.toFixed(1)}).`
        : `${inn.team.code} hit ${inn.fours} fours and ${inn.sixes} sixes.`,
      topBowler
        ? topBowler.wickets > 0
          ? `Key bowler: ${topBowler.name} claimed ${topBowler.wickets}/${topBowler.runs} in ${topBowler.overs} overs (econ ${topBowler.economy.toFixed(2)}).`
          : `Tightest spell: ${topBowler.name} conceded ${topBowler.runs} in ${topBowler.overs} overs (econ ${topBowler.economy.toFixed(2)}).`
        : `Total extras conceded: ${inn.extras.total}.`,
      bigOver
        ? `Biggest over: Over ${bigOver.over} produced ${bigOver.runs} runs (${inn.fours} fours, ${inn.sixes} sixes across the innings).`
        : `Innings boundary tally: ${inn.fours} fours and ${inn.sixes} sixes.`,
    ];

    if (config.llm.provider !== 'local') {
      const factPack = {
        innings: inningsNumber,
        team: inn.team.name,
        runs: inn.runs,
        wickets: inn.wickets,
        overs: inn.overs,
        runRate: inn.runRate,
        fours: inn.fours,
        sixes: inn.sixes,
        extras: inn.extras.total,
        topBatter,
        topBowler,
        biggestOver: bigOver,
      };
      const llmText = await callExternalLlm({
        systemPrompt:
          'Summarize this cricket innings as exactly 3 short bullet highlights (one sentence each) using ONLY the JSON facts. No markdown bullets, one highlight per line. Never invent any numbers.',
        userPrompt: JSON.stringify(factPack),
        temperature: 0.2,
        maxTokens: 160,
      });
      if (llmText) {
        const lines = llmText
          .split('\n')
          .map((l) => l.replace(/^[-*•\d.)\s]+/, '').trim())
          .filter(Boolean)
          .slice(0, 3);
        const check = verifyGroundedNumbers(lines.join(' '), factPack);
        if (lines.length === 3 && check.valid) {
          return { headline, highlights: lines, provider: config.llm.provider };
        }
      }
    }

    return {
      headline,
      highlights: fallbackHighlights,
      provider: 'grounded-local',
    };
  }

  return {
    provider: config.llm.provider,
    generateCommentary,
    moderateMessage,
    askMatch,
    generateInningsSummary,
  };
}
