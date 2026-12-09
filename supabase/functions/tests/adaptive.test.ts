// 수준 모델과 다음 문제 고르기(기획안 5.3, 5.4). 순수 함수만 본다.
import assert from 'node:assert/strict';
import { type Answer, answersFrom, areaLevels, learnerBlock, LEVEL_HISTORY_ROWS, levelOf, levelReport, loadLearner, planA, probePlan } from '../_shared/learner.ts';
import { checkQuestion, chooseQuestion, type QuizMeta } from '../review-quiz/handler.ts';
import type { ItemRow, MessageRow } from '../_shared/types.ts';
import { GOAL, USER } from './helpers.ts';

const TODAY = '2026-10-20';
const YESTERDAY = '2026-10-19';

const r = (step: number, correct: boolean) => ({ step, correct });
const probe = (area: Answer['area'], step: number, correct: boolean, p: Partial<Answer> = {}): Answer => ({
  area,
  step,
  correct,
  probe: true,
  recheck: false,
  day: TODAY,
  phase: 'A',
  itemId: null,
  ...p,
});

Deno.test('수준 계산: 통과는 2개 이상 2/3 이상, 실패는 틀림 2개 이상 1/2 이하', () => {
  assert.equal(levelOf([]).level, 0);
  assert.equal(levelOf([]).certain, false);
  // 2칸 2/2 통과, 3칸 0/2 실패 → 2, 확실
  assert.deepEqual(pick(levelOf([r(2, true), r(3, false), r(2, true), r(3, false)])), { level: 2, certain: true });
  // 2칸 1/1은 미정 → 0
  assert.deepEqual(pick(levelOf([r(2, true)])), { level: 0, certain: false });
  // 3칸 2/3 통과(경계), 4칸 1/2 실패(경계) → 3, 확실
  assert.deepEqual(pick(levelOf([r(3, true), r(3, false), r(3, true), r(4, true), r(4, false), r(4, false)])), { level: 3, certain: true });
  // 3칸 1/2: 틀림 1개라 실패 아님 → 잠정
  assert.deepEqual(pick(levelOf([r(2, true), r(2, true), r(3, true), r(3, false)])), { level: 2, certain: false });
  // 4칸 통과 → 4, 확실
  assert.deepEqual(pick(levelOf([r(4, true), r(4, true)])), { level: 4, certain: true });
  // 3칸 통과지만 1칸 실패 → 실패 칸 바로 아래(0), 1칸 실패라 확실
  assert.deepEqual(pick(levelOf([r(3, true), r(3, true), r(1, false), r(1, false)])), { level: 0, certain: true });
  // 1칸 실패만 → 0, 확실
  assert.deepEqual(pick(levelOf([r(1, false), r(1, false)])), { level: 0, certain: true });
});

const pick = (l: { level: number; certain: boolean }) => ({ level: l.level, certain: l.certain });

Deno.test('수준 문제 영역과 칸: 오늘 답이 가장 적은 미확실 영역, 처음은 2칸, 맞히면 +1 틀리면 -1', () => {
  assert.deepEqual(probePlan([], TODAY), { kind: 'probe', area: 'vocab', step: 2, recheck: false });
  const one = [probe('vocab', 2, true)];
  assert.deepEqual(probePlan(one, TODAY), { kind: 'probe', area: 'grammar', step: 2, recheck: false });
  const three = [probe('vocab', 2, true), probe('grammar', 2, false), probe('speaking', 2, true)];
  assert.deepEqual(probePlan(three, TODAY), { kind: 'probe', area: 'vocab', step: 3, recheck: false });
  assert.deepEqual(probePlan([...three, probe('vocab', 3, true)], TODAY), { kind: 'probe', area: 'grammar', step: 1, recheck: false });
  // 1칸에서 틀리면 1칸에 머문다
  const low = [probe('vocab', 1, false), probe('grammar', 1, false), probe('speaking', 1, false)];
  assert.deepEqual(probePlan(low, TODAY), { kind: 'probe', area: 'vocab', step: 1, recheck: false });
});

