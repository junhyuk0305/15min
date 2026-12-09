// 서버가 모델 없이 직접 쓰는 문장. 한국어는 합니다체(MP 7.6). 앱 문구(src/lib/copy.ts)와는 따로 둔다.

export const COACH_COPY = {
  /** lesson-turn: 한국어가 섞인 답에 모델 안내가 비었을 때 */
  notEnglish: '영어로 다시 답해 주십시오. 모르는 낱말은 쉬운 영어로 풀어 써도 됩니다.',
  /** lesson-turn: 새 상황을 시작할 때 보여 주는 과제 전 카드(2026-12-08, 과제 주기의 계획 단계). 할 말 목록 없이 상황 소개만 준다 */
  plan: (title: string, intro: string) => `오늘 상황: ${title}\n\n${intro}\n\n대화 전에 영어로 어떻게 말할지 먼저 떠올려 보십시오.`,
  /** lesson-turn: 어제 상황 중간에 멈췄을 때. 그 하위 상황 하나만 마치고 새 상황으로 간다 */
  carry: (sub: string) => `어제 멈춘 '${sub}'부터 마칩니다. 끝나면 오늘의 새 상황으로 넘어갑니다.`,
};

export const QUIZ_COPY = {
  wordRecall: (ko: string) => `뜻: ${ko}\n이 뜻의 영어 단어를 쓰십시오.`,
  expressionRecall: (ko: string) => `뜻: ${ko}\n이 뜻의 영어 표현을 쓰십시오.`,
  meaningChoice: (en: string) => `${en}\n이 말의 뜻을 고르십시오.`,
  /** 문법 수준 문제(grammar_choice, 2026-12-08). 상대 대사 아래 영어 대답 보기 4개 */
  grammarChoice: (partnerLine: string) => `${partnerLine}\n맞는 대답을 고르십시오.`,
  situationWithItem: (partnerLine: string, ko: string) => `${partnerLine}\n\n'${ko}'에 해당하는 배운 말을 넣어 영어로 답하십시오.`,
  situationLevel: (partnerLine: string) => `${partnerLine}\n\n영어로 답하십시오.`,
  correct: '맞았습니다.',
  /** 정답 공개(두 번째 오답, 정답 보기) */
  wrong: (answerEn: string) => `정답은 "${answerEn}"입니다.`,
  /** 첫 오답. 정답을 보이지 않고 한 번 더 받는다. 설명 카드(모달)를 같이 줄 때만 "설명을 보거나" */
  retry: (withHint: boolean) => (withHint ? '틀렸습니다. 설명을 보거나 다시 답해 보십시오.' : '틀렸습니다. 다시 답해 보십시오.'),
  koreanRetry: '영어로 답해야 맞은 것으로 셉니다. 영어로 다시 답해 보십시오.',
  koreanAnswer: (answerEn: string) => `영어로 답해야 맞은 것으로 셉니다. 정답은 "${answerEn}"입니다.`,
};

// 회고 고정 질문(결정안 17). 영어. 순서대로 묻는다.
export const RETRO_Q1 = 'Use one new expression from today in a sentence.';
export const RETRO_Q2 = 'How was your day today?';
