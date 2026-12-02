(() => {
  const { escapeHtml, formatMs, createClockSync, connectSocket, launchConfetti } = window.QuizCommon;
  const clock = createClockSync();

  const els = {
    phasePill: document.getElementById('aud-phase-pill'),
    connPill: document.getElementById('aud-conn-pill'),
    flight: document.querySelector('.audience-flight'),
    lobby: document.getElementById('aud-lobby'),
    question: document.getElementById('aud-question'),
    review: document.getElementById('aud-review'),
    completed: document.getElementById('aud-completed'),
    leaderboard: document.getElementById('aud-leaderboard'),
    answerSheet: document.getElementById('aud-answer-sheet'),
    answerSheetList: document.getElementById('aud-answer-sheet-list'),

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
  let visibleSection = null;
  const butterflies = [...els.flight.querySelectorAll('video')];
  const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
  const setRaysActive = window.createAudienceRays(document.getElementById('audience-rays'));
  butterflies[1].playbackRate = 1.1;

  function syncButterflies() {
    const flying = visibleSection === els.lobby && !motionPreference.matches && !document.hidden;
    els.flight.classList.toggle('is-flying', flying);
    for (const butterfly of butterflies) {
      if (flying) butterfly.play().catch(() => {});
      else butterfly.pause();
    }
  }

  function showOnly(target) {
    if (visibleSection === target) return;
    if (target === els.lobby) {
      for (const butterfly of butterflies) {
        if (butterfly.currentTime > 0) butterfly.currentTime = 0;
      }
    }
    [els.lobby, els.question, els.review, els.completed, els.leaderboard, els.answerSheet].forEach((s) =>
      s.classList.toggle('hidden', s !== target)
    );
    visibleSection = target;
    setRaysActive(target === els.lobby);
    syncButterflies();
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

    if (currentState.showAudienceAnswerSheet && Array.isArray(currentState.answerSheet)) {
      confettiShown = false;
      els.phasePill.textContent = 'Answer Sheet';
      showOnly(els.answerSheet);
      els.answerSheetList.innerHTML = currentState.answerSheet
        .map(
          (item) => `
          <article class="answer-sheet-row">
            <h2>${item.id}. ${escapeHtml(item.question)}</h2>
            <p>Answer: ${escapeHtml(item.answer)}</p>
          </article>
        `
        )
        .join('');
      return;
    }

    if (currentState.showAudienceLeaderboard && Array.isArray(currentState.leaderboard)) {
      const board = currentState.leaderboard;
      els.phasePill.textContent = 'Results published';
      showOnly(els.leaderboard);
      const winners = board.filter((b) => b.isWinner);

      if (winners.length === 0) {
        els.winnerBanner.innerHTML = `
          <div class="winner-name">No submissions recorded</div>
        `;
      } else if (winners.length === 1) {
        const w = winners[0];
        els.winnerBanner.innerHTML = `
          <div class="winner-title">Winning team</div>
          <div class="winner-name">${escapeHtml(w.teamName)}</div>
          <div class="winner-sub">${escapeHtml(w.name)} · <strong>${w.score} Points</strong> (${w.correctCount}/${w.totalQuestions} correct in ${formatMs(w.totalResponseTimeMs)})</div>
        `;
      } else {
        els.winnerBanner.innerHTML = `
          <div class="winner-title">Joint winners</div>
          <div class="winner-name">${winners.map((w) => escapeHtml(w.teamName)).join(' & ')}</div>
          <div class="winner-sub"><strong>${winners[0].score} Points</strong> (${winners[0].correctCount}/${winners[0].totalQuestions} correct)</div>
        `;
      }

      const top3 = board.slice(0, 3);
      els.podium.innerHTML = top3
        .map((row, idx) => {
          const place = ['1st place', '2nd place', '3rd place'][idx];
          return `
            <div class="podium-card ${idx === 0 ? 'first' : ''}">
              <div class="winner-title">${place}</div>
              <div style="font-size:22px; font-weight:900; margin:8px 0 4px;">${escapeHtml(row.teamName)}</div>
              <div style="font-size:14px; color:var(--text-muted); margin-bottom:10px;">${escapeHtml(row.name)}</div>
              <div style="font-size:24px; font-weight:900; color:var(--accent);">${row.score} pts</div>
              <div style="font-size:12px; color:var(--text-muted);">${row.correctCount}/${row.totalQuestions} · ${formatMs(row.totalResponseTimeMs)}</div>
            </div>
          `;
        })
        .join('');

      els.leaderboardBody.innerHTML = board
        .map((row) => {
          const rankClass = row.rank <= 3 ? `rank-${row.rank}` : '';
          return `
            <tr>
              <td><span class="rank-badge ${rankClass}">${row.rank}</span></td>
              <td><strong>${escapeHtml(row.teamName)}</strong>${row.isWinner ? ' (winner)' : ''}</td>
              <td>${escapeHtml(row.name)}</td>
              <td>${row.correctCount} / ${row.totalQuestions}</td>
              <td><strong>${row.score}</strong></td>
              <td style="color:var(--text-muted);">${formatMs(row.totalResponseTimeMs)}</td>
            </tr>
          `;
        })
        .join('');

      if (!confettiShown && board.length > 0) {
        confettiShown = true;
        launchConfetti();
      }
      return;
    }

    if (phase === 'lobby') {
      confettiShown = false;
      els.phasePill.textContent = 'Waiting to start';
      showOnly(els.lobby);
      return;
    }

    if (phase === 'question_active' && currentState.currentQuestion) {
      const q = currentState.currentQuestion;
      els.phasePill.textContent = 'In progress';
      showOnly(els.question);
      els.qPill.textContent = `Question ${q.number} / ${currentState.totalQuestions}`;
      els.qText.textContent = q.text;
      startTimerLoop();
      return;
    }

    if (phase === 'question_review') {
      const qNum = currentState.currentQuestion ? currentState.currentQuestion.number : currentState.currentIndex + 1;
      els.phasePill.textContent = 'Between questions';
      showOnly(els.review);
      els.reviewTitle.textContent = `Question ${qNum} of ${currentState.totalQuestions} complete`;
      return;
    }

    if (phase === 'leaderboard') {
      confettiShown = false;
      els.phasePill.textContent = 'Results pending';
      showOnly(els.completed);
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

  motionPreference.addEventListener('change', syncButterflies);

  async function fetchLatestState() {
    try {
      const res = await fetch('/api/state?role=audience', { cache: 'no-store' });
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
      els.connPill.textContent = online ? 'Connected' : 'Reconnecting…';
      els.connPill.className = online ? 'pill connection pill-success' : 'pill connection pill-warning';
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
    syncButterflies();
    if (document.visibilityState === 'visible') {
      fetchLatestState();
    }
  });

  fetchLatestState();
})();
