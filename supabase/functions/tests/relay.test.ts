// 중계 제한(system 6000자, 메시지 24개, 메시지당 1500자) 검사. 2026-12-09 "중계 실패: too_long".
// 서버가 실제로 만들 수 있는 가장 긴 입력으로 모든 프롬프트를 중계 요청으로 바꿔 보고, 제한 3개를 지키는지 본다.
import assert from 'node:assert/strict';
import { MAX_TEXT } from '../_shared/context.ts';
import { createAi, RELAY_MESSAGE_MAX, relayTransport, type Transport, type TransportRequest } from '../_shared/gemini.ts';
import { learnerFrom } from '../_shared/learner.ts';
import * as GOAL from '../_shared/prompts/goal-setup.ts';
import * as L from '../_shared/prompts/lesson-turn.ts';
import * as REFLECTION from '../_shared/prompts/reflection.ts';
import * as RETRO from '../_shared/prompts/retro.ts';
import * as QUIZ from '../_shared/prompts/review-quiz.ts';
import { fakeResponse } from '../_shared/fake.ts';
import type { JsonSchema } from '../_shared/validate.ts';
import { MAX_PARTNER_CHARS, runTurn } from '../lesson-turn/core.ts';
import { config } from './helpers.ts';

const RELAY_SYSTEM_MAX = 6000;
const RELAY_MESSAGES_MAX = 24;

/** n자 영어 글(낱말 사이 띄어쓰기). 실제 글처럼 줄바꿈은 없다 */
const en = (n: number) => 'word '.repeat(Math.ceil(n / 5)).slice(0, n);
const ko = (n: number) => '가나다라 '.repeat(Math.ceil(n / 5)).slice(0, n);

// 서버가 넣을 수 있는 최댓값. 값마다 근거가 되는 상한을 적는다.
const scene = { place: en(200), my_role: en(200), partner: en(200), task: en(300) }; // sceneBlock의 asData 상한
const subs = Array.from({ length: 8 }, () => ko(60)); // MAX_SUBS, asData 60
const learner = learnerFrom(ko(400), []); // learnerBlock의 사연 asData 400
const known = Array.from({ length: 40 }, () => ({ kind: 'expression' as const, base: en(80), state: 'taught' as const })); // slice(-40), asData 80
// 대화 12줄(DIALOGUE_LINES). 학습자 글은 MAX_TEXT, 대화 블록은 줄마다 600자에서 자른다
const dialogue: L.DialogueLine[] = Array.from({ length: 12 }, (_, i) => ({ role: i % 2 ? 'learner' : 'partner', text: i % 2 ? en(MAX_TEXT) : en(MAX_PARTNER_CHARS) }));
const partnerLines = Array.from({ length: 20 }, () => en(MAX_PARTNER_CHARS)); // MAX_TODAY_LINES, MAX_EARLIER_TODAY
const earlierPartner = Array.from({ length: 8 }, () => en(MAX_PARTNER_CHARS)); // loadEarlierPartner n = 8

const turn: L.TurnContext = {
  situation: scene,
  subsituations: subs,
  cursor: 7,
  knownItems: known,
  previousFeedback: { target: en(80), stage: 'pattern' },
  budget: { expressions: 3, words: 3 },
  dialogue,
  previousPartner: en(MAX_PARTNER_CHARS),
  koreanDetected: false,
  learnerText: en(MAX_TEXT),
  learner,
  earlierPartner,
  correctionLimit: true,
  todayPartner: partnerLines,
};

type Case = { name: string; system: string; input: string; schema: JsonSchema };