Deno.test('수준 문제 칸: 지난 기록만 있으면 L + 1, 최대 4', () => {
  // 어제 어휘 2칸 통과 3칸 미정 → L 2 → 3칸
  const past = [probe('vocab', 2, true, { day: YESTERDAY }), probe('vocab', 2, true, { day: YESTERDAY }), probe('vocab', 3, true, { day: YESTERDAY })];
  assert.deepEqual(probePlan(past, TODAY), { kind: 'probe', area: 'vocab', step: 3, recheck: false });
  // 마지막 수준 문제가 어제 것이어도 오늘 칸은 L + 1이다(어제 맞힌 칸 + 1이 아니다)
  const pastL0 = [probe('vocab', 3, true, { day: YESTERDAY })];
  assert.deepEqual(probePlan(pastL0, TODAY), { kind: 'probe', area: 'vocab', step: 1, recheck: false });
});

/** 세 영역 모두 확실: 어휘 4, 문법 2, 말하기 0 */
function allCertain(day = YESTERDAY): Answer[] {
  return [
    probe('vocab', 4, true, { day }),
    probe('vocab', 4, true, { day }),
    probe('grammar', 2, true, { day }),
    probe('grammar', 2, true, { day }),
    probe('grammar', 3, false, { day }),
    probe('grammar', 3, false, { day }),
    probe('speaking', 1, false, { day }),
    probe('speaking', 1, false, { day }),
  ];
}

Deno.test('확실한 영역: 하루 한 번 L + 1칸 재확인, 그다음은 말하기 연습(L 이하)', () => {
  const base = allCertain();
  assert.deepEqual(probePlan(base, TODAY), { kind: 'probe', area: 'vocab', step: 4, recheck: true }, 'L = 4면 4칸');
  const r1 = [...base, probe('vocab', 4, true, { recheck: true })];
  assert.deepEqual(probePlan(r1, TODAY), { kind: 'probe', area: 'grammar', step: 3, recheck: true });
  const r2 = [...r1, probe('grammar', 3, false, { recheck: true })];
  assert.deepEqual(probePlan(r2, TODAY), { kind: 'probe', area: 'speaking', step: 1, recheck: true });
  const r3 = [...r2, probe('speaking', 1, false, { recheck: true })];
  assert.deepEqual(probePlan(r3, TODAY), { kind: 'practice', step: 1 });
  // 재확인을 틀려서 미확실이 되면 다시 수준 문제를 낸다
  const shaken = [...base, probe('vocab', 4, false, { recheck: true }), probe('vocab', 4, false)];
  assert.equal(probePlan(shaken, TODAY).kind, 'probe');
});

Deno.test('말하기 연습: L 이하 칸을 돌아가며 낸다', () => {
  const answers: Answer[] = [
    probe('vocab', 4, true),
    probe('vocab', 4, true),
    probe('grammar', 4, true),
    probe('grammar', 4, true),
    probe('speaking', 3, true),
    probe('speaking', 3, true),
    probe('speaking', 4, false),
    probe('speaking', 4, false),
    ...(['vocab', 'grammar', 'speaking'] as const).map((a) => probe(a, 4, true, { recheck: true, day: TODAY })),
  ];
  // 말하기 4칸은 재확인을 맞혀도 1/3(틀림 2)이라 실패다. L 3, 확실.
  const steps: number[] = [];
  let a = answers;
  for (let i = 0; i < 4; i++) {
    const p = probePlan(a, TODAY);
    assert.equal(p.kind, 'practice');
    if (p.kind !== 'practice') return;
    steps.push(p.step);
    a = [...a, { ...probe('speaking', p.step, true), probe: false }];
  }
  assert.deepEqual(steps, [1, 2, 3, 1]);
});

Deno.test('A: 복습과 미확실 영역이 둘 다 있으면 번갈아 낸다. 하나만 있으면 그것만', () => {
  assert.deepEqual(planA([], TODAY, true, false), { kind: 'review' });
  assert.equal(planA([], TODAY, true, true).kind, 'probe');
  assert.equal(planA([], TODAY, false, false).kind, 'probe');
  // 모두 확실해도 재확인 문제는 복습과 번갈아 낸다. 복습이 많은 날에도 학습일마다 수준을 다시 잰다.
  assert.deepEqual(planA(allCertain(), TODAY, true, false), { kind: 'review' });
  assert.deepEqual(planA(allCertain(), TODAY, true, true), { kind: 'probe', area: 'vocab', step: 4, recheck: true });
  // 재확인을 다 했으면 복습만. 말하기 연습은 복습보다 뒤다.
  const rechecked = [...allCertain(), ...(['vocab', 'grammar', 'speaking'] as const).map((a) => probe(a, 4, true, { day: TODAY, recheck: true }))];
  assert.deepEqual(planA(rechecked, TODAY, true, true), { kind: 'review' });
  assert.deepEqual(planA(allCertain(), TODAY, false, true), { kind: 'probe', area: 'vocab', step: 4, recheck: true });
});

