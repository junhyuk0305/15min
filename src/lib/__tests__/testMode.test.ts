// 테스트 모드(2026-12-08). 알림 지금 받기, 예약 알림 보기, 알림 시각 변환
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { copy } from '../copy';
import type { AppGoal } from '../model';
import type { Planned } from '../plan';
import { EMPTY_CACHE, onDeviceClock, planWhenOf, testNotifyOf } from '../selectors';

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
