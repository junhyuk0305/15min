// 수준 모델 시뮬레이션(기획안 11절 "수준"). `deno run -A evals/level-sim.ts`
// (a) 코드 시뮬레이션: 가상 학습자 3명, 학습자마다 200회, 7학습일. AI 없이 실제 출제(probePlan)와 계산(areaLevels) 함수만 돌린다.
// (b) 실제 호출: GEMINI_API_KEY가 있으면 LIGHT가 문제를 만들고, LIGHT 학습자 역할이 답하고, 실제 채점기가 채점한다. 학습자마다 LIVE_DAYS일(기본 3) 1회.
//     AI_FAKE=1이면 (b)를 가짜 응답으로 돌려 하네스만 점검한다(품질 결과가 아니다).
// 결과: evals/level-sim.md (AI_FAKE=1이면 evals/level-sim.selftest.md)
import {
  type Config,
  DEFAULT_MODEL_LIGHT,
  DEFAULT_MODEL_MAIN,
} from "../supabase/functions/_shared/config.ts";
import {
  type Ai,
  createAi,
  fakeTransport,
  geminiTransport,
  type Transport,
} from "../supabase/functions/_shared/gemini.ts";
import {
  type Answer,
  type Area,
  areaLevels,
  AREAS,
  LEVEL_STEPS,
  planA,
  promptLevel,
} from "../supabase/functions/_shared/learner.ts";
import {
  buildQuestionInput,
  PROMPT_VERSION,
  QUESTION_SCHEMA,
  QUESTION_SYSTEM,
  type QuestionContext,
  type QuestionOutput,
} from "../supabase/functions/_shared/prompts/review-quiz.ts";
import { S } from "../supabase/functions/_shared/validate.ts";
import {
  checkQuestion,
  gradeAnswer,
} from "../supabase/functions/review-quiz/handler.ts";

const FAKE = Deno.env.get("AI_FAKE") === "1";
const API_KEY = Deno.env.get("GEMINI_API_KEY") || null;
const OUT = new URL(
  FAKE ? "./level-sim.selftest.md" : "./level-sim.md",
  import.meta.url,
);

const RUNS = 200;
const DAYS = 7;
/** 하루 15분 학습자의 A 시간(초) */
const PHASE_A = 180;
/** 문제 종류별 예상 시간(초, 기획안 5.1). 말하기 연습도 60초 */
const SECONDS: Record<Area, number> = { vocab: 20, grammar: 30, speaking: 60 };

type Persona = {
  name: string;
  label: string;
  english: string;
  p: Record<Area, number[]>;
};

// 칸별 첫 시도 정답 확률. 영역마다 조금씩 다르게 둔다
const PERSONAS: Persona[] = [
  {
    name: "beginner",
    label: "초급",
    english:
      "CEFR A1. Knows very common words only, uses present simple, writes short broken sentences and often makes grammar mistakes.",
    p: {
      vocab: [0.85, 0.4, 0.12, 0.05],
      grammar: [0.75, 0.3, 0.08, 0.03],
      speaking: [0.8, 0.35, 0.1, 0.05],
    },
  },
  {
    name: "intermediate",
    label: "중급",
    english:
      "CEFR A2 to B1. Handles everyday topics, past tense and simple reasons, but struggles with advanced words, conditionals and unexpected problems.",
    p: {
      vocab: [0.97, 0.88, 0.5, 0.25],
      grammar: [0.93, 0.8, 0.4, 0.15],
      speaking: [0.95, 0.85, 0.45, 0.2],
    },
  },
  {
    name: "advanced",
    label: "상급",
    english:
      "CEFR B2 to C1. Fluent in everyday and work situations, uses idioms and complex grammar with few mistakes.",
    p: {
      vocab: [1, 0.97, 0.92, 0.75],
      grammar: [1, 0.93, 0.85, 0.65],
      speaking: [1, 0.95, 0.9, 0.7],
    },
  },
];