const cases: Case[] = [
  { name: 'lesson-turn 판정(LIGHT)', system: L.JUDGE_SYSTEM, input: L.buildTurnInput(turn), schema: L.TURN_SCHEMA },
  { name: 'lesson-turn 교정(MAIN)', system: L.SYSTEM, input: L.buildTurnInput(turn), schema: L.TURN_SCHEMA },
  {
    name: 'lesson-turn 다시 생성',
    system: L.SYSTEM,
    input: L.withAlreadyAskedTurn(L.buildTurnInput(turn), partnerLines, en(200)),
    schema: L.TURN_SCHEMA,
  },
  {
    name: 'lesson-repeat 반복 판정',
    system: L.REPEAT_SYSTEM,
    input: L.buildRepeatInput({ candidates: [en(MAX_PARTNER_CHARS), en(MAX_PARTNER_CHARS), en(MAX_PARTNER_CHARS)], earlier: partnerLines, target: { target: en(80), stage: 'cue' } }),
    schema: L.REPEAT_SCHEMA,
  },
  {
    name: 'lesson-hint 힌트',
    system: L.HINT_SYSTEM,
    input: L.buildHintInput({ situation: scene, subsituations: subs, cursor: 7, knownItems: known, budget: { expressions: 3, words: 3 }, dialogue, learner, partnerQuestion: en(MAX_PARTNER_CHARS) }),
    schema: L.HINT_SCHEMA,
  },
  {
    name: 'lesson-opening 첫마디',
    system: L.OPENING_SYSTEM,
    // 되짚기는 지난 학습일 마지막 6줄(RESUME_LINES), asData 400
    input: L.buildOpeningInput({ situation: scene, subsituations: subs, cursor: 7, resume: dialogue.slice(0, 6), learner, earlierPartner }),
    schema: L.OPENING_SCHEMA,
  },
  {
    name: 'lesson-variant 새 순간',
    system: L.VARIANT_SYSTEM,
    // 지난 상황 20개(MAX_PREVIOUS_EPISODES), 하위 상황 8개, 배운 표현 20개
    input: L.withAlreadyAskedVariant(
      L.buildVariantInput({ situation: scene, previous: Array.from({ length: 30 }, () => subs), nextIndex: 30, learner, reusable: Array.from({ length: 30 }, () => en(80)) }),
      partnerLines,
      en(200),
    ),
    schema: L.VARIANT_SCHEMA,
  },
  {
    name: 'lesson-plan 계획 카드',
    system: L.PLAN_SYSTEM,
    input: L.buildPlanInput({ situation: scene, subsituations: subs, learner, reusable: Array.from({ length: 30 }, () => en(80)) }),
    schema: L.PLAN_SCHEMA,
  },
  {
    name: 'goal-setup 목표 설정',
    system: GOAL.SYSTEM,
    // 메시지 40개(MAX_MESSAGES)를 받지만 실제 목표 설정은 10턴 안에 끝난다(평가 100%). 20턴, 줄마다 asData 상한 1000자로 잰다
    input: GOAL.buildInput({ messages: Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? 'user' : 'coach', text: ko(1000) })) }),
    schema: GOAL.SCHEMA,
  },
  {
    name: 'review-quiz 문항',
    system: QUIZ.QUESTION_SYSTEM,
    input: QUIZ.buildQuestionInput({
      type: 'situation', phase: 'A', levelCheck: true, situation: scene,
      item: { kind: 'expression', base: en(120), ko: ko(120), note: ko(300) },
      recentQuestions: Array.from({ length: 8 }, () => en(300)), levelStep: 'problem', area: 'grammar', step: 4, focus: ko(60), learner,
    }),
    schema: QUIZ.QUESTION_SCHEMA,
  },
  {
    name: 'review-quiz 채점',
    system: QUIZ.GRADE_SYSTEM,
    input: QUIZ.buildGradeInput({ type: 'situation', item: { kind: 'expression', base: en(120), ko: ko(120), note: ko(300) }, prompt: en(600), modelAnswer: en(300), answer: en(MAX_TEXT), levelStep: 'problem' }),
    schema: QUIZ.GRADE_SCHEMA,
  },
  {
    name: 'retro 회고',
    system: RETRO.SYSTEM,
    // 3분 회고: 고정 질문 2개와 답, 후속 질문과 답 넉넉히 12줄. 학습자 줄은 asData 800
    input: RETRO.buildInput({ stage: 'follow_up', conversation: Array.from({ length: 12 }, (_, i) => ({ role: i % 2 ? 'learner' : 'coach', text: en(MAX_TEXT) })), todayItems: Array.from({ length: 10 }, () => en(80)) }),
    schema: RETRO.SCHEMA,
  },
  {
    name: 'reflection 반성문',
    system: REFLECTION.SYSTEM,
    // 대화 20줄(slice(-20)), 줄마다 asData 1000. 오늘의 이유 3개
    input: REFLECTION.buildInput({
      records: { goalName: ko(100), reason: ko(500), targetMinutes: 30, done: 99, failed: 99, coupon: 3, todayReasons: [ko(300), ko(300), ko(300)], giveupCount: 2 },
      conversation: Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? 'user' : 'coach', text: ko(1000) })),
    }),
    schema: REFLECTION.SCHEMA,
  },
];

