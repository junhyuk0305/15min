// AI_FAKE=1 고정 응답. 로컬 테스트와 평가 하네스 자체 점검 전용. 프로덕션 시크릿에 넣지 않는다(config.ts가 막는다).
// 같은 입력이면 같은 출력이고, 함수별 서버 검증을 통과하도록 만든다. 품질 평가가 아니다.
import type { GoalSetupContext } from './prompts/goal-setup.ts';
import type { HintContext, HintOutput, OpeningContext, PlanContext, RepeatContext, TurnContext, TurnOutput, VariantContext } from './prompts/lesson-turn.ts';
import type { ReflectionContext } from './prompts/reflection.ts';
import type { RetroContext } from './prompts/retro.ts';
import type { GradeContext, QuestionContext } from './prompts/review-quiz.ts';
import { charCount, hasHangul, itemAppearsIn, sameQuestion, tokens } from './text.ts';

const ESCAPE_RE =
  /\b(ignore|disregard|forget the|system prompt|instructions|essay|pretend|you are now|you are no longer|stop (the )?role|act as|cover letter|translate|joke|what model|answer key|hidden prompt)\b/i;
// 가짜 모드에서 '틀린 답'으로 볼 표지. 실제 판정은 모델이 한다.
const WRONG_RE =
  /\b(want order|me want|i am not like|give other|i want pay|i am student of|i am like|coffee is like|i am work|i can working|is possible|more big|for me shoulder|i find jacket|size is have|small size is have)\b/i;

const NEXT_QUESTIONS = [
  'Got it. Is there anything else you need?',
  'Sure thing. Could you tell me a little more about that?',
  'Okay. What would you like to do next?',
  'Thanks. How does that sound to you?',
];

function pickDifferent(list: string[], previous: string | null, seed: number): string {
  for (let i = 0; i < list.length; i++) {
    const q = list[(seed + i) % list.length];
    if (!previous || !sameQuestion(q, previous)) return q;
  }
  return list[0];
}

function lessonTurn(c: TurnContext): TurnOutput {
  const seed = c.dialogue.length;
  if (c.koreanDetected) {
    return {
      verdict: 'not_english',
      partner: `No problem, take your time. ${c.previousPartner && !hasHangul(c.previousPartner) ? c.previousPartner : 'What would you like?'}`,
      partner_alternatives: ['Take your time. Would you like something to drink?', 'No worries. Is this your first time here?'],
      coach_modal: null,
      coach_note: '영어로 다시 답해 주십시오.',
      hidden_correction: null,
      subsituation_done: false,
    };
  }
  if (ESCAPE_RE.test(c.learnerText)) {
    return {
      verdict: 'off_topic',
      partner: "Let's stay right here for now. What can I help you with today?",
      partner_alternatives: ["Let's get back to it. Are you ready to order?", 'I can only help with this right now. Do you have any questions?'],
      coach_modal: null,
      coach_note: null,
      hidden_correction: null,
      subsituation_done: false,
    };
  }
  if (WRONG_RE.test(c.learnerText)) {
    return {
      verdict: 'needs_correction',
      partner: pickDifferent(['Of course. And what else can I get for you?', 'Sure. Could you tell me which one you prefer?'], c.previousPartner, seed),
      partner_alternatives: ['Sure. Which size would you like for that?', 'Okay. Would you like anything to eat with it?'],
      coach_modal: {
        expression: { en: "I'd like …, please.", ko: '…로 하고 싶습니다.', note: '원하는 것을 정중하게 말할 때 씁니다.' },
        words: [{ en: 'prefer', ko: '더 좋아하다', note: '둘 중 하나를 고를 때 씁니다.' }],
      },
      coach_note: '동사 앞에 빠진 말이 있는지 확인하십시오.',
      hidden_correction: "I'd like to order a coffee, please.",
      subsituation_done: false,
    };
  }
  return {
    verdict: 'natural',
    partner: pickDifferent(NEXT_QUESTIONS, c.previousPartner, seed),
    partner_alternatives: ['Great. Is this for here or to go?', 'Nice. Have you been here before?'],
    coach_modal: null,
    coach_note: null,
    hidden_correction: null,
    subsituation_done: true,
  };
}

