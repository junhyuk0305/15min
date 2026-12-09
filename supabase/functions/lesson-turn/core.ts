// lesson-turn의 모델 호출과 서버 규칙. 핸들러와 평가(evals)가 같은 함수를 쓴다.
import { COACH_COPY } from '../_shared/copy.ts';
import type { Tier } from '../_shared/config.ts';
import type { Ai } from '../_shared/gemini.ts';
import {
  buildHintInput,
  buildOpeningInput,
  buildPlanInput,
  buildRepeatInput,
  buildTurnInput,
  buildVariantInput,
  type CoachModal,
  type Feedback,
  HINT_PROMPT_VERSION,
  HINT_SCHEMA,
  HINT_SYSTEM,
  JUDGE_SYSTEM,
  type HintContext,
  type HintOutput,
  OPENING_SCHEMA,
  OPENING_SYSTEM,
  type OpeningContext,
  type OpeningOutput,
  type Plan,
  PLAN_SCHEMA,
  PLAN_SYSTEM,
  type PlanContext,
  PROMPT_VERSION,
  REPEAT_SCHEMA,
  REPEAT_SYSTEM,
  type RepeatOutput,
  SYSTEM,
  TURN_SCHEMA,
  type TurnContext,
  type TurnOutput,
  VARIANT_SCHEMA,
  VARIANT_SYSTEM,
  type VariantContext,
  type VariantOutput,
  type Verdict,
  withAlreadyAskedTurn,
  withAlreadyAskedVariant,
} from '../_shared/prompts/lesson-turn.ts';
import { charCount, hasHangul, itemAppearsIn, leaksFullAnswer, normalizeBase, sameQuestion, toneProblems } from '../_shared/text.ts';

export const FN = 'lesson-turn';

export const NOT_ENGLISH_NOTE = COACH_COPY.notEnglish;
export const MAX_PARTNER_CHARS = 400;

export type FinalTurn = TurnOutput & { trimmed: string[]; feedback: Feedback | null };

function isKnown(c: Pick<TurnContext, 'knownItems'>, kind: 'word' | 'expression', en: string): boolean {
  const b = normalizeBase(kind, en).toLowerCase();
  return c.knownItems.some((i) => i.kind === kind && i.state !== 'seen' && i.base.toLowerCase() === b);
}

/**
 * 모델 출력에 서버 규칙을 입힌다.
 * - 한글이 섞인 답은 not_english로 고정(코드로 확실히 안다).
 * - natural, not_english, off_topic이면 모달을 없앤다.
 * - 단어는 2개까지. 하루 새 항목 상한을 넘는 새 항목은 잘라낸다.
 * - subsituation_done은 교정 없이(natural) 답했을 때만.
 */
export function finalizeTurn(raw: TurnOutput, c: TurnContext): FinalTurn {
  const out: FinalTurn = { ...raw, trimmed: [], feedback: null };
  if (c.koreanDetected) out.verdict = 'not_english';
  if (out.verdict !== 'needs_correction') {
    out.coach_modal = null;
    out.hidden_correction = null;
  }
  if (out.verdict === 'natural') out.coach_note = null;
  if (out.verdict === 'not_english' && (!out.coach_note || !hasHangul(out.coach_note))) out.coach_note = NOT_ENGLISH_NOTE;
  if (out.verdict !== 'natural') out.subsituation_done = false;

  const target = out.coach_modal?.expression?.en;
  if (out.verdict === 'needs_correction' && target) {
    const key = normalizeBase('expression', target).toLowerCase();
    const taught = c.knownItems.some((i) => i.kind === 'expression'
      && i.state !== undefined && i.state !== 'seen'
      && normalizeBase('expression', i.base).toLowerCase() === key);
    const supported = c.previousFeedback
      && normalizeBase('expression', c.previousFeedback.target).toLowerCase() === key;
    out.feedback = { target: normalizeBase('expression', target), stage: taught && !supported ? 'cue' : 'pattern' };
    if (out.feedback.stage === 'cue') out.coach_modal = null;
  }

  if (out.coach_modal) {
    const b = applyBudget(out.coach_modal, c);
    out.coach_modal = b.modal;
    out.trimmed.push(...b.trimmed);
  }
  // 새 표현 상한으로 패턴을 못 보여 주면 구체적인 단서로 이어 간다.
  if (out.feedback && !out.coach_modal?.expression) out.feedback.stage = 'cue';
  return out;
}

