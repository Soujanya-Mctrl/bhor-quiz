(() => {
  const { escapeHtml, connectSocket } = window.QuizCommon;

  const els = {
    phasePill: document.getElementById('qr-phase-pill'),
    connPill: document.getElementById('qr-conn-pill'),
    qrImg: document.getElementById('qr-code-img'),
    joinUrl: document.getElementById('qr-join-url'),
    teamCount: document.getElementById('qr-team-count'),
    teamList: document.getElementById('qr-team-list'),
  };

  let lastQrUrl = '';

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
      // Ignore transient errors
    }
  }

  function render(state) {
    if (!state) return;
    refreshQr(state.customJoinBaseUrl);

    if (state.phase === 'lobby') {
      els.phasePill.textContent = 'Open for Joining';
    } else if (state.phase === 'question_active' && state.currentQuestion) {
      els.phasePill.textContent = `Live Q${state.currentQuestion.number}/${state.totalQuestions}`;
    } else if (state.phase === 'leaderboard') {
      els.phasePill.textContent = 'Finished';
    } else {
      els.phasePill.textContent = 'In Progress';
    }

    const list = state.participants || [];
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
  }

  connectSocket({
    getHelloPayload: () => ({ type: 'hello', role: 'public' }),
    onStatus: (online) => {
      els.connPill.textContent = online ? 'Live' : 'Reconnecting…';
      els.connPill.className = online ? 'pill pill-success' : 'pill pill-warning';
    },
    onState: render,
  });

  refreshQr();
})();
