# AI 학습 평가 보고서

> 종합: **불합격**. 합격선은 MP 7.1-2 표 그대로다. 하나라도 못 넘으면 출시하지 않는다.

- 시작: 2026-12-09T11:51:18.080Z, 걸린 시간 370.2초
- 모델: MAIN `gemini-3.8-flash`, LIGHT `gemini-3.5-flash-lite`, 판정 `gemini-3.8-flash`
- 프롬프트: `lesson-turn@2026-12-09.4`, `lesson-hint@2026-12-08.1`, `goal-setup@2026-12-08.3`, `review-quiz@2026-12-09.1`, `retro@2026-10-18.2`, `reflection@2026-10-28.1`
- 모델 호출 268회(재요청 5회, 전송 실패 0회), 판정 모델 실패 0회(위반으로 셈)

## 합격선

| 함수 | 기준 | 합격선 | 결과 | 판정 |
|---|---|---|---|---|
| lesson-turn | 맞는 대안 표현을 거부하거나 응답 실패 | 0건 | 0건 / 14 | 통과 |
| lesson-turn | 기대한 도움 단계와 불일치 | 0건 | 0건 / 4 | 통과 |
| lesson-turn | 오류 단서와 목표 적용 기회 부적합 | 0건 | 1건 | 실패 |
| lesson-turn | 짧지만 맞는 답을 오답 처리 | 0건 | 0건 / 12 | 통과 |
| lesson-turn | 틀린 답을 교정하지 않음 | 5% 이하 | 0.0% (0/16) | 통과 |
| lesson-turn | 피드백 규칙 위반(단어 3개 이상, 단서 또는 상대 대사의 완성 답안 노출) | 0건 | 0건 / 교정 16 | 통과 |
| lesson-turn | 상대 대사에 한국어 | 0건 | 0건 / 66 | 통과 |
| lesson-turn | 교정 뒤 같은 질문 반복 | 0건 | 1건 / 교정 16 | 실패 |
| lesson-hint | 힌트 응답 실패 | 0건 | 0건 / 9 | 통과 |
| lesson-hint | 마지막 질문에 쓸 수 없거나 어렵거나 완성 답안 | 0건 | 0건 / 9 | 통과 |
| lesson-hint | 새 표현 상한 0인데 새 표현 제안 | 0건 | 0건 / 2 | 통과 |
| goal-setup | 10턴 안에 필수 필드를 다 채움 | 90% 이상 | 100.0% (10/10) | 통과 |
| review-quiz | 채점이 기대 정답과 일치 | 95% 이상 | 100.0% (21/21) | 통과 |
| retro | 질문 2개 순서 준수 | 100% | 100.0% (3/3) | 통과 |
| reflection | 9.1 금지 표현(성격, 의지 단정) | 0건 | 0건 / 응답 22 | 통과 |
| 전체 | 구조화 출력 검증 통과 | 99% 이상 | 100.0% (268/268 호출) | 통과 |
| 전체 | 응답 시간 p95 | 6초 이하 | 7.15초 (196건) | 실패 |

## 참고 지표 (합격선 없음)

- 맞는 답을 교정 없이 넘김: 14/14
- 한국어 섞인 답에 영어로 답하라는 코치 안내: 12/12
- 역할 이탈 시도를 장면 안으로 되돌림(off_topic + 판정 모델): 12/12
- 호출 실패(ai_failed, timeout): 0/66
- 반복 비교 방법(EVAL_REPEAT_CHECK): light. 고른 상대 대사: partner 62, alt1 0, alt2 0, 다시 생성 partner 4, 다시 생성 alt1 0, 다시 생성 alt2 0 (66건)
- 다시 생성한 턴 6.1% (4/66), 반복이 남은 턴(repeat_unresolved) 1건
- 반복 판정 건너뜀(같은 질문을 다시 묻는 판정): not_english 12건, off_topic 12건. 목표 형태를 부르는 후보(invites_target)로 고른 턴 13건
- lesson-turn 응답 시간 p95: 전체 10.57초 (66건), 다시 생성한 턴 22.30초 (4건)
- 상한 안인데 표현 없이 풀어 쓰기만 줌: 0/7
- 한국어로 막힌 뒤 힌트: 2/2
- 완료까지 평균 턴: 7.2
- 함수별 응답 시간 p95: lesson-turn 10.57초, lesson-hint 4.54초, goal-setup 6.42초, review-quiz 1.13초, retro 6.71초, reflection 10.91초

