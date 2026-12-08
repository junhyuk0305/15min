// 가장 최근 AI 요청(Edge Function)이 교수자 AI 중계에서 실패한 이유 코드. daily_limit, client_limit 등.
// api.ts의 invoke가 요청마다 지우고, 실패 본문에 reason이 있으면 적는다. ErrorLine이 오류 문구 아래에 작게 보인다.
import { create } from 'zustand';

export const useAiReason = create<{ reason: string | null }>(() => ({ reason: null }));

export const setAiReason = (reason: string | null) => useAiReason.setState({ reason });
