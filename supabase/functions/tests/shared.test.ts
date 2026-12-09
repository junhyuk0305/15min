// _shared 모듈 단위 테스트: 스키마 검증, uuid v5, 글 규칙, 설정, Gemini 호출기.
import assert from 'node:assert/strict';
import { loadConfig, thinkingFor } from '../_shared/config.ts';
import { relayClient } from '../_shared/context.ts';
import { errorResponse, HttpError } from '../_shared/errors.ts';
import { createAi, extractText, geminiTransport, type Meter, relayTransport, splitForRelay, type Transport, TransportError } from '../_shared/gemini.ts';
import { SCHEMA as GOAL_SCHEMA } from '../_shared/prompts/goal-setup.ts';
import { buildOpeningInput, buildVariantInput, TURN_SCHEMA } from '../_shared/prompts/lesson-turn.ts';
import { GRADE_SCHEMA, QUESTION_SCHEMA } from '../_shared/prompts/review-quiz.ts';
import { forbiddenJudgment, hasHangul, itemAppearsIn, leaksFullAnswer, normalizeAnswer, sameQuestion, toneProblems } from '../_shared/text.ts';
import type { UsageRow } from '../_shared/types.ts';
import { uuidv5 } from '../_shared/uuid.ts';
import { validateSchema } from '../_shared/validate.ts';
import { config } from './helpers.ts';

const goodTurn = {
  verdict: 'needs_correction',
  partner: 'Sure. Which size would you like?',
  partner_alternatives: ['Hot or iced?', 'Would you like a snack too?'],
  coach_modal: { expression: { en: "I'd like …", ko: '…로 하고 싶습니다', note: '정중하게 원할 때 씁니다.' }, words: [] },
  coach_note: null,
  hidden_correction: "I'd like a latte.",
  subsituation_done: false,
};

Deno.test('스키마: 맞는 lesson-turn 출력은 통과한다', () => {
  assert.deepEqual(validateSchema(TURN_SCHEMA, goodTurn), []);
  assert.deepEqual(validateSchema(TURN_SCHEMA, { ...goodTurn, coach_modal: null }), []);
});

Deno.test('스키마: 틀린 lesson-turn 출력을 잡는다', () => {
  assert.ok(validateSchema(TURN_SCHEMA, { ...goodTurn, verdict: 'great' }).length > 0, 'enum');
  assert.ok(validateSchema(TURN_SCHEMA, { ...goodTurn, partner: 3 }).length > 0, 'type');
  const { partner: _p, ...noPartner } = goodTurn;
  assert.ok(validateSchema(TURN_SCHEMA, noPartner).length > 0, 'required');
  const w = { en: 'a', ko: '가', note: '나' };
  assert.ok(validateSchema(TURN_SCHEMA, { ...goodTurn, coach_modal: { expression: null, words: [w, w, w] } }).length > 0, '단어 3개');
  assert.ok(validateSchema(TURN_SCHEMA, null).length > 0, 'null');
});

Deno.test('스키마: goal-setup, 문항, 채점', () => {
  const f = { reason: null, place: '카페', my_role: null, partner: null, task: null, goal_name: null };
  assert.deepEqual(validateSchema(GOAL_SCHEMA, { reply: '장소는 어디입니까?', fields: f, done: false, subsituations: [], options: [] }), []);
  assert.ok(validateSchema(GOAL_SCHEMA, { reply: 'x', fields: { ...f, place: 1 }, done: false, subsituations: [] }).length > 0);
  assert.deepEqual(validateSchema(QUESTION_SCHEMA, { partner_line: 'Hi?', choices: [], answer_index: -1, model_answer: 'Hi.' }), []);
  assert.ok(validateSchema(QUESTION_SCHEMA, { partner_line: 'Hi?', choices: [], answer_index: 7, model_answer: 'Hi.' }).length > 0);
  assert.ok(validateSchema(QUESTION_SCHEMA, { partner_line: 'Hi?', choices: [], answer_index: 1.5, model_answer: 'Hi.' }).length > 0);
  assert.deepEqual(validateSchema(GRADE_SCHEMA, { correct: true, feedback: '맞았습니다.' }), []);
  assert.ok(validateSchema(GRADE_SCHEMA, { correct: 'yes', feedback: '맞았습니다.' }).length > 0);
});