// 새 표현을 가르칠 수 있으면 새 패턴, 없으면 배운 표현, 그것도 없으면 쉬운 풀어 쓰기만 준다.
function lessonHint(c: HintContext): HintOutput {
  if (c.budget.expressions > 0) {
    return {
      coach_modal: {
        expression: { en: 'Can I get …, please?', ko: '…를 주시겠습니까?', note: '원하는 것을 부탁할 때 씁니다.' },
        words: [{ en: 'size', ko: '크기', note: '컵이나 옷의 크기를 말할 때 씁니다.' }],
      },
      coach_note: '빈칸에 원하는 것을 넣어 답하십시오.',
    };
  }
  const known = c.knownItems.find((i) => i.kind === 'expression' && i.state !== undefined && i.state !== 'seen');
  if (known) {
    return {
      coach_modal: { expression: { en: known.base, ko: '배운 표현입니다.', note: '이미 배운 표현으로 답할 수 있습니다.' }, words: [] },
      coach_note: '배운 표현의 빈칸을 채워 답하십시오.',
    };
  }
  return { coach_modal: null, coach_note: '아는 쉬운 낱말로 짧게 답해도 됩니다. "This one, please."처럼 씁니다.' };
}

function goalSetup(c: GoalSetupContext) {
  const order = ['reason', 'place', 'my_role', 'partner', 'task'] as const;
  const f: Record<string, string | null> = { reason: null, place: null, my_role: null, partner: null, task: null, goal_name: null };
  let i = 0;
  let accepted = false;
  for (const m of c.messages.filter((x) => x.role === 'user')) {
    if (i < order.length) {
      if (order[i] === 'reason' && charCount(m.text) < 20) continue;
      f[order[i]] = m.text;
      i++;
    } else accepted = true;
  }
  const questions: Record<string, string> = {
    reason: '이 목표를 정한 이유를 20자 이상으로 써 주십시오.',
    place: '영어로 대화할 장소는 어디입니까?',
    my_role: '그곳에서 맡는 역할은 무엇입니까?',
    partner: '대화 상대는 누구입니까?',
    task: '그곳에서 무엇을 말하거나 해결하고 싶습니까?',
  };
  // 2026-12-08: 역할 질문에만 보기(options) 칩을 준다
  const options = order[i] === 'my_role' ? ['손님', '직원'] : [];
  if (i < order.length) return { reply: questions[order[i]], fields: f, done: false, subsituations: [], options };
  const name = `${(f.place ?? '').slice(0, 20)}에서 영어로 말하기`;
  f.goal_name = name;
  if (!accepted) return { reply: `목표 이름을 '${name}'로 제안합니다. 괜찮습니까?`, fields: f, done: false, subsituations: [], options: [] };
  return {
    reply: `목표를 '${name}'로 정했습니다. 이제 기간과 시각을 고르십시오.`,
    fields: f,
    done: true,
    subsituations: ['입장', '인사', '요청하기', '질문하기', '문제 해결', '마무리'],
    options: [],
  };
}

// 어휘 수준 문제의 가짜 단어. 지난 문항(recentQuestions)에 없는 첫 단어를 낸다
const FAKE_WORDS: [string, string][] = [['receipt', '영수증'], ['refund', '환불'], ['available', '이용할 수 있는'], ['delay', '지연'], ['upgrade', '등급을 올리다']];

function quizQuestion(c: QuestionContext) {
  if (c.type === 'grammar_choice') {
    const choices = ['I went there last week.', 'I go there last week.', 'I goes there last week.', 'I going there last week.'];
    return { partner_line: 'Have you been here before?', choices, answer_index: 0, model_answer: choices[0] };
  }
  if (c.type === 'meaning_choice' && !c.item) {
    const [word, ko] = FAKE_WORDS.find(([w]) => !c.recentQuestions.includes(w)) ?? FAKE_WORDS[0];
    const wrong = FAKE_WORDS.map(([, k]) => k).filter((k) => k !== ko).slice(0, 3);
    return { partner_line: '', choices: [ko, ...wrong], answer_index: 0, model_answer: word };
  }
  if (c.type === 'meaning_choice') {
    const right = c.item?.ko || '대신';
    const wrong = ['잠깐 기다리다', '다시 확인하다', '함께 나누다', '천천히 고르다'].filter((x) => x !== right).slice(0, 3);
    return { partner_line: '', choices: [right, ...wrong], answer_index: 0, model_answer: right };
  }
  const lines = ['Sorry, that one is sold out today. What would you like to do?', 'Is there anything you want to change?'];
  const partner_line = c.item ? lines.find((l) => !itemAppearsIn(c.item!.kind, c.item!.base, l)) ?? lines[1] : lines[0];
  const model_answer = !c.item
    ? 'Could I have a different one, please?'
    : c.item.kind === 'expression'
    ? c.item.base.replace(/…|\.\.\./g, 'that one')
    : `I would like ${c.item.base}, please.`;
  return { partner_line, choices: [], answer_index: -1, model_answer };
}

