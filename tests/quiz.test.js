  const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { QUESTIONS } = require('../data/questions');
const { gradeAnswer } = require('../lib/grader');
const { QUESTION_DURATION_MS } = require('../lib/quizStore');
const { createQuizServer } = require('../server');

test('All 15 KGEC questions are loaded and grade official & common variants accurately', () => {
  assert.equal(QUESTIONS.length, 15);

  const sampleCases = [
    [0, 'KGEC', true],
    [0, 'Kalyani Government Engineering College', true],
    [0, 'IIT Kharagpur', false],
    [1, 'CSE, ME, EE', true],
    [1, 'Computer Science and Engineering, Mechanical Engineering, Electrical Engineering', true],
    [1, 'CSE, ECE, IT', false],
    [2, 'Aitijhya Avartanam', true],
    [2, 'Aitijya Avartanam', true],
    [3, 'Meghnad Saha', true],
    [4, 'Farmer Osama', true],
    [4, 'Rohan Das', true],
    [5, 'Al-Hambra', true],
    [5, 'Alhambra', true],
    [6, 'Binary', true],
    [7, 'Atmanam Viddhi', true],
    [8, 'Quixine', true],
    [9, 'The dawn of stories and art', true],
    [10, '2nd Year', true],
    [10, '2025-2029', true],
    [11, 'SNB', true],
    [11, 'Satyendra Nath Bose Bhavan', true],
    [12, '14', true],
    [12, 'fourteen', true],
    [12, '15', false],
    [13, 'Reason — A Technical Journal', true],
    [13, 'Reason', true],
    [14, '2008', true],
    [14, '2009', false],
  ];

  for (const [idx, answer, expected] of sampleCases) {
    assert.equal(
      gradeAnswer(QUESTIONS[idx], answer),
      expected,
      `Q${idx + 1} with "${answer}" expected ${expected}`
    );
  }
});

