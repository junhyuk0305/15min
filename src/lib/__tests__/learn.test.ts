import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clockRunning,
  coachModalOf,
  dayEnded,
  dismissIdle,
  fmtLeft,
  hiddenUntilClosed,
  hintVisible,
  isChoiceQuiz,
  linesOf,
  OVERLAY,
  overlayFor,
  overlayMs,
  phaseBar,
  phaseEnd,
  phaseName,
  phasePlan,
  phaseRemaining,
  phaseTipId,
  quizModalOf,
  quietCounts,
  quizStep,
  retroAwaitsAnswer,
  retroQuestionNo,
  retroClosing,
  revealedChoice,
  saveFailure,
  savePhase,
  sendId,
  studiedBefore,
  tick,
  touch,
  type ClockGates,
  type ClockState,
} from '../learn';
import { copy } from '../copy';
import { QUIZ_COPY } from '../../../supabase/functions/_shared/copy';
import type { Message } from '../model';

const open: ClockGates = { appActive: true, focused: true, waiting: false, revealing: false, offline: false, failed: false, overlay: false, tip: false, blocked: false };
const start: ClockState = { secs: 0, quietMs: 0, idle: false };

// 시계 멈춤 조건 (기획서 11.2, MP 7.3)

test('시계: 응답 대기와 글자 표시도 학습 시간으로 센다. 나머지 멈춤 조건은 그대로다 (2026-12-09)', () => {
  assert.equal(clockRunning(open), true);
  for (const k of ['waiting', 'revealing'] as const) assert.equal(clockRunning({ ...open, [k]: true }), true, k);
  for (const k of ['offline', 'failed', 'overlay', 'tip', 'blocked'] as const) assert.equal(clockRunning({ ...open, [k]: true }), false, k);
  for (const k of ['appActive', 'focused'] as const) assert.equal(clockRunning({ ...open, [k]: false }), false, k);
});

test('응답 대기와 글자 표시 중에는 시간은 늘고 딴짓 판정은 늘지 않는다 (2026-12-09)', () => {
  for (const k of ['waiting', 'revealing'] as const) {
    const g = { ...open, [k]: true };
    let s: ClockState = { secs: 40, quietMs: 0, idle: false };
    // 응답이 3분 걸려도 딴짓 팝업은 뜨지 않는다
    for (let i = 0; i < 180; i++) {
      const r = tick(s, 900, clockRunning(g), quietCounts(g));
      assert.equal(r.becameIdle, false, k);
      s = r.state;
    }
    assert.deepEqual(s, { secs: 220, quietMs: 0, idle: false }, k);
  }
});

test('절대 시간: 15분 학습은 응답을 기다린 시간까지 벽시계 15분에 끝난다 (2026-12-09)', () => {
  // 20초마다 8초 응답 대기, 2초 글자 표시, 10초 입력
  let s = start;
  let wall = 0;
  while (s.secs < 900 && wall < 2000) {
    const k = wall % 20;
    const g = { ...open, waiting: k < 8, revealing: k >= 8 && k < 10 };
    if (k === 10) s = touch(s);
    s = tick(s, 900, clockRunning(g), quietCounts(g)).state;
    wall++;
  }
  assert.equal(wall, 900);
  assert.equal(s.idle, false);
});

test('처음 안내가 떠 있으면 시계가 멈추고 시간도 딴짓 판정도 늘지 않는다 (UXP 3절 "처음 안내")', () => {
  const running = clockRunning({ ...open, tip: true });
  assert.equal(running, false);
  let s: ClockState = { secs: 0, quietMs: 0, idle: false };
  // 첫 학습 규칙 모달을 3분 동안 읽어도 0초이고 딴짓 팝업도 없다
  for (let i = 0; i < 180; i++) {
    const r = tick(s, 900, running);
    assert.equal(r.becameIdle, false);
    s = r.state;
  }
  assert.deepEqual(s, { secs: 0, quietMs: 0, idle: false });
});