/** 중계 전송이 보낼 본문을 잡는다 */
async function relayBody(c: Pick<Case, 'system' | 'input' | 'schema'>) {
  let body: { system: string; messages: { role: string; content: string }[] } | null = null;
  const fetchFn = ((_u: string, init?: RequestInit) => {
    body = JSON.parse(String(init?.body));
    return Promise.resolve(new Response(JSON.stringify({ ok: true, text: '{}' }), { status: 200 }));
  }) as unknown as typeof fetch;
  const r: TransportRequest = { model: 'm', tier: 'main', system: c.system, input: c.input, schema: c.schema, maxOutputTokens: 1024, promptId: 'p', context: null };
  await relayTransport('c', 'u', fetchFn)(r);
  return body!;
}

function limitProblems(b: { system: string; messages: { content: string }[] }): string[] {
  const e: string[] = [];
  if (b.system.length > RELAY_SYSTEM_MAX) e.push(`system ${b.system.length}자`);
  if (b.messages.length > RELAY_MESSAGES_MAX) e.push(`메시지 ${b.messages.length}개`);
  const longest = Math.max(...b.messages.map((m) => m.content.length));
  if (longest > RELAY_MESSAGE_MAX) e.push(`메시지 ${longest}자`);
  return e;
}

Deno.test('중계 제한: 모든 프롬프트가 가장 긴 실제 입력에서 system 6000자, 메시지 24개, 메시지당 1500자를 지킨다', async () => {
  const bad: string[] = [];
  for (const c of cases) {
    const p = limitProblems(await relayBody(c));
    if (p.length) bad.push(`${c.name}: ${p.join(', ')}`);
  }
  assert.deepEqual(bad, []);
});

const LEFT_OUT = /characters of older input were left out/;

Deno.test('중계 제한: 가장 긴 입력에서 가운데를 빼는 것은 "다시 생성" 하나다. 그때도 장면과 학습자 글, 스키마는 남는다', async () => {
  const trimmed: string[] = [];
  for (const c of cases) if ((await relayBody(c)).messages.some((m) => LEFT_OUT.test(m.content))) trimmed.push(c.name);
  assert.deepEqual(trimmed, ['lesson-turn 다시 생성']);
  const b = await relayBody(cases[2]);
  const sent = b.messages.map((m) => m.content).join('\n');
  assert.ok(sent.includes('<scene>') && sent.includes('<learner_message>') && sent.includes('"partner_alternatives"'));
});

Deno.test('중계 제한: 보통 길이의 다시 생성(학습자 글 80자, 상대 대사 120자)은 하나도 빼지 않는다', async () => {
  const typical: L.TurnContext = {
    ...turn,
    dialogue: dialogue.map((l) => ({ ...l, text: en(l.role === 'learner' ? 80 : 120) })),
    learnerText: en(80),
    todayPartner: partnerLines.map(() => en(120)),
    earlierPartner: earlierPartner.map(() => en(120)),
  };
  const b = await relayBody({ system: L.SYSTEM, input: L.withAlreadyAskedTurn(L.buildTurnInput(typical), typical.todayPartner!, en(100)), schema: L.TURN_SCHEMA });
  assert.deepEqual(limitProblems(b), []);
  assert.ok(!b.messages.some((m) => LEFT_OUT.test(m.content)));
});

