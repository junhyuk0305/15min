// 테스트 모드(2026-12-08). 알림 지금 받기, 예약 알림 보기, 알림 시각 변환
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { copy } from '../copy';
import type { AppGoal } from '../model';
import type { Planned } from '../plan';
import { EMPTY_CACHE, onDeviceClock, planWhenOf, testFillable, testJumpsOf, testNotifyOf } from '../selectors';

const seoul = (y: number, mo: number, d: number, h: number, mi = 0) => Date.UTC(y, mo - 1, d, h - 9, mi);

// 2026-10-19 월요일부터 월~금, 22:00, 15분
const goal: AppGoal = {
  id: 'g',
  name: '카페에서 영어로 주문하기',
  reason: '외국 손님 앞에서 주문을 막힘없이 하고 싶어서',
  periodDays: 14,
  weekdays: [1, 2, 3, 4, 5],
  startMinutes: 22 * 60,
  targetMinutes: 15,
  situation: { place: '카페', myRole: '손님', partner: '바리스타', task: '주문' },
  subsituations: [],
  firstDay: '2026-10-19',
  status: 'active',
  coupons: 3,
  couponStreakGoalWeeks: 2,
  couponProgressDays: 0,
  settledDay: '2026-10-18',
  pendingChange: null,
  giveupRequestedAt: null,
  createdAt: 0,
  endedAt: null,
};
const NOW = seoul(2026, 10, 20, 12);
const cache = { ...EMPTY_CACHE, goal };

test('알림 지금 받기: 종류마다 plan.ts가 쓰는 실제 문구와 주소', () => {
  assert.deepEqual(testNotifyOf('pre', cache, NOW), { body: copy.notify.pre(15), url: '/' });
  assert.deepEqual(testNotifyOf('start', cache, NOW), { body: copy.notify.start(15), url: '/session/reason' });
  assert.deepEqual(testNotifyOf('nag', cache, NOW), { body: '오늘의 15분이 남았습니다. 아직 시작하지 않으셨습니다.', url: '/session/reason' });
  assert.deepEqual(testNotifyOf('devil', cache, NOW), { body: copy.notify.devil[0], url: '/' });
});

test('알림 지금 받기: 목표가 없으면 null', () => {
  assert.equal(testNotifyOf('pre', EMPTY_CACHE, NOW), null);
});

test('예약 알림 보기: 시각은 한국 달력 날짜와 시각. 04:00 전 새벽도 그 날짜로 쓴다', () => {
  assert.equal(planWhenOf(seoul(2026, 12, 9, 21, 30), 'Asia/Seoul'), '12/9 21:30');
  assert.equal(planWhenOf(seoul(2026, 12, 10, 0, 5), 'Asia/Seoul'), '12/10 00:05');
});

test('알림 시각 변환: 서버 시각 계획을 기기 시각으로(at - serverOffset). 다른 값은 그대로', () => {
  const plan: Planned[] = [{ at: 10_000, body: 'b', url: '/', kind: 'pre', day: '2026-10-20' }];
  // 서버가 기기보다 1시간 앞서면 기기 시계로 1시간 일찍 건다
  assert.deepEqual(onDeviceClock(plan, 3_600_000), [{ ...plan[0], at: 10_000 - 3_600_000 }]);
  assert.deepEqual(onDeviceClock(plan, -500), [{ ...plan[0], at: 10_500 }]);
  assert.deepEqual(onDeviceClock(plan, 0), plan);
});

// ---------- 시계 이동과 기록 채우기 ----------

const JUMP_TZ = 'Asia/Seoul';
// goal: 2026-10-19(월)부터 월~금 22:00, 15분, 14일 → 달성일 11-02

test('약속 5분 전으로: 오늘 약속 전이면 오늘 21:55', () => {
  assert.equal(testJumpsOf(goal, [], seoul(2026, 10, 20, 12), JUMP_TZ).soon, seoul(2026, 10, 20, 21, 55));
});

test('약속 5분 전으로: 오늘 21:55가 지났거나 1초 안이면 다음 학습일', () => {
  assert.equal(testJumpsOf(goal, [], seoul(2026, 10, 20, 21, 56), JUMP_TZ).soon, seoul(2026, 10, 21, 21, 55));
  assert.equal(testJumpsOf(goal, [], seoul(2026, 10, 20, 21, 55) - 500, JUMP_TZ).soon, seoul(2026, 10, 21, 21, 55));
});

test('약속 5분 전으로: 오늘 완료했으면 다음 학습일. 금요일 다음은 월요일', () => {
  const done = [{ day: '2026-10-23', status: 'done' as const }];
  assert.equal(testJumpsOf(goal, done, seoul(2026, 10, 23, 12), JUMP_TZ).soon, seoul(2026, 10, 26, 21, 55));
});

test('약속 5분 전으로: 첫 학습일 전이면 첫 학습일', () => {
  assert.equal(testJumpsOf(goal, [], seoul(2026, 10, 17, 12), JUMP_TZ).soon, seoul(2026, 10, 19, 21, 55));
});

test('독촉 시작으로: 오늘 유예 끝(시작 + 학습 분). 지났으면 다음 학습일', () => {
  assert.equal(testJumpsOf(goal, [], seoul(2026, 10, 20, 22, 5), JUMP_TZ).nag, seoul(2026, 10, 20, 22, 15));
  assert.equal(testJumpsOf(goal, [], seoul(2026, 10, 20, 22, 20), JUMP_TZ).nag, seoul(2026, 10, 21, 22, 15));
  const coupon = [{ day: '2026-10-20', status: 'coupon' as const }];
  assert.equal(testJumpsOf(goal, coupon, seoul(2026, 10, 20, 12), JUMP_TZ).nag, seoul(2026, 10, 21, 22, 15));
});

test('달성일로: 달성일 04:00. 달성 선언을 할 수 있으면 null', () => {
  assert.equal(testJumpsOf(goal, [], seoul(2026, 10, 20, 12), JUMP_TZ).achieve, seoul(2026, 11, 2, 4));
  assert.equal(testJumpsOf(goal, [], seoul(2026, 11, 2, 4, 1), JUMP_TZ).achieve, null);
});

test('시계 이동: 포기 대기 중이면 모두 null', () => {
  const g = { ...goal, giveupRequestedAt: seoul(2026, 10, 20, 10) };
  assert.deepEqual(testJumpsOf(g, [], seoul(2026, 10, 20, 12), JUMP_TZ), { soon: null, nag: null, achieve: null });
});

test('기록 채우기: 첫 학습일부터 오늘까지 학습 요일 중 완료, 쿠폰, 쉬는 날이 아닌 날', () => {
  const today = '2026-10-22';
  assert.equal(testFillable(goal, undefined, '2026-10-19', today), true);
  assert.equal(testFillable(goal, 'failed', '2026-10-20', today), true);
  assert.equal(testFillable(goal, 'progress', today, today), true);
  assert.equal(testFillable(goal, undefined, today, today), true);
  assert.equal(testFillable(goal, 'done', '2026-10-20', today), false);
  assert.equal(testFillable(goal, 'coupon', '2026-10-20', today), false);
  assert.equal(testFillable(goal, 'rest', '2026-10-20', today), false);
  assert.equal(testFillable(goal, undefined, '2026-10-18', today), false); // 첫 학습일 전
  assert.equal(testFillable(goal, undefined, '2026-10-23', today), false); // 내일
  assert.equal(testFillable({ ...goal, weekdays: [1, 3, 5] }, undefined, '2026-10-20', today), false); // 화요일
  assert.equal(testFillable(null, undefined, '2026-10-20', today), false);
});