test('딴짓 2분은 글자 표시가 끝난 뒤부터 센다', () => {
  // 응답이 오면 touch로 0이 되고(request의 finally), 표시하는 2초 동안 시간은 늘고 딴짓 판정은 늘지 않는다
  let s = touch({ secs: 100, quietMs: 90_000, idle: false });
  const showing = { ...open, revealing: true };
  for (let i = 0; i < 2; i++) s = tick(s, 600, clockRunning(showing), quietCounts(showing)).state;
  assert.deepEqual(s, { secs: 102, quietMs: 0, idle: false });
  // 표시가 끝난 뒤 119초까지는 팝업이 없고 120초째에 뜬다
  let idleAt = -1;
  for (let i = 0; i < 125; i++) {
    const r = tick(s, 600, clockRunning(open));
    s = r.state;
    if (r.becameIdle) idleAt = i;
  }
  assert.equal(idleAt, 119);
  assert.equal(s.secs, 221);
});

test('시계: 1초씩 세고 5초마다, 끝에서 저장한다', () => {
  let s = start;
  const saves: number[] = [];
  for (let i = 0; i < 12; i++) {
    const r = tick(s, 12, true);
    s = r.state;
    if (r.save) saves.push(s.secs);
  }
  assert.equal(s.secs, 12);
  assert.deepEqual(saves, [5, 10, 12]);
  assert.equal(tick(s, 12, true).state.secs, 12, '목표에서 멈춘다');
});

test('시계: 멈춰 있으면 시간도 딴짓 판정도 늘지 않는다', () => {
  const r = tick({ secs: 30, quietMs: 119_000, idle: false }, 600, false);
  assert.deepEqual(r.state, { secs: 30, quietMs: 119_000, idle: false });
  assert.equal(r.becameIdle, false);
});

test('딴짓: 활동 없이 2분 돌면 팝업, 그 1초는 세지 않는다 (S6)', () => {
  let s = start;
  let idleAt = -1;
  for (let i = 0; i < 125; i++) {
    const r = tick(s, 600, true);
    s = r.state;
    if (r.becameIdle) idleAt = i;
  }
  assert.equal(idleAt, 119);
  assert.equal(s.idle, true);
  assert.equal(s.secs, 119, '팝업 뒤로는 늘지 않는다');
});

test('딴짓: 활동하면 2분을 다시 센다. 팝업은 계속하기로만 닫는다', () => {
  let s: ClockState = { secs: 50, quietMs: 110_000, idle: false };
  s = touch(s);
  assert.equal(s.quietMs, 0);
  const idle: ClockState = { secs: 50, quietMs: 120_000, idle: true };
  assert.equal(touch(idle).idle, true);
  assert.deepEqual(dismissIdle(idle), { secs: 50, quietMs: 0, idle: false });
});

// 단계 (결정안 5, MP P6-2)

test('저장 단계: 회고 경계는 C로 보낸다(서버는 A, B, C만 받는다)', () => {
  assert.equal(savePhase(0, 10), 'A');
  assert.equal(savePhase(120, 10), 'B');
  assert.equal(savePhase(480, 10), 'C');
  assert.equal(savePhase(600, 10), 'C');
});

test('단계 남은 시간: 10분 = A 120초, B 360초, C 120초, 회고 180초', () => {
  assert.equal(phaseRemaining('A', 0, 10), 120);
  assert.equal(phaseRemaining('A', 100, 10), 20);
  assert.equal(phaseRemaining('B', 120, 10), 360);
  assert.equal(phaseRemaining('B', 400, 10), 80);
  assert.equal(phaseRemaining('C', 480, 10), 120);
  assert.equal(phaseRemaining('retro', 600, 10), 180);
  assert.equal(phaseRemaining('retro', 600, 10, 60), 120);
});

test('전환 안내: 처음 들어올 때와 경계를 넘을 때만 낸다', () => {
  assert.deepEqual(overlayFor(null, 0, 10), { phase: 'A', remaining: 120 });
  assert.equal(overlayFor('A', 119, 10), null);
  assert.deepEqual(overlayFor('A', 120, 10), { phase: 'B', remaining: 360 });
  assert.equal(overlayFor('B', 300, 10), null);
  assert.deepEqual(overlayFor('B', 480, 10), { phase: 'C', remaining: 120 });
  assert.deepEqual(overlayFor('C', 600, 10), { phase: 'retro', remaining: 180 });
  assert.deepEqual(overlayFor(null, 300, 10), { phase: 'B', remaining: 180 }, '재실행: 같은 단계, 같은 남은 시간 (S5)');
});