function item(id: string, kind: 'word' | 'expression', p: Partial<ItemRow> = {}): ItemRow {
  return {
    id,
    user_id: USER,
    goal_id: GOAL,
    kind,
    base: kind === 'word' ? 'instead' : 'Could I have … instead?',
    ko: '대신',
    note: '',
    state: 'taught',
    srs_step: 0,
    next_due_day: null,
    unaided_streak: 0,
    first_day: TODAY,
    created_at: `${TODAY}T10:00:00Z`,
    ...p,
  };
}

const cAnswer = (itemId: string, correct: boolean): Answer => ({ ...probe('vocab', 1, correct), probe: false, phase: 'C', itemId });
const quizMeta = (itemId: string | null): QuizMeta => ({ index: 0, type: 'situation', item_id: itemId, level_check: false, answer_en: '' });

Deno.test('C: 오늘 항목마다 뜻 고르기 → 떠올리기 → 상황 적용, 첫 시도에 맞히면 한 칸 위', () => {
  const items = [item('w', 'word'), item('e', 'expression')];
  assert.deepEqual(pickC(items, []), ['w', 'meaning_choice']);
  assert.deepEqual(pickC(items, [cAnswer('w', true)]), ['e', 'meaning_choice'], '덜 물은 항목 먼저');
  assert.deepEqual(pickC(items, [cAnswer('w', true), cAnswer('e', false)]), ['w', 'word_recall']);
  assert.deepEqual(pickC(items, [cAnswer('w', true), cAnswer('e', false), cAnswer('w', true)]), ['e', 'meaning_choice'], '틀린 항목은 같은 칸');
  assert.deepEqual(pickC(items, [cAnswer('w', true), cAnswer('e', true), cAnswer('w', true), cAnswer('e', true)]), ['w', 'situation']);
  assert.deepEqual(pickC(items, [cAnswer('w', true), cAnswer('e', true), cAnswer('e', true)]), ['w', 'word_recall']);
  assert.deepEqual(pickC(items, [cAnswer('e', true), cAnswer('e', true)]), ['w', 'meaning_choice']);
  const allDone = ['w', 'e'].flatMap((id) => [cAnswer(id, true), cAnswer(id, true), cAnswer(id, true)]);
  const c = chooseQuestion('C', items, allDone, [], TODAY);
  assert.deepEqual([c.item, c.probe, c.type], [null, true, 'meaning_choice'], '다 올라가면 수준 문제(어휘 먼저)');
  const none = chooseQuestion('C', [], [], [], TODAY);
  assert.deepEqual([none.item, none.probe], [null, true], '오늘 항목이 없으면 처음부터 수준 문제');
});

function pickC(items: ItemRow[], answers: Answer[]): [string | null, string] {
  const c = chooseQuestion('C', items, answers, [], TODAY);
  return [c.item?.id ?? null, c.type];
}

Deno.test('chooseQuestion A: 문법 수준 문제는 grammar_choice, 복습 문제는 영역과 칸을 적는다', () => {
  const past = item('p', 'expression', { first_day: YESTERDAY, next_due_day: TODAY });
  const first = chooseQuestion('A', [past], [], [], TODAY);
  assert.deepEqual([first.item?.id, first.type, first.area, first.step, first.probe], ['p', 'expression_recall', 'grammar', 2, false]);
  const second = chooseQuestion('A', [past], [], [quizMeta('p')], TODAY);
  assert.deepEqual([second.item, second.type, second.area, second.step, second.probe], [null, 'meaning_choice', 'vocab', 2, true]);
  const g = chooseQuestion('A', [], [probe('vocab', 2, true)], [], TODAY);
  assert.deepEqual([g.type, g.area], ['grammar_choice', 'grammar']);
  const s = chooseQuestion('A', [], [probe('vocab', 2, true), probe('grammar', 2, true)], [], TODAY);
  assert.deepEqual([s.type, s.area, s.step], ['situation', 'speaking', 2]);
});