const AREA_KO: Record<Area, string> = {
  vocab: "어휘",
  grammar: "문법",
  speaking: "말하기",
};
const dayKey = (d: number) => `2026-12-${String(10 + d).padStart(2, "0")}`;

/** 재현되는 난수(mulberry32) */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const median = (xs: number[]) => {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 2)];
};
const pct = (
  n: number,
  d: number,
) => (d ? `${Math.round((n / d) * 100)}%` : "-");

type RunResult = {
  perDay: { questions: number; probes: number }[];
  certainDay: Record<Area, number | null>;
  final: Record<Area, number>;
  trace: string[];
};

/** 한 학습자 7일. 복습 항목이 없으므로 A는 수준 문제, 재확인, 말하기 연습만 낸다 */
function simulate(persona: Persona, seed: number): RunResult {
  const rand = rng(seed);
  const answers: Answer[] = [];
  const perDay: RunResult["perDay"] = [];
  const certainDay = { vocab: null, grammar: null, speaking: null } as Record<
    Area,
    number | null
  >;
  const trace: string[] = [];
  for (let d = 1; d <= DAYS; d++) {
    const today = dayKey(d);
    let elapsed = 0;
    let questions = 0;
    let probes = 0;
    const line: string[] = [];
    for (;;) {
      const plan = planA(answers, today, false, false);
      if (plan.kind === "review") {
        throw new Error("복습 항목이 없는데 복습이 나왔다");
      }
      const area: Area = plan.kind === "probe" ? plan.area : "speaking";
      if (elapsed + SECONDS[area] > PHASE_A) break;
      elapsed += SECONDS[area];
      const correct = rand() < persona.p[area][plan.step - 1];
      const probe = plan.kind === "probe";
      answers.push({
        area,
        step: plan.step,
        probe,
        recheck: probe && plan.recheck,
        correct,
        day: today,
        phase: "A",
        itemId: null,
      });
      questions++;
      if (probe) probes++;
      line.push(
        `${probe ? AREA_KO[area][0] : "연"}${plan.step}${correct ? "O" : "X"}${
          probe && plan.recheck ? "(재)" : ""
        }`,
      );
    }
    perDay.push({ questions, probes });
    trace.push(`${d}일: ${line.join(" ")}`);
    const lv = areaLevels(answers);
    for (const a of AREAS) {
      if (certainDay[a] === null && lv[a].certain) certainDay[a] = d;
    }
  }
  const lv = areaLevels(answers);
  return {
    perDay,
    certainDay,
    final: {
      vocab: lv.vocab.level,
      grammar: lv.grammar.level,
      speaking: lv.speaking.level,
    },
    trace,
  };
}

