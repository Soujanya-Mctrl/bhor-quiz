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
      const board = currentState.leaderboard || [];
      const winners = board.filter((entry) => entry.isWinner);

      if (winners.length === 0) {
        els.winnerBanner.innerHTML = `
          <div class="winner-trophy">🏆</div>
          <div class="winner-title">Quiz Completed</div>
          <div class="winner-name">No Participants Recorded</div>
        `;
      } else if (winners.length === 1) {
        const w = winners[0];
        els.winnerBanner.innerHTML = `
          <div class="winner-trophy">🏆</div>
          <div class="winner-title">Quiz Champion</div>
          <div class="winner-name">${escapeHtml(w.teamName)}</div>
          <div class="winner-sub">${escapeHtml(w.name)} · <strong>${w.score} pts</strong> (${w.correctCount}/${w.totalQuestions} correct · ${formatMs(w.totalResponseTimeMs)})</div>
        `;
      } else {
        els.winnerBanner.innerHTML = `
          <div class="winner-trophy">🏆</div>
          <div class="winner-title">Co-Champions</div>
          <div class="winner-name">${winners.map((w) => escapeHtml(w.teamName)).join(' & ')}</div>
          <div class="winner-sub"><strong>${winners[0].score} pts</strong> (${winners[0].correctCount}/${winners[0].totalQuestions} correct)</div>
        `;
      }

      const meEntry = board.find((b) => b.id === session.participantId);
      if (meEntry) {
        els.myResultCard.innerHTML = `
          <div style="display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap;">
            <div>
              <div style="font-size:12px; color:var(--text-muted); text-transform:uppercase; font-weight:700;">Your Standing</div>
              <div style="font-size:18px; font-weight:800; margin-top:2px;">#${meEntry.rank} · ${escapeHtml(meEntry.teamName)} (${escapeHtml(meEntry.name)})</div>
            </div>
            <div style="text-align:right;">
              <div style="font-size:22px; font-weight:900; color:var(--accent);">${meEntry.score} pts</div>
              <div style="font-size:12px; color:var(--text-muted);">${meEntry.correctCount}/${meEntry.totalQuestions} correct · ${formatMs(meEntry.totalResponseTimeMs)}</div>
            </div>
          </div>
        `;
      } else {
        els.myResultCard.innerHTML = '';
      }

      els.leaderboardBody.innerHTML = board
        .map((row) => {
          const rankClass = row.rank <= 3 ? `rank-${row.rank}` : '';
          const highlight = row.id === session.participantId ? 'style="background: rgba(99,102,241,0.16);"' : '';
          return `
            <tr ${highlight}>
              <td><span class="rank-badge ${rankClass}">${row.rank}</span></td>
              <td><strong>${escapeHtml(row.teamName)}</strong>${row.isWinner ? ' 🏆' : ''}</td>
              <td>${escapeHtml(row.name)}</td>
              <td><strong>${row.score}</strong> <span style="font-size:12px;color:var(--text-muted);">(${row.correctCount}/${row.totalQuestions})</span></td>
              <td style="font-size:13px;color:var(--text-muted);">${formatMs(row.totalResponseTimeMs)}</td>
            </tr>
          `;
        })
        .join('');

      if (!confettiShown && board.length > 0) {
        confettiShown = true;
        launchConfetti();
      }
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

  async function fetchLatestState() {
    try {
      const headers = {};
      if (session) {
        headers['x-participant-id'] = session.participantId;
        headers['x-participant-token'] = session.token;
      }
      const res = await fetch('/api/state', { headers });
      if (res.ok) {
        const state = await res.json();
        clock.update(state.serverTime);
        currentState = state;
        render();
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
      els.connPill.textContent = online ? 'Live' : 'Reconnecting…';
      els.connPill.className = online ? 'pill pill-success' : 'pill pill-warning';
      if (online) fetchLatestState();
    },
    onState: (state) => {
      clock.update(state.serverTime);
      currentState = state;
      render();
    },
  });

  fetchLatestState();
})();
