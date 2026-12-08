import { Text } from 'react-native';
import { Appear } from '@/components/Appear';
import { useInk } from '@/components/surface';
import { useAiReason } from '@/lib/aiReason';
import { copy } from '@/lib/copy';
import { T } from '@/lib/theme';

/** 요청 실패 안내 두 문장. 바탕에 맞는 빨강(빨강 바탕이면 흰색). 나타날 때 페이드(영향지도 B-7). AI 중계 실패면 이유 코드를 작게 덧붙인다 */
export function ErrorLine({ message }: { message: string | null }) {
  const { alert } = useInk();
  const reason = useAiReason((s) => s.reason);
  if (!message) return null;
  return (
    <Appear>
      <Text accessibilityRole="alert" style={[T.small, { color: alert }]}>
        {message}
      </Text>
      {reason ? <Text style={[T.small, { color: alert, fontSize: 11, lineHeight: 15, opacity: 0.7 }]}>{copy.error.aiRelay(reason)}</Text> : null}
    </Appear>
  );
}