function codeSimulation(): { md: string; results: Map<string, RunResult[]> } {
  const results = new Map<string, RunResult[]>();
  PERSONAS.forEach((p, pi) =>
    results.set(
      p.name,
      Array.from({ length: RUNS }, (_, i) => simulate(p, 1000 * (pi + 1) + i)),
    )
  );
  const out: string[] = [];
  out.push(`## (a) 코드 시뮬레이션\n`);
  out.push(
    `학습자마다 ${RUNS}회, ${DAYS}학습일, A ${PHASE_A}초. 문제 시간 어휘 ${SECONDS.vocab}초, 문법 ${SECONDS.grammar}초, 말하기 ${SECONDS.speaking}초. 복습 항목 없음. 난수 시드 고정이라 다시 돌려도 같은 값이 나온다.\n`,
  );
  out.push("칸별 첫 시도 정답 확률:\n");
  out.push("| 학습자 | 어휘 1~4칸 | 문법 1~4칸 | 말하기 1~4칸 |");
  out.push("|---|---|---|---|");
  for (const p of PERSONAS) {
    out.push(
      `| ${p.label} | ${p.p.vocab.join(", ")} | ${p.p.grammar.join(", ")} | ${
        p.p.speaking.join(", ")
      } |`,
    );
  }

  out.push("\n### 하루 문제 수(평균, 괄호는 그중 수준 문제와 재확인)\n");
  out.push(
    `| 학습자 | ${
      Array.from({ length: DAYS }, (_, i) => `${i + 1}일`).join(" | ")
    } |`,
  );
  out.push(`|---|${"---|".repeat(DAYS)}`);
  for (const p of PERSONAS) {
    const rs = results.get(p.name)!;
    const cells = Array.from({ length: DAYS }, (_, d) => {
      const q = rs.reduce((n, r) => n + r.perDay[d].questions, 0) / RUNS;
      const pr = rs.reduce((n, r) => n + r.perDay[d].probes, 0) / RUNS;
      return `${q.toFixed(1)} (${pr.toFixed(1)})`;
    });
    out.push(`| ${p.label} | ${cells.join(" | ")} |`);
  }

  out.push("\n### 확실해진 날(중앙값, 괄호는 7일 안에 확실해지지 않은 비율)\n");
  out.push("| 학습자 | 어휘 | 문법 | 말하기 |");
  out.push("|---|---|---|---|");
  for (const p of PERSONAS) {
    const rs = results.get(p.name)!;
    const cells = AREAS.map((a) => {
      const days = rs.map((r) => r.certainDay[a]).filter((x): x is number =>
        x !== null
      );
      return `${days.length ? `${median(days)}일` : "-"} (${
        pct(RUNS - days.length, RUNS)
      })`;
    });
    out.push(`| ${p.label} | ${cells.join(" | ")} |`);
  }

  out.push("\n### 최종 수준(7일 뒤): 중앙값과 분포(수준 0/1/2/3/4의 횟수)\n");
  out.push("| 학습자 | 어휘 | 문법 | 말하기 |");
  out.push("|---|---|---|---|");
  for (const p of PERSONAS) {
    const rs = results.get(p.name)!;
    const cells = AREAS.map((a) => {
      const ls = rs.map((r) => r.final[a]);
      const dist = [0, 1, 2, 3, 4].map((l) => ls.filter((x) => x === l).length)
        .join("/");
      return `${median(ls)} (${dist})`;
    });
    out.push(`| ${p.label} | ${cells.join(" | ")} |`);
  }

  out.push("\n### 순서 위반(초급 < 중급 < 상급)\n");
  out.push(
    '같은 회차 번호끼리 짝을 짓는다. "같음 포함"은 세 값이 엄격히 오르지 않은 회차 비율, "뒤집힘"은 세 짝(초급-중급, 중급-상급, 초급-상급) 중 아래 학습자가 더 높은 짝의 비율이다. 합격선은 뒤집힘 10% 이하(기획안 11절).\n',
  );
  out.push("| 영역 | 같음 포함 | 뒤집힘 |");
  out.push("|---|---|---|");
  const [b, m, a] = PERSONAS.map((p) => results.get(p.name)!);
  for (const area of AREAS) {
    let notStrict = 0;
    let inverted = 0;
    for (let i = 0; i < RUNS; i++) {
      const [x, y, z] = [b[i].final[area], m[i].final[area], a[i].final[area]];
      if (!(x < y && y < z)) notStrict++;
      inverted += Number(x > y) + Number(y > z) + Number(x > z);
    }
    out.push(
      `| ${AREA_KO[area]} | ${pct(notStrict, RUNS)} | ${
        pct(inverted, RUNS * 3)
      } |`,
    );
  }

  out.push("\n### 칸 변화 예시(각 학습자 1회차, 1~3일)\n");
  out.push(
    "표기: 어=어휘, 문=문법, 말=말하기, 연=말하기 연습. 숫자는 칸, O/X는 첫 시도 정답, (재)는 재확인.\n",
  );
  for (const p of PERSONAS) {
    out.push(`${p.label}:`);
    for (const t of results.get(p.name)![0].trace.slice(0, 3)) {
      out.push(`- ${t}`);
    }
    out.push("");
  }
  return { md: out.join("\n"), results };
}

// ---------- (b) 실제 호출 ----------