function row(p: Partial<MessageRow> & Pick<MessageRow, 'id' | 'role'>): MessageRow {
  return { user_id: USER, goal_id: GOAL, day: YESTERDAY, phase: 'A', text: '', meta: {}, created_at: `${YESTERDAY}T11:00:00Z`, ...p };
}

/** 문항 하나와 첫 시도 답, 채점 */
function asked(id: string, quiz: Record<string, unknown>, correct: boolean, aided = false, day = YESTERDAY): MessageRow[] {
  return [
    row({ id, role: 'coach', day, meta: { quiz: { index: 0, item_id: null, answer_en: 'a', ...quiz } } }),
    row({ id: `${id}-a`, role: 'user', day, meta: { quiz_answer: { question_id: id, attempt: 1, aided } } }),
    row({ id: `${id}-g`, role: 'coach', day, meta: { quiz_grade: { question_id: id, attempt: 1, correct } } }),
  ];
}

Deno.test('기록 읽기: 새 기록은 area, step, probe. 옛 수준 확인은 말하기 probe, 복습은 종류로 영역과 칸', () => {
  const rows = [
    ...asked('q1', { type: 'meaning_choice', area: 'vocab', step: 3, probe: true }, true),
    ...asked('q2', { type: 'situation', level_check: true, level_step: 'reason' }, true),
    ...asked('q3', { type: 'situation', level_check: true }, false),
    ...asked('q4', { type: 'expression_recall', item_id: 'i' }, true),
    ...asked('q5', { type: 'grammar_choice', area: 'grammar', step: 2, probe: true }, true, true),
    // 두 번째 시도 채점은 세지 않는다
    row({ id: 'q5-g2', role: 'coach', meta: { quiz_grade: { question_id: 'q5', attempt: 2, correct: true } } }),
  ];
  const a = answersFrom(rows);
  assert.deepEqual(
    a.map((x) => [x.area, x.step, x.probe, x.correct]),
    [
      ['vocab', 3, true, true],
      ['speaking', 3, true, true],
      ['speaking', 1, true, false],
      ['grammar', 2, false, true],
      ['grammar', 2, true, false],
    ],
    '도움 받은 첫 시도 정답은 정답으로 세지 않는다',
  );
});

Deno.test('levelReport: 영역마다 수준, 확실 여부, 근거 문장. 복습 첫 시도 정답률', () => {
  const rows = [
    ...asked('v1', { type: 'meaning_choice', area: 'vocab', step: 3, probe: true }, true),
    ...asked('v2', { type: 'meaning_choice', area: 'vocab', step: 3, probe: true }, true),
    ...asked('v3', { type: 'meaning_choice', area: 'vocab', step: 3, probe: true }, true),
    ...asked('v4', { type: 'meaning_choice', area: 'vocab', step: 4, probe: true }, false),
    ...asked('v5', { type: 'meaning_choice', area: 'vocab', step: 4, probe: true }, false),
    ...asked('r1', { type: 'word_recall', item_id: 'i' }, true),
    ...asked('r2', { type: 'word_recall', item_id: 'i' }, false),
  ];
  const rep = levelReport(rows);
  assert.deepEqual(rep.areas.vocab, { level: 3, certain: true, evidence: '3칸 3문제 중 3개 정답, 4칸 2문제 중 0개 정답' });
  assert.deepEqual(rep.areas.grammar, { level: 0, certain: false, evidence: '수준 문제 기록 없음' });
  assert.equal(rep.review.evidence, '복습: 최근 7일 첫 시도 정답 2문제 중 1개');
});

Deno.test('수준 계산 창: 영역마다 최근 8개만 쓴다', () => {
  // 오래된 3칸 정답 2개는 창 밖이다. 창 안은 2칸 정답 8개라 L 2
  const old = [probe('vocab', 3, true, { day: '2026-10-10' }), probe('vocab', 3, true, { day: '2026-10-10' })];
  const fresh = Array.from({ length: 8 }, () => probe('vocab', 2, true));
  assert.equal(areaLevels([...old, ...fresh]).vocab.level, 2);
  assert.equal(areaLevels([...fresh, ...old]).vocab.level, 3);
});

