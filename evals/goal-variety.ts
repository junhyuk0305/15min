// 목표 설정 보기 다양성 측정 (기획안 8절, 11절). `deno run -A evals/goal-variety.ts`
// 서로 다른 사연 5개로 runGoalSetup을 돌려 코치가 보기를 처음 준 턴의 질문 문장과 보기를 표로 쓴다.
// 합격: 보기 묶음 5개가 모두 다르다. 질문 문장 5개가 모두 다르다. 보기를 뺀 꼬리 문장이 2개 이상 같지 않다.
// 모드는 evals/run.ts와 같다. GEMINI_API_KEY 있음: 실제 측정, evals/goal-variety.md.
// AI_FAKE=1: 하네스 자체 점검(고정 응답), evals/goal-variety.selftest.md. 둘 다 없음: 돌리지 않고 종료 코드 1.
import { DEFAULT_MODEL_LIGHT, DEFAULT_MODEL_MAIN, type Config } from '../supabase/functions/_shared/config.ts';
import { createAi, fakeTransport, geminiTransport } from '../supabase/functions/_shared/gemini.ts';
import { type ChatLine, PROMPT_VERSION } from '../supabase/functions/_shared/prompts/goal-setup.ts';
import { runGoalSetup } from '../supabase/functions/goal-setup/handler.ts';
import { copy } from '../src/lib/copy.ts';

const FAKE = Deno.env.get('AI_FAKE') === '1';
const API_KEY = Deno.env.get('GEMINI_API_KEY') || null;
const OUT = new URL(FAKE ? './goal-variety.selftest.md' : './goal-variety.md', import.meta.url);
if (!FAKE && !API_KEY) {
  console.error('goal-variety NOT RUN: GEMINI_API_KEY가 없다. 하네스만 보려면 AI_FAKE=1.');
  Deno.exit(1);
}

const config: Config = {
  fake: FAKE,
  apiKey: API_KEY,
  models: { main: Deno.env.get('AI_MODEL_MAIN') || DEFAULT_MODEL_MAIN, light: Deno.env.get('AI_MODEL_LIGHT') || DEFAULT_MODEL_LIGHT },
  dailyLimit: 1_000_000,
  goalSetupLimit: 1_000_000,
  globalDailyLimit: 1_000_000,
};
const ai = createAi({ config, transport: FAKE ? fakeTransport : geminiTransport(API_KEY!), meter: { reserve: () => Promise.resolve(0), finish: () => Promise.resolve() } });

/** story: 첫 답. answers: 코치가 보기 없이 물으면 차례로 보내는 답 */
const STORIES = [
  { id: '출장 호텔', story: '다음 주 싱가포르 출장인데 비행기가 밤 11시에 도착해서 호텔 체크인이 늦어집니다. 방이 취소될까 봐 걱정입니다.', answers: ['호텔 프런트입니다.', '투숙객입니다.'] },
  { id: '카페 알바 면접', story: '밴쿠버 카페 아르바이트 면접이 다음 주 화요일입니다. 매니저가 영어로 경력을 물으면 한마디도 못 할까 봐 무섭습니다.', answers: ['카페 면접 자리입니다.', '지원자입니다.'] },
  { id: '자녀 학부모 상담', story: '미국 초등학교에 다니는 딸의 담임 선생님과 다음 달 학부모 상담이 있습니다. 아이가 친구 문제로 힘들어하는데 제대로 전하지 못할까 봐 걱정입니다.', answers: ['학교 교실입니다.', '학부모입니다.'] },
  { id: '여행 중 병원', story: '태국 여행 중에 아이가 열이 나서 병원에 가야 할 수도 있습니다. 증상과 먹은 약을 영어로 설명하지 못할까 봐 불안합니다.', answers: ['병원 진료실입니다.', '환자 보호자입니다.'] },
  { id: '게임 음성 채팅', story: '해외 서버 온라인 게임에서 팀원들과 음성 채팅으로 작전을 맞춰야 합니다. 급할 때 영어가 안 나와서 팀이 자꾸 집니다.', answers: ['게임 음성 채팅입니다.', '팀원입니다.'] },
];
const MAX_TURNS = 3;
const FALLBACK = '잘 모르겠습니다. 정해 주십시오.';

/** reply에서 마지막 질문 문장. 없으면 reply 전체 */
function questionOf(reply: string): string {
  const qs = (reply.match(/[^.?!]+[.?!]?/g) ?? []).map((s) => s.trim()).filter((s) => s.endsWith('?'));
  return qs.at(-1) ?? reply.trim();
}

