// 목표 설정 보기(options) 칸: 서버 검사, 스키마, 프롬프트에서 고정 틀 제거, 응답 전달 (기획안 8절, 2026-12-08)
import assert from 'node:assert/strict';
import { createAi, fakeTransport } from '../_shared/gemini.ts';
import { SCHEMA, SYSTEM } from '../_shared/prompts/goal-setup.ts';
import { validateSchema } from '../_shared/validate.ts';
import { checkGoalSetup, runGoalSetup } from '../goal-setup/handler.ts';
import { config } from './helpers.ts';

const fields = { reason: '다음 달 출장에서 호텔에 밤늦게 도착해서 체크인을 부탁해야 합니다.', place: '호텔 프런트', my_role: null, partner: null, task: null, goal_name: null };
const ask = (options: string[], reply = '도착하시면 프런트에서 무엇이 가장 걱정되십니까?') => ({ reply, fields, done: false, subsituations: [], options });

Deno.test('보기 검사: 0개 또는 2~4개', () => {
  assert.deepEqual(checkGoalSetup(ask([])), []);
  assert.deepEqual(checkGoalSetup(ask(['늦은 체크인 부탁', '방 열쇠 받기'])), []);
  assert.deepEqual(checkGoalSetup(ask(['늦은 체크인 부탁', '방 열쇠 받기', '택시 부르기', '조식 묻기'])), []);
  assert.ok(checkGoalSetup(ask(['늦은 체크인 부탁'])).some((e) => e.includes('options')));
  assert.ok(checkGoalSetup(ask(['가방 맡기기', '방 열쇠 받기', '택시 부르기', '조식 묻기', '방 바꾸기'])).some((e) => e.includes('options')));
});

Deno.test('보기 검사: 한국어, 15자 이하, 중복 없음', () => {
  assert.ok(checkGoalSetup(ask(['late check-in', '방 열쇠 받기'])).some((e) => e.includes('late check-in')));
  assert.ok(checkGoalSetup(ask(['가'.repeat(16), '방 열쇠 받기'])).some((e) => e.includes('15자')));
  assert.deepEqual(checkGoalSetup(ask(['가'.repeat(15), '방 열쇠 받기'])), []);
  assert.ok(checkGoalSetup(ask(['방 열쇠 받기', '방 열쇠 받기'])).some((e) => e.includes('겹칩니다')));
});

Deno.test('보기 검사: reply 끝맺음은 검사하지 않는다', () => {
  // 2026-12-09: 끝맺음 검사가 전체 평가에서 재요청을 4회 이상 냈다. 보기는 칩으로 보이니 reply가 묻지 않아도 고를 수 있다
  assert.deepEqual(checkGoalSetup(ask(['늦은 체크인 부탁', '방 열쇠 받기'], '늦은 체크인부터 연습하겠습니다.')), []);
  assert.deepEqual(checkGoalSetup(ask([], '늦은 체크인부터 연습하겠습니다.')), []);
});

Deno.test('스키마: options가 필수이고 문자열 배열이다', () => {
  const base = { reply: '어디입니까?', fields, done: false, subsituations: [] };
  assert.ok(validateSchema(SCHEMA, base).some((e) => e.includes('options')));
  assert.deepEqual(validateSchema(SCHEMA, { ...base, options: [] }), []);
  assert.ok(validateSchema(SCHEMA, { ...base, options: [1, 2] }).length > 0);
});

Deno.test('프롬프트: 고정 보기 목록과 고정 질문 틀이 없다', () => {
  for (const fixed of ['공항, 호텔, 식당, 쇼핑', '늦은 체크인 부탁, 방 문제 말하기, 조식 시간 묻기', 'A, B, C 중', '무엇부터 연습하시겠습니까?', '어디에 가깝습니까?']) {
    assert.ok(!SYSTEM.includes(fixed), fixed);
  }
  assert.ok(SYSTEM.includes('options'));
});

Deno.test('runGoalSetup: 응답에 options를 싣는다', async () => {
  const ai = createAi({ config, transport: fakeTransport, meter: { reserve: () => Promise.resolve(0), finish: () => Promise.resolve() } });
  const messages = [
    { role: 'coach' as const, text: '영어로 말해야 하는 장면과 그 이유를 20자 이상 써 주십시오.' },
    { role: 'user' as const, text: fields.reason },
    { role: 'coach' as const, text: '영어로 대화할 장소는 어디입니까?' },
    { role: 'user' as const, text: '호텔 프런트' },
  ];
  const r = await runGoalSetup(ai, { messages });
  assert.equal(r.done, false);
  assert.ok(Array.isArray(r.options));
  assert.ok(r.options.length >= 2 && r.options.length <= 4, JSON.stringify(r));
  const first = await runGoalSetup(ai, { messages: messages.slice(0, 1) });
  assert.deepEqual(first.options, []);
});
