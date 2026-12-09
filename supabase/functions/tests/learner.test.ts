// 학습자 맥락(2026-12-08): 사연과 수준을 프롬프트에 넣고, 같은 질문 반복을 막는다.
import assert from 'node:assert/strict';
import { handle as lessonTurn } from '../lesson-turn/handler.ts';
import { handle as reviewQuiz } from '../review-quiz/handler.ts';
import { fakeTransport, type Transport, type TransportRequest } from '../_shared/gemini.ts';
import type { MessageRow } from '../_shared/types.ts';
import { call, day, deps, GOAL, seed, TODAY, USER } from './helpers.ts';

const YESTERDAY = '2026-10-19';

/** 모델에 간 요청을 모은다. 응답은 가짜 모델. */
function recording() {
  const reqs: TransportRequest[] = [];
  const transport: Transport = (r) => {
    reqs.push(r);
    return fakeTransport(r);
  };
  return { reqs, transport };
}

function msg(p: Partial<MessageRow> & Pick<MessageRow, 'id' | 'role' | 'text'>): MessageRow {
  return { user_id: USER, goal_id: GOAL, day: YESTERDAY, phase: 'A', meta: {}, created_at: `${YESTERDAY}T11:00:00Z`, ...p };
}

/** 어제 수준 확인 문항 하나와 첫 시도 채점 */
function levelRows(id: string, step: string | undefined, correct: boolean, dayKey = YESTERDAY): MessageRow[] {
  return [
    msg({ id, role: 'coach', text: 'Q', day: dayKey, meta: { quiz: { index: 0, type: 'situation', item_id: null, level_check: true, answer_en: 'A', ...(step ? { level_step: step } : {}) } } }),
    msg({ id: `${id}-g`, role: 'coach', text: 'ok', day: dayKey, meta: { quiz_grade: { question_id: id, attempt: 1, correct } } }),
  ];
}

const QUIZ_NEXT = { goal_id: GOAL, day: TODAY, phase: 'A', action: 'next' };

/** 어제 확실해진 어휘(4)와 문법(2) 수준 문제 기록 */
function certainVocabGrammar(): MessageRow[] {
  const probe = (id: string, area: string, step: number, correct: boolean) => [
    msg({ id, role: 'coach', text: 'Q', meta: { quiz: { index: 0, type: area === 'vocab' ? 'meaning_choice' : 'grammar_choice', item_id: null, level_check: true, area, step, probe: true, answer_en: 'a' } } }),
    msg({ id: `${id}-g`, role: 'coach', text: 'ok', meta: { quiz_grade: { question_id: id, attempt: 1, correct } } }),
  ];
  return [
    ...probe('v1', 'vocab', 4, true),
    ...probe('v2', 'vocab', 4, true),
    ...probe('g1', 'grammar', 2, true),
    ...probe('g2', 'grammar', 2, true),
    ...probe('g3', 'grammar', 3, false),
    ...probe('g4', 'grammar', 3, false),
  ];
}

const metaOf = (repo: ReturnType<typeof seed>, id: string) => repo.t.messages.find((m) => m.id === id)!.meta.quiz as Record<string, unknown>;

Deno.test('review-quiz 첫날 A: 어휘 2칸 뜻 고르기로 시작하고, 맞히면 다음 영역(문법 grammar_choice)으로 간다', async () => {
  const d = deps(seed());
  const repo = d.repo as ReturnType<typeof seed>;
  const { reqs, transport } = recording();
  const q1 = await call(reviewQuiz, deps(repo, transport), QUIZ_NEXT);
  assert.equal(q1.body.question.level_check, true);
  assert.equal(q1.body.question.type, 'meaning_choice');
  assert.equal(q1.body.question.choices.length, 4);
  assert.match(q1.body.question.prompt, /이 말의 뜻을 고르십시오/);
  assert.deepEqual(['area', 'step', 'probe'].map((k) => metaOf(repo, q1.body.question.id)[k]), ['vocab', 2, true]);
  const input = reqs.find((r) => r.promptId === 'quiz-question')!.input;
  assert.match(input, /<band>CEFR A2/);
  assert.match(input, /<focus>/, '하위 상황 하나에 놓는다');
  assert.match(input, /호주 카페에서 주문을 못 해서/, '사연을 넘긴다');

  const m1 = metaOf(repo, q1.body.question.id);
  const right = (m1.choices as string[])[m1.answer_index as number];
  const g1 = await call(reviewQuiz, d, { ...QUIZ_NEXT, action: 'grade', question_id: q1.body.question.id, answer: right, aided: false });
  assert.equal(g1.body.correct, true);
  assert.equal(repo.t.item_events.length, 0, '수준 문제는 항목 기록을 남기지 않는다');

  const q2 = await call(reviewQuiz, d, QUIZ_NEXT);
  assert.equal(q2.body.question.type, 'grammar_choice');
  assert.equal(q2.body.question.choices.length, 4);
  assert.match(q2.body.question.prompt, /\n맞는 대답을 고르십시오\.$/);
  assert.deepEqual(['area', 'step', 'probe'].map((k) => metaOf(repo, q2.body.question.id)[k]), ['grammar', 2, true]);
});

