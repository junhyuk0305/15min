// 테스트 모드(2026-12-08). 홈 테스트 묶음의 알림 버튼 두 개와 시트, 시계 이동 버튼 세 개. 출시 전에 지운다.
import { useState } from 'react';
import { Platform, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { ActionSheet, BottomSheet, ConfirmSheet } from '@/components/BottomSheet';
import { ErrorLine } from '@/components/ErrorLine';
import { useSurface } from '@/components/surface';
import { TextButton } from '@/components/TextButton';
import { showToast } from '@/components/Toast';
import { Body } from '@/components/ui';
import { copy } from '@/lib/copy';
import { testNotify } from '@/lib/notify';
import { buildPlan, type Planned } from '@/lib/plan';
import { reportError } from '@/lib/report';
import { APP_TIME_ZONE, type DayRow, type Goal } from '@/lib/rules';
import { planInputOf, planWhenOf, testJumpsOf, testNotifyOf, type TestNotifyKind } from '@/lib/selectors';
import { nowMs, useApp } from '@/lib/store';
import { useAction } from '@/lib/useAction';
import { B, S, T } from '@/lib/theme';

const t = copy.testMode;
const KINDS: TestNotifyKind[] = ['pre', 'start', 'nag', 'devil'];
const BUTTON = { alignSelf: 'flex-start', paddingHorizontal: 0 } as const;

function send(kind: TestNotifyKind) {
  const n = testNotifyOf(kind, useApp.getState(), nowMs());
  if (!n) return;
  // 웹은 이 호출 안에서 브라우저 알림 권한을 묻는다. 누른 순간이어야 하므로 먼저 기다리지 않는다
  testNotify(n).then(
    () => showToast(t.notifySent),
    (e: unknown) => {
      reportError(e, 'notify');
      showToast(copy.error.generic);
    },
  );
}

function PlanList({ plan }: { plan: Planned[] }) {
  const { p } = useSurface();
  const { height } = useWindowDimensions();
  return (
    <>
      <Text accessibilityRole="header" style={[T.h2, { color: p.ink }]}>
        {t.planTitle(plan.length)}
      </Text>
      {Platform.OS === 'web' ? <Body muted>{t.planWeb}</Body> : null}
      {plan.length === 0 ? (
        <Body>{t.planEmpty}</Body>
      ) : (
        <ScrollView style={{ maxHeight: height * 0.55 }}>
          {plan.map((x, i) => (
            <View key={`${x.at}-${i}`} style={{ paddingVertical: S.xs, borderTopWidth: i === 0 ? 0 : B.hair, borderTopColor: p.line, gap: 2 }}>
              <View style={{ flexDirection: 'row', gap: S.sm }}>
                <Text style={[T.buttonSm, { color: p.ink, fontVariant: ['tabular-nums'] }]}>{planWhenOf(x.at, APP_TIME_ZONE)}</Text>
                <Text style={[T.small, { color: p.sub, alignSelf: 'center' }]}>{t.kinds[x.kind]}</Text>
              </View>
              <Text style={[T.small, { color: p.ink }]}>{x.body}</Text>
            </View>
          ))}
        </ScrollView>
      )}
    </>
  );
}

/** 알림 지금 받기, 예약 알림 보기. 홈 테스트 묶음 안에 둔다 */
export function TestNotifyButtons() {
  const [pick, setPick] = useState(false);
  const [open, setOpen] = useState(false);
  // 연 순간의 계획. 닫히는 동안에도 같은 목록을 그린다
  const [plan, setPlan] = useState<Planned[]>([]);
  const openPlan = () => {
    setPlan(buildPlan(planInputOf(useApp.getState(), nowMs())));
    setOpen(true);
  };
  return (
    <>
      <TextButton title={t.notifyNow} onPress={() => setPick(true)} style={BUTTON} />
      <TextButton title={t.plan} onPress={openPlan} style={BUTTON} />
      <ActionSheet
        visible={pick}
        onClose={() => setPick(false)}
        title={t.notifyPick}
        actions={KINDS.map((k) => ({
          label: t.kinds[k],
          onPress: () => {
            setPick(false);
            send(k);
          },
        }))}
      />
      <BottomSheet visible={open} onClose={() => setOpen(false)}>
        <PlanList plan={plan} />
        <TextButton title={copy.ux.close} tone="sub" onPress={() => setOpen(false)} />
      </BottomSheet>
    </>
  );
}

/**
 * 약속 5분 전으로, 독촉 시작으로, 달성일로(2, 3, 5번). 시계는 앞으로만 가서 누르면 확인을 한 번 받는다.
 * 목표 시각이 없거나 지났으면 버튼을 숨긴다(selectors.testJumpsOf)
 */
export function TestJumpButtons({ goal, days, now }: { goal: Goal; days: readonly DayRow[]; now: number }) {
  const [open, setOpen] = useState(false);
  // 고른 시각. 시트가 닫히는 동안에도 같은 제목을 그린다
  const [target, setTarget] = useState(0);
  const jump = useAction();
  const at = testJumpsOf(goal, days, now, APP_TIME_ZONE);
  const buttons = [
    { title: t.jumpSoon, at: at.soon },
    { title: t.jumpNag, at: at.nag },
    { title: t.jumpAchieve, at: at.achieve },
  ];
  const go = async () => {
    await jump.run(() => useApp.getState().testJump(target));
    setOpen(false);
  };
  return (
    <>
      {buttons.map(({ title, at: when }) =>
        when === null ? null : (
          <TextButton
            key={title}
            title={title}
            onPress={() => {
              jump.clear();
              setTarget(when);
              setOpen(true);
            }}
            style={BUTTON}
          />
        ),
      )}
      <ErrorLine message={jump.message} />
      <ConfirmSheet
        visible={open}
        onClose={() => setOpen(false)}
        title={t.jumpTitle(planWhenOf(target, APP_TIME_ZONE))}
        body={t.jumpBody}
        primary={t.keep}
        onPrimary={() => setOpen(false)}
        secondary={t.jumpYes}
        onSecondary={() => void go()}
        danger
        busy={jump.busy}
      />
    </>
  );
}
