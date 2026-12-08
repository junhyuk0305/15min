// 테스트 모드(2026-12-08). 웹판 알림 띠. 출시 전에 지운다.
import { useEffect } from 'react';
import { Pressable, Text } from 'react-native';
import Animated, { FadeInUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { create } from 'zustand';
import { copy } from '@/lib/copy';
import { DUR } from '@/lib/motion';
import { B, C, FRAME_MAX, R, S, T } from '@/lib/theme';

/** 띠가 떠 있는 시간 */
const SHOW_MS = 6000;

type Item = { body: string; onPress: () => void };

const useNotice = create<{ item: Item | null }>(() => ({ item: null }));

/** 앱 화면 위에 알림 모양 띠를 띄운다(notify.web.ts testNotify) */
export const showTestNotice = (item: Item) => useNotice.setState({ item });

/** 루트에 한 번 둔다(_layout.tsx). 누르면 그 알림의 주소로 가고, 6초 뒤 스스로 닫힌다 */
export function TestNoticeHost() {
  const insets = useSafeAreaInsets();
  const item = useNotice((s) => s.item);
  useEffect(() => {
    if (!item) return;
    const id = setTimeout(() => useNotice.setState((s) => (s.item === item ? { item: null } : s)), SHOW_MS);
    return () => clearTimeout(id);
  }, [item]);
  if (!item) return null;
  return (
    <Animated.View
      entering={FadeInUp.duration(DUR.base)}
      accessibilityRole="alert"
      style={{
        position: 'absolute',
        top: insets.top + S.sm,
        left: S.sm,
        right: S.sm,
        maxWidth: FRAME_MAX - S.sm * 2,
        alignSelf: 'center',
        backgroundColor: C.card,
        borderRadius: R.lg,
        borderWidth: B.hair,
        borderColor: C.line,
      }}
    >
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          useNotice.setState({ item: null });
          item.onPress();
        }}
        style={{ padding: S.md, gap: 2 }}
      >
        <Text style={[T.label, { color: C.sub }]}>{copy.notify.title}</Text>
        <Text style={[T.body, { color: C.ink }]}>{item.body}</Text>
      </Pressable>
    </Animated.View>
  );
}