// 다시 보내기 (MP 7.3)

test('다시 보내기: 같은 문장이면 같은 id, 고쳤으면 새 id', () => {
  const make = () => 'new-id';
  assert.equal(sendId(null, 'Hi', make), 'new-id');
  assert.equal(sendId({ id: 'a', text: 'Oat milk, please.' }, ' Oat milk, please. ', make), 'a');
  assert.equal(sendId({ id: 'a', text: 'Oat milk, please.' }, 'Soy milk, please.', make), 'new-id');
});

// 대화 표시

const msg = (id: string, role: Message['role'], text: string, extra: Partial<Message> = {}): Message => ({
  id,
  goalId: 'g',
  day: '2026-10-18',
  phase: 'B',
  role,
  text,
  meta: {},
  createdAt: 0,
  ...extra,
});

test('대화 줄: 단계별로 거르고, 빈 코치 줄은 버리고, 보내는 중 표시를 남긴다', () => {
  const m = [
    msg('q', 'coach', 'quiz', { phase: 'A', meta: { quiz: {} } }),
    msg('p1', 'partner', 'What can I get for you?'),
    msg('u1', 'user', 'I want order menu.', { pending: true }),
    msg('c1', 'coach', '', { meta: { modal: { expression: { en: "I'd like …", ko: '…를 주세요', note: '정중하게' }, words: [] } } }),
    msg('c2', 'coach', ''),
    msg('p2', 'partner', 'Sure. Which one?'),
  ];
  const lines = linesOf(m, 'B');
  assert.deepEqual(lines.map((l) => l.id), ['p1', 'u1', 'c1', 'p2']);
  assert.equal(lines[1].kind === 'me' && lines[1].pending, true);
  assert.equal(lines[2].kind === 'coach' && lines[2].modal?.expression?.en, "I'd like …");
  assert.equal(lines.filter((l) => l.reportable).length, 3, '상대와 코치 줄만 신고할 수 있다');
});

test('코치 모달: 닫기 전에는 모달 뒤의 코치와 상대 줄을 숨긴다 (결정안 10)', () => {
  const reply = [msg('u1', 'user', 'I want order menu.'), msg('c1', 'coach', 'note'), msg('p2', 'partner', 'Which one?')];
  const hidden = new Set(hiddenUntilClosed(reply, 'u1'));
  assert.deepEqual([...hidden], ['c1', 'p2']);
  assert.deepEqual(linesOf(reply, 'B', hidden).map((l) => l.id), ['u1']);
});

test('표현 보기: 마지막 줄이 상대 질문일 때만 보이고, 표현을 받거나 답을 보내면 숨는다', () => {
  const p1 = msg('p1', 'partner', 'What can I get for you?');
  const on = { loaded: true, modalOpen: false };
  assert.equal(hintVisible(linesOf([p1], 'B'), on), true);
  assert.equal(hintVisible(linesOf([p1], 'B'), { ...on, loaded: false }), false, '대화를 받기 전');
  assert.equal(hintVisible(linesOf([p1], 'B'), { ...on, modalOpen: true }), false, '코치 모달이 떠 있을 때');
  assert.equal(hintVisible([], on), false, '상대 질문이 없을 때');
  const sent = [p1, msg('u1', 'user', 'Um', { pending: true })];
  assert.equal(hintVisible(linesOf(sent, 'B'), on), false, '보낸 답을 기다릴 때');
  const hint = msg('h1', 'coach', '빈칸을 채워 답하십시오.', { meta: { hint: true, modal: { expression: { en: "I'd like …", ko: '…를 주십시오', note: '주문할 때' }, words: [] } } });
  assert.equal(hintVisible(linesOf([p1, hint], 'B'), on), false, '같은 질문에는 한 번만');
  assert.equal(hintVisible(linesOf([p1, hint], 'B', new Set(['h1'])), { ...on, modalOpen: true }), false, '모달을 닫기 전에는 코치 줄이 숨어 있어도 모달 때문에 숨는다');
  const next = [p1, hint, msg('u2', 'user', "I'd like a latte."), msg('p2', 'partner', 'Hot or iced?')];
  assert.equal(hintVisible(linesOf(next, 'B'), on), true, '답한 뒤 새 상대 질문이 오면 다시');
  assert.equal(hintVisible(linesOf([msg('q', 'coach', 'quiz', { phase: 'A' })], 'B'), on), false, 'B 줄만 본다');
});

