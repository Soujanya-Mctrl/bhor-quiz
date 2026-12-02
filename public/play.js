(() => {
  const { escapeHtml, formatMs, createClockSync, connectSocket, launchConfetti } = window.QuizCommon;
  const STORAGE_KEY = 'kgec_quiz_participant_v1';

  const clock = createClockSync();

  const els = {
    connPill: document.getElementById('conn-pill'),
    viewJoin: document.getElementById('view-join'),
    viewLobby: document.getElementById('view-lobby'),
    viewQuestion: document.getElementById('view-question'),
    viewReview: document.getElementById('view-review'),
    viewLeaderboard: document.getElementById('view-leaderboard'),

    joinForm: document.getElementById('join-form'),
    joinError: document.getElementById('join-error'),
    joinBtn: document.getElementById('join-btn'),
    inputName: document.getElementById('input-name'),
    inputTeam: document.getElementById('input-team'),

    lobbyPlayerBadge: document.getElementById('lobby-player-badge'),
    lobbyCount: document.getElementById('lobby-count'),
    lobbyTeams: document.getElementById('lobby-teams'),

    qNumberPill: document.getElementById('q-number-pill'),
    qTimerText: document.getElementById('q-timer-text'),
    qProgressFill: document.getElementById('q-progress-fill'),
    qText: document.getElementById('q-text'),
    answerForm: document.getElementById('answer-form'),
    answerError: document.getElementById('answer-error'),
    answerInput: document.getElementById('answer-input'),
    submitAnswerBtn: document.getElementById('submit-answer-btn'),
    submittedBanner: document.getElementById('submitted-banner'),
    submittedPreview: document.getElementById('submitted-preview'),

    reviewTitle: document.getElementById('review-title'),
    reviewMyStatus: document.getElementById('review-my-status'),

    winnerBanner: document.getElementById('winner-banner'),
    myResultCard: document.getElementById('my-result-card'),
    leaderboardBody: document.getElementById('leaderboard-body'),
  };

  let session = loadSession();
  let currentState = null;
  let lastQuestionIndex = -1;
  let autoFlushedForIndex = -1;
  let timerRaf = null;
  let expirySyncTimer = null;
  let wsOnline = false;
  let confettiShown = false;

  function loadSession() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function saveSession(data) {
    session = data;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  }

  function clearSession() {
    session = null;
    localStorage.removeItem(STORAGE_KEY);
  }

  function showOnly(target) {
    [els.viewJoin, els.viewLobby, els.viewQuestion, els.viewReview, els.viewLeaderboard].forEach((v) =>
      v.classList.add('hidden')
    );
    target.classList.remove('hidden');
  }

  function setError(el, msg) {
    if (!msg) {
      el.classList.add('hidden');
      el.textContent = '';
    } else {
      el.classList.remove('hidden');
      el.textContent = msg;
    }
  }

  async function submitCurrentAnswer(rawValue, qIdx) {
    if (!session) return;
    const trimmed = String(rawValue || '').trim();
    if (!trimmed) {
      setError(els.answerError, 'Please type an answer before submitting.');
      return;
    }
    setError(els.answerError, '');
    els.submitAnswerBtn.disabled = true;

    try {
      const res = await fetch('/api/answer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          participantId: session.participantId,
          token: session.token,
          questionIndex: qIdx,
          answer: trimmed,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 401) {
          clearSession();
          render();
          return;
        }
        setError(els.answerError, data.error || 'Could not submit answer.');
        return;
      }

      els.submittedBanner.classList.remove('hidden');
      els.submittedPreview.textContent = data.answerPreview;
      els.submitAnswerBtn.textContent = 'Update Answer';
    } catch {
      setError(els.answerError, 'Network error while submitting. Try again.');
    } finally {
      els.submitAnswerBtn.disabled = false;
    }
  }

  function startTimerLoop() {
    if (timerRaf) cancelAnimationFrame(timerRaf);

    function tick() {
      if (!currentState || currentState.phase !== 'question_active' || !currentState.questionEndsAt) {
        return;
      }
      const remainingMs = Math.max(0, currentState.questionEndsAt - clock.now());
      const duration = currentState.questionDurationMs || 30000;
      const pct = Math.max(0, Math.min(100, (remainingMs / duration) * 100));

      els.qTimerText.textContent = `${(remainingMs / 1000).toFixed(1)}s`;
      els.qProgressFill.style.width = `${pct}%`;

      els.qTimerText.classList.remove('warn', 'danger');
      els.qProgressFill.classList.remove('warn', 'danger');
      if (remainingMs <= 5000) {
        els.qTimerText.classList.add('danger');
        els.qProgressFill.classList.add('danger');
      } else if (remainingMs <= 10000) {
        els.qTimerText.classList.add('warn');
        els.qProgressFill.classList.add('warn');
      }

      // Auto-submit draft at 0s if participant typed something but didn't press Submit
      if (remainingMs <= 50 && autoFlushedForIndex !== currentState.currentIndex) {
        autoFlushedForIndex = currentState.currentIndex;
        const draft = els.answerInput.value.trim();
        const alreadySaved = currentState.me?.mySubmission?.answerPreview || '';
        if (draft && draft !== alreadySaved) {
          submitCurrentAnswer(draft, currentState.currentIndex);
        }
      }

      if (remainingMs > 0) {
        timerRaf = requestAnimationFrame(tick);
      }
    }

    timerRaf = requestAnimationFrame(tick);
  }

  function render() {
    if (!currentState) return;

    // Verify stored session is still valid on server (handles Quiz Master reset)
    if (session) {
      const existsOnServer = (currentState.participants || []).some((p) => p.id === session.participantId);
      if (!existsOnServer && currentState.me === null) {
        clearSession();
      }
    }

    if (!session) {
      confettiShown = false;
      showOnly(els.viewJoin);
      return;
    }

    const phase = currentState.phase;

    if (phase === 'lobby') {
      confettiShown = false;
      lastQuestionIndex = -1;
      showOnly(els.viewLobby);
      els.lobbyPlayerBadge.textContent = `${session.teamName} · ${session.name}`;
      els.lobbyCount.textContent = String(currentState.participantCount || 0);
      els.lobbyTeams.innerHTML = (currentState.participants || [])
        .map(
          (p) =>
            `<span class="team-chip"><strong>${escapeHtml(p.teamName)}</strong> · ${escapeHtml(p.name)}</span>`
        )
        .join('');
      return;
    }

    if (phase === 'question_active' && currentState.currentQuestion) {
      showOnly(els.viewQuestion);
      const q = currentState.currentQuestion;
      els.qNumberPill.textContent = `Question ${q.number} / ${currentState.totalQuestions}`;
      els.qText.textContent = q.text;

      if (lastQuestionIndex !== currentState.currentIndex) {
        lastQuestionIndex = currentState.currentIndex;
        setError(els.answerError, '');
        const existingSub = currentState.me?.mySubmission;
        els.answerInput.value = existingSub ? existingSub.answerPreview : '';
        if (existingSub) {
          els.submittedBanner.classList.remove('hidden');
          els.submittedPreview.textContent = existingSub.answerPreview;
          els.submitAnswerBtn.textContent = 'Update Answer';
        } else {
          els.submittedBanner.classList.add('hidden');
          els.submittedPreview.textContent = '';
          els.submitAnswerBtn.textContent = 'Submit Answer';
        }
        els.answerInput.disabled = false;
        els.submitAnswerBtn.disabled = false;
        setTimeout(() => els.answerInput.focus(), 50);
      } else if (currentState.me?.mySubmission) {
        els.submittedBanner.classList.remove('hidden');
        els.submittedPreview.textContent = currentState.me.mySubmission.answerPreview;
        els.submitAnswerBtn.textContent = 'Update Answer';
      }

      startTimerLoop();
      return;
    }

    if (phase === 'question_review') {
      showOnly(els.viewReview);
      const qNum = currentState.currentQuestion ? currentState.currentQuestion.number : currentState.currentIndex + 1;
      els.reviewTitle.textContent = `Question ${qNum} of ${currentState.totalQuestions} Closed`;
      const mySub = currentState.me?.mySubmission;
      els.reviewMyStatus.innerHTML = mySub
        ? `Your locked answer: <strong>${escapeHtml(mySub.answerPreview)}</strong>`
        : `<span style="color: var(--warning);">No answer submitted for this question.</span>`;
      return;
    }

    if (phase === 'leaderboard') {
      showOnly(els.viewLeaderboard);
      els.myResultCard.innerHTML = `Submitted for <strong>${escapeHtml(session.teamName)}</strong> (${escapeHtml(session.name)}). Please wait for the Quiz Master to announce the results.`;
    }
  }

  els.joinForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    setError(els.joinError, '');
    const name = els.inputName.value.trim();
    const teamName = els.inputTeam.value.trim();
    if (!name || !teamName) {
      setError(els.joinError, 'Please enter both your name and team name.');
      return;
    }

    els.joinBtn.disabled = true;
    try {
      const res = await fetch('/api/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, teamName }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(els.joinError, data.error || 'Could not join quiz.');
        return;
      }
      saveSession({
        participantId: data.participantId,
        token: data.token,
        name: data.name,
        teamName: data.teamName,
      });
      socket.sendHello();
      await fetchLatestState();
    } catch {
      setError(els.joinError, 'Unable to reach quiz server.');
    } finally {
      els.joinBtn.disabled = false;
    }
  });

  els.answerForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!currentState || currentState.phase !== 'question_active') return;
    submitCurrentAnswer(els.answerInput.value, currentState.currentIndex);
  });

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
      const headers = {};
      if (session) {
        headers['x-participant-id'] = session.participantId;
        headers['x-participant-token'] = session.token;
      }
      const res = await fetch('/api/state', { headers, cache: 'no-store' });
      if (res.ok) {
        const state = await res.json();
        applyState(state);
      }
    } catch {
      // Ignore fallback fetch errors
    }
  }

  const socket = connectSocket({
    getHelloPayload: () =>
      session
        ? {
            type: 'hello',
            role: 'participant',
            participantId: session.participantId,
            token: session.token,
          }
        : { type: 'hello', role: 'public' },
    onStatus: (online) => {
      wsOnline = online;
      els.connPill.textContent = online ? 'Live' : 'Reconnecting…';
      els.connPill.className = online ? 'pill connection pill-success' : 'pill connection pill-warning';
      if (online) fetchLatestState();
    },
    onState: (state) => {
      applyState(state);
    },
  });

  // Safety sync: ensures phones advance automatically at 30s or after waking from sleep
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
