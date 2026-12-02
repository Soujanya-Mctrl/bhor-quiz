(() => {
  const { escapeHtml, formatMs, createClockSync, connectSocket, launchConfetti } = window.QuizCommon;
  const clock = createClockSync();

  const els = {
    phasePill: document.getElementById('stage-phase-pill'),
    connPill: document.getElementById('stage-conn-pill'),
    lobby: document.getElementById('stage-lobby'),
    question: document.getElementById('stage-question'),
    review: document.getElementById('stage-review'),
    leaderboard: document.getElementById('stage-leaderboard'),

    qrImg: document.getElementById('stage-qr-img'),
    joinUrl: document.getElementById('stage-join-url'),
    teamCount: document.getElementById('stage-team-count'),
    teamList: document.getElementById('stage-team-list'),

    qPill: document.getElementById('stage-q-pill'),
    timerText: document.getElementById('stage-timer-text'),
    progressFill: document.getElementById('stage-progress-fill'),
    qText: document.getElementById('stage-q-text'),
    answeredCount: document.getElementById('stage-answered-count'),
    answeredChips: document.getElementById('stage-answered-chips'),

    reviewTitle: document.getElementById('stage-review-title'),
    winnerBanner: document.getElementById('stage-winner-banner'),
    podium: document.getElementById('stage-podium'),
    leaderboardBody: document.getElementById('stage-leaderboard-body'),
  };

  let currentState = null;
  let lastQrUrl = '';
  let timerRaf = null;
  let confettiShown = false;

  function showOnly(target) {
    [els.lobby, els.question, els.review, els.leaderboard].forEach((s) => s.classList.add('hidden'));
    target.classList.remove('hidden');
  }

  async function refreshQr(customUrl) {
    try {
      const res = await fetch('/api/info');
      const info = await res.json();
      const targetUrl = customUrl || info.recommendedJoinUrl;
      if (targetUrl && targetUrl !== lastQrUrl) {
        lastQrUrl = targetUrl;
        els.joinUrl.textContent = targetUrl;
        els.qrImg.src = `/api/qr?url=${encodeURIComponent(targetUrl)}&t=${Date.now()}`;
      }
    } catch {
      // Ignore transient info errors
    }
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

    refreshQr(currentState.customJoinBaseUrl);

    if (phase === 'lobby') {
      confettiShown = false;
      els.phasePill.textContent = 'Waiting Lobby';
      showOnly(els.lobby);
      const list = currentState.participants || [];
      els.teamCount.textContent = `${list.length} Joined`;
      els.teamList.innerHTML =
        list.length === 0
          ? `<span style="color:var(--text-muted); font-size:14px;">No contestants yet — scan the QR code to join!</span>`
          : list
              .map(
                (p) =>
                  `<span class="team-chip"><strong>${escapeHtml(p.teamName)}</strong> · ${escapeHtml(p.name)}</span>`
              )
              .join('');
      return;
    }

    if (phase === 'question_active' && currentState.currentQuestion) {
      const q = currentState.currentQuestion;
      els.phasePill.textContent = `Live Q${q.number}/${currentState.totalQuestions}`;
      showOnly(els.question);
      els.qPill.textContent = `Question ${q.number} / ${currentState.totalQuestions}`;
      els.qText.textContent = q.text;
      els.answeredCount.textContent = `${currentState.answeredCount} / ${currentState.participantCount} Answered`;
      els.answeredChips.innerHTML = (currentState.participants || [])
        .map(
          (p) =>
            `<span class="team-chip ${p.hasAnsweredCurrent ? 'answered' : ''}">${
              p.hasAnsweredCurrent ? '✓ ' : ''
            }<strong>${escapeHtml(p.teamName)}</strong></span>`
        )
        .join('');
      startTimerLoop();
      return;
    }

    if (phase === 'question_review') {
      const qNum = currentState.currentQuestion ? currentState.currentQuestion.number : currentState.currentIndex + 1;
      els.phasePill.textContent = `Q${qNum} Closed`;
      showOnly(els.review);
      els.reviewTitle.textContent = `Question ${qNum} of ${currentState.totalQuestions} Complete`;
      return;
    }

    if (phase === 'leaderboard') {
      els.phasePill.textContent = 'Final Leaderboard';
      showOnly(els.leaderboard);
      const board = currentState.leaderboard || [];
      const winners = board.filter((b) => b.isWinner);

      if (winners.length === 0) {
        els.winnerBanner.innerHTML = `
          <div class="winner-trophy">🏆</div>
          <div class="winner-title">Quiz Complete</div>
          <div class="winner-name">No Submissions Recorded</div>
        `;
      } else if (winners.length === 1) {
        const w = winners[0];
        els.winnerBanner.innerHTML = `
          <div class="winner-trophy">🏆</div>
          <div class="winner-title">Winner Announcement</div>
          <div class="winner-name">${escapeHtml(w.teamName)}</div>
          <div class="winner-sub">Represented by ${escapeHtml(w.name)} · <strong>${w.score} Points</strong> (${w.correctCount}/${w.totalQuestions} correct in ${formatMs(w.totalResponseTimeMs)})</div>
        `;
      } else {
        els.winnerBanner.innerHTML = `
          <div class="winner-trophy">🏆</div>
          <div class="winner-title">Co-Champions</div>
          <div class="winner-name">${winners.map((w) => escapeHtml(w.teamName)).join(' & ')}</div>
          <div class="winner-sub"><strong>${winners[0].score} Points</strong> (${winners[0].correctCount}/${winners[0].totalQuestions} correct)</div>
        `;
      }

      const top3 = board.slice(0, 3);
      els.podium.innerHTML = top3
        .map((row, idx) => {
          const medal = idx === 0 ? '🥇 1st Place' : idx === 1 ? '🥈 2nd Place' : '🥉 3rd Place';
          return `
            <div class="podium-card ${idx === 0 ? 'first' : ''}">
              <div style="font-size:13px; font-weight:800; color:var(--text-muted);">${medal}</div>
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
              <td><strong>${escapeHtml(row.teamName)}</strong>${row.isWinner ? ' 🏆' : ''}</td>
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
    }
  }

  connectSocket({
    getHelloPayload: () => ({ type: 'hello', role: 'stage' }),
    onStatus: (online) => {
      els.connPill.textContent = online ? 'Live' : 'Reconnecting…';
      els.connPill.className = online ? 'pill pill-success' : 'pill pill-warning';
    },
    onState: (state) => {
      clock.update(state.serverTime);
      currentState = state;
      render();
    },
  });

  refreshQr();
})();