test('코치 모달 모양: 표현 1개, 단어 최대 2개, 비면 null', () => {
  const w = (en: string) => ({ en, ko: '뜻', note: '설명' });
  const v = coachModalOf({ expression: w('Could I have … instead?'), words: [w('a'), w('b'), w('c')] });
  assert.equal(v?.words.length, 2);
  assert.equal(coachModalOf(null), null);
  assert.equal(coachModalOf({ expression: null, words: [] }), null);
  assert.deepEqual(quizModalOf({ kind: 'word', en: 'instead', ko: '대신', note: '' }), { kind: 'word', en: 'instead', ko: '대신', note: '' });
  assert.equal(quizModalOf(null), null);
});

test('단계 끝: 시계가 멈추는 자리. 경계에서 안내가 뜬다 (결정안 5)', () => {
  assert.equal(phaseEnd('A', 10), 120);
  assert.equal(phaseEnd('B', 10), 480);
  assert.equal(phaseEnd('C', 10), 600);
  assert.equal(phaseEnd('retro', 10), 600);
  let s: ClockState = { secs: 118, quietMs: 0, idle: false };
  for (let i = 0; i < 5; i++) s = tick(s, phaseEnd('A', 10), true).state;
  assert.equal(s.secs, 120, 'A 끝에서 멈춘다');
  assert.deepEqual(overlayFor('A', s.secs, 10), { phase: 'B', remaining: 360 });
});

// 진행 저장 실패 (QA Q-D)

test('저장 실패: 시간 초과도 연결 끊김처럼 오프라인으로 본다. 횟수는 늘리지 않는다', () => {
  assert.deepEqual(saveFailure('network', 0), { offline: true, failsInRow: 0, stuck: false });
  assert.deepEqual(saveFailure('timeout', 0), { offline: true, failsInRow: 0, stuck: false });
});

test('저장 실패: 그 밖의 실패가 2번 이어지면 시계를 멈춘다', () => {
  const one = saveFailure('server', 0);
  assert.deepEqual(one, { offline: false, failsInRow: 1, stuck: false });
  const two = saveFailure('invalid', one.failsInRow);
  assert.deepEqual(two, { offline: false, failsInRow: 2, stuck: true });
  assert.equal(saveFailure('timeout', two.failsInRow).stuck, true, '멈춘 뒤 끊겨도 멈춤은 풀리지 않는다');
});

// 단계 이름과 첫날 (첫 사용 F2, F11)

test('단계 이름: 첫날 A는 수준 확인, 나머지는 학습 화면 이름 그대로', () => {
  assert.equal(phaseName('A', true), copy.learn.levelPhase);
  assert.equal(phaseName('A'), copy.learn.phase.A);
  assert.equal(phaseName('C', true), copy.learn.phase.C, 'C는 수준 확인이 아니다');
  assert.equal(phaseName('retro'), copy.learn.phase.retro);
});

test('첫날 판정: 오늘 전에 오늘의 이유를 쓴 날이 있어야 학습한 적이 있다', () => {
  const d = (day: string, todayReason: string | null, goalId = 'g') => ({ goalId, day, todayReason });
  assert.equal(studiedBefore([], 'g', '2026-10-19'), false);
  assert.equal(studiedBefore([d('2026-10-19', '오늘 이유를 스무 자 넘게 씁니다')], 'g', '2026-10-19'), false, '오늘은 세지 않는다');
  assert.equal(studiedBefore([d('2026-10-18', null)], 'g', '2026-10-19'), false, '쿠폰이나 실패로 끝난 날');
  assert.equal(studiedBefore([d('2026-10-18', '이유')], 'other', '2026-10-19'), false, '다른 목표');
  assert.equal(studiedBefore([d('2026-10-18', '이유')], 'g', '2026-10-19'), true);
});