Deno.test('review-quiz grammar_choice: 코드로 채점하고, 정답을 보일 때 맞는 보기를 따옴표로 넣는다', async () => {
  const repo = seed({ messages: certainVocabGrammar().filter((m) => !m.id.startsWith('g')) });
  const d = deps(repo);
  // 어휘만 확실 → 문법이 오늘 답이 가장 적은 미확실 영역
  const q = await call(reviewQuiz, d, QUIZ_NEXT);
  assert.equal(q.body.question.type, 'grammar_choice');
  const m = metaOf(repo, q.body.question.id);
  const choices = m.choices as string[];
  const right = choices[m.answer_index as number];
  const wrong = choices.find((c) => c !== right)!;
  const base = { ...QUIZ_NEXT, action: 'grade', question_id: q.body.question.id, aided: false };
  const first = await call(reviewQuiz, d, { ...base, answer: wrong });
  assert.deepEqual([first.body.correct, first.body.answer_en], [false, '']);
  assert.ok(!first.body.feedback.includes(right));
  const second = await call(reviewQuiz, d, { ...base, answer: choices.find((c) => c !== right && c !== wrong)! });
  assert.equal(second.body.correct, false);
  assert.ok(second.body.feedback.includes(`"${right}"`), '화면이 정답 보기를 찾는다(revealedChoice)');
});

Deno.test('review-quiz 다음 날: 수준 확인 표시는 없고, 미확실 영역(말하기)만 L + 1칸으로 묻고, 지난 문항을 피하라고 넘긴다', async () => {
  const yesterday = levelRows('q-old', 'short', true);
  (yesterday[0].meta.quiz as Record<string, unknown>).partner_line = 'Hi there! What can I get for you today?';
  const { reqs, transport } = recording();
  const repo = seed({ messages: [...certainVocabGrammar(), ...yesterday] });
  const q = await call(reviewQuiz, deps(repo, transport), QUIZ_NEXT);
  assert.equal(q.body.question.level_check, false);
  assert.equal(q.body.question.type, 'situation');
  assert.deepEqual(['area', 'step', 'probe', 'level_step'].map((k) => metaOf(repo, q.body.question.id)[k]), ['speaking', 1, true, 'short']);
  const input = reqs.find((r) => r.promptId === 'quiz-question')!.input;
  assert.match(input, /What can I get for you today\?/, '어제 문항이 recent_questions에 있다');
  assert.match(input, /<level_step>short/, '옛 수준 확인 short 1개 정답은 1칸 미정이라 L 0 → 1칸');
});

Deno.test('lesson-turn: 사연, 수준, 지난 학습일 상대 질문을 모델 입력에 넣는다', async () => {
  const repo = seed({
    messages: [
      ...levelRows('q-old', 'short', true),
      ...levelRows('q-old2', 'short', true),
      msg({ id: 'p-old', role: 'partner', phase: 'B', text: 'Welcome! What can I get for you today?' }),
    ],
  });
  const { reqs, transport } = recording();
  const r = await call(lessonTurn, deps(repo, transport), { goal_id: GOAL, day: TODAY });
  assert.equal(r.status, 200);
  const opening = reqs.find((x) => x.promptId === 'lesson-opening')!.input;
  assert.match(opening, /<learner>[\s\S]*호주 카페에서 주문을 못 해서[\s\S]*speaking level: 1 of 4/);
  assert.match(opening, /<earlier_questions>[\s\S]*What can I get for you today\?/);
  await call(lessonTurn, deps(repo, transport), { goal_id: GOAL, day: TODAY, message: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', text: 'A latte, please.' } });
  const turn = reqs.find((x) => x.promptId === 'lesson-turn')!.input;
  assert.match(turn, /<learner>/);
  assert.match(turn, /<earlier_questions>[\s\S]*What can I get for you today\?/);
});

Deno.test('lesson-turn: 수준 확인 기록이 없으면 수준을 모른다고 넘긴다', async () => {
  const { reqs, transport } = recording();
  const repo = seed({ days: [day()] });
  await call(lessonTurn, deps(repo, transport), { goal_id: GOAL, day: TODAY });
  assert.match(reqs.find((x) => x.promptId === 'lesson-opening')!.input, /level: unknown/);
});