test('End-to-end quiz lifecycle: QR, join, hidden answers, expiry, leaderboard & winner', async (t) => {
  const { server, masterPin } = createQuizServer({
    port: 0,
    masterPin: 'TESTPIN',
    questionDurationMs: 250,
    graceMs: 50,
    autoAdvance: false,
    stateFile: false,
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  // 1. QR endpoint returns SVG
  const qrRes = await fetch(`${base}/api/qr`);
  assert.equal(qrRes.status, 200);
  const qrSvg = await qrRes.text();
  assert.match(qrSvg, /<svg/);

  // 2. Two participants join in lobby
  const p1Res = await fetch(`${base}/api/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Alice', teamName: 'Team Alpha' }),
  });
  const p1 = await p1Res.json();
  assert.ok(p1.participantId && p1.token);

  const p2Res = await fetch(`${base}/api/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Bob', teamName: 'Team Beta' }),
  });
  const p2 = await p2Res.json();
  assert.ok(p2.participantId && p2.token);

  // 3. Master auth rejects wrong PIN and accepts valid PIN
  const badAuth = await fetch(`${base}/api/master/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: 'WRONG' }),
  });
  assert.equal(badAuth.status, 401);

  const startRes = await fetch(`${base}/api/master/start`, {
    method: 'POST',
    headers: { 'x-master-pin': masterPin },
  });
  assert.equal(startRes.status, 200);

  // 4. Public state NEVER exposes officialAnswer or other teams' answers
  const pubRes = await fetch(`${base}/api/state`);
  const pubState = await pubRes.json();
  assert.equal(pubState.phase, 'question_active');
  assert.equal(pubState.currentQuestion.number, 1);
  assert.equal(pubState.officialAnswer, undefined);
  assert.equal(JSON.stringify(pubState).includes('Kalyani Government Engineering College'), false);

  // 5. Submit answers before 250ms expires (p1 correct, p2 wrong)
  const ans1 = await fetch(`${base}/api/answer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      participantId: p1.participantId,
      token: p1.token,
      questionIndex: 0,
      answer: 'KGEC',
    }),
  });
  assert.equal(ans1.status, 200);

  const ans2 = await fetch(`${base}/api/answer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      participantId: p2.participantId,
      token: p2.token,
      questionIndex: 0,
      answer: 'Jadavpur University',
    }),
  });
  assert.equal(ans2.status, 200);

  // Public state still hides p1's answer from p2
  const p2PubRes = await fetch(
    `${base}/api/state?participantId=${p2.participantId}&token=${p2.token}`
  );
  const p2Pub = await p2PubRes.json();
  assert.equal(JSON.stringify(p2Pub).includes('"KGEC"'), false);

  // Master state DOES show official answer and both submissions
  const masterStateRes = await fetch(`${base}/api/master/state`, {
    headers: { 'x-master-pin': masterPin },
  });
  const masterState = await masterStateRes.json();
  assert.match(masterState.officialAnswer, /KGEC/);
  assert.equal(masterState.currentSubmissions.length, 2);

  // 6. Wait for timer + grace to expire, verify late submissions are rejected
  await new Promise((r) => setTimeout(r, 360));
  const lateRes = await fetch(`${base}/api/answer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      participantId: p2.participantId,
      token: p2.token,
      questionIndex: 0,
      answer: 'KGEC',
    }),
  });
  assert.equal(lateRes.status, 409);

  // 7. Finish quiz: leaderboard stays hidden on both participant and audience until Master enables it
  const finishRes = await fetch(`${base}/api/master/finish`, {
    method: 'POST',
    headers: { 'x-master-pin': masterPin },
  });
  assert.equal(finishRes.status, 200);

  const finalRes = await fetch(`${base}/api/state`);
  const finalState = await finalRes.json();
  assert.equal(finalState.phase, 'leaderboard');
  assert.equal(finalState.leaderboard, undefined);

  const audHiddenState = await (await fetch(`${base}/api/state?role=audience`)).json();
  assert.equal(audHiddenState.leaderboard, undefined);

  // Master still sees full leaderboard privately
  const finalMasterRes = await fetch(`${base}/api/master/state`, {
    headers: { 'x-master-pin': masterPin },
  });
  const finalMasterState = await finalMasterRes.json();
  assert.equal(finalMasterState.leaderboardPreview[0].teamName, 'Team Alpha');
  assert.equal(finalMasterState.leaderboardPreview[0].score, 10);
  assert.equal(finalMasterState.leaderboardPreview[0].isWinner, true);
  assert.equal(finalMasterState.leaderboardPreview[1].teamName, 'Team Beta');
  assert.equal(finalMasterState.leaderboardPreview[1].score, 0);
  assert.equal(finalMasterState.leaderboardPreview[1].isWinner, false);

  // Master taps Show Leaderboard on Audience -> audience gets it, participant STILL does not
  const showAudRes = await fetch(`${base}/api/master/audience-leaderboard`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-master-pin': masterPin },
    body: JSON.stringify({ show: true }),
  });
  assert.equal(showAudRes.status, 200);

  const audShownState = await (await fetch(`${base}/api/state?role=audience`)).json();
  assert.equal(audShownState.leaderboard[0].teamName, 'Team Alpha');
  assert.equal(audShownState.leaderboard[0].isWinner, true);

  const participantStillHidden = await (
    await fetch(`${base}/api/state?participantId=${p1.participantId}&token=${p1.token}`)
  ).json();
  assert.equal(participantStillHidden.leaderboard, undefined);

  // Master taps Show Answer Sheet on Audience -> audience gets all 15 Q&As, participant NEVER does
  const showSheetRes = await fetch(`${base}/api/master/audience-answers`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-master-pin': masterPin },
    body: JSON.stringify({ show: true }),
  });
  assert.equal(showSheetRes.status, 200);

  const audSheetState = await (await fetch(`${base}/api/state?role=audience`)).json();
  assert.equal(audSheetState.showAudienceAnswerSheet, true);
  assert.equal(audSheetState.answerSheet.length, 15);
  assert.match(audSheetState.answerSheet[0].answer, /KGEC/);

  const participantNoSheet = await (
    await fetch(`${base}/api/state?participantId=${p1.participantId}&token=${p1.token}`)
  ).json();
  assert.equal(participantNoSheet.answerSheet, undefined);
});

