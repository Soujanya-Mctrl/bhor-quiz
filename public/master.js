(() => {
  const { escapeHtml, formatMs, createClockSync, connectSocket, launchConfetti } = window.QuizCommon;
  const PIN_KEY = 'kgec_quiz_master_pin_v1';
  const clock = createClockSync();

  const els = {
    phasePill: document.getElementById('master-phase-pill'),
    connPill: document.getElementById('master-conn-pill'),

    authView: document.getElementById('master-auth-view'),
    authForm: document.getElementById('master-auth-form'),
    authError: document.getElementById('master-auth-error'),
    pinInput: document.getElementById('master-pin-input'),

    console: document.getElementById('master-console'),
    btnStart: document.getElementById('btn-start-quiz'),
    btnNext: document.getElementById('btn-next-step'),
    btnFinish: document.getElementById('btn-finish-quiz'),
    btnToggleAudienceBoard: document.getElementById('btn-toggle-audience-board'),
    btnToggleAudienceSheet: document.getElementById('btn-toggle-audience-sheet'),
    btnStandingsShowAudience: document.getElementById('btn-standings-show-audience'),
    btnSheetShowAudience: document.getElementById('btn-sheet-show-audience'),
    chkAutoAdvance: document.getElementById('chk-auto-advance'),
    btnToggleQr: document.getElementById('btn-toggle-qr'),
    btnExportCsv: document.getElementById('btn-export-csv'),
    btnReset: document.getElementById('btn-reset-quiz'),

    qrPanel: document.getElementById('qr-panel'),
    qrImg: document.getElementById('master-qr-img'),
    joinUrlInput: document.getElementById('join-url-input'),
    btnSaveUrl: document.getElementById('btn-save-url'),
    btnCopyUrl: document.getElementById('btn-copy-url'),
    candidateUrls: document.getElementById('candidate-urls'),

    lobbyCard: document.getElementById('master-lobby-card'),
    lobbyCount: document.getElementById('master-lobby-count'),
    lobbyTeams: document.getElementById('master-lobby-teams'),

    questionCard: document.getElementById('master-question-card'),
    qPill: document.getElementById('master-q-pill'),
    timerText: document.getElementById('master-timer-text'),
    progressFill: document.getElementById('master-progress-fill'),
    inspectSelect: document.getElementById('inspect-question-select'),
    qText: document.getElementById('master-q-text'),
    btnPrivacy: document.getElementById('btn-privacy-toggle'),
    officialAnswer: document.getElementById('master-official-answer'),
    subCount: document.getElementById('master-sub-count'),
    submissionsList: document.getElementById('master-submissions-list'),

    winnerCard: document.getElementById('master-winner-card'),
    standingsBody: document.getElementById('master-standings-body'),
    btnToggleSheet: document.getElementById('btn-toggle-sheet'),
    qaSheet: document.getElementById('master-qa-sheet'),
  };

  let masterPin = sessionStorage.getItem(PIN_KEY) || '';
  let masterState = null;
  let answerHidden = false;
  let timerRaf = null;
  let confettiShown = false;
  let currentQrUrl = '';
  let socket = null;
  let inspectedMode = 'live';
  let editingQuestionIdx = null;

  async function api(path, options = {}) {
    const res = await fetch(path, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        'x-master-pin': masterPin,
        ...(options.headers || {}),
      },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  async function loadServerInfo(customUrl) {
    try {
      const res = await fetch('/api/info');
      const info = await res.json();
      const targetUrl = customUrl || info.recommendedJoinUrl;
      if (targetUrl && targetUrl !== currentQrUrl) {
        currentQrUrl = targetUrl;
        els.joinUrlInput.value = targetUrl;
        els.qrImg.src = `/api/qr?url=${encodeURIComponent(targetUrl)}&t=${Date.now()}`;
      }
      els.candidateUrls.innerHTML = (info.candidateUrls || [])
        .map(
          (url) =>
            `<button type="button" class="btn btn-sm candidate-url-btn" data-url="${escapeHtml(url)}">${escapeHtml(url)}</button>`
        )
        .join('');
    } catch {
      // Ignore info errors
    }
  }

  function startTimerLoop() {
    if (timerRaf) cancelAnimationFrame(timerRaf);
    function tick() {
      if (!masterState) return;
      if (masterState.phase === 'question_active' && masterState.questionEndsAt) {
        const remainingMs = Math.max(0, masterState.questionEndsAt - clock.now());
        const duration = masterState.questionDurationMs || 30000;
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
      } else if (masterState.phase === 'question_review' && masterState.autoAdvanceAt) {
        const rem = Math.max(0, masterState.autoAdvanceAt - clock.now());
        els.timerText.textContent = `Next in ${(rem / 1000).toFixed(1)}s`;
        els.progressFill.style.width = '0%';
        if (rem > 0) timerRaf = requestAnimationFrame(tick);
      } else {
        els.timerText.textContent = '0.0s';
        els.progressFill.style.width = '0%';
      }
    }
    timerRaf = requestAnimationFrame(tick);
  }

  function render() {
    if (!masterState) return;
    const phase = masterState.phase;
    els.chkAutoAdvance.checked = Boolean(masterState.autoAdvance);

    loadServerInfo(masterState.customJoinBaseUrl);

    // Controls visibility
    els.btnStart.classList.toggle('hidden', phase !== 'lobby');
    els.btnNext.classList.toggle('hidden', phase !== 'question_active' && phase !== 'question_review');
    els.btnFinish.classList.toggle('hidden', phase === 'lobby' || phase === 'leaderboard');

    if (masterState.showAudienceLeaderboard) {
      els.btnToggleAudienceBoard.textContent = '🙈 Hide Audience Leaderboard';
      els.btnToggleAudienceBoard.className = 'btn btn-danger';
      els.btnStandingsShowAudience.textContent = 'Hide on /questions';
      els.btnStandingsShowAudience.className = 'btn btn-sm btn-danger';
    } else {
      els.btnToggleAudienceBoard.textContent = '🏆 Show Leaderboard on Audience';
      els.btnToggleAudienceBoard.className = 'btn btn-primary';
      els.btnStandingsShowAudience.textContent = 'Show on /questions';
      els.btnStandingsShowAudience.className = 'btn btn-sm btn-primary';
    }

    if (masterState.showAudienceAnswerSheet) {
      els.btnToggleAudienceSheet.textContent = '🙈 Hide Audience Answer Sheet';
      els.btnToggleAudienceSheet.className = 'btn btn-danger';
      els.btnSheetShowAudience.textContent = 'Hide on /questions';
      els.btnSheetShowAudience.className = 'btn btn-sm btn-danger';
    } else {
      els.btnToggleAudienceSheet.textContent = '📄 Show Answer Sheet on Audience';
      els.btnToggleAudienceSheet.className = 'btn';
      els.btnSheetShowAudience.textContent = 'Show on /questions';
      els.btnSheetShowAudience.className = 'btn btn-sm btn-primary';
    }

    if (phase === 'lobby') {
      confettiShown = false;
      els.phasePill.textContent = 'Lobby';
      els.lobbyCard.classList.remove('hidden');
      els.questionCard.classList.add('hidden');
      els.winnerCard.classList.add('hidden');
      els.btnStart.textContent = `▶ Start Quiz (${masterState.participantCount} Joined)`;
    } else if (phase === 'question_active') {
      const q = masterState.currentQuestion;
      els.phasePill.textContent = `Live Q${q.number}/${masterState.totalQuestions}`;
      els.lobbyCard.classList.add('hidden');
      els.questionCard.classList.remove('hidden');
      els.winnerCard.classList.add('hidden');
      els.btnNext.textContent = 'Close Question Early';
    } else if (phase === 'question_review') {
      const q = masterState.currentQuestion;
      els.phasePill.textContent = `Review Q${q.number}/${masterState.totalQuestions}`;
      els.lobbyCard.classList.add('hidden');
      els.questionCard.classList.remove('hidden');
      els.winnerCard.classList.add('hidden');
      const isLast = masterState.currentIndex >= masterState.totalQuestions - 1;
      els.btnNext.textContent = isLast
        ? '🏆 Announce Winner & Show Leaderboard'
        : `Next Question (Q${q.number + 1}) →`;
    } else if (phase === 'leaderboard') {
      els.phasePill.textContent = 'Leaderboard';
      els.lobbyCard.classList.add('hidden');
      els.questionCard.classList.remove('hidden');
      els.winnerCard.classList.remove('hidden');
    }

    // Keep Question Inspector dropdown synced
    const overview = masterState.questionsOverview || [];
    if (els.inspectSelect.options.length !== overview.length + 1) {
      els.inspectSelect.innerHTML =
        `<option value="live">Follow Live Question</option>` +
        overview.map((q) => `<option value="${q.index}">Q${q.id} (${q.submissionCount} ans)</option>`).join('');
      els.inspectSelect.value = inspectedMode;
    } else {
      overview.forEach((q, idx) => {
        const opt = els.inspectSelect.options[idx + 1];
        if (opt) opt.textContent = `Q${q.id} (${q.submissionCount} ans)`;
      });
    }

    // Lobby teams
    const list = masterState.participants || [];
    els.lobbyCount.textContent = String(list.length);
    els.lobbyTeams.innerHTML =
      list.length === 0
        ? `<span style="color:var(--text-muted); font-size:14px;">Waiting for participants to scan the QR code…</span>`
        : list
            .map(
              (p) =>
                `<span class="team-chip"><strong>${escapeHtml(p.teamName)}</strong> · ${escapeHtml(p.name)}</span>`
            )
            .join('');

    // Active / Review / Leaderboard question inspector + hidden official answer + editable grades
    const targetIdx =
      inspectedMode === 'live'
        ? masterState.currentIndex >= 0
          ? masterState.currentIndex
          : 0
        : Number(inspectedMode);
    const inspectedQ = overview[targetIdx] || null;

    if (inspectedQ && phase !== 'lobby') {
      els.qPill.textContent = `Question ${inspectedQ.id} / ${masterState.totalQuestions}`;
      els.qText.textContent = inspectedQ.question;
      els.officialAnswer.textContent = inspectedQ.answer || '';
      els.officialAnswer.classList.toggle('official-answer-blurred', answerHidden);
      els.btnPrivacy.textContent = answerHidden ? 'Reveal Answer' : 'Hide Answer';

      const subs = inspectedQ.submissions || [];
      els.subCount.textContent = `${inspectedQ.submissionCount}/${masterState.participantCount}`;

      if (subs.length === 0) {
        els.submissionsList.innerHTML = `<div style="color:var(--text-muted); font-size:14px;">No participants joined.</div>`;
      } else {
        els.submissionsList.innerHTML = subs
          .map((s) => {
            const rowClass = s.submitted ? (s.isCorrect ? 'is-correct' : 'is-wrong') : '';
            const statusPill = !s.submitted
              ? s.overridden
                ? s.isCorrect
                  ? `<span class="pill pill-success">✓ Edited</span>`
                  : `<span class="pill pill-danger">✗ Edited</span>`
                : `<span class="pill">Waiting</span>`
              : s.isCorrect
              ? `<span class="pill pill-success">✓ ${s.overridden ? 'Edited' : 'Correct'}</span>`
              : `<span class="pill pill-danger">✗ ${s.overridden ? 'Edited' : 'Wrong'}</span>`;

            return `
              <div class="submission-row ${rowClass}">
                <div style="min-width:0; flex:1;">
                  <div style="font-size:13px; color:var(--text-muted);">
                    <strong style="color:var(--accent);">${escapeHtml(s.teamName)}</strong> · ${escapeHtml(s.name)}
                    ${s.submitted ? ` · ${formatMs(s.responseTimeMs)}` : ''}
                  </div>
                  <div style="font-size:16px; font-weight:700; margin-top:3px; word-break:break-word;">
                    ${s.submitted ? escapeHtml(s.answer) : '<span style="color:var(--text-muted); font-weight:400;">No answer yet</span>'}
                  </div>
                </div>
                <div style="display:flex; align-items:center; gap:6px; flex-shrink:0;">
                  ${statusPill}
                  <button type="button" class="btn btn-sm grade-btn" data-qidx="${inspectedQ.index}" data-pid="${escapeHtml(s.participantId)}" data-correct="true" title="Edit: Mark Correct">✓</button>
                  <button type="button" class="btn btn-sm grade-btn" data-qidx="${inspectedQ.index}" data-pid="${escapeHtml(s.participantId)}" data-correct="false" title="Edit: Mark Incorrect">✗</button>
                </div>
              </div>
            `;
          })
          .join('');
      }
      startTimerLoop();
    }

    // Winner banner when finished
    const board = masterState.leaderboardPreview || [];
    if (phase === 'leaderboard') {
      const winners = board.filter((b) => b.isWinner);
      if (winners.length === 0) {
        els.winnerCard.innerHTML = `<div class="winner-trophy">🏆</div><div class="winner-name">No Participants</div>`;
      } else {
        const w = winners[0];
        const audienceBadge = masterState.showAudienceLeaderboard
          ? `<div class="pill pill-success" style="margin-top:12px;">Visible on Audience Screen (/questions)</div>`
          : `<div class="pill pill-warning" style="margin-top:12px;">Hidden from Audience & Participants · Tap "Show Leaderboard on Audience" to display</div>`;
        els.winnerCard.innerHTML = `
          <div class="winner-trophy">🏆</div>
          <div class="winner-title">${winners.length > 1 ? 'Co-Champions' : 'Winner Announced (Quiz Master View)'}</div>
          <div class="winner-name">${winners.map((x) => escapeHtml(x.teamName)).join(' & ')}</div>
          <div class="winner-sub">${escapeHtml(w.name)} · <strong>${w.score} pts</strong> (${w.correctCount}/${w.totalQuestions} correct · ${formatMs(w.totalResponseTimeMs)})</div>
          ${audienceBadge}
        `;
      }
      if (!confettiShown && board.length > 0) {
        confettiShown = true;
        launchConfetti();
      }
    }

    // Live Standings
    els.standingsBody.innerHTML =
      board.length === 0
        ? `<tr><td colspan="5" style="color:var(--text-muted);">No teams joined yet.</td></tr>`
        : board
            .map((row) => {
              const rankClass = row.rank <= 3 ? `rank-${row.rank}` : '';
              return `
                <tr>
                  <td><span class="rank-badge ${rankClass}">${row.rank}</span></td>
                  <td><strong>${escapeHtml(row.teamName)}</strong>${row.isWinner ? ' 🏆' : ''}</td>
                  <td>${escapeHtml(row.name)}</td>
                  <td><strong>${row.score}</strong> <span style="font-size:12px;color:var(--text-muted);">(${row.correctCount})</span></td>
                  <td style="font-size:12px;color:var(--text-muted);">${formatMs(row.totalResponseTimeMs)}</td>
                </tr>
              `;
            })
            .join('');

    // Q&A Sheet with inline Edit for Quiz Master
    if (editingQuestionIdx === null) {
      els.qaSheet.innerHTML = overview
        .map(
          (q) => `
          <div style="padding:10px 0; border-bottom:1px solid var(--border); font-size:13px;">
            <div style="display:flex; justify-content:space-between; align-items:start; gap:8px;">
              <div style="font-weight:700;">Q${q.id}. ${escapeHtml(q.question)}</div>
              <button type="button" class="btn btn-sm edit-qa-btn" data-qidx="${q.index}" style="flex-shrink:0;">Edit</button>
            </div>
            <div style="color:var(--success); margin-top:4px;">Answer: <strong>${escapeHtml(q.answer)}</strong></div>
          </div>
        `
        )
        .join('');
    }
  }

  function startConsole() {
    els.authView.classList.add('hidden');
    els.console.classList.remove('hidden');

    if (socket) socket.close();
    socket = connectSocket({
      getHelloPayload: () => ({ type: 'hello', role: 'master', pin: masterPin }),
      onStatus: (online) => {
        els.connPill.textContent = online ? 'Live' : 'Reconnecting…';
        els.connPill.className = online ? 'pill pill-success' : 'pill pill-warning';
      },
      onMasterState: (state) => {
        clock.update(state.serverTime);
        masterState = state;
        render();
      },
      onAuthError: () => {
        sessionStorage.removeItem(PIN_KEY);
        masterPin = '';
        els.console.classList.add('hidden');
        els.authView.classList.remove('hidden');
      },
    });
  }

  async function tryAuth(pin) {
    els.authError.classList.add('hidden');
    try {
      const res = await fetch('/api/master/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Invalid PIN');
      }
      masterPin = pin;
      sessionStorage.setItem(PIN_KEY, pin);
      clock.update(data.state.serverTime);
      masterState = data.state;
      startConsole();
      render();
    } catch (err) {
      els.authError.textContent = err.message;
      els.authError.classList.remove('hidden');
    }
  }

  els.authForm.addEventListener('submit', (e) => {
    e.preventDefault();
    tryAuth(els.pinInput.value.trim());
  });

  els.btnStart.addEventListener('click', async () => {
    try {
      const data = await api('/api/master/start', { method: 'POST' });
      masterState = data.state;
      render();
    } catch (err) {
      alert(err.message);
    }
  });

  els.btnNext.addEventListener('click', async () => {
    try {
      const data = await api('/api/master/next', { method: 'POST' });
      masterState = data.state;
      render();
    } catch (err) {
      alert(err.message);
    }
  });

  els.btnFinish.addEventListener('click', async () => {
    try {
      const data = await api('/api/master/finish', { method: 'POST' });
      masterState = data.state;
      render();
    } catch (err) {
      alert(err.message);
    }
  });

  async function toggleAudienceLeaderboard() {
    if (!masterState) return;
    try {
      const data = await api('/api/master/audience-leaderboard', {
        method: 'POST',
        body: JSON.stringify({ show: !masterState.showAudienceLeaderboard }),
      });
      masterState = data.state;
      render();
    } catch (err) {
      alert(err.message);
    }
  }

  els.btnToggleAudienceBoard.addEventListener('click', toggleAudienceLeaderboard);
  els.btnStandingsShowAudience.addEventListener('click', toggleAudienceLeaderboard);

  async function toggleAudienceAnswerSheet() {
    if (!masterState) return;
    try {
      const data = await api('/api/master/audience-answers', {
        method: 'POST',
        body: JSON.stringify({ show: !masterState.showAudienceAnswerSheet }),
      });
      masterState = data.state;
      render();
    } catch (err) {
      alert(err.message);
    }
  }

  els.btnToggleAudienceSheet.addEventListener('click', toggleAudienceAnswerSheet);
  els.btnSheetShowAudience.addEventListener('click', toggleAudienceAnswerSheet);

  els.chkAutoAdvance.addEventListener('change', async () => {
    try {
      const data = await api('/api/master/settings', {
        method: 'POST',
        body: JSON.stringify({ autoAdvance: els.chkAutoAdvance.checked }),
      });
      masterState = data.state;
      render();
    } catch (err) {
      alert(err.message);
    }
  });

  els.btnToggleQr.addEventListener('click', () => {
    els.qrPanel.classList.toggle('hidden');
  });

  els.btnSaveUrl.addEventListener('click', async () => {
    try {
      const customJoinBaseUrl = els.joinUrlInput.value.trim();
      const data = await api('/api/master/settings', {
        method: 'POST',
        body: JSON.stringify({ customJoinBaseUrl }),
      });
      masterState = data.state;
      currentQrUrl = '';
      render();
    } catch (err) {
      alert(err.message);
    }
  });

  els.candidateUrls.addEventListener('click', async (e) => {
    const btn = e.target.closest('.candidate-url-btn');
    if (!btn) return;
    els.joinUrlInput.value = btn.dataset.url || '';
    els.btnSaveUrl.click();
  });

  els.btnCopyUrl.addEventListener('click', async () => {
    const url = els.joinUrlInput.value.trim();
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      els.btnCopyUrl.textContent = 'Copied!';
      setTimeout(() => {
        els.btnCopyUrl.textContent = 'Copy Link';
      }, 1500);
    } catch {
      alert(url);
    }
  });

  els.btnPrivacy.addEventListener('click', () => {
    answerHidden = !answerHidden;
    els.officialAnswer.classList.toggle('official-answer-blurred', answerHidden);
    els.btnPrivacy.textContent = answerHidden ? 'Reveal Answer' : 'Hide Answer';
  });

  els.inspectSelect.addEventListener('change', () => {
    inspectedMode = els.inspectSelect.value;
    render();
  });

  els.submissionsList.addEventListener('click', async (e) => {
    const btn = e.target.closest('.grade-btn');
    if (!btn || !masterState) return;
    const questionIndex = Number(btn.dataset.qidx);
    const participantId = btn.dataset.pid;
    const isCorrect = btn.dataset.correct === 'true';
    try {
      const data = await api('/api/master/grade', {
        method: 'POST',
        body: JSON.stringify({ questionIndex, participantId, isCorrect }),
      });
      masterState = data.state;
      render();
    } catch (err) {
      alert(err.message);
    }
  });

  els.qaSheet.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('.edit-qa-btn');
    if (editBtn && masterState) {
      const idx = Number(editBtn.dataset.qidx);
      const q = (masterState.questionsOverview || [])[idx];
      if (!q) return;
      editingQuestionIdx = idx;
      const acceptedText = (q.accepted || []).join(', ');
      els.qaSheet.innerHTML = `
        <div style="padding: 12px; border-radius: 12px; background: rgba(2,6,23,0.6); border: 1px solid var(--border);">
          <div style="font-weight:800; margin-bottom:10px;">Edit Question ${q.id}</div>
          <div class="field">
            <label>Question Text</label>
            <input id="edit-q-text" class="input" type="text" value="${escapeHtml(q.question)}" />
          </div>
          <div class="field">
            <label>Official Answer</label>
            <input id="edit-q-answer" class="input" type="text" value="${escapeHtml(q.answer)}" />
          </div>
          <div class="field">
            <label>Accepted String Variants (comma-separated)</label>
            <input id="edit-q-accepted" class="input" type="text" value="${escapeHtml(acceptedText)}" />
          </div>
          <div style="display:flex; gap:8px;">
            <button type="button" class="btn btn-primary btn-sm save-qa-btn" data-qidx="${idx}">Save & Re-Check</button>
            <button type="button" class="btn btn-sm cancel-qa-btn">Cancel</button>
          </div>
        </div>
      `;
      return;
    }

    const cancelBtn = e.target.closest('.cancel-qa-btn');
    if (cancelBtn) {
      editingQuestionIdx = null;
      render();
      return;
    }

    const saveBtn = e.target.closest('.save-qa-btn');
    if (saveBtn) {
      const idx = Number(saveBtn.dataset.qidx);
      const question = document.getElementById('edit-q-text')?.value || '';
      const answer = document.getElementById('edit-q-answer')?.value || '';
      const accepted = document.getElementById('edit-q-accepted')?.value || '';
      try {
        const data = await api('/api/master/question', {
          method: 'POST',
          body: JSON.stringify({ questionIndex: idx, question, answer, accepted }),
        });
        editingQuestionIdx = null;
        masterState = data.state;
        render();
      } catch (err) {
        alert(err.message);
      }
    }
  });

  els.btnExportCsv.addEventListener('click', async () => {
    try {
      const res = await fetch('/api/master/export', {
        headers: { 'x-master-pin': masterPin },
      });
      if (!res.ok) throw new Error('Export failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'kgec-quiz-results.csv';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      alert(err.message);
    }
  });

  els.btnReset.addEventListener('click', async () => {
    if (!confirm('Reset the quiz session? All participants and scores will be cleared.')) return;
    try {
      const data = await api('/api/master/reset', { method: 'POST' });
      inspectedMode = 'live';
      editingQuestionIdx = null;
      els.inspectSelect.value = 'live';
      masterState = data.state;
      render();
    } catch (err) {
      alert(err.message);
    }
  });

  els.btnToggleSheet.addEventListener('click', () => {
    const isHidden = els.qaSheet.classList.toggle('hidden');
    els.btnToggleSheet.textContent = isHidden ? 'Show Sheet' : 'Hide Sheet';
  });

  if (masterPin) {
    tryAuth(masterPin);
  }
})();