/** 질문 문장에서 보기 글을 빼고 앞뒤 쉼표, 따옴표, 공백을 정리한 꼬리 */
function tailOf(question: string, options: string[]): string {
  let t = question;
  for (const o of options) t = t.split(o).join(' ');
  return t.replace(/['"“”‘’]/g, '').replace(/(\s*,\s*)+/g, ' ').replace(/\s+/g, ' ').trim();
}

type Row = { id: string; turn: number; question: string; options: string[]; tail: string; error?: string };
const rows: Row[] = [];
for (const s of STORIES) {
  const messages: ChatLine[] = [{ role: 'coach', text: copy.goalSetup.first }, { role: 'user', text: s.story }];
  let row: Row = { id: s.id, turn: MAX_TURNS, question: '', options: [], tail: '', error: `${MAX_TURNS}턴 안에 보기를 주지 않음` };
  for (let turn = 1; turn <= MAX_TURNS; turn++) {
    try {
      const r = await runGoalSetup(ai, { messages: [...messages] });
      if (r.options.length) {
        const question = questionOf(r.reply);
        row = { id: s.id, turn, question, options: r.options, tail: tailOf(question, r.options) };
        break;
      }
      if (r.done) {
        row = { ...row, turn, error: '보기 없이 끝남' };
        break;
      }
      messages.push({ role: 'coach', text: r.reply }, { role: 'user', text: s.answers[turn - 1] ?? FALLBACK });
    } catch (e) {
      row = { ...row, turn, error: `호출 실패: ${e instanceof Error ? e.message : String(e)}` };
      break;
    }
  }
  rows.push(row);
  console.info(`${s.id}: ${row.error ?? row.options.join(' / ')}`);
}

const distinct = (xs: string[]) => new Set(xs).size === xs.length;
const tailCount = new Map<string, number>();
for (const r of rows) if (r.tail) tailCount.set(r.tail, (tailCount.get(r.tail) ?? 0) + 1);
const sharedTails = [...tailCount].filter(([, n]) => n >= 2);
const allGot = rows.every((r) => r.options.length > 0);
const checks = [
  { name: '5개 사연 모두 보기를 받음', pass: allGot, result: `${rows.filter((r) => r.options.length).length}/${rows.length}` },
  { name: '보기 묶음 5개가 모두 다름', pass: allGot && distinct(rows.map((r) => [...r.options].sort().join('|'))), result: '' },
  { name: '질문 문장 5개가 모두 다름', pass: allGot && distinct(rows.map((r) => r.question)), result: '' },
  { name: '보기를 뺀 꼬리 문장이 2개 이상 같지 않음', pass: allGot && sharedTails.length === 0, result: sharedTails.map(([t, n]) => `"${t}" ${n}개`).join(', ') },
];
const allPass = checks.every((c) => c.pass);
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

const report = `# 목표 설정 보기 다양성${FAKE ? ' (하네스 자체 점검, AI_FAKE=1)' : ''}

${FAKE ? '> 고정 응답(`supabase/functions/_shared/fake.ts`)이라 품질 결과가 아니다. 표를 끝까지 쓰는지만 본다.\n' : `> 종합: **${allPass ? '합격' : '불합격'}**. 합격선은 기획안 11절 그대로다. 실행마다 흔들리는 값이다.\n`}
- 생성: ${new Date().toISOString()}
- 모델: MAIN \`${FAKE ? 'fake' : config.models.main}\`, 프롬프트 \`${PROMPT_VERSION}\`
- 사연마다 최대 ${MAX_TURNS}턴. 코치가 보기를 처음 준 턴을 적는다.

| 사연 | 턴 | 질문 문장 | 보기 | 꼬리 |
|---|---|---|---|---|
${rows.map((r) => `| ${r.id} | ${r.turn} | ${cell(r.error ?? r.question)} | ${cell(r.options.join(', '))} | ${cell(r.tail)} |`).join('\n')}

## 판정

| 기준 | 결과 | 판정 |
|---|---|---|
${checks.map((c) => `| ${c.name} | ${cell(c.result)} | ${c.pass ? '통과' : '실패'} |`).join('\n')}
`;
await Deno.writeTextFile(OUT, report);
console.info(`goal-variety ${allPass ? 'PASS' : 'FAIL'} -> ${OUT.pathname}`);
if (!FAKE && !allPass) Deno.exit(1);