test('학습 순서: 15분은 3분, 9분, 3분, 회고 3분. 나누어떨어지지 않으면 초까지', () => {
  assert.deepEqual(
    phasePlan(15).map((p) => [p.phase, copy.session.planTime(p.seconds)]),
    [
      ['A', '3분'],
      ['B', '9분'],
      ['C', '3분'],
      ['retro', '3분'],
    ],
  );
  const p13 = phasePlan(13);
  assert.equal(p13.slice(0, 3).reduce((n, p) => n + p.seconds, 0), 13 * 60, '세 단계를 더하면 학습 분이다');
  assert.equal(copy.session.planTime(p13[0].seconds), '2분 36초');
});

test('단계 전환 안내: 들어옴 250 + 유지 1000 + 나감 250. 처음 안내가 붙으면 유지 2000 (갭분석 M4)', () => {
  assert.equal(overlayMs(false), 1250);
  assert.equal(overlayMs(true), 2250);
  assert.equal(overlayMs(false) + OVERLAY.out, 1500);
  assert.equal(overlayMs(true) + OVERLAY.out, 2500);
  assert.equal(phaseTipId('A'), null, 'A는 진행 막대가 대신한다');
  assert.equal(phaseTipId('B'), 'phase-b');
  assert.equal(phaseTipId('C'), 'phase-c');
  assert.equal(phaseTipId('retro'), null);
});

test('진행 막대: 칸 길이는 phasePlan 비율, 지금 칸만 남은 만큼 차 있다 (갭분석 V5)', () => {
  const at0 = phaseBar(15, 0);
  assert.deepEqual(
    at0.map((c) => [c.phase, c.share, c.fill, c.state]),
    [
      ['A', 3 / 18, 1, 'now'],
      ['B', 9 / 18, 1, 'next'],
      ['C', 3 / 18, 1, 'next'],
      ['retro', 3 / 18, 1, 'next'],
    ],
  );
  // B 시작 90초 뒤: A는 지났고 B는 450/540 남았다
  const b = phaseBar(15, 270);
  assert.deepEqual(b.map((c) => c.state), ['done', 'now', 'next', 'next']);
  assert.equal(b[0].fill, 0);
  assert.equal(b[1].fill, 450 / 540);
  // 회고 90초: 앞 세 칸은 지났고 회고 칸이 반 남았다
  const r = phaseBar(15, 900, 90);
  assert.deepEqual(r.map((c) => [c.state, c.fill]), [['done', 0], ['done', 0], ['done', 0], ['now', 0.5]]);
  // 학습 분이 15가 아니어도 그 비율대로 나뉜다
  const p13 = phaseBar(13, 0);
  assert.equal(p13.reduce((n, c) => n + c.share, 0), 1);
  assert.equal(p13[0].share, 156 / (780 + 180));
});

test('단계 남은 시간: 분 앞에 0을 붙이지 않는다', () => {
  assert.equal(fmtLeft(273), '4:33');
  assert.equal(fmtLeft(540), '9:00');
  assert.equal(fmtLeft(5), '0:05');
  assert.equal(fmtLeft(-3), '0:00');
});

// 복습 채점 (첫 사용 F3)

test('채점 뒤: 맞으면 right, 정답을 감춘 첫 오답은 retry, 정답을 보이면 revealed', () => {
  assert.equal(quizStep({ correct: true, answerEn: 'instead' }), 'right');
  assert.equal(quizStep({ correct: false, answerEn: '' }), 'retry');
  assert.equal(quizStep({ correct: false, answerEn: 'instead' }), 'revealed');
});

test('뜻 고르기 정답 공개: 채점 문장에 따옴표로 든 보기가 정답이다', () => {
  const choices = ['대신', '항상', '먼저'];
  assert.equal(revealedChoice(choices, '정답은 "항상"입니다.'), 1);
  assert.equal(revealedChoice(choices, '맞았습니다.'), -1);
  assert.equal(revealedChoice(undefined, '정답은 "항상"입니다.'), -1);
});

test('뜻 고르기 정답 공개: 서버 채점 문장(QUIZ_COPY) 형식에서 정답 보기를 찾는다', () => {
  const choices = ['대신', '항상', '먼저'];
  assert.equal(revealedChoice(choices, QUIZ_COPY.wrong('먼저')), 2);
  assert.equal(revealedChoice(choices, QUIZ_COPY.retry(true)), -1);
});

