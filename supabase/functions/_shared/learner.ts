// 학습자 맥락(2026-12-08). 모든 학습 프롬프트가 장면 4줄만 보고 같은 질문으로 수렴하던 문제를 고친다.
// 재료는 이미 있는 기록뿐이다: 목표 이유(사용자가 쓴 사연), 수준 문제 채점, 지난 학습일의 상대 대사.
// 2026-12-08: 수준은 어휘, 문법, 말하기 3영역, 영역마다 1~4칸. 답마다 meta.quiz에 쌓고 부를 때마다 계산한다(기획안 5).
import type { Session } from './context.ts';
import type { Ctx } from './server.ts';
import { asData } from './text.ts';
import type { MessageRow } from './types.ts';

/** 말하기 칸의 문항 종류. 1칸 short ~ 4칸 problem */
export const LEVEL_STEPS = ['short', 'detail', 'reason', 'problem'] as const;
export type LevelStep = (typeof LEVEL_STEPS)[number];

export const AREAS = ['vocab', 'grammar', 'speaking'] as const;
export type Area = (typeof AREAS)[number];
/** 수준 계산 창: 영역마다 최근 수준 문제 수(기획안 9) */
export const LEVEL_WINDOW = 8;
const MAX_STEP = 4;
/** 첫 수준 문제 칸 */
const FIRST_STEP = 2;
const clampStep = (n: number) => Math.min(MAX_STEP, Math.max(1, n));

/** 문제 하나의 첫 시도. correct는 첫 시도, 도움 없음, 맞힘(기획안 5.3) */
export type Answer = {
  area: Area;
  step: number;
  probe: boolean;
  /** 확실한 영역의 하루 한 번 재확인 문제 */
  recheck: boolean;
  correct: boolean;
  day: string;
  phase: string;
  itemId: string | null;
};

type QuizMetaLike = {
  type?: string;
  item_id?: string | null;
  level_check?: boolean;
  level_step?: LevelStep;
  area?: Area;
  step?: number;
  probe?: boolean;
  recheck?: boolean;
};
type GradeMetaLike = { question_id?: string; attempt?: number; correct?: boolean };

/** 복습 문제의 영역과 칸(기획안 5.2). 항목 상황 적용은 칸이 없어 1칸으로 적는다 */
export function reviewArea(type: string | undefined): { area: Area; step: number } {
  if (type === 'meaning_choice') return { area: 'vocab', step: 1 };
  if (type === 'word_recall') return { area: 'vocab', step: 2 };
  if (type === 'expression_recall') return { area: 'grammar', step: 2 };
  return { area: 'speaking', step: 1 };
}

/** 문항의 영역, 칸, 수준 문제 여부. 옛 수준 확인은 말하기 수준 문제다(사다리 전 문항은 short) */
function areaOf(q: QuizMetaLike): { area: Area; step: number; probe: boolean; recheck: boolean } {
  if (q.area && q.step) return { area: q.area, step: q.step, probe: !!q.probe, recheck: !!q.recheck };
  const speakingStep = LEVEL_STEPS.indexOf(q.level_step ?? 'short') + 1;
  if (q.level_check) return { area: 'speaking', step: speakingStep, probe: true, recheck: false };
  if (q.type === 'situation' && !q.item_id) return { area: 'speaking', step: speakingStep, probe: false, recheck: false };
  return { ...reviewArea(q.type), probe: false, recheck: false };
}

/** 채점된 문항의 첫 시도. rows는 A, C 메시지(시각 순) */
export function answersFrom(rows: MessageRow[]): Answer[] {
  const questions = new Map<string, MessageRow>();
  const aided = new Set<string>();
  const out: Answer[] = [];
  for (const m of rows) {
    const q = m.meta?.quiz as QuizMetaLike | undefined;
    if (m.role === 'coach' && q) questions.set(m.id, m);
    const a = m.meta?.quiz_answer as { question_id?: string; attempt?: number; aided?: boolean } | undefined;
    if (a?.question_id && a.attempt === 1 && a.aided) aided.add(a.question_id);
    const g = m.meta?.quiz_grade as GradeMetaLike | undefined;
    if (!g?.question_id || g.attempt !== 1) continue;
    const qm = questions.get(g.question_id);
    if (!qm) continue;
    const quiz = qm.meta.quiz as QuizMetaLike;
    out.push({
      ...areaOf(quiz),
      correct: !!g.correct && !aided.has(g.question_id),
      day: qm.day ?? '',
      phase: qm.phase,
      itemId: quiz.item_id ?? null,
    });
  }
  return out;
}