Deno.test('uuid v5: RFC 예시 값과 같고, 같은 입력이면 같은 id', async () => {
  assert.equal(await uuidv5('www.example.com', '6ba7b810-9dad-11d1-80b4-00c04fd430c8'), '2ed6657d-e927-568b-95e1-2665a8aea6a2');
  assert.equal(await uuidv5('abc:partner'), '45eb8141-02f9-5515-9a19-eb57ef7dff16');
  assert.equal(await uuidv5('m1:coach'), await uuidv5('m1:coach'));
  assert.notEqual(await uuidv5('m1:coach'), await uuidv5('m1:partner'));
});

Deno.test('글 규칙: 한글, 항목 등장, 완성 답안 노출, 같은 질문', () => {
  assert.ok(hasHangul('Latte 주세요'));
  assert.ok(!hasHangul("I'd like a latte."));
  assert.ok(itemAppearsIn('expression', 'Could I have … instead?', 'Could I have iced tea instead?'));
  assert.ok(!itemAppearsIn('expression', 'Could I have … instead?', 'Can I get tea?'));
  assert.ok(itemAppearsIn('word', 'try', 'I tried it on.'));
  assert.ok(itemAppearsIn('word', 'prefer', 'I prefers milk'));
  assert.ok(itemAppearsIn('word', 'prefer', 'I preferred tea.'));
  assert.ok(leaksFullAnswer(['Say: I would like to order a latte.'], 'I would like to order a latte.'));
  assert.ok(!leaksFullAnswer(["I'd like to order …"], "I'd like to order a latte, please."));
  // 2026-12-09 실측: 순서를 안 보면 상대가 "Do you have"로 묻기만 해도 노출로 걸려 MAIN을 다시 불렀다(clothes-wrong-1 12회 중 5회)
  const hidden = 'Do you have this in a larger size?';
  assert.ok(!leaksFullAnswer(['We keep extra stock in back. Do you have a specific size in mind for this jacket?'], hidden));
  assert.ok(leaksFullAnswer(['We keep our stock organized by fit. Do you need this in a larger size, or maybe another style?'], hidden));
  assert.ok(leaksFullAnswer(['Do you have this in a larger …?'], hidden));
  assert.ok(sameQuestion('What size would you like?', 'What size would you like today?'));
  assert.ok(!sameQuestion('What size would you like?', 'Would you like it hot or iced?'));
  assert.equal(normalizeAnswer('The Receipt.'), 'receipt');
});

Deno.test('글 규칙: 합니다체와 9.1 금지 표현', () => {
  assert.deepEqual(toneProblems('영어로 다시 답해 주십시오.'), []);
  assert.deepEqual(toneProblems('필요한 표현입니다.'), []);
  assert.ok(toneProblems('영어로 답해 주세요.').length > 0);
  assert.ok(toneProblems('어려우셨죠?').length > 0);
  assert.ok(toneProblems('당신은 할 수 있습니다.').length > 0);
  assert.deepEqual(toneProblems("'주문이 어려워요'라고 쓰셨습니다."), [], '인용은 사용자 말');
  // 재요청에서 모델이 고칠 곳을 알도록 어긴 낱말을 짚는다
  assert.ok(toneProblems('그런 경험이 있으셨군요. 장소는 어디입니까?')[0].includes('있으셨군요'));
  assert.ok(forbiddenJudgment('의지가 약하신 분입니다.').length > 0);
  assert.ok(forbiddenJudgment('원래 끈기가 없으십니다.').length > 0);
  assert.deepEqual(forbiddenJudgment('하루 15분도 못 하셨습니다.'), []);
});