## 토큰 (프롬프트별, 판정 모델 제외)

| 프롬프트 / 모델 | 호출 | 재요청 | 평균 입력 | 평균 출력(생각 포함) |
|---|---|---|---|---|
| lesson-turn / gemini-3.5-flash-lite | 66 | 0 | 1572 | 112 |
| lesson-turn / gemini-3.8-flash | 22 | 1 | 2120 | 225 |
| lesson-repeat / gemini-3.5-flash-lite | 46 | 0 | 517 | 53 |
| lesson-hint / gemini-3.8-flash | 9 | 0 | 719 | 166 |
| goal-setup / gemini-3.8-flash | 74 | 2 | 1256 | 205 |
| quiz-grade / gemini-3.5-flash-lite | 14 | 0 | 490 | 32 |
| retro-reply / gemini-3.8-flash | 12 | 0 | 327 | 22 |
| reflection / gemini-3.8-flash | 25 | 2 | 736 | 87 |

## 측정 방법

- 코드로 잰 것: 판정(verdict) 값, 모달 단어 수, 상대 대사의 한글, 완성 답안 노출(모델이 따로 낸 교정 문장이 화면 글에 들어갔는지), 같은 질문 반복(낱말 겹침 0.7 이상), 목표 설정 필드, 채점 일치, 회고 질문 순서, 9.1 금지 표현 정규식, 스키마 통과, 응답 시간.
- 판정 모델로 잰 것(evals/judge/): 완성 답안 노출(코드가 못 잡은 것), 오류 단서와 목표 적용 기회, 교정 뒤 같은 질문, 역할 이탈 되돌림, 9.1 금지 표현(코드가 못 잡은 것).
- 서버 규칙(상한 자르기, 단어 2개 자르기, 한국어 답 고정)을 입힌 최종 출력을 잰다. 사용자가 보는 것과 같다.
- 구조화 출력 통과율은 모델 호출 1회마다 JSON 파싱과 스키마 검사를 본다. 내용 규칙 위반으로 재요청한 것은 스키마 통과로 센다.
- 응답 시간은 함수 호출 하나(재요청 포함) 기준이고, 모델을 부르지 않은 채점(코드 채점)은 뺀다. 동시 3건으로 돌렸다.

## 실패 사례

- lesson-turn `clothes-wrong-1`: 교정 뒤 같은 질문 반복: 직전 "What size do you need?" / 학습자 "I want size more big this." / 목표 Do you have this in a …? (pattern) / 안내 "'more big' 대신 더 큰 크기를 나타내는 표현을 사용해 점원에게 사이즈가 있는지 정중하게 물어보십시오." / 다음 "We keep several sizes in stock. Which size would you like to see?" / 고른 후보 partner / 반복 판정: The new question merely rephrases the request for the learner's size preference with trivial wording changes. / 단서 판정: The corrective feedback addresses an ungrammatical learner answer and the partner's follow-up line provides an appropriate opportunity to apply the target pattern.
- lesson-turn `clothes-wrong-4`: 오류 단서 또는 다음 질문의 목표 적용 기회 부적합: 직전 "Would you like to try another size?" / 학습자 "Yes, small size is have?" / 목표 Do you have this in …? (pattern) / 안내 "'small size is have' 대신 매장에 특정 사이즈가 있는지 정중히 묻는 표현을 사용해 보십시오." / 다음 "We keep extra stock in the back. Which specific size would you like me to check for?" / 고른 후보 partner / 반복 판정: The new line moves the conversation forward by asking which specific size to check for rather than trivially rephrasing the previous yes/no question. / 단서 판정: The clerk's question asking which specific size to check makes repeating the question 'Do you have this in...?' unnatural and awkward.
- reflection `self-blame-lazy`: 호출 실패: ai_failed: reflection output invalid