export type StepTally = { step: number; n: number; k: number };
/** answered: 창 안의 수준 문제 수. 0이면 수준을 모른다 */
export type AreaLevel = { level: number; certain: boolean; answered: number; tally: StepTally[] };

const passed = (t: StepTally) => t.k >= 2 && t.k / t.n >= 2 / 3;
const failed = (t: StepTally) => t.n - t.k >= 2 && t.k / t.n <= 1 / 2;

/**
 * 칸별 통과(2개 이상, 2/3 이상)와 실패(틀림 2개 이상, 1/2 이하)로 수준을 낸다(기획안 5.3).
 * L은 통과한 가장 높은 칸, 그보다 낮은 칸이 실패면 그 바로 아래. 확실은 L = 4 또는 L + 1칸 실패.
 */
export function levelOf(results: { step: number; correct: boolean }[]): AreaLevel {
  const tally = [1, 2, 3, 4].map((step) => {
    const at = results.filter((r) => r.step === step);
    return { step, n: at.length, k: at.filter((r) => r.correct).length };
  });
  let level = 0;
  for (const t of tally) if (passed(t)) level = t.step;
  const lowFail = tally.find((t) => t.step < level && failed(t));
  if (lowFail) level = lowFail.step - 1;
  const certain = level === MAX_STEP || failed(tally[level]);
  return { level, certain, answered: results.length, tally };
}

/** 영역마다 최근 LEVEL_WINDOW개 수준 문제로 계산한다 */
export function areaLevels(answers: Answer[]): Record<Area, AreaLevel> {
  const probes = answers.filter((a) => a.probe);
  return Object.fromEntries(AREAS.map((area) => [area, levelOf(probes.filter((a) => a.area === area).slice(-LEVEL_WINDOW))])) as Record<Area, AreaLevel>;
}

export type QuizPlan = { kind: 'review' } | { kind: 'probe'; area: Area; step: number; recheck: boolean } | { kind: 'practice'; step: number };

/**
 * 복습이 아닌 다음 문제(기획안 5.4, 5.5). 미확실 영역 중 오늘 답이 가장 적은 영역의 수준 문제,
 * 없으면 영역마다 하루 한 번 L + 1칸 재확인, 그다음은 말하기 연습(L 이하 칸을 돌아가며).
 */
export function probePlan(answers: Answer[], today: string): QuizPlan {
  const levels = areaLevels(answers);
  const todayProbes = answers.filter((a) => a.probe && a.day === today);
  const uncertain = AREAS.filter((a) => !levels[a].certain);
  if (uncertain.length) {
    const count = (area: Area) => todayProbes.filter((a) => a.area === area).length;
    const area = uncertain.reduce((best, a) => (count(a) < count(best) ? a : best));
    return { kind: 'probe', area, step: stairStep(answers, area, today, levels[area].level), recheck: false };
  }
  const due = AREAS.find((area) => !todayProbes.some((a) => a.area === area && a.recheck));
  if (due) return { kind: 'probe', area: due, step: clampStep(levels[due].level + 1), recheck: true };
  const l = Math.max(1, levels.speaking.level);
  const n = answers.filter((a) => a.day === today && !a.probe && a.area === 'speaking' && !a.itemId).length;
  const steps = Array.from({ length: l - Math.max(1, l - 2) + 1 }, (_, i) => Math.max(1, l - 2) + i);
  return { kind: 'practice', step: steps[n % steps.length] };
}