test('보기 문제: 뜻 고르기와 문법 고르기(grammar_choice)는 같은 보기 화면을 쓴다', () => {
  assert.equal(isChoiceQuiz('meaning_choice'), true);
  assert.equal(isChoiceQuiz('grammar_choice'), true);
  assert.equal(isChoiceQuiz('situation'), false);
  assert.equal(isChoiceQuiz('word_recall'), false);
  assert.equal(isChoiceQuiz(undefined), false);
});

test('문법 고르기 정답 공개: 영어 보기도 채점 문장에서 찾는다', () => {
  const choices = ['I went there.', 'I go there yesterday.', 'I goes there.', 'I going there.'];
  assert.equal(revealedChoice(choices, QUIZ_COPY.wrong('I went there.')), 0);
});

// 회고 마무리 (첫 사용 F9)

test('회고 마무리: 남은 시간이 20초 이하면 closing으로 보낸다', () => {
  assert.equal(retroClosing(159), false);
  assert.equal(retroClosing(160), true);
  assert.equal(retroClosing(180), true);
});

test('회고: 마지막 줄이 마무리가 아닌 코치 줄이면 답을 기다린다', () => {
  const r = (id: string, role: Message['role'], meta: Record<string, unknown> = {}) => msg(id, role, id, { phase: 'retro', meta });
  assert.equal(retroAwaitsAnswer([]), false);
  assert.equal(retroAwaitsAnswer([r('q1', 'coach', { retro_q: 1 })]), true);
  assert.equal(retroAwaitsAnswer([r('q1', 'coach', { retro_q: 1 }), r('u1', 'user')]), false);
  assert.equal(retroAwaitsAnswer([r('u2', 'user'), r('f', 'coach', { retro_stage: 'follow_up' })]), true);
  assert.equal(retroAwaitsAnswer([r('u2', 'user'), r('c', 'coach', { retro_stage: 'closing' })]), false);
  assert.equal(retroAwaitsAnswer([r('c', 'coach', { retro_stage: 'closing' }), msg('b', 'partner', 'B 줄')]), false, '회고 줄만 본다');
});

test('회고: 마지막 줄이 고정 질문이면 그 번호(한국어 뜻을 붙인다)', () => {
  const r = (id: string, role: Message['role'], meta: Record<string, unknown> = {}) => msg(id, role, id, { phase: 'retro', meta });
  assert.equal(retroQuestionNo([]), null);
  assert.equal(retroQuestionNo([r('q1', 'coach', { retro_q: 1 })]), 1);
  assert.equal(retroQuestionNo([r('q1', 'coach', { retro_q: 1 }), r('u1', 'user'), r('q2', 'coach', { retro_q: 2 })]), 2);
  assert.equal(retroQuestionNo([r('q1', 'coach', { retro_q: 1 }), r('u1', 'user')]), null, '답한 뒤에는 없다');
  assert.equal(retroQuestionNo([r('u2', 'user'), r('f', 'coach', { retro_stage: 'follow_up' })]), null, '후속 질문은 모델이 써서 뜻이 없다');
});

// 04:00 경계 (QA Q-E)

test('하루 경계: 하루 키가 바뀌거나, 실패로 판정되거나, 그날 행이 없으면(not_found) 끝났다', () => {
  assert.equal(dayEnded('2026-10-18', '2026-10-18', 'progress'), false);
  assert.equal(dayEnded('2026-10-18', '2026-10-19', 'progress'), true, '04:00이 지남');
  assert.equal(dayEnded('2026-10-18', '2026-10-18', 'failed'), true, '서버가 먼저 실패로 판정');
  assert.equal(dayEnded('2026-10-18', '2026-10-18', 'progress', 'not_found'), true, '경계를 넘긴 저장');
  assert.equal(dayEnded('2026-10-18', '2026-10-18', 'progress', 'server'), false, '다른 저장 실패는 경계가 아니다');
  assert.equal(dayEnded('2026-10-18', '2026-10-19', 'done'), false, '완료한 날은 끝난 것이 아니다');
});