Deno.test('수준 문제 검사: 어휘는 영어 단어와 한국어 뜻 보기, 문법은 영어 대사와 영어 보기', () => {
  const situation = { place: '카페', my_role: '손님', partner: '바리스타', task: '음료 주문' };
  const base = { phase: 'A' as const, levelCheck: false, situation, item: null, recentQuestions: [] };
  const vocab = { ...base, type: 'meaning_choice' as const, area: 'vocab' as const, step: 2 };
  const grammar = { ...base, type: 'grammar_choice' as const, area: 'grammar' as const, step: 2 };
  const ko = ['영수증', '환불', '지연', '할인'];
  const en = ['I went there.', 'I go there yesterday.', 'I goes there.', 'I going there.'];
  assert.deepEqual(checkQuestion({ partner_line: '', choices: ko, answer_index: 0, model_answer: 'receipt' }, vocab), []);
  assert.ok(checkQuestion({ partner_line: '', choices: ko, answer_index: 0, model_answer: '영수증' }, vocab).some((e) => e.includes('model_answer')));
  assert.deepEqual(checkQuestion({ partner_line: 'Have you been here before?', choices: en, answer_index: 0, model_answer: en[0] }, grammar), []);
  assert.ok(checkQuestion({ partner_line: 'Have you been here before?', choices: ko, answer_index: 0, model_answer: '' }, grammar).some((e) => e.includes('영어 대답')));
  assert.ok(checkQuestion({ partner_line: '', choices: en, answer_index: 0, model_answer: '' }, grammar).some((e) => e.includes('partner_line')));
});

Deno.test('프롬프트 수준: 잠정 영역은 첫 시도에 맞힌 가장 높은 칸을 쓴다(첫날 5문제로는 칸 통과가 없다)', () => {
  const answers = [probe('vocab', 2, true, { day: TODAY }), probe('vocab', 3, false, { day: TODAY }), probe('grammar', 2, false, { day: TODAY })];
  const block = learnerBlock({ story: '', levels: areaLevels(answers) });
  assert.match(block, /vocabulary level: 2 of 4 \(provisional\)/);
  assert.match(block, /grammar level: 0 of 4 \(provisional\)/);
  assert.match(block, /speaking level: unknown/);
  // 확실한 영역은 계산값 그대로
  assert.match(learnerBlock({ story: '', levels: areaLevels(allCertain()) }), /grammar level: 2 of 4 \(measured\)/);
});

Deno.test('문법 문제: 보기가 상대 대사와 같으면 다시 만든다(2026-12-09 실측: 상대 대사에 학습자 문장이 들어갔다)', () => {
  const grammar = { type: 'grammar_choice' as const, phase: 'A' as const, levelCheck: true, situation: { place: 'p', my_role: 'r', partner: 'q', task: 't' }, item: null, recentQuestions: [], area: 'grammar' as const, step: 3 };
  const line = 'Would you mind if I asked for a printed receipt?';
  const choices = [line, 'Would you mind if I ask for a printed receipt?', 'Would you mind if I asking for a printed receipt?', 'Would you mind if I am ask for a printed receipt?'];
  assert.ok(checkQuestion({ partner_line: line, choices, answer_index: 0, model_answer: line }, grammar as never).some((e) => e.includes('상대 대사')));
});

Deno.test('수준 기록은 최근 행만 읽는다(2026-12-09 검토: 전체를 읽으면 1000행 상한에서 옛 기록만 와 수준이 멈춘다)', async () => {
  const seen: { limit?: number }[] = [];
  const ctx = { userId: USER, repo: { listMessages: (q: { limit?: number }) => (seen.push(q), Promise.resolve([])) } };
  await loadLearner(ctx as never, { goal: { id: GOAL, reason: '' } } as never);
  assert.equal(seen[0].limit, LEVEL_HISTORY_ROWS);
  assert.ok(LEVEL_HISTORY_ROWS < 1000);
});