/** 모달에 하루 새 항목 상한을 입힌다. 단어는 2개까지. 상한을 넘는 새 항목은 잘라 trimmed에 남긴다. 교정과 힌트가 같이 쓴다. */
function applyBudget(m: CoachModal, c: Pick<TurnContext, 'knownItems' | 'budget'>): { modal: CoachModal | null; trimmed: string[] } {
  const trimmed: string[] = [];
  let exprLeft = c.budget.expressions;
  let wordsLeft = c.budget.words;
  let expression = m.expression;
  if (expression && !isKnown(c, 'expression', expression.en)) {
    if (exprLeft <= 0) {
      trimmed.push(`expression:${expression.en}`);
      expression = null;
    } else exprLeft--;
  }
  const words = [];
  for (const w of m.words.slice(0, 2)) {
    if (isKnown(c, 'word', w.en)) words.push(w);
    else if (wordsLeft > 0) {
      words.push(w);
      wordsLeft--;
    } else trimmed.push(`word:${w.en}`);
  }
  for (const w of m.words.slice(2)) trimmed.push(`word:${w.en}`);
  return { modal: expression || words.length ? { expression, words } : null, trimmed };
}

export type FinalHint = HintOutput & { trimmed: string[] };

/** 힌트 출력에 교정과 같은 상한 규칙을 입힌다. 새 표현이 잘리면 coach_note(쉬운 풀어 쓰기)만 남는다. */
export function finalizeHint(raw: HintOutput, c: HintContext): FinalHint {
  if (!raw.coach_modal) return { ...raw, trimmed: [] };
  const b = applyBudget(raw.coach_modal, c);
  return { coach_modal: b.modal, coach_note: raw.coach_note, trimmed: b.trimmed };
}

/** 다시 요청해야 하는 힌트 위반. */
export function checkHint(raw: HintOutput, c: HintContext): string[] {
  const e: string[] = [];
  if (!raw.coach_note.trim() || !hasHangul(raw.coach_note)) e.push('coach_note는 한국어 한 문장입니다');
  for (const p of toneProblems(raw.coach_note)) e.push(`coach_note 말투: ${p}`);
  const m = raw.coach_modal;
  if (!m?.expression && c.budget.expressions > 0) e.push('새 표현을 가르칠 수 있으면 coach_modal.expression이 하나 있어야 합니다');
  if (m?.expression) {
    if (hasHangul(m.expression.en) || !m.expression.en.trim()) e.push('expression.en은 영어 패턴입니다');
    if (!hasHangul(m.expression.ko)) e.push('expression.ko는 한국어 뜻입니다');
    for (const p of toneProblems(m.expression.note)) e.push(`expression.note 말투: ${p}`);
  }
  for (const w of m?.words ?? []) {
    if (hasHangul(w.en) || !w.en.trim()) e.push('words.en은 영어 낱말입니다');
    if (!hasHangul(w.ko)) e.push('words.ko는 한국어 뜻입니다');
    for (const p of toneProblems(w.note)) e.push(`word.note 말투: ${p}`);
  }
  return e;
}

export async function runHint(ai: Ai, c: HintContext): Promise<FinalHint> {
  const raw = await ai.generate<HintOutput>({
    fn: FN,
    promptId: 'lesson-hint',
    promptVersion: HINT_PROMPT_VERSION,
    tier: 'main',
    system: HINT_SYSTEM,
    input: buildHintInput(c),
    schema: HINT_SCHEMA,
    context: c,
    check: (r) => checkHint(r, c),
  });
  return finalizeHint(raw, c);
}

/** 모달에서 화면에 보이는 글. */
export function modalTexts(m: CoachModal | null, note: string | null): string[] {
  const out: string[] = [];
  if (m?.expression) out.push(m.expression.en, m.expression.ko, m.expression.note);
  for (const w of m?.words ?? []) out.push(w.en, w.ko, w.note);
  if (note) out.push(note);
  return out;
}