test('Default 30s timer, automatic question advance, and /questions audience page', async (t) => {
  assert.equal(QUESTION_DURATION_MS, 30000);

  const { server, masterPin, store } = createQuizServer({
    port: 0,
    masterPin: 'TESTPIN',
    questionDurationMs: 180,
    graceMs: 120,
    stateFile: false,
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    store._clearTimers();
    return new Promise((resolve) => server.close(resolve));
  });

  const base = `http://127.0.0.1:${server.address().port}`;

  // Dedicated audience questions page loads cleanly without answers
  const qPageRes = await fetch(`${base}/questions`);
  assert.equal(qPageRes.status, 200);
  const qPageHtml = await qPageRes.text();
  assert.match(qPageHtml, /Audience Screen/);

  const joinRes = await fetch(`${base}/api/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Riya', teamName: 'Team Spark' }),
  });
  const player = await joinRes.json();

  await fetch(`${base}/api/master/start`, {
    method: 'POST',
    headers: { 'x-master-pin': masterPin },
  });

  const s1 = await (await fetch(`${base}/api/state`)).json();
  assert.equal(s1.autoAdvance, true);
  assert.equal(s1.currentIndex, 0);

  // Wait past 180ms timer: should automatically advance to Question 2 (index 1)
  await new Promise((r) => setTimeout(r, 240));
  const s2 = await (await fetch(`${base}/api/state`)).json();
  assert.equal(s2.phase, 'question_active');
  assert.equal(s2.currentIndex, 1);
  assert.equal(s2.currentQuestion.number, 2);

  // Grace-window auto-flush for Question 1 still succeeds right after auto-advance
  const graceRes = await fetch(`${base}/api/answer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      participantId: player.participantId,
      token: player.token,
      questionIndex: 0,
      answer: 'KGEC',
    }),
  });
  assert.equal(graceRes.status, 200);

  // Dedicated QR page loads cleanly
  const qrPageRes = await fetch(`${base}/qr`);
  assert.equal(qrPageRes.status, 200);
  assert.match(await qrPageRes.text(), /Scan QR Code on Your Phone/);

  // Quiz Master can edit a question's accepted answers and grades
  const submitQ2 = await fetch(`${base}/api/answer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      participantId: player.participantId,
      token: player.token,
      questionIndex: 1,
      answer: 'Foundational Trio',
    }),
  });
  assert.equal(submitQ2.status, 200);

  const editQRes = await fetch(`${base}/api/master/question`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-master-pin': masterPin },
    body: JSON.stringify({
      questionIndex: 1,
      question: 'Edited Q2 text',
      answer: 'Foundational Trio',
      accepted: 'Foundational Trio, CSE ME EE',
    }),
  });
  assert.equal(editQRes.status, 200);
  const editedState = await editQRes.json();
  assert.equal(editedState.state.questionsOverview[1].question, 'Edited Q2 text');

  // Quiz Master can manually override any team's grade on any question
  const gradeOverrideRes = await fetch(`${base}/api/master/grade`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-master-pin': masterPin },
    body: JSON.stringify({
      questionIndex: 1,
      participantId: player.participantId,
      isCorrect: true,
    }),
  });
  assert.equal(gradeOverrideRes.status, 200);
  const gradedState = await gradeOverrideRes.json();
  assert.equal(gradedState.state.questionsOverview[1].submissions[0].isCorrect, true);
  assert.equal(gradedState.state.questionsOverview[1].submissions[0].overridden, true);

  // Cloud health check and proxy-aware join URL
  const healthRes = await fetch(`${base}/healthz`);
  assert.equal(healthRes.status, 200);
  assert.deepEqual(await healthRes.json(), { ok: true });

  const proxiedInfo = await new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: server.address().port,
        path: '/api/info',
        headers: {
          host: 'kgec-quiz.onrender.com',
          'x-forwarded-proto': 'https',
        },
      },
      (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => resolve(JSON.parse(body)));
      }
    );
    req.on('error', reject);
    req.end();
  });
  assert.equal(proxiedInfo.recommendedJoinUrl, 'https://kgec-quiz.onrender.com');
});
