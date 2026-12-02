(() => {
  const { escapeHtml, formatMs, createClockSync, connectSocket, launchConfetti } = window.QuizCommon;
  const clock = createClockSync();

  const els = {
    phasePill: document.getElementById('aud-phase-pill'),
    connPill: document.getElementById('aud-conn-pill'),
    lobby: document.getElementById('aud-lobby'),
    question: document.getElementById('aud-question'),
    review: document.getElementById('aud-review'),
    leaderboard: document.getElementById('aud-leaderboard'),

    qPill: document.getElementById('aud-q-pill'),
    timerText: document.getElementById('aud-timer-text'),
    progressFill: document.getElementById('aud-progress-fill'),
    qText: document.getElementById('aud-q-text'),

    reviewTitle: document.getElementById('aud-review-title'),
    winnerBanner: document.getElementById('aud-winner-banner'),
    podium: document.getElementById('aud-podium'),
    leaderboardBody: document.getElementById('aud-leaderboard-body'),
  };

  let currentState = null;
  let timerRaf = null;
  let expirySyncTimer = null;
  let wsOnline = false;
  let confettiShown = false;

  function showOnly(target) {
    [els.lobby, els.question, els.review, els.leaderboard].forEach((s) => s.classList.add('hidden'));
    target.classList.remove('hidden');
  }

  function startTimerLoop() {
    if (timerRaf) cancelAnimationFrame(timerRaf);
    function tick() {
      if (!currentState || currentState.phase !== 'question_active' || !currentState.questionEndsAt) return;
      const remainingMs = Math.max(0, currentState.questionEndsAt - clock.now());
      const duration = currentState.questionDurationMs || 30000;
      const pct = Math.max(0, Math.min(100, (remainingMs / duration) * 100));

      els.timerText.textContent = `${(remainingMs / 1000).toFixed(1)}s`;
      els.progressFill.style.width = `${pct}%`;

      els.timerText.classList.remove('warn', 'danger');
      els.progressFill.classList.remove('warn', 'danger');
      if (remainingMs <= 5000) {
        els.timerText.classList.add('danger');
        els.progressFill.classList.add('danger');
      } else if (remainingMs <= 10000) {
        els.timerText.classList.add('warn');
        els.progressFill.classList.add('warn');
      }
      if (remainingMs > 0) timerRaf = requestAnimationFrame(tick);
    }
    timerRaf = requestAnimationFrame(tick);
  }

  function render() {
    if (!currentState) return;
    const phase = currentState.phase;

    if (phase === 'lobby') {
      confettiShown = false;
      els.phasePill.textContent = 'Waiting';
      showOnly(els.lobby);
      return;
    }

    if (phase === 'question_active' && currentState.currentQuestion) {
      const q = currentState.currentQuestion;
      els.phasePill.textContent = `Question ${q.number} / ${currentState.totalQuestions}`;
      showOnly(els.question);
      els.qPill.textContent = `Question ${q.number} / ${currentState.totalQuestions}`;
      els.qText.innerHTML = `<span class="audience-q-prefix">Question ${q.number} :</span> ${escapeHtml(q.text)}`;
      startTimerLoop();
      return;
    }

    if (phase === 'question_review') {
      const qNum = currentState.currentQuestion ? currentState.currentQuestion.number : currentState.currentIndex + 1;
      els.phasePill.textContent = `Q${qNum} Complete`;
      showOnly(els.review);
      els.reviewTitle.textContent = `Question ${qNum} of ${currentState.totalQuestions} Complete`;
      return;
    }

    if (phase === 'leaderboard') {
      els.phasePill.textContent = 'Quiz Completed';
      showOnly(els.leaderboard);
    }
  }

  function scheduleExpirySync(state) {
    clearTimeout(expirySyncTimer);
    if (state && state.phase === 'question_active' && state.questionEndsAt) {
      const waitMs = Math.max(150, state.questionEndsAt - clock.now() + 180);
      expirySyncTimer = setTimeout(() => {
        fetchLatestState();
      }, waitMs);
    }
  }

  function applyState(state) {
    clock.update(state.serverTime);
    currentState = state;
    scheduleExpirySync(state);
    render();
  }

  async function fetchLatestState() {
    try {
      const res = await fetch('/api/state', { cache: 'no-store' });
      if (res.ok) {
        const state = await res.json();
        applyState(state);
      }
    } catch {
      // Ignore fallback fetch errors
    }
  }

  connectSocket({
    getHelloPayload: () => ({ type: 'hello', role: 'stage' }),
    onStatus: (online) => {
      wsOnline = online;
      els.connPill.textContent = online ? 'Live' : 'Reconnecting…';
      els.connPill.className = online ? 'pill pill-success' : 'pill pill-warning';
      if (online) fetchLatestState();
    },
    onState: (state) => {
      applyState(state);
    },
  });

  // Safety sync: ensures Audience screen transitions immediately after 30s even if WS hiccups
  setInterval(() => {
    if (!currentState) {
      fetchLatestState();
      return;
    }
    const expired =
      currentState.phase === 'question_active' &&
      currentState.questionEndsAt &&
      clock.now() >= currentState.questionEndsAt + 150;
    if (!wsOnline || currentState.phase === 'lobby' || currentState.phase === 'question_review' || expired) {
      fetchLatestState();
    }
  }, 1500);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      fetchLatestState();
    }
  });

  fetchLatestState();
})();