const SITUATION = {
  place: "싱가포르 호텔 프런트",
  my_role: "출장 온 투숙객",
  partner: "프런트 직원",
  task: "늦은 도착을 알리고 체크인하기",
};
const STORY = "다음 달 싱가포르 출장. 호텔에서 늦게 도착할 것 같아 걱정이다.";
const FOCUS = ["도착 시간 알리기", "예약 확인", "영수증 요청"];

const PERSONA_SYSTEM =
  `You play a Korean learner of English taking a short English quiz. Output JSON only.
Answer exactly as this learner would, including the mistakes a learner at this level typically makes. Do not answer better than the level.
- If <choices> are given, set choice_index to the choice this learner would pick (it may be wrong) and answer to that choice's text.
- Otherwise write the English reply this learner would write, and set choice_index to -1. If the learner could not really answer, write a short broken attempt.`;
const PERSONA_SCHEMA = S.obj({ answer: S.str(), choice_index: S.int(-1, 3) });
type PersonaOut = { answer: string; choice_index: number };

/** 실제 호출 학습일 수. LIVE_DAYS로 바꾼다(2026-12-09: 1일차만으로는 수준 순서를 볼 수 없었다). */
const LIVE_DAYS = Math.max(1, Number(Deno.env.get("LIVE_DAYS") ?? 3));

async function liveRun(ai: Ai, persona: Persona): Promise<string[]> {
  const answers: Answer[] = [];
  const recent: Record<string, string[]> = {
    situation: [],
    meaning_choice: [],
    grammar_choice: [],
  };
  const rows: string[] = [];
  const ends: string[] = [];
  for (let d = 1; d <= LIVE_DAYS; d++) {
    const today = dayKey(d);
    let elapsed = 0;
    for (;;) {
      const plan = planA(answers, today, false, false);
      if (plan.kind === "review") break;
      const area: Area = plan.kind === "probe" ? plan.area : "speaking";
      if (elapsed + SECONDS[area] > PHASE_A) break;
      elapsed += SECONDS[area];
      const probe = plan.kind === "probe";
      const type = area === "vocab"
        ? "meaning_choice"
        : area === "grammar"
        ? "grammar_choice"
        : "situation";
      const levelStep = area === "speaking"
        ? LEVEL_STEPS[plan.step - 1]
        : undefined;
      const qc: QuestionContext = {
        type,
        phase: "A",
        levelCheck: true,
        situation: SITUATION,
        item: null,
        recentQuestions: recent[type].slice(-8),
        levelStep,
        ...(area !== "speaking" ? { area, step: plan.step } : {}),
        focus: FOCUS[answers.length % FOCUS.length],
        learner: { story: STORY, levels: areaLevels(answers) },
      };
      const q = await ai.generate<QuestionOutput>({
        fn: "level-sim",
        promptId: "quiz-question",
        promptVersion: PROMPT_VERSION,
        tier: "light",
        system: QUESTION_SYSTEM,
        input: buildQuestionInput(qc),
        schema: QUESTION_SCHEMA,
        context: qc,
        check: (r) => checkQuestion(r, qc),
      });
      const shown = type === "meaning_choice"
        ? q.model_answer.trim()
        : q.partner_line.trim();
      recent[type].push(shown);
      const choices = type === "situation"
        ? []
        : q.choices.map((c) => c.trim());
      const said = await ai.generate<PersonaOut>({
        fn: "level-sim",
        promptId: "level-sim-persona",
        promptVersion: "level-sim@2026-12-08.1",
        tier: "light",
        system: PERSONA_SYSTEM,
        input: [
          `<learner_level>${persona.english}</learner_level>`,
          `<question>\n${shown}\n</question>`,
          ...(choices.length
            ? [
              `<choices>\n${
                choices.map((c, i) => `${i}. ${c}`).join("\n")
              }\n</choices>`,
            ]
            : []),
        ].join("\n\n"),
        schema: PERSONA_SCHEMA,
        context: { choices },
      });
      const answer = choices.length
        ? (choices[said.choice_index] ?? said.answer)
        : said.answer;
      const g = await gradeAnswer(
        () => Promise.resolve(ai),
        {
          type,
          choices,
          answer_index: q.answer_index,
          answer_en: type === "grammar_choice"
            ? choices[q.answer_index]
            : q.model_answer,
          prompt: shown,
          item: null,
          levelStep,
        },
        answer,
      );
      answers.push({
        area,
        step: plan.step,
        probe,
        recheck: probe && plan.recheck,
        correct: g.correct,
        day: today,
        phase: "A",
        itemId: null,
      });
      const cell = (s: string) => s.replace(/\|/g, "/").replace(/\n/g, " ");
      rows.push(
        `| ${d} | ${AREA_KO[area]}${probe ? "" : " 연습"} | ${plan.step} | ${
          cell(shown)
        } | ${cell(answer)} | ${g.correct ? "O" : "X"} |`,
      );
    }
    const lv = areaLevels(answers);
    ends.push(
      `- ${d}일차 끝 수준: ${
        AREAS.map((a) =>
          `${AREA_KO[a]} ${lv[a].level}${
            lv[a].certain ? " 확실" : ` 잠정(프롬프트 ${promptLevel(lv[a])})`
          }`
        ).join(", ")
      }`,
    );
  }
  return [
    `### ${persona.label}`,
    "",
    "| 일 | 영역 | 칸 | 문제 | 답 | 채점 |",
    "|---|---|---|---|---|---|",
    ...rows,
    "",
    ...ends,
    "",
  ];
}