Deno.test('설정: 기본 모델과 상한, 원격에서 AI_FAKE 거부', () => {
  const env = (o: Record<string, string>) => ({ get: (k: string) => o[k] });
  const c = loadConfig(env({}));
  assert.equal(c.models.main, 'gemini-3.8-flash');
  assert.equal(c.models.light, 'gemini-3.5-flash-lite');
  assert.equal(c.dailyLimit, 150);
  assert.equal(c.goalSetupLimit, 30);
  assert.equal(c.globalDailyLimit, 20_000);
  assert.equal(loadConfig(env({ AI_GLOBAL_DAILY_LIMIT: '500' })).globalDailyLimit, 500);
  assert.equal(loadConfig(env({ AI_FAKE: '1', SUPABASE_URL: 'http://kong:8000' })).fake, true);
  assert.equal(loadConfig(env({ AI_FAKE: '1', SUPABASE_URL: 'http://127.0.0.1:54621/' })).fake, true);
  assert.throws(() => loadConfig(env({ AI_FAKE: '1', SUPABASE_URL: 'https://abc.supabase.co' })), HttpError);
});

Deno.test('설정: AI_FAKE 로컬 판정은 호스트 이름 전체를 본다. URL이 없으면 원격으로 본다', () => {
  const env = (o: Record<string, string>) => ({ get: (k: string) => o[k] });
  for (const url of ['https://localhost.evil.example', 'http://kong.attacker.io', 'http://127.0.0.1.nip.io', 'http://localhost:80evil']) {
    assert.throws(() => loadConfig(env({ AI_FAKE: '1', SUPABASE_URL: url })), HttpError, url);
  }
  assert.throws(() => loadConfig(env({ AI_FAKE: '1' })), HttpError);
});

Deno.test('프롬프트: 하위 상황은 8개까지, 지난 상황은 최근 20개만 넣는다', () => {
  const situation = { place: '카페', my_role: '손님', partner: '바리스타', task: '주문' };
  const subs = Array.from({ length: 12 }, (_, i) => `상황${i + 1}`);
  const opening = buildOpeningInput({ situation, subsituations: subs, cursor: 0, resume: [] });
  assert.ok(opening.includes('8. 상황8'));
  assert.ok(!opening.includes('상황9'));
  const previous = Array.from({ length: 24 }, (_, i) => [`에피소드${i + 1}`, ...subs]);
  const variant = buildVariantInput({ situation, previous, nextIndex: 24 });
  assert.ok(!variant.includes('에피소드4,'));
  assert.ok(variant.includes('episode 5: 에피소드5'));
  assert.ok(variant.includes('episode 24: 에피소드24'));
  assert.ok(!variant.includes('상황9'));
});

const req = { model: 'm', tier: 'main' as const, system: 's', input: 'i', schema: GRADE_SCHEMA, maxOutputTokens: 100, promptId: 'p', context: null };

Deno.test('Gemini 전송: Interactions 요청 모양과 응답 파싱', async () => {
  let sent: Record<string, unknown> = {};
  const fetchFn = ((_url: string | URL | Request, init?: RequestInit) => {
    sent = JSON.parse(String(init?.body));
    return Promise.resolve(new Response(
      JSON.stringify({
        status: 'completed',
        steps: [{ type: 'thought' }, { type: 'model_output', content: [{ type: 'text', text: '{"correct":true,' }, { type: 'text', text: '"feedback":"맞았습니다."}' }] }],
        usage: { total_input_tokens: 10, total_output_tokens: 5, total_thought_tokens: 3, total_tokens: 18 },
      }),
      { status: 200 },
    ));
  }) as typeof fetch;
  const r = await geminiTransport('k', fetchFn)(req);
  assert.equal(r.text, '{"correct":true,"feedback":"맞았습니다."}');
  assert.equal(r.inputTokens, 10);
  assert.equal(r.outputTokens, 8);
  assert.equal(sent.store, false);
  assert.deepEqual((sent.response_format as Record<string, unknown>).mime_type, 'application/json');
  assert.equal((sent.generation_config as Record<string, unknown>).thinking_level, 'low');
  assert.equal(extractText({ output_text: 'x' }), 'x');
});