Deno.test('중계 제한: 지시문과 입력을 하나도 버리지 않는다(순서대로 이으면 원래 글이 나온다)', async () => {
  for (const c of cases) {
    const b = await relayBody(c);
    if (b.messages.some((m) => LEFT_OUT.test(m.content))) continue;
    const sent = [b.system, ...b.messages.map((m) => m.content)].join('\n').replace(/<\/?instructions_continued>/g, '').replace(/\s+/g, '');
    for (const part of [c.system, c.input, JSON.stringify(c.schema)]) {
      assert.ok(sent.includes(part.replace(/\s+/g, '')), `${c.name}: 빠진 내용이 있다`);
    }
  }
});

Deno.test('중계 제한: 6000자 이하 지시문은 그대로 system에 둔다', async () => {
  const short = cases.filter((c) => c.system.length <= RELAY_SYSTEM_MAX);
  assert.ok(short.length > 0);
  for (const c of short) assert.equal((await relayBody(c)).system, c.system, c.name);
});

Deno.test('중계 제한: 넘친 지시문은 첫 user 메시지에 지시문의 이어짐으로 들어간다', async () => {
  const b = await relayBody(cases[1]);
  assert.ok(L.SYSTEM.length > RELAY_SYSTEM_MAX, '이 검사는 6000자를 넘는 지시문이 있어야 뜻이 있다');
  assert.ok(L.SYSTEM.startsWith(b.system));
  assert.ok(b.messages[0].content.startsWith('<instructions_continued>'), b.messages[0].content.slice(0, 60));
  assert.ok(b.messages.every((m) => m.role === 'user'));
});

/**
 * 가짜 중계: 제한 3개를 어기면 실제 중계처럼 too_long으로 거절하고, 지키면 가짜 응답(fake.ts)을 돌려준다.
 * system과 첫 메시지만 보고 어느 프롬프트인지 알 수 없으니, 요청의 promptId와 context로 가짜 응답을 만든다.
 */
function strictRelay(seen: string[]): Transport {
  return async (r) => {
    const fetchFn = ((_u: string, init?: RequestInit) => {
      const b = JSON.parse(String(init?.body));
      const p = limitProblems(b);
      seen.push(r.promptId);
      const out = p.length ? { ok: false, reason: 'too_long' } : { ok: true, text: JSON.stringify(fakeResponse(r.promptId, r.context)) };
      return Promise.resolve(new Response(JSON.stringify(out), { status: p.length ? 400 : 200 }));
    }) as unknown as typeof fetch;
    return await relayTransport('c', 'u', fetchFn)(r);
  };
}

Deno.test('중계로 교정 턴을 끝까지 마친다: 판정, 교정, 반복 판정이 모두 중계를 지나고 too_long이 없다', async () => {
  const seen: string[] = [];
  const gemini: Transport = () => Promise.reject(new Error('직접 호출 상한을 넘겼으니 Gemini를 부르면 안 된다'));
  const ai = createAi({
    config: { ...config, fake: false, apiKey: 'k' },
    transport: gemini,
    meter: { reserve: () => Promise.resolve(1), finish: () => Promise.resolve() },
    relay: { transport: strictRelay(seen), directCallsToday: () => Promise.resolve(99) },
  });
  // fake.ts는 학습자 글에 틀린 표지("want order")가 있으면 교정 턴을 낸다
  const r = await runTurn(ai, { ...turn, learnerText: `${en(MAX_TEXT - 30)} I want order menu.` });
  assert.equal(r.verdict, 'needs_correction');
  assert.ok(r.coach_modal?.expression, '교정 카드가 있다');
  assert.deepEqual(seen.slice(0, 3), ['lesson-turn', 'lesson-turn', 'lesson-repeat']);
});