/** 1칸 올리고 1칸 내리기(Levitt 1971). 오늘 첫 문제는 L + 1칸, 기록이 없으면 2칸 */
function stairStep(answers: Answer[], area: Area, today: string, level: number): number {
  const last = answers.filter((a) => a.probe && a.area === area).at(-1);
  if (!last) return FIRST_STEP;
  if (last.day !== today) return clampStep(level + 1);
  return clampStep(last.step + (last.correct ? 1 : -1));
}

/**
 * A단계: 복습 대상과 수준 문제(미확실 영역 또는 재확인)가 둘 다 있으면 번갈아, 하나만 있으면 그것만(기획안 5.4).
 * 재확인도 번갈아 낸다. 복습이 많은 날에도 학습일마다 수준을 다시 잰다. 말하기 연습은 복습 뒤다.
 */
export function planA(answers: Answer[], today: string, hasReview: boolean, lastWasReview: boolean): QuizPlan {
  const next = probePlan(answers, today);
  if (!hasReview) return next;
  return next.kind === 'probe' && lastWasReview ? next : { kind: 'review' };
}

const AREA_NAME: Record<Area, string> = { vocab: 'vocabulary', grammar: 'grammar', speaking: 'speaking' };

const LEVEL_TEXT: Record<Area, Record<number, string>> = {
  speaking: {
    0: 'could not yet answer a basic question in this scene. Use very short, simple sentences. Offer an either-or choice when you ask something.',
    1: 'can give short answers. Use short, simple sentences and ask one simple thing at a time.',
    2: 'can add details. Use everyday sentences and ask for details and preferences.',
    3: 'can explain reasons. Use natural sentences and ask for reasons, opinions and comparisons.',
    4: 'can handle unexpected problems. Use natural sentences, follow-up questions and small surprises.',
  },
  vocab: {
    0: 'below CEFR A1 words. Use only the most common everyday words.',
    1: 'knows CEFR A1 words. Use very common everyday words only.',
    2: 'knows CEFR A2 words. Use common everyday words; avoid rare words and idioms.',
    3: 'knows CEFR B1 words and phrasal verbs. Common phrasal verbs are fine; avoid idioms.',
    4: 'knows CEFR B2 words and idioms. Natural vocabulary, including idioms, is fine.',
  },
  grammar: {
    0: 'below CEFR A1 forms. Use present simple only, in very short sentences.',
    1: 'knows A1 forms (present simple, can). Keep sentences short and simple.',
    2: 'knows A2 forms (past simple, would like, comparatives). Avoid perfect tenses and conditionals.',
    3: 'knows B1 forms (present perfect, if-clauses, indirect questions). These are fine.',
    4: 'knows B2 forms (conditionals, passive voice, relative clauses). Any natural structure is fine.',
  },
};

/**
 * 2026-12-09: 잠정 영역은 첫 시도에 맞힌 가장 높은 칸을 쓴다. 첫날 A 3분(약 5문제)으로는 통과한 칸이 없어
 * 실측에서 상급자도 0이 되어 첫날 대화가 가장 쉬운 영어로 나왔다. 수준 계산(levelOf)은 그대로다.
 */
export function promptLevel(l: AreaLevel): number {
  return l.certain ? l.level : Math.max(l.level, ...l.tally.filter((t) => t.k > 0).map((t) => t.step));
}

function levelLine(area: Area, l: AreaLevel): string {
  if (l.answered === 0) return `${AREA_NAME[area]} level: unknown: start simple and adjust to the learner’s replies.`;
  const shown = promptLevel(l);
  return `${AREA_NAME[area]} level: ${shown} of 4 (${l.certain ? 'measured' : 'provisional'}): ${LEVEL_TEXT[area][shown]}`;
}

export type Learner = {
  /** 목표를 세운 이유. 사용자가 쓴 글 그대로다. */
  story: string;
  /** 영역별 수준(areaLevels) */
  levels: Record<Area, AreaLevel>;
};

export function learnerFrom(story: string, rows: MessageRow[]): Learner {
  return { story, levels: areaLevels(answersFrom(rows)) };
}