Deno.test('생각 수준: 모델이 받는 가장 낮은 값을 모델 이름으로 고른다. 모르는 모델은 low (2026-12-09)', async () => {
  // 3.8 Flash는 minimal을 400으로 거절한다(2026-12-09 실측). 3.5 Flash와 Flash-Lite는 minimal을 받는다
  assert.equal(thinkingFor('gemini-3.8-flash'), 'low');
  assert.equal(thinkingFor('gemini-3.5-flash'), 'minimal');
  assert.equal(thinkingFor('gemini-3.5-flash-lite'), 'minimal');
  assert.equal(thinkingFor('gemini-9-new'), 'low');
  const levels: unknown[] = [];
  const fetchFn = ((_u: unknown, init?: RequestInit) => {
    levels.push(JSON.parse(String(init?.body)).generation_config.thinking_level);
    return Promise.resolve(new Response(JSON.stringify({ status: 'completed', output_text: '{}' }), { status: 200 }));
  }) as typeof fetch;
  for (const model of ['gemini-3.8-flash', 'gemini-3.5-flash']) await geminiTransport('k', fetchFn)({ ...req, model, tier: 'main' });
  assert.deepEqual(levels, ['low', 'minimal']);
});

Deno.test('Gemini 전송: 5xx는 재시도 대상, 4xx는 아님, 20초 초과는 timeout', async () => {
  const status = (n: number) => (() => Promise.resolve(new Response('err', { status: n }))) as unknown as typeof fetch;
  await assert.rejects(geminiTransport('k', status(503))(req), (e) => e instanceof TransportError && e.kind === 'retryable');
  await assert.rejects(geminiTransport('k', status(400))(req), (e) => e instanceof TransportError && e.kind === 'fatal');
  const hang = ((_u: unknown, init?: RequestInit) =>
    new Promise((_res, rej) => init?.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))))) as typeof fetch;
  await assert.rejects(geminiTransport('k', hang, 20)(req), (e) => e instanceof TransportError && e.kind === 'timeout');
});

type Usage = Omit<UsageRow, 'user_id' | 'day'>;

/** 잡은 줄을 usage에 쌓는 계량기. limitAfter번째 이후 자리는 limit으로 거부한다. */
function meterInto(usage: Usage[], limitAfter = Infinity): Meter {
  return {
    reserve: (m) => {
      if (usage.length >= limitAfter) return Promise.reject(new HttpError('limit', 'test'));
      usage.push({ ...m, input_tokens: 0, output_tokens: 0, latency_ms: 0, ok: false });
      return Promise.resolve(usage.length - 1);
    },
    finish: (id, r) => Promise.resolve(void Object.assign(usage[id], r)),
  };
}

function aiWith(transport: Transport, usage: Usage[], limitAfter = Infinity) {
  return createAi({ config: { ...config, fake: false, apiKey: 'k' }, transport, meter: meterInto(usage, limitAfter) });
}

const gradeReq = (check?: (v: { correct: boolean; feedback: string }) => string[]) => ({
  fn: 'review-quiz',
  promptId: 'quiz-grade',
  promptVersion: 'v1',
  tier: 'light' as const,
  system: 's',
  input: 'i',
  schema: GRADE_SCHEMA,
  context: null,
  check,
});

Deno.test('createAi: 네트워크 오류 1회는 재시도해서 성공하고, 호출마다 사용량을 남긴다', async () => {
  const usage: Usage[] = [];
  let n = 0;
  const t: Transport = () => {
    n++;
    if (n === 1) return Promise.reject(new TransportError('retryable', 'reset'));
    return Promise.resolve({ text: '{"correct":true,"feedback":"맞았습니다."}', inputTokens: 1, outputTokens: 1 });
  };
  const v = await aiWith(t, usage).generate(gradeReq());
  assert.equal(v.correct, true);
  assert.equal(n, 2);
  assert.deepEqual(usage.map((u) => u.ok), [false, true]);
  assert.equal(usage[1].model, 'test-light');
  assert.equal(usage[1].prompt_version, 'v1');
});

Deno.test('createAi: 빈 출력과 깨진 JSON은 성공이 아니다. 1회 재요청 뒤 ai_failed', async () => {
  const usage: Usage[] = [];
  const outs = ['', '{not json'];
  const t: Transport = () => Promise.resolve({ text: outs.shift() ?? '', inputTokens: 0, outputTokens: 0 });
  await assert.rejects(aiWith(t, usage).generate(gradeReq()), (e) => e instanceof HttpError && e.code === 'ai_failed');
  assert.equal(usage.length, 2);
  assert.ok(usage.every((u) => !u.ok));
});