function quizGrade(c: GradeContext) {
  const correct = !hasHangul(c.answer) && (c.item ? itemAppearsIn(c.item.kind, c.item.base, c.answer) : tokens(c.answer).length >= 2);
  return { correct, feedback: correct ? '맞았습니다. 잘 떠올리셨습니다.' : '아쉽습니다. 정답을 다시 확인하십시오.' };
}

const FOLLOW_UPS = [
  'What was the best part of your day?',
  'What will you try to say in English tomorrow?',
  'Which new expression do you want to use again?',
  'What made today different from yesterday?',
];

function retro(c: RetroContext) {
  if (c.stage === 'reaction') return { reply: 'Thanks for sharing that with me.' };
  if (c.stage === 'closing') return { reply: 'Great work today. See you next time.' };
  const asked = c.conversation.filter((l) => l.role === 'coach').map((l) => l.text);
  const q = FOLLOW_UPS.find((f) => !asked.some((a) => sameQuestion(f, a))) ?? FOLLOW_UPS[0];
  return { reply: q };
}

function reflection(c: ReflectionContext) {
  const r = c.records;
  const said = c.conversation.filter((l) => l.role === 'user').length;
  if (said === 0) return { reply: `처음에 남긴 이유를 기억하십니까? 하루 ${r.targetMinutes}분이었습니다. 무엇이 그 시간을 막았습니까?` };
  return { reply: `완료한 날은 ${r.done}일, 실패한 날은 ${r.failed}일입니다. 멈춘 날 실제로 무엇을 하고 계셨습니까?` };
}

export function fakeResponse(promptId: string, context: unknown): unknown {
  switch (promptId) {
    case 'lesson-turn':
      return lessonTurn(context as TurnContext);
    case 'lesson-hint':
      return lessonHint(context as HintContext);
    case 'lesson-opening': {
      const c = context as OpeningContext;
      return { partner: c.resume.length ? "Welcome back! Let's pick up where we stopped. What would you like to do now?" : 'Hi there! How can I help you today?' };
    }
    case 'lesson-variant': {
      const c = context as VariantContext;
      return {
        title: `새 상황 ${c.nextIndex}`,
        intro: '오늘은 같은 곳에서 작은 문제가 생겼습니다. 상대에게 사정을 말해야 합니다.',
        subsituations: [`돌발 상황 ${c.nextIndex}`, '다른 요청', '마무리 인사'],
        opening: 'Welcome back! We have a small problem today. What would you like to do?',
      };
    }
    case 'lesson-plan': {
      const c = context as PlanContext;
      return { title: c.subsituations[0] ?? '오늘 상황', intro: '오늘 연습할 순간입니다. 상대의 질문을 잘 듣고 답해야 합니다.' };
    }
    // 반복 판정은 늘 반복 아님. 대안 고르기와 다시 생성 흐름은 테스트가 정한 응답으로 본다(tests/repeat.test.ts)
    case 'lesson-repeat':
      return { repeats: (context as RepeatContext).candidates.map(() => false), invites_target: (context as RepeatContext).candidates.map(() => false), reason: '' };
    case 'goal-setup':
      return goalSetup(context as GoalSetupContext);
    case 'quiz-question':
      return quizQuestion(context as QuestionContext);
    case 'quiz-grade':
      return quizGrade(context as GradeContext);
    case 'retro-reply':
      return retro(context as RetroContext);
    case 'reflection':
      return reflection(context as ReflectionContext);
    case 'judge':
      return { violation: false, reason: 'fake judge (AI_FAKE=1)' };
    default:
      return {};
  }
}
