import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  BellOff,
  ClipboardList,
  LogIn,
  LogOut,
  MessageSquare,
  Sparkles,
  Trophy,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  apiFetch,
  buildWsUrl,
  cacheMatchSnapshot,
  clearAuth,
  getStoredAuth,
  loadCachedMatchSnapshot,
  saveAuth,
} from './api.js';
import Scoreboard from './components/Scoreboard.jsx';
import BallFeed from './components/BallFeed.jsx';
import ScorecardTable from './components/ScorecardTable.jsx';
import PredictionsPanel from './components/PredictionsPanel.jsx';
import ChatPanel from './components/ChatPanel.jsx';
import AskMatchPanel from './components/AskMatchPanel.jsx';
import AuthModal from './components/AuthModal.jsx';
import AdminBar from './components/AdminBar.jsx';

export default function App() {
  const initialAuth = getStoredAuth();
  const [token, setToken] = useState(initialAuth.token);
  const [user, setUser] = useState(initialAuth.user);
  const [showAuthModal, setShowAuthModal] = useState(false);

  const [matches, setMatches] = useState([]);
  const [matchId, setMatchId] = useState('demo');
  const [scorecard, setScorecard] = useState(null);
  const [balls, setBalls] = useState([]);
  const [summaries, setSummaries] = useState([]);
  const [chatMessages, setChatMessages] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [myPredictions, setMyPredictions] = useState([]);
  const [simRunning, setSimRunning] = useState(false);
  const [loading, setLoading] = useState(true);

  const [mainTab, setMainTab] = useState('feed'); // feed | scorecard | predict
  const [sideTab, setSideTab] = useState('chat'); // chat | ask
  const [mobileTab, setMobileTab] = useState('feed'); // feed | scorecard | predict | chat | ask
  const [lang, setLang] = useState(() => {
    try {
      return localStorage.getItem('krikbuzz_lang') || 'en';
    } catch {
      return 'en';
    }
  });
  const [lastBall, setLastBall] = useState(null);

  const toggleLang = useCallback(() => {
    setLang((prev) => {
      const next = prev === 'en' ? 'hinglish' : 'en';
      try {
        localStorage.setItem('krikbuzz_lang', next);
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const [wsState, setWsState] = useState('connecting'); // connected | reconnecting | offline
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [lastSeq, setLastSeq] = useState(0);
  const lastSeqRef = useRef(0);
  const wsRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const retryRef = useRef(0);

  const [notifEnabled, setNotifEnabled] = useState(false);
  const notifEnabledRef = useRef(false);
  const [toasts, setToasts] = useState([]);

  const addToast = useCallback((kind, title, body) => {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts((prev) => [...prev.slice(-2), { id, kind, title, body }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  useEffect(() => {
    notifEnabledRef.current = notifEnabled;
  }, [notifEnabled]);

  const toggleNotifications = useCallback(async () => {
    if (notifEnabled) {
      setNotifEnabled(false);
      return;
    }
    if (typeof window === 'undefined' || !('Notification' in window)) {
      addToast('info', 'In-app alerts on', 'Browser push notifications are unavailable here; wicket banners will show in-app.');
      setNotifEnabled(true);
      return;
    }
    if (Notification.permission === 'granted') {
      setNotifEnabled(true);
      addToast('info', 'Wicket alerts enabled', 'You will get notified whenever a wicket falls.');
      return;
    }
    const res = await Notification.requestPermission();
    if (res === 'granted') {
      setNotifEnabled(true);
      addToast('info', 'Wicket alerts enabled', 'Browser notifications active for wickets.');
    } else {
      addToast('info', 'Permission declined', 'In-app wicket alerts will still appear on screen.');
    }
  }, [notifEnabled, addToast]);

  const triggerWicketAlert = useCallback(
    (ball) => {
      const title = `WICKET! ${ball.dismissedBatter || ball.batter} out`;
      const body = `${ball.bowler} strikes (${ball.wicketType || 'out'}) · ${ball.scoreRuns}/${ball.scoreWickets} (${ball.scoreOvers} ov)`;
      addToast('wicket', title, body);
      if (
        notifEnabledRef.current &&
        typeof window !== 'undefined' &&
        'Notification' in window &&
        Notification.permission === 'granted'
      ) {
        try {
          new Notification(title, { body, icon: '/icon.svg', tag: `wicket-${ball.seq}` });
        } catch {
          // ignore notification errors in restricted contexts
        }
      }
    },
    [addToast],
  );

  // Track browser online/offline state for PWA resilience
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => {
      setIsOnline(false);
      setWsState('offline');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Validate stored auth token once on mount
  useEffect(() => {
    if (!token) return;
    apiFetch('/api/auth/me', { token })
      .then((d) => setUser(d.user))
      .catch(() => {
        clearAuth();
        setToken(null);
        setUser(null);
      });
  }, [token]);

  // Load match list
  useEffect(() => {
    apiFetch('/api/matches')
      .then((d) => setMatches(d.matches || []))
      .catch(() => {});
  }, [matchId]);

  const refreshUserPredictions = useCallback(
    (mId) => {
      if (!token) {
        setMyPredictions([]);
        return;
      }
      apiFetch(`/api/matches/${mId}/predictions/me`, { token })
        .then((d) => setMyPredictions(d.predictions || []))
        .catch(() => {});
    },
    [token],
  );

  useEffect(() => {
    refreshUserPredictions(matchId);
  }, [matchId, refreshUserPredictions]);

  // Cache latest snapshot locally for offline PWA scorecard view
  useEffect(() => {
    if (!scorecard) return;
    cacheMatchSnapshot(matchId, {
      scorecard,
      balls: balls.slice(-40),
      summaries,
      lastSeq,
    });
  }, [matchId, scorecard, balls, summaries, lastSeq]);

  // Load initial match state + connect WebSocket with buffered replay
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    lastSeqRef.current = 0;
    setLastSeq(0);

    async function bootstrap() {
      try {
        const [detail, ballsRes, chatRes, lbRes] = await Promise.all([
          apiFetch(`/api/matches/${matchId}`),
          apiFetch(`/api/matches/${matchId}/balls?since=0`),
          apiFetch(`/api/matches/${matchId}/chat?limit=50`),
          apiFetch(`/api/matches/${matchId}/leaderboard`),
        ]);
        if (cancelled) return;

        setScorecard(detail.scorecard);
        setSummaries(detail.inningsSummaries || []);
        setSimRunning(Boolean(detail.simRunning));
        const loadedBalls = ballsRes.balls || [];
        setBalls(loadedBalls);
        const initialSeq = loadedBalls.length > 0 ? loadedBalls[loadedBalls.length - 1].seq : detail.scorecard?.lastSeq || 0;
        lastSeqRef.current = initialSeq;
        setLastSeq(initialSeq);
        setChatMessages(chatRes.messages || []);
        setLeaderboard(lbRes.leaderboard || []);
        setLoading(false);
        connectWs(initialSeq);
      } catch {
        if (cancelled) return;
        // Fall back cleanly to offline cached scorecard snapshot
        const cached = loadCachedMatchSnapshot(matchId);
        if (cached) {
          setScorecard(cached.scorecard);
          setBalls(cached.balls || []);
          setSummaries(cached.summaries || []);
          setLastSeq(cached.lastSeq || 0);
          lastSeqRef.current = cached.lastSeq || 0;
        }
        setWsState('offline');
        setLoading(false);
      }
    }

    function connectWs(sinceSeq) {
      if (cancelled) return;
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
      }

      const ws = new WebSocket(buildWsUrl(matchId, sinceSeq));
      wsRef.current = ws;

      ws.onopen = () => {
        if (cancelled) return;
        retryRef.current = 0;
        setWsState('connected');
      };

      ws.onmessage = (event) => {
        if (cancelled) return;
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }

        if (msg.type === 'connected') {
          if (msg.scorecard) setScorecard(msg.scorecard);
          if (typeof msg.lastSeq === 'number' && msg.lastSeq > lastSeqRef.current) {
            lastSeqRef.current = msg.lastSeq;
            setLastSeq(msg.lastSeq);
          }
          return;
        }

        if (msg.type === 'ball') {
          // Monotonic dedupe by seq
          if (msg.seq > lastSeqRef.current) {
            lastSeqRef.current = msg.seq;
            setLastSeq(msg.seq);
          }
          setLastBall(msg);
          setBalls((prev) => {
            if (prev.some((b) => b.seq === msg.seq)) return prev;
            const next = [...prev, msg];
            return next.length > 160 ? next.slice(-160) : next;
          });
          if (msg.scorecard) {
            setScorecard(msg.scorecard);
          }
          if (!msg.replayed && msg.isWicket) {
            triggerWicketAlert(msg);
          }
          return;
        }

        if (msg.type === 'commentary') {
          setBalls((prev) =>
            prev.map((b) =>
              b.seq === msg.ballSeq
                ? { ...b, commentary: msg.text, commentaryProvider: msg.provider }
                : b,
            ),
          );
          return;
        }

        if (msg.type === 'chat' && msg.message) {
          setChatMessages((prev) => {
            if (prev.some((m) => m.id === msg.message.id)) return prev;
            const next = [...prev, msg.message];
            return next.length > 120 ? next.slice(-120) : next;
          });
          return;
        }

        if (msg.type === 'prediction_scored') {
          if (msg.leaderboard) setLeaderboard(msg.leaderboard);
          if (msg.scoredCount > 0) {
            addToast(
              'score',
              `Over ${msg.over} scored (${msg.actualRuns} runs · ${msg.actualBucket})`,
              `${msg.scoredCount} fan prediction${msg.scoredCount === 1 ? '' : 's'} settled.`,
            );
          }
          refreshUserPredictions(matchId);
          return;
        }

        if (msg.type === 'innings_summary' && msg.summary) {
          setSummaries((prev) => {
            if (
              prev.some(
                (s) =>
                  s.loopNumber === msg.summary.loopNumber &&
                  s.innings === msg.summary.innings,
              )
            ) {
              return prev;
            }
            return [...prev, msg.summary];
          });
          return;
        }

        if (msg.type === 'match_reset') {
          setSummaries([]);
          if (msg.scorecard) setScorecard(msg.scorecard);
          addToast('info', 'New match loop started', `Loop #${msg.loopNumber} is now live.`);
          refreshUserPredictions(matchId);
        }
      };

      ws.onclose = () => {
        if (cancelled) return;
        if (!navigator.onLine) {
          setWsState('offline');
        } else {
          setWsState('reconnecting');
        }
        const delay = Math.min(800 * 1.6 ** retryRef.current, 6000);
        retryRef.current += 1;
        reconnectTimerRef.current = setTimeout(() => {
          connectWs(lastSeqRef.current);
        }, delay);
      };

      ws.onerror = () => {
        ws.close();
      };
    }

    bootstrap();

    return () => {
      cancelled = true;
      clearTimeout(reconnectTimerRef.current);
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
      }
    };
  }, [matchId, triggerWicketAlert, addToast, refreshUserPredictions]);

  function handleAuthSuccess(newToken, newUser) {
    saveAuth(newToken, newUser);
    setToken(newToken);
    setUser(newUser);
    setShowAuthModal(false);
    addToast('info', `Welcome, ${newUser.name}!`, `Signed in as ${newUser.role}.`);
  }

  function handleLogout() {
    clearAuth();
    setToken(null);
    setUser(null);
    setMyPredictions([]);
  }

  function handleAdminAction(action, data) {
    if (action === 'error') {
      addToast('wicket', 'Simulator error', data.error);
      return;
    }
    if (action === 'start') setSimRunning(true);
    if (action === 'pause') setSimRunning(false);
    if (data?.scorecard) setScorecard(data.scorecard);
  }

  const connLabel =
    !isOnline || wsState === 'offline'
      ? 'Offline · Cached'
      : wsState === 'connected'
        ? `Live · #${lastSeq}`
        : 'Reconnecting...';

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand" aria-label="Krikbuzz Live home">
            <span className="brand-mark" aria-hidden="true">KL</span>
            <span className="brand-word">Krikbuzz <span>Live</span></span>
          </div>

          <nav className="match-switcher" aria-label="Switch match">
            {(matches.length > 0
              ? matches
              : [{ id: 'demo', shortTitle: 'IND vs AUS', status: 'live' }]
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                className={`match-pill ${matchId === m.id ? 'active' : ''}`}
                onClick={() => setMatchId(m.id)}
              >
                {m.status === 'live' && <span className="live-dot" aria-hidden="true" />}
                <span>{m.shortTitle}</span>
                {matchId === m.id && scorecard && (
                  <span className="match-pill-score mono">
                    {scorecard.runs}/{scorecard.wickets}
                  </span>
                )}
                {matchId !== m.id && m.scorecard && m.scorecard.legalBalls > 0 && (
                  <span className="match-pill-score mono">
                    {m.scorecard.runs}/{m.scorecard.wickets}
                  </span>
                )}
              </button>
            ))}
          </nav>

          <div className="topbar-actions">
            <span
              className={`conn-badge ${!isOnline || wsState === 'offline' ? 'offline' : wsState}`}
              aria-live="polite"
            >
              {!isOnline || wsState === 'offline' ? <WifiOff size={12} /> : <Wifi size={12} />}
              <span className="mono">{connLabel}</span>
            </span>

            <button
              type="button"
              className={`lang-pill ${lang === 'hinglish' ? 'active' : ''}`}
              onClick={toggleLang}
              aria-label={`Switch commentary language to ${lang === 'hinglish' ? 'English' : 'Hinglish'}`}
              title="Toggle English / Hinglish commentary"
            >
              {lang === 'hinglish' ? 'Hinglish' : 'EN'}
            </button>

            <button
              type="button"
              className={`icon-btn ${notifEnabled ? 'active' : ''}`}
              onClick={toggleNotifications}
              aria-label={notifEnabled ? 'Disable wicket alerts' : 'Enable wicket alerts'}
              title={notifEnabled ? 'Wicket alerts on' : 'Enable wicket alerts'}
            >
              {notifEnabled ? <Bell size={16} /> : <BellOff size={16} />}
            </button>

            {user ? (
              <button
                type="button"
                className="user-chip"
                onClick={handleLogout}
                title="Click to sign out"
                aria-label={`Signed in as ${user.name}. Click to sign out.`}
              >
                <span>{user.name.split(' ')[0]}</span>
                {user.role === 'admin' && <span className="role-tag">Admin</span>}
                <LogOut size={13} />
              </button>
            ) : (
              <button type="button" className="auth-btn" onClick={() => setShowAuthModal(true)}>
                <LogIn size={14} />
                <span>Sign in</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="main-wrap">
        {(!isOnline || wsState === 'offline') && (
          <div className="status-banner offline" role="status">
            <span>You are offline — showing the last cached scorecard snapshot. Reconnect to catch up every missed ball automatically.</span>
            <WifiOff size={16} />
          </div>
        )}

        {isOnline && wsState === 'reconnecting' && (
          <div className="status-banner reconnecting" role="status">
            <span>Reconnecting from delivery #{lastSeq}... missed balls will replay in order.</span>
          </div>
        )}

        <Scoreboard scorecard={scorecard} lastSeq={lastSeq} lastBall={lastBall} lang={lang} />

        {user?.role === 'admin' && (
          <AdminBar
            matchId={matchId}
            token={token}
            simRunning={simRunning}
            onActionDone={handleAdminAction}
          />
        )}

        <div className="content-grid">
          {/* Primary Column (desktop tabs + mobile active tab) */}
          <div className="panel-card">
            <div className="tabs-bar" role="tablist" aria-label="Match centre views">
              <button
                type="button"
                role="tab"
                aria-selected={mainTab === 'feed'}
                className={`tab-btn ${mainTab === 'feed' ? 'active' : ''}`}
                onClick={() => setMainTab('feed')}
              >
                <Activity size={15} />
                Live Feed
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mainTab === 'scorecard'}
                className={`tab-btn ${mainTab === 'scorecard' ? 'active' : ''}`}
                onClick={() => setMainTab('scorecard')}
              >
                <ClipboardList size={15} />
                Scorecard
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mainTab === 'predict'}
                className={`tab-btn ${mainTab === 'predict' ? 'active' : ''}`}
                onClick={() => setMainTab('predict')}
              >
                <Trophy size={15} />
                Predictions &amp; Ranks
              </button>
            </div>

            {/* Desktop view */}
            <div className="desktop-view-only" style={{ display: 'none' }} />
            <div className="panel-responsive">
              <div className="desktop-content" data-tab={mainTab}>
                {mainTab === 'feed' && (
                  <div className="desktop-only-block">
                    <BallFeed
                      balls={balls}
                      summaries={summaries}
                      scorecard={scorecard}
                      lang={lang}
                      loading={loading}
                    />
                  </div>
                )}
                {mainTab === 'scorecard' && (
                  <div className="desktop-only-block">
                    <ScorecardTable scorecard={scorecard} />
                  </div>
                )}
                {mainTab === 'predict' && (
                  <div className="desktop-only-block">
                    <PredictionsPanel
                      matchId={matchId}
                      scorecard={scorecard}
                      user={user}
                      token={token}
                      leaderboard={leaderboard}
                      myPredictions={myPredictions}
                      onAuthPrompt={() => setShowAuthModal(true)}
                      onPredictionSaved={(p) => {
                        setMyPredictions((prev) => [p, ...prev]);
                        apiFetch(`/api/matches/${matchId}/leaderboard`)
                          .then((d) => setLeaderboard(d.leaderboard || []))
                          .catch(() => {});
                      }}
                    />
                  </div>
                )}
              </div>

              <div className="mobile-only">
                {mobileTab === 'feed' && (
                  <BallFeed
                    balls={balls}
                    summaries={summaries}
                    scorecard={scorecard}
                    lang={lang}
                    loading={loading}
                  />
                )}
                {mobileTab === 'scorecard' && <ScorecardTable scorecard={scorecard} />}
                {mobileTab === 'predict' && (
                  <PredictionsPanel
                    matchId={matchId}
                    scorecard={scorecard}
                    user={user}
                    token={token}
                    leaderboard={leaderboard}
                    myPredictions={myPredictions}
                    onAuthPrompt={() => setShowAuthModal(true)}
                    onPredictionSaved={(p) => {
                      setMyPredictions((prev) => [p, ...prev]);
                      apiFetch(`/api/matches/${matchId}/leaderboard`)
                        .then((d) => setLeaderboard(d.leaderboard || []))
                        .catch(() => {});
                    }}
                  />
                )}
                {mobileTab === 'chat' && (
                  <ChatPanel
                    matchId={matchId}
                    messages={chatMessages}
                    user={user}
                    token={token}
                    onAuthPrompt={() => setShowAuthModal(true)}
                  />
                )}
                {mobileTab === 'ask' && <AskMatchPanel matchId={matchId} token={token} />}
              </div>
            </div>
          </div>

          {/* Sticky Desktop Side Rail: Fan Chat | Ask the Match */}
          <aside className="side-sticky" aria-label="Fan chat and AI match analyst">
            <div className="panel-card">
              <div className="side-tabs" role="tablist" aria-label="Side panel tabs">
                <button
                  type="button"
                  role="tab"
                  aria-selected={sideTab === 'chat'}
                  className={`tab-btn ${sideTab === 'chat' ? 'active' : ''}`}
                  onClick={() => setSideTab('chat')}
                >
                  <MessageSquare size={15} />
                  Fan Chat
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={sideTab === 'ask'}
                  className={`tab-btn ${sideTab === 'ask' ? 'active' : ''}`}
                  onClick={() => setSideTab('ask')}
                >
                  <Sparkles size={15} />
                  Ask the Match
                </button>
              </div>
              {sideTab === 'chat' ? (
                <ChatPanel
                  matchId={matchId}
                  messages={chatMessages}
                  user={user}
                  token={token}
                  onAuthPrompt={() => setShowAuthModal(true)}
                />
              ) : (
                <AskMatchPanel matchId={matchId} token={token} />
              )}
            </div>
          </aside>
        </div>
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="mobile-nav" aria-label="Primary navigation">
        <button
          type="button"
          className={`mobile-nav-btn ${mobileTab === 'feed' ? 'active' : ''}`}
          onClick={() => setMobileTab('feed')}
        >
          <Activity size={18} />
          <span>Feed</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${mobileTab === 'scorecard' ? 'active' : ''}`}
          onClick={() => setMobileTab('scorecard')}
        >
          <ClipboardList size={18} />
          <span>Score</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${mobileTab === 'predict' ? 'active' : ''}`}
          onClick={() => setMobileTab('predict')}
        >
          <Trophy size={18} />
          <span>Predict</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${mobileTab === 'chat' ? 'active' : ''}`}
          onClick={() => setMobileTab('chat')}
        >
          <MessageSquare size={18} />
          <span>Chat</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${mobileTab === 'ask' ? 'active' : ''}`}
          onClick={() => setMobileTab('ask')}
        >
          <Sparkles size={18} />
          <span>Ask AI</span>
        </button>
      </nav>

      {/* Live Toast Alerts */}
      <div className="toast-container" aria-live="assertive" aria-atomic="true">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            <div>
              <strong style={{ display: 'block', marginBottom: 2 }}>{t.title}</strong>
              <span style={{ opacity: 0.9, fontSize: 12.5 }}>{t.body}</span>
            </div>
          </div>
        ))}
      </div>

      {showAuthModal && (
        <AuthModal onClose={() => setShowAuthModal(false)} onSuccess={handleAuthSuccess} />
      )}
    </div>
  );
}