Deno.test('createAi: 내용 검사 실패면 문제를 적어 1회 재요청한다', async () => {
  const inputs: string[] = [];
  const outs = ['{"correct":true,"feedback":"맞았어요."}', '{"correct":true,"feedback":"맞았습니다."}'];
  const t: Transport = (r) => {
    inputs.push(r.input);
    return Promise.resolve({ text: outs.shift()!, inputTokens: 0, outputTokens: 0 });
  };
  const v = await aiWith(t, []).generate(gradeReq((x) => toneProblems(x.feedback)));
  assert.equal(v.feedback, '맞았습니다.');
  assert.ok(inputs[1].includes('rejected_previous_output'));
});

Deno.test('createAi: 재시도와 재요청도 호출 직전마다 상한을 센다', async () => {
  // 네트워크 재시도: 첫 호출만 자리가 있고 두 번째 자리는 limit
  let n = 0;
  const flaky: Transport = () => {
    n++;
    return Promise.reject(new TransportError('retryable', 'reset'));
  };
  const usage: Usage[] = [];
  await assert.rejects(aiWith(flaky, usage, 1).generate(gradeReq()), (e) => e instanceof HttpError && e.code === 'limit');
  assert.equal(n, 1, '자리가 없으면 모델을 부르지 않는다');
  assert.deepEqual(usage.map((u) => u.ok), [false]);
  // 내용 검사 재요청: 두 번째 요청 전에 limit
  let m = 0;
  const bad: Transport = () => {
    m++;
    return Promise.resolve({ text: '{"correct":true,"feedback":"맞았어요."}', inputTokens: 3, outputTokens: 4 });
  };
  const usage2: Usage[] = [];
  await assert.rejects(aiWith(bad, usage2, 1).generate(gradeReq((x) => toneProblems(x.feedback))), (e) => e instanceof HttpError && e.code === 'limit');
  assert.equal(m, 1);
  assert.deepEqual([usage2[0].ok, usage2[0].input_tokens, usage2[0].output_tokens], [false, 3, 4], '잡은 줄에 결과를 적는다');
});

Deno.test('createAi: timeout은 재시도하지 않고 504 timeout', async () => {
  let n = 0;
  const t: Transport = () => {
    n++;
    return Promise.reject(new TransportError('timeout', 'slow'));
  };
  await assert.rejects(aiWith(t, []).generate(gradeReq()), (e) => e instanceof HttpError && e.code === 'timeout');
  assert.equal(n, 1);
});

Deno.test('중계 나누기: 줄 단위로 1500자 이하 조각, 긴 한 줄은 자른다, 내용은 그대로', () => {
  const text = ['a'.repeat(1000), 'b'.repeat(800), 'c'.repeat(3200), 'd'].join('\n');
  const parts = splitForRelay(text);
  assert.ok(parts.every((p) => p.length <= 1500));
  assert.equal(parts.join('\n').replace(/\n/g, ''), text.replace(/\n/g, ''));
  assert.deepEqual(splitForRelay('짧은 글\n둘째 줄'), ['짧은 글\n둘째 줄']);
});

Deno.test('중계 전송: 요청 모양(code, app, client, 지시문, 스키마를 붙인 입력, json)과 응답 파싱', async () => {
  let sent: Record<string, unknown> = {};
  let url = '';
  const fetchFn = ((u: string | URL | Request, init?: RequestInit) => {
    url = String(u);
    sent = JSON.parse(String(init?.body));
    return Promise.resolve(new Response(JSON.stringify({ ok: true, text: '{"correct":true,"feedback":"맞았습니다."}' }), { status: 200 }));
  }) as typeof fetch;
  const r = await relayTransport('CODE', 'u123', fetchFn)(req);
  assert.equal(r.text, '{"correct":true,"feedback":"맞았습니다."}');
  assert.ok(url.endsWith('/api/ai'));
  assert.deepEqual([sent.code, sent.app, sent.client, sent.json], ['CODE', 'yourtime', 'u123', true]);
  assert.equal(sent.system, 's');
  const msgs = sent.messages as { role: string; content: string }[];
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0].role, 'user');
  assert.ok(msgs[0].content.startsWith('i\n') && msgs[0].content.includes('"feedback"'), '스키마를 입력 끝에 붙인다');
});

