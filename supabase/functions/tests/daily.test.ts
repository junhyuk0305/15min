// 하루 흐름(2026-12-08): 새 상황은 계획 카드로 시작하고, 어제 멈춘 상황은 하위 상황 하나만 마친 뒤 새 상황으로 간다.
import assert from 'node:assert/strict';
import { checkGoalSetup } from '../goal-setup/handler.ts';
import { handle as lessonTurn } from '../lesson-turn/handler.ts';
import { fakeTransport, type Transport, type TransportRequest } from '../_shared/gemini.ts';
import type { ItemRow, MessageRow } from '../_shared/types.ts';
import { call, deps, GOAL, seed, TODAY, USER } from './helpers.ts';

const YESTERDAY = '2026-10-19';
const MSG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function recording() {
  const reqs: TransportRequest[] = [];
  const transport: Transport = (r) => {
    reqs.push(r);
    return fakeTransport(r);
  };
  return { reqs, transport };
}

function partner(id: string, meta: Record<string, unknown>, text = 'What size would you like?'): MessageRow {
  return { id, user_id: USER, goal_id: GOAL, day: YESTERDAY, phase: 'B', role: 'partner', text, meta, created_at: `${YESTERDAY}T11:05:00Z` };
}

/** 어제 상황 0의 두 번째 하위 상황(메뉴 주문)까지 와서 멈춘 상태 */
function carriedRepo() {
  return seed({
    episodes: [{ goal_id: GOAL, index: 0, user_id: USER, subsituations: ['입장', '메뉴 주문', '옵션 선택'], cursor: 1, finished_at: null }],
    messages: [partner('p-y', { verdict: 'natural', episode_index: 0, cursor: 1 })],
  });
}

Deno.test('다음 날 B: 어제 중간에 멈춘 상황은 안내 한 줄과 되짚기 첫마디로 시작한다. 계획 카드는 없다', async () => {
  const { reqs, transport } = recording();
  const r = await call(lessonTurn, deps(carriedRepo(), transport), { goal_id: GOAL, day: TODAY });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.messages.map((m: { role: string }) => m.role), ['coach', 'partner']);
  assert.match(r.body.messages[0].text, /어제 멈춘 '메뉴 주문'부터 마칩니다/);
  assert.equal(r.body.messages[1].meta.carry, true);
  assert.ok(!reqs.some((x) => x.promptId === 'lesson-plan'));
  const opening = reqs.find((x) => x.promptId === 'lesson-opening')!.input;
  assert.match(opening, /<resume>/);
  assert.match(opening, /next: none \(this is the last sub-situation\)/, '이어 온 하위 상황이 오늘의 마지막이다');
});

Deno.test('다음 날 B: 이어 온 하위 상황 하나를 마치면 그 상황을 닫고 새 상황(계획 카드 + 첫마디)으로 간다', async () => {
  const repo = carriedRepo();
  const { reqs, transport } = recording();
  await call(lessonTurn, deps(repo, transport), { goal_id: GOAL, day: TODAY });
  const r = await call(lessonTurn, deps(repo, transport), { goal_id: GOAL, day: TODAY, message: { id: MSG, text: 'A latte, please.' } });
  assert.equal(r.status, 200);
  assert.equal(r.body.episode.finished, true, '옵션 선택까지 가지 않고 닫는다');
  assert.deepEqual(r.body.messages.map((m: { role: string }) => m.role), ['user', 'partner', 'coach', 'partner']);
  assert.match(r.body.messages[2].text, /^오늘 상황: /);
  assert.equal(repo.t.episodes.length, 2);
  assert.ok(repo.t.episodes[0].finished_at);
  assert.match(reqs.find((x) => x.promptId === 'lesson-variant')!.input, /<earlier_episodes>[\s\S]*입장, 메뉴 주문, 옵션 선택/, '지난 상황을 빼라고 넘긴다');
});

Deno.test('다음 날 B: 어제 첫마디만 보고 멈췄으면 새 상황처럼 계획 카드부터 다시 시작한다', async () => {
  const repo = seed({ messages: [partner('p-y', { opening: true, episode_index: 0, cursor: 0 }, 'Hi! What can I get for you?')] });
  const { reqs, transport } = recording();
  const r = await call(lessonTurn, deps(repo, transport), { goal_id: GOAL, day: TODAY });
  assert.match(r.body.messages[0].text, /^오늘 상황: /);
  assert.doesNotMatch(reqs.find((x) => x.promptId === 'lesson-opening')!.input, /<resume>/);
});

Deno.test('새 상황과 계획 카드: 전에 배운 표현을 다시 쓸 기회로 넘긴다', async () => {
  const item: ItemRow = {
    id: '00000000-0000-4000-8000-000000000001', user_id: USER, goal_id: GOAL, kind: 'expression', base: 'Could I have … instead?',
    ko: '대신 …로 받을 수 있을까요?', note: '바꿔 달라고 할 때 씁니다.', state: 'used', srs_step: 1, next_due_day: '2026-10-22',
    unaided_streak: 1, first_day: YESTERDAY, created_at: `${YESTERDAY}T11:00:00Z`,
  };
  const { reqs, transport } = recording();
  await call(lessonTurn, deps(seed({ items: [item] }), transport), { goal_id: GOAL, day: TODAY });
  assert.match(reqs.find((x) => x.promptId === 'lesson-plan')!.input, /<known_items>[\s\S]*Could I have … instead\?/);
});

Deno.test('상황 대화: 한 하위 상황에서 연속 교정 2번 뒤에는 같은 형태를 다시 묻지 말라고 넘긴다', async () => {
  const corr = (id: string, at: string) => ({ ...partner(id, { verdict: 'needs_correction', episode_index: 0, cursor: 0 }), day: TODAY, created_at: at });
  const one = seed({ messages: [corr('c1', `${TODAY}T10:51:00Z`)] });
  const two = seed({ messages: [corr('c1', `${TODAY}T10:51:00Z`), corr('c2', `${TODAY}T10:52:00Z`)] });
  for (const [repo, expected] of [[one, false], [two, true]] as const) {
    const { reqs, transport } = recording();
    await call(lessonTurn, deps(repo, transport), { goal_id: GOAL, day: TODAY, message: { id: MSG, text: 'It work now.' } });
    assert.equal(/<correction_limit>/.test(reqs.find((x) => x.promptId === 'lesson-turn')!.input), expected);
  }
});

Deno.test('목표 설정 검사: 하위 상황은 첫 상황의 3~6단계', () => {
  const fields = { reason: '다음 달 출장에서 호텔 체크인을 늦게 해야 해서 영어가 필요합니다.', place: '호텔 프런트', my_role: '투숙객', partner: '프런트 직원', task: '늦은 체크인 부탁하기', goal_name: '출장 호텔에서 막힘없이 말하기' };
  const out = (subs: string[]) => ({ reply: '목표를 정했습니다.', fields, done: true, subsituations: subs });
  assert.deepEqual(checkGoalSetup(out(['인사', '도착 시간 말하기', '늦은 체크인 요청'])), []);
  assert.ok(checkGoalSetup(out(['인사', '확인'])).some((e) => e.includes('3~6')));
  assert.ok(checkGoalSetup(out(['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7'].map((x) => `단계${x}`))).some((e) => e.includes('3~6')));
});