async function liveSection(): Promise<string> {
  if (!FAKE && !API_KEY) {
    return "## (b) 실제 호출\n\n돌리지 않았다. GEMINI_API_KEY가 없다. `GEMINI_API_KEY=<키> deno run -A evals/level-sim.ts`로 돌린다.\n";
  }
  const config: Config = {
    fake: FAKE,
    apiKey: API_KEY,
    models: {
      main: Deno.env.get("AI_MODEL_MAIN") || DEFAULT_MODEL_MAIN,
      light: Deno.env.get("AI_MODEL_LIGHT") || DEFAULT_MODEL_LIGHT,
    },
    dailyLimit: 1_000_000,
    goalSetupLimit: 1_000_000,
    globalDailyLimit: 1_000_000,
  };
  // 가짜 모드: 학습자 역할은 가짜 응답이 없어 여기서 첫 보기(정답 자리)나 짧은 영어 답을 준다
  const fakePersona: Transport = (r) => {
    if (r.promptId !== "level-sim-persona") return fakeTransport(r);
    const choices = (r.context as { choices: string[] }).choices;
    const out: PersonaOut = choices.length
      ? { answer: choices[0], choice_index: 0 }
      : { answer: "I will arrive late, around midnight.", choice_index: -1 };
    return Promise.resolve({
      text: JSON.stringify(out),
      inputTokens: 0,
      outputTokens: 0,
    });
  };
  const ai = createAi({
    config,
    transport: FAKE ? fakePersona : geminiTransport(API_KEY!),
    meter: {
      reserve: () => Promise.resolve(0),
      finish: () => Promise.resolve(),
    },
  });
  const out = [
    `## (b) 실제 호출${
      FAKE ? " (AI_FAKE=1 하네스 점검, 품질 결과 아님)" : ""
    }\n`,
    `학습자마다 ${LIVE_DAYS}일 1회. 문제 생성, 학습자 역할, 채점 모두 LIGHT(${config.models.light}). 실행마다 결과가 흔들린다.\n`,
  ];
  for (const p of PERSONAS) out.push(...(await liveRun(ai, p)));
  return out.join("\n");
}

const { md } = codeSimulation();
const live = await liveSection();
await Deno.writeTextFile(
  OUT,
  `# 수준 모델 시뮬레이션\n\n- 시각: ${
    new Date().toISOString()
  }\n- 근거: docs/AI_학습프로세스_기획안.md 5절, 11절\n\n${md}\n\n${live}`,
);
console.error(`level-sim: ${OUT.pathname}`);