Deno.test('중계 전송: {ok:false, reason}과 깨진 본문은 이유 코드를 단 fatal', async () => {
  const reply = (status: number, body: string) => (() => Promise.resolve(new Response(body, { status }))) as unknown as typeof fetch;
  await assert.rejects(
    relayTransport('c', 'u', reply(429, '{"ok":false,"reason":"daily_limit"}'))(req),
    (e) => e instanceof TransportError && e.kind === 'fatal' && e.reason === 'daily_limit',
  );
  await assert.rejects(relayTransport('c', 'u', reply(502, 'gateway'))(req), (e) => e instanceof TransportError && e.reason === 'upstream_error');
});

function aiWithRelay(direct: Transport, relay: Transport, usage: Usage[]) {
  return createAi({
    config: { ...config, fake: false, apiKey: 'k' },
    transport: direct,
    meter: meterInto(usage),
    relay: { transport: relay, directCallsToday: () => Promise.resolve(usage.filter((u) => u.model !== 'relay').length) },
  });
}

Deno.test('createAi 중계: 그날 직접 호출 8번까지는 Gemini, 9번째부터 중계', async () => {
  const usage: Usage[] = [];
  const calls: string[] = [];
  const ok = (who: string): Transport => () => {
    calls.push(who);
    return Promise.resolve({ text: '{"correct":true,"feedback":"맞았습니다."}', inputTokens: 1, outputTokens: 1 });
  };
  const ai = aiWithRelay(ok('gemini'), ok('relay'), usage);
  for (let i = 0; i < 10; i++) await ai.generate(gradeReq());
  assert.deepEqual(calls, [...Array(8).fill('gemini'), 'relay', 'relay']);
  assert.deepEqual(usage.map((u) => u.model).slice(7), ['test-light', 'relay', 'relay']);
});

Deno.test('createAi 중계: 실패는 재시도, 재요청 없이 이유 코드를 달고 끝난다', async () => {
  const usage: Usage[] = Array.from({ length: 8 }, () => ({ fn: 'x', prompt_version: 'v', model: 'test-light', input_tokens: 0, output_tokens: 0, latency_ms: 0, ok: true }));
  const gemini: Transport = () => Promise.reject(new Error('Gemini를 부르면 안 된다'));
  let n = 0;
  const limited: Transport = () => {
    n++;
    return Promise.reject(new TransportError('fatal', 'relay', 'client_limit'));
  };
  await assert.rejects(aiWithRelay(gemini, limited, usage).generate(gradeReq()), (e) => e instanceof HttpError && e.code === 'ai_failed' && e.reason === 'client_limit');
  assert.equal(n, 1);
  // 5xx 같은 재시도 대상 오류도 중계에는 다시 보내지 않는다
  let m = 0;
  const flaky: Transport = () => {
    m++;
    return Promise.reject(new TransportError('retryable', 'reset'));
  };
  await assert.rejects(aiWithRelay(gemini, flaky, usage).generate(gradeReq()), (e) => e instanceof HttpError && e.code === 'ai_failed');
  assert.equal(m, 1);
  // 규칙에 안 맞는 답도 재요청하지 않는다
  let k = 0;
  const bad: Transport = () => {
    k++;
    return Promise.resolve({ text: '{not json', inputTokens: 0, outputTokens: 0 });
  };
  await assert.rejects(aiWithRelay(gemini, bad, usage).generate(gradeReq()), (e) => e instanceof HttpError && e.reason === 'bad_output');
  assert.equal(k, 1);
});

Deno.test('오류 응답: 중계 이유 코드가 있으면 본문에 싣는다', async () => {
  assert.deepEqual(await errorResponse(new HttpError('ai_failed', 'x', 'daily_limit')).json(), { error: 'ai_failed', reason: 'daily_limit' });
  assert.deepEqual(await errorResponse(new HttpError('ai_failed')).json(), { error: 'ai_failed' });
});

Deno.test('중계 client ID: 사용자마다 같고, 사용자 id를 드러내지 않는다', async () => {
  const a = await relayClient('11111111-1111-4111-8111-111111111111');
  assert.equal(a, await relayClient('11111111-1111-4111-8111-111111111111'));
  assert.notEqual(a, await relayClient('22222222-2222-4222-8222-222222222222'));
  assert.match(a, /^u[0-9a-f]{16}$/);
});