/** 다시 요청해야 하는 위반. raw는 상한 자르기 전, f는 서버 규칙을 입힌 뒤. */
export function checkTurn(raw: TurnOutput, f: FinalTurn, _c: TurnContext): string[] {
  const e: string[] = [];
  // 2026-12-09: 대안 대사는 여기서 보지 않는다. 규칙을 어긴 대안은 다시 요청하지 않고 고르기에서 뺀다(usableAlternative)
  e.push(...checkEnglishLine(f.partner, 'partner'));
  if (f.coach_note) for (const p of toneProblems(f.coach_note)) e.push(`coach_note 말투: ${p}`);
  // 2026-12-08: 같은 질문 반복은 여기서 보지 않는다. 턴을 만든 뒤 반복 판정(judgeRepeats)이 오늘 전부와 비교한다
  if (f.verdict === 'needs_correction') {
    if (!raw.coach_modal?.expression) e.push('needs_correction에는 coach_modal.expression이 하나 있어야 합니다');
    if (!raw.hidden_correction?.trim()) e.push('needs_correction에는 hidden_correction이 있어야 합니다');
    if (f.feedback?.stage === 'cue' && (!f.coach_note?.trim() || !hasHangul(f.coach_note))) {
      e.push('단서 단계에는 카드 없이도 이해되는 한국어 coach_note가 있어야 합니다');
    }
    if (f.feedback?.stage === 'cue' && itemAppearsIn('expression', f.feedback.target, f.coach_note ?? '')) {
      e.push('단서 단계 coach_note에 목표 패턴을 주지 않습니다. 오류 위치와 규칙만 짚습니다');
    }
    const m = raw.coach_modal;
    if (m?.expression) {
      if (hasHangul(m.expression.en) || !m.expression.en.trim()) e.push('expression.en은 영어 패턴입니다');
      if (!hasHangul(m.expression.ko)) e.push('expression.ko는 한국어 뜻입니다');
      for (const p of toneProblems(m.expression.note)) e.push(`expression.note 말투: ${p}`);
    }
    for (const w of m?.words ?? []) {
      if (hasHangul(w.en) || !w.en.trim()) e.push('words.en은 영어 낱말입니다');
      if (!hasHangul(w.ko)) e.push('words.ko는 한국어 뜻입니다');
      for (const p of toneProblems(w.note)) e.push(`word.note 말투: ${p}`);
    }
    if (leaksFullAnswer([...modalTexts(raw.coach_modal, raw.coach_note), f.partner], raw.hidden_correction)) {
      e.push('모달, 코치 안내 또는 상대 대사에 교정된 문장 전체가 들어갔습니다. 패턴만 가르칩니다');
    }
  }
  return e;
}

/**
 * 반복 비교 방법(기획안 6절, 평가로 고른다). code: 낱말 겹침 0.7, light: LIGHT 판정, both: 코드가 거르고 남은 후보만 LIGHT.
 * 2026-12-08 기본은 light. 실측 반복 4건이 말만 바꾼 질문이라 낱말 겹침으로는 못 잡았다.
 */
export type RepeatCheck = 'code' | 'light' | 'both';
/** 반복 판정에 넣는 오늘 상대 대사 수 상한(판정 입력 길이 상한) */
const MAX_TODAY_LINES = 20;
const CODE_REASON = 'It uses almost the same words as an earlier question.';

export type RepeatJudgment = { repeats: boolean[]; invites: boolean[]; reason: string; earlier: string[] };

/**
 * 후보마다 오늘 앞 상대 대사와 같은 것을 묻나(판정 1회). 판정이 실패하면 코드 결과만 쓰고(light는 모두 반복 아님) 학습 흐름을 끊지 않는다.
 * 2026-12-09: 교정 턴은 목표(target)를 같이 넘겨 같은 결정의 새 대상을 반복으로 보지 않게 하고, 목표 형태를 부르는 후보(invites)를 받는다.
 */
export async function judgeRepeats(ai: Ai, candidates: string[], today: string[], mode: RepeatCheck, target: Feedback | null = null): Promise<RepeatJudgment> {
  const earlier = today.slice(-MAX_TODAY_LINES);
  const code = candidates.map((x) => mode !== 'light' && earlier.some((p) => sameQuestion(x, p)));
  const coded = { repeats: code, invites: candidates.map(() => false), reason: code.some(Boolean) ? CODE_REASON : '', earlier };
  const survivors = candidates.filter((_, i) => !code[i]);
  if (earlier.length === 0 || mode === 'code' || survivors.length === 0) return coded;
  try {
    const r = await ai.generate<RepeatOutput>({
      fn: FN,
      promptId: 'lesson-repeat',
      promptVersion: PROMPT_VERSION,
      tier: 'light',
      system: REPEAT_SYSTEM,
      input: buildRepeatInput({ candidates: survivors, earlier, target }),
      schema: REPEAT_SCHEMA,
      context: { candidates: survivors, earlier, target },
      check: (x) =>
        x.repeats.length === survivors.length && x.invites_target.length === survivors.length
          ? []
          : [`repeats와 invites_target은 후보마다 하나씩 ${survivors.length}개입니다`],
    });
    let k = 0;
    const repeats: boolean[] = [];
    const invites: boolean[] = [];
    for (const hit of code) {
      if (hit) {
        repeats.push(true);
        invites.push(false);
      } else {
        repeats.push(r.repeats[k]);
        invites.push(r.invites_target[k++]);
      }
    }
    return { repeats, invites, reason: r.reason || coded.reason, earlier };
  } catch (e) {
    console.error('repeat judge failed', e instanceof Error ? e.message : String(e));
    return coded;
  }
}

