// 웹판: 로컬 알림 예약이 없다. 화면 흐름 확인용으로 권한은 켜진 것으로 본다. 테스트 알림(testNotify)만 띄운다.
import { showTestNotice } from '@/components/TestNotice';
import { copy } from './copy';
import type { TapData } from './notifyTarget';
import type { Planned } from './plan';
import { reportError } from './report';

export type Permission = 'granted' | 'denied' | 'undetermined';
export type ExactAlarmState = 'granted' | 'denied' | 'unknown';

export async function setupNotifications() {}
export async function getPermission(): Promise<Permission> {
  return 'granted';
}
export async function requestPermission(): Promise<Permission> {
  return 'granted';
}
export function openSystemSettings() {}
export function getExactAlarm(): ExactAlarmState {
  return 'granted';
}
export async function openExactAlarmSettings() {}
export async function applyPlan(_plan: Planned[]) {}
export async function clearAll() {}

// 테스트 모드(2026-12-08): 테스트 알림을 누르면 네이티브와 같이 onNotificationTap에 넘긴 함수로 간다
const taps = new Set<(tap: TapData) => void>();

export function onNotificationTap(go: (tap: TapData) => void): () => void {
  taps.add(go);
  return () => {
    taps.delete(go);
  };
}

/**
 * 테스트 모드(2026-12-08): 5초 뒤 앱 화면 위 알림 띠와 브라우저 알림을 같이 띄운다(오너 결정 18).
 * 브라우저 알림 권한은 누른 순간 묻는다. 거부했거나 지원하지 않으면 띠만 띄운다.
 */
export async function testNotify(n: { body: string; url: string }) {
  const go = () => taps.forEach((f) => f({ url: n.url }));
  const browser = typeof window !== 'undefined' && 'Notification' in window;
  // 권한 창은 누른 순간(사용자 동작 안)에 띄워야 뜬다. 기다리지 않고 5초 시계를 바로 건다
  if (browser && Notification.permission === 'default') {
    Notification.requestPermission().catch((e: unknown) => reportError(e, 'notify'));
  }
  setTimeout(() => {
    showTestNotice({ body: n.body, onPress: go });
    if (!browser || Notification.permission !== 'granted') return;
    try {
      const shown = new Notification(copy.notify.title, { body: n.body });
      shown.onclick = () => {
        window.focus();
        shown.close();
        go();
      };
    } catch (e) {
      // 안드로이드 크롬은 new Notification을 막는다(서비스 워커 전용). 띠는 이미 떠 있다
      reportError(e, 'notify');
    }
  }, 5000);
}