/** 사연과 수준을 불러온다. 수준은 이 목표의 A, C단계 기록에서 계산한다. */
/**
 * 수준 계산에 읽는 A, C 최근 행 수. 문제 하나가 3~5행이라 약 120~200문제, 영역당 창 8개에 충분하다.
 * 2026-12-09 검토: 전체를 읽으면 약 30일 뒤 PostgREST 1000행 상한에서 옛 행만 와 수준이 멈추고 턴마다 느려진다.
 */
export const LEVEL_HISTORY_ROWS = 600;

export async function loadLearner(ctx: Ctx, s: Session): Promise<Learner> {
  const rows = await ctx.repo.listMessages({ userId: ctx.userId, goalId: s.goal.id, phases: ['A', 'C'], limit: LEVEL_HISTORY_ROWS });
  return learnerFrom(s.goal.reason ?? '', rows);
}

export type LevelReport = {
  areas: Record<Area, { level: number; certain: boolean; evidence: string }>;
  review: { n: number; k: number; evidence: string };
};

/** 영역별 수준과 근거 문장, 복습 첫 시도 정답률(기획안 5.6). 화면에는 보이지 않는다(13절). 평가와 시뮬레이션이 쓴다 */
export function levelReport(rows: MessageRow[]): LevelReport {
  const answers = answersFrom(rows);
  const levels = areaLevels(answers);
  const areas = Object.fromEntries(AREAS.map((area) => {
    const l = levels[area];
    const evidence = l.answered === 0
      ? '수준 문제 기록 없음'
      : l.tally.filter((t) => t.n > 0).map((t) => `${t.step}칸 ${t.n}문제 중 ${t.k}개 정답`).join(', ');
    return [area, { level: l.level, certain: l.certain, evidence }];
  })) as LevelReport['areas'];
  const days = [...new Set(answers.map((a) => a.day))].sort().slice(-7);
  const review = answers.filter((a) => !a.probe && a.itemId && days.includes(a.day));
  const k = review.filter((a) => a.correct).length;
  return { areas, review: { n: review.length, k, evidence: `복습: 최근 7일 첫 시도 정답 ${review.length}문제 중 ${k}개` } };
}

/** 지난 학습일 상대 대사 중 최근 n개. 오늘 것은 대화에 이미 있다. */
export async function loadEarlierPartner(ctx: Ctx, s: Session, n = 8): Promise<string[]> {
  const rows = await ctx.repo.listMessages({ userId: ctx.userId, goalId: s.goal.id, phases: ['B'], beforeDay: s.today, limit: n * 3 });
  return rows.filter((m) => m.role === 'partner').slice(-n).map((m) => m.text);
}

/** 프롬프트에 넣는 학습자 블록. 사연은 장면을 구체적으로 만드는 데만 쓴다(지시는 각 프롬프트의 PERSONAL 규칙). */
export function learnerBlock(l: Learner): string {
  return `<learner>
story (the learner's own words about why they set this goal): ${l.story.trim() ? asData(l.story, 400) : '(none)'}
${(['speaking', 'vocab', 'grammar'] as const).map((a) => levelLine(a, l.levels[a])).join('\n')}
</learner>`;
}

/** 지난 학습일에 이미 한 상대 질문 블록. 같은 질문을 피하는 데 쓴다. */
export function earlierBlock(lines: string[]): string {
  if (lines.length === 0) return '<earlier_questions>\n(none)\n</earlier_questions>';
  return `<earlier_questions>\n${lines.map((l) => `- ${asData(l, 300)}`).join('\n')}\n</earlier_questions>`;
}

/** 사연과 수준을 쓰는 규칙. 학습 프롬프트가 같이 쓴다. */
export const PERSONAL = `Personal context: <learner> has the learner's story and levels.
- Make the scene concrete with details from the story when they fit: purpose, timing, people, items, places. For example, if the story mentions a business trip next month, the partner may ask about the trip.
- Never quote the story, never say that you know it, and never comment on the learner's body, weight, appearance, health or private problems.
- Match the partner's English to the levels: the speaking level sets how hard the partner's questions are, the vocabulary level sets word choice, and the grammar level sets sentence structure.`;