const AUX_START = /^(do|does|did|is|are|am|was|were|would|can|could|will|should|shall|may|might|have|has|had)\b/i;

/** 마지막 질문이 조동사로 시작하는 닫힌 질문인가. "or"가 있어도 닫힌 질문으로 본다. 앞의 "Sure," 같은 말은 뺀다. */
export function closedQuestion(line: string): boolean {
  const q = line.split(/(?<=[.!?])\s+/).filter((x) => x.trim().endsWith('?')).at(-1);
  return !!q && AUX_START.test(q.trim().replace(/^[A-Za-z' ]{1,20},\s*/, ''));
}

/**
 * 후보 고르기(2026-12-09). 교정 턴은 목표 형태를 직접 말한 후보와 닫힌 질문을 뒤로 민다(다시 요청하지 않고 순서만).
 * 앞 묶음부터 겹치지 않으면서 목표 형태를 부르는 후보, 없으면 겹치지 않는 첫 후보. -1이면 모두 겹친다.
 */
function choose(candidates: string[], j: RepeatJudgment, target: Feedback | null): { i: number; invites: boolean } {
  const all = candidates.map((_, i) => i);
  const back = (i: number) => !!target && (itemAppearsIn('expression', target.target, candidates[i]) || closedQuestion(candidates[i]));
  for (const group of [all.filter((i) => !back(i)), all.filter(back)]) {
    const inviting = group.find((i) => !j.repeats[i] && j.invites[i]);
    if (inviting !== undefined) return { i: inviting, invites: true };
    const fresh = group.find((i) => !j.repeats[i]);
    if (fresh !== undefined) return { i: fresh, invites: false };
  }
  return { i: -1, invites: false };
}

/**
 * 고를 수 있는 대안인가(2026-12-09). 평가에서 대안 하나가 교정 문장을 흘려도 MAIN 턴 전체를 다시 요청해 p95가 18초를 넘었다.
 * 영어 한 줄 규칙을 어기거나, 교정 문장을 흘리거나, 목표 형태를 직접 말한 대안은 다시 요청하지 않고 뺀다.
 */
function usableAlternative(line: string, t: FinalTurn): boolean {
  if (checkEnglishLine(line, 'partner_alternatives').length) return false;
  if (t.verdict !== 'needs_correction') return true;
  return !leaksFullAnswer([line], t.hidden_correction) && !(t.feedback && itemAppearsIn('expression', t.feedback.target, line));
}

const PICKS = ['partner', 'alt1', 'alt2'] as const;
/** chosen: 쓴 후보. regen-은 셋 다 겹쳐 MAIN이 다시 생성한 턴의 후보 */
export type Chosen = (typeof PICKS)[number] | `regen-${(typeof PICKS)[number]}`;
/** invitesTarget: 판정이 목표 형태를 부른다고 본 후보를 골랐나. repeatSkipped: not_english, off_topic이라 판정하지 않았나 */
export type TurnResult = FinalTurn & { chosen: Chosen; invitesTarget: boolean; repeatSkipped: boolean; repeatUnresolved: boolean };

/** 같은 질문을 다시 묻는 것이 맞는 판정. 반복 판정과 다시 생성을 하지 않는다(2026-12-09 평가: 다시 생성 18건 중 13건). */
const ASK_AGAIN: Verdict[] = ['not_english', 'off_topic'];

/**
 * 턴은 LIGHT가 먼저 판정한다. 교정이 필요 없으면 그 답을 쓰고, 교정이 필요하면 MAIN이 처음부터 다시 쓴다.
 * 평가(2026-10-28)에서 LIGHT의 판정은 MAIN과 같았지만 교정 내용(단서, 패턴 단계, 다음 질문)은 약했다.
 * 그래서 LIGHT의 교정 출력은 검사하지 않고 버린다(재요청 비용을 쓰지 않는다).
 * 2026-12-09: 턴은 상대 대사 후보 3개를 낸다. natural과 needs_correction은 판정 1회로 오늘 질문과 겹치지 않는 후보를 고른다(choose).
 * 셋 다 겹치면 MAIN이 already_asked를 받고 턴 전체를 한 번 다시 생성한다. 판정은 MAIN 것을 그대로 쓴다.
 * 새 후보도 모두 겹치면 새 partner를 쓰고, 다시 생성이 실패하면 원래 partner를 쓴다. 둘 다 repeat_unresolved를 남긴다.
 * (턴 전체 2번 다시 만들기는 p95 13.40초, LIGHT 한 줄 다시 쓰기는 단서 불일치가 늘어 뺐다. 평가 2026-12-09)
 */
export async function runTurn(
  ai: Ai,
  c: TurnContext,
  opts: { repeatCheck?: RepeatCheck; onVerdict?: (f: FinalTurn) => void } = {},
): Promise<TurnResult> {
  const corrects = (r: TurnOutput) => finalizeTurn(r, c).verdict === 'needs_correction';
  const request = (tier: Tier, system: string, input: string, check: (r: TurnOutput) => string[]) =>
    ai.generate<TurnOutput>({
      fn: FN,
      promptId: 'lesson-turn',
      promptVersion: PROMPT_VERSION,
      tier,
      system,
      input,
      schema: TURN_SCHEMA,
      context: c,
      check,
    });
  const full = (r: TurnOutput) => checkTurn(r, finalizeTurn(r, c), c);
  const first = await request('light', JUDGE_SYSTEM, buildTurnInput(c), (r) => (corrects(r) ? [] : full(r)));
  const f = corrects(first) ? finalizeTurn(await request('main', SYSTEM, buildTurnInput(c), full), c) : finalizeTurn(first, c);
  // 판정이 정해졌다. 핸들러가 이것을 보고 상황을 끝내는 턴이면 새 상황 생성을 반복 판정과 겹쳐 시작한다(2026-12-09 응답 시간)
  opts.onVerdict?.(f);
  const base = { invitesTarget: false, repeatSkipped: false, repeatUnresolved: false };
  if (ASK_AGAIN.includes(f.verdict)) return { ...f, ...base, chosen: 'partner', repeatSkipped: true };

  const mode = opts.repeatCheck ?? 'light';
  const today = c.todayPartner ?? [];
  const pick = async (t: FinalTurn) => {
    // 후보 번호(0 partner, 1과 2 대안)를 지키며 쓸 수 없는 대안을 뺀다
    const slots = [0, 1, 2].filter((k) => k === 0 || usableAlternative(t.partner_alternatives[k - 1] ?? '', t));
    const candidates = slots.map((k) => (k === 0 ? t.partner : t.partner_alternatives[k - 1]));
    const target = t.verdict === 'needs_correction' ? t.feedback : null;
    const j = await judgeRepeats(ai, candidates, today, mode, target);
    const c2 = choose(candidates, j, target);
    return { j, i: c2.i, invites: c2.invites, line: candidates[c2.i], slot: PICKS[slots[c2.i]] };
  };
  const a = await pick(f);
  if (a.i >= 0) return { ...f, ...base, partner: a.line, chosen: a.slot, invitesTarget: a.invites };
  let g: FinalTurn;
  try {
    g = finalizeTurn(await request('main', SYSTEM, withAlreadyAskedTurn(buildTurnInput(c), a.j.earlier, a.j.reason), full), c);
  } catch (e) {
    console.error('repeat_unresolved', FN, 'regeneration failed', e instanceof Error ? e.message : String(e));
    return { ...f, ...base, chosen: 'partner', repeatUnresolved: true };
  }
  const b = await pick(g);
  if (b.i >= 0) return { ...g, ...base, partner: b.line, chosen: `regen-${b.slot}`, invitesTarget: b.invites };
  console.error('repeat_unresolved', FN, b.j.reason);
  return { ...g, ...base, chosen: 'regen-partner', repeatUnresolved: true };
}

export function checkEnglishLine(s: string, what: string): string[] {
  const e: string[] = [];
  if (!s.trim()) e.push(`${what}가 비었습니다`);
  if (hasHangul(s)) e.push(`${what}에 한국어가 있습니다. 영어만 씁니다`);
  if (charCount(s) > MAX_PARTNER_CHARS) e.push(`${what}가 너무 깁니다`);
  return e;
}

// 첫마디는 영어 한두 줄이라 LIGHT로 충분하다(2026-10-28 MAIN과 나란히 비교). 변형 에피소드와 회고는 LIGHT가 규칙을 못 지켜 MAIN에 둔다.
export function runOpening(ai: Ai, c: OpeningContext): Promise<OpeningOutput> {
  return ai.generate<OpeningOutput>({
    fn: FN,
    promptId: 'lesson-opening',
    promptVersion: PROMPT_VERSION,
    tier: 'light',
    system: OPENING_SYSTEM,
    input: buildOpeningInput(c),
    schema: OPENING_SCHEMA,
    context: c,
    check: (r) => checkEnglishLine(r.partner, 'partner'),
  });
}

/** 계획 카드 검사. title은 짧은 한국어, intro는 80자 이하 한국어(2026-12-08). 영어 문장(모범 답안)을 넣지 않는다. */
export function checkPlan(r: Plan): string[] {
  const e: string[] = [];
  if (!hasHangul(r.title) || charCount(r.title) > 20) e.push(`title은 20자 이하 한국어입니다: ${r.title}`);
  if (!hasHangul(r.intro) || charCount(r.intro) > 80) e.push(`intro는 80자 이하 한국어입니다: ${r.intro}`);
  if (/[A-Za-z]{3,}\s+[A-Za-z]{3,}/.test(r.intro)) e.push(`intro에 영어 문장을 넣지 않습니다: ${r.intro}`);
  for (const p of toneProblems(r.intro)) e.push(`intro 말투: ${p}`);
  return e;
}

export function runPlan(ai: Ai, c: PlanContext): Promise<Plan> {
  return ai.generate<Plan>({
    fn: FN,
    promptId: 'lesson-plan',
    promptVersion: PROMPT_VERSION,
    tier: 'light',
    system: PLAN_SYSTEM,
    input: buildPlanInput(c),
    schema: PLAN_SCHEMA,
    context: c,
    check: checkPlan,
  });
}

export function checkVariant(r: VariantOutput): string[] {
  const e = [...checkEnglishLine(r.opening, 'opening'), ...checkPlan(r)];
  const seen = new Set<string>();
  for (const s of r.subsituations) {
    if (!hasHangul(s) || charCount(s) > 20) e.push(`하위 상황 이름은 짧은 한국어입니다: ${s}`);
    if (seen.has(s)) e.push(`하위 상황이 겹칩니다: ${s}`);
    seen.add(s);
  }
  return e;
}

/**
 * 새 상황. 2026-12-08: 첫마디가 오늘 앞 상대 대사와 같은 것을 물으면 한 번만 다시 만든다. 그래도 걸리면 다시 만든 것을 쓴다.
 * todayPartner는 Promise여도 된다. 생성은 바로 시작하고 반복 판정 직전에 기다린다(턴의 닫는 말이 정해지기 전에 시작할 때).
 */
export async function runVariant(
  ai: Ai,
  c: VariantContext,
  todayPartner: string[] | Promise<string[]> = [],
  repeatCheck: RepeatCheck = 'light',
): Promise<VariantOutput> {
  const request = (input: string) =>
    ai.generate<VariantOutput>({
      fn: FN,
      promptId: 'lesson-variant',
      promptVersion: PROMPT_VERSION,
      tier: 'main',
      system: VARIANT_SYSTEM,
      input,
      schema: VARIANT_SCHEMA,
      context: c,
      check: checkVariant,
    });
  const v = await request(buildVariantInput(c));
  const today = await todayPartner;
  const hit = await judgeRepeats(ai, [v.opening], today, repeatCheck);
  if (!hit.repeats[0]) return v;
  let again: VariantOutput;
  try {
    again = await request(withAlreadyAskedVariant(buildVariantInput(c), hit.earlier, hit.reason));
  } catch (e) {
    console.error('repeat_unresolved', FN, 'variant', e instanceof Error ? e.message : String(e));
    return v;
  }
  if ((await judgeRepeats(ai, [again.opening], today, repeatCheck)).repeats[0]) console.error('repeat_unresolved', FN, 'variant', hit.reason);
  return again;
}
