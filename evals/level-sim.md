# 수준 모델 시뮬레이션

- 시각: 2026-12-09T10:16:05.240Z
- 근거: docs/AI_학습프로세스_기획안.md 5절, 11절

## (a) 코드 시뮬레이션

학습자마다 200회, 7학습일, A 180초. 문제 시간 어휘 20초, 문법 30초, 말하기 60초. 복습 항목 없음. 난수 시드 고정이라 다시 돌려도 같은 값이 나온다.

칸별 첫 시도 정답 확률:

| 학습자 | 어휘 1~4칸 | 문법 1~4칸 | 말하기 1~4칸 |
|---|---|---|---|
| 초급 | 0.85, 0.4, 0.12, 0.05 | 0.75, 0.3, 0.08, 0.03 | 0.8, 0.35, 0.1, 0.05 |
| 중급 | 0.97, 0.88, 0.5, 0.25 | 0.93, 0.8, 0.4, 0.15 | 0.95, 0.85, 0.45, 0.2 |
| 상급 | 1, 0.97, 0.92, 0.75 | 1, 0.93, 0.85, 0.65 | 1, 0.95, 0.9, 0.7 |

### 하루 문제 수(평균, 괄호는 그중 수준 문제와 재확인)

| 학습자 | 1일 | 2일 | 3일 | 4일 | 5일 | 6일 | 7일 |
|---|---|---|---|---|---|---|---|
| 초급 | 5.0 (5.0) | 4.9 (4.9) | 4.1 (4.1) | 3.9 (3.6) | 4.2 (3.6) | 4.3 (3.7) | 4.4 (4.0) |
| 중급 | 5.0 (5.0) | 5.0 (5.0) | 4.6 (4.6) | 4.1 (4.1) | 3.6 (3.6) | 3.8 (3.7) | 4.4 (4.0) |
| 상급 | 5.0 (5.0) | 5.0 (5.0) | 5.0 (5.0) | 4.3 (4.3) | 3.3 (3.3) | 3.7 (3.5) | 4.2 (3.7) |

### 확실해진 날(중앙값, 괄호는 7일 안에 확실해지지 않은 비율)

| 학습자 | 어휘 | 문법 | 말하기 |
|---|---|---|---|
| 초급 | 3일 (0%) | 3일 (0%) | 4일 (1%) |
| 중급 | 4일 (0%) | 4일 (1%) | 6일 (5%) |
| 상급 | 4일 (0%) | 4일 (0%) | 6일 (3%) |

### 최종 수준(7일 뒤): 중앙값과 분포(수준 0/1/2/3/4의 횟수)

| 학습자 | 어휘 | 문법 | 말하기 |
|---|---|---|---|
| 초급 | 1 (5/143/51/1/0) | 1 (24/152/24/0/0) | 1 (27/139/34/0/0) |
| 중급 | 2 (4/7/92/86/11) | 2 (12/16/107/65/0) | 2 (2/17/107/70/4) |
| 상급 | 4 (0/0/1/38/161) | 4 (2/1/16/73/108) | 4 (1/0/4/48/147) |

### 순서 위반(초급 < 중급 < 상급)

같은 회차 번호끼리 짝을 짓는다. "같음 포함"은 세 값이 엄격히 오르지 않은 회차 비율, "뒤집힘"은 세 짝(초급-중급, 중급-상급, 초급-상급) 중 아래 학습자가 더 높은 짝의 비율이다. 합격선은 뒤집힘 10% 이하(기획안 11절).

| 영역 | 같음 포함 | 뒤집힘 |
|---|---|---|
| 어휘 | 33% | 1% |
| 문법 | 41% | 3% |
| 말하기 | 32% | 2% |

### 칸 변화 예시(각 학습자 1회차, 1~3일)

표기: 어=어휘, 문=문법, 말=말하기, 연=말하기 연습. 숫자는 칸, O/X는 첫 시도 정답, (재)는 재확인.

초급:
- 1일: 어2X 문2X 말2X 어1X 문1O
- 2일: 어1O 문1O 말1O 어2X 문2X
- 3일: 어1O 말1O 말2X 어2X(재)

중급:
- 1일: 어2X 문2O 말2O 어1O 문3O
- 2일: 어1O 문1O 말1O 어2O 문2O
- 3일: 어2O 문3X 말1O 어3X 문2O

상급:
- 1일: 어2O 문2O 말2O 어3O 문3O
- 2일: 어1O 문1O 말1O 어2O 문2O
- 3일: 어3O 문3O 말1O 어4O 문4O


## (b) 실제 호출

학습자마다 3일 1회. 문제 생성, 학습자 역할, 채점 모두 LIGHT(gemini-3.5-flash-lite). 실행마다 결과가 흔들린다.

### 초급

| 일 | 영역 | 칸 | 문제 | 답 | 채점 |
|---|---|---|---|---|---|
| 1 | 어휘 | 2 | arrive | 도착하다 | O |
| 1 | 문법 | 2 | When did you make this reservation? | I make it yesterday. | X |
| 1 | 말하기 | 2 | Do you need a paper receipt or an email receipt? | I want email please. | O |
| 1 | 어휘 | 3 | postpone | 연기하다 | O |
| 1 | 문법 | 1 | Can you show me your passport? | Yes, I can showing my passport. | X |
| 2 | 어휘 | 1 | receipt | 영수증 | O |
| 2 | 문법 | 1 | What time do you arrive tonight? | I am arrive at ten. | X |
| 2 | 말하기 | 1 | What is your name, please? | My name is Min-su. I am from Korea. | O |
| 2 | 어휘 | 2 | reservation | 예약 | O |
| 3 | 어휘 | 3 | be delayed | 지연되다 | O |
| 3 | 말하기 | 1 | What time do you arrive? | I arrive at eight clock. | X |
| 3 | 어휘 | 4 | itemized bill | 상세 명세서 | O |
| 3 | 말하기 | 1 | Is your room for one person? | Yes, I am one person room. | X |
| 3 | 어휘 | 4 | extend the stay | 숙박을 연장하다 | O |

- 1일차 끝 수준: 어휘 0 잠정(프롬프트 3), 문법 0 잠정(프롬프트 0), 말하기 0 잠정(프롬프트 2)
- 2일차 끝 수준: 어휘 2 잠정(프롬프트 3), 문법 0 확실, 말하기 0 잠정(프롬프트 2)
- 3일차 끝 수준: 어휘 4 확실, 문법 0 확실, 말하기 0 확실

### 중급

| 일 | 영역 | 칸 | 문제 | 답 | 채점 |
|---|---|---|---|---|---|
| 1 | 어휘 | 2 | arrive | 도착하다 | O |
| 1 | 문법 | 2 | Could you tell me your booking reference, please? | Yes, my booking reference is 4589. | O |
| 1 | 말하기 | 2 | Would you like a paper receipt or an email receipt for your stay? | I want paper receipt please. | O |
| 1 | 어휘 | 3 | postpone | 연기하다 | O |
| 1 | 문법 | 3 | Do you know if your room is still guaranteed for a late arrival? | I checked if my room was guarantee. | X |
| 2 | 어휘 | 1 | receipt | 영수증 | O |
| 2 | 문법 | 1 | What time do you arrive? | I am arrive at ten tonight. | X |
| 2 | 말하기 | 1 | Could I have your booking reference number, please? | Wait a minute, I find my paper. | O |
| 2 | 어휘 | 2 | reserve | 예약하다 | O |
| 2 | 문법 | 1 | When do you plan to arrive? | I am arrive at midnight. | X |
| 3 | 어휘 | 3 | extend | 연장하다 | O |
| 3 | 말하기 | 1 | Can I print your receipt now? | Yes, please. I need it. | O |
| 3 | 어휘 | 4 | be delayed | 지연되다 | O |
| 3 | 말하기 | 2 | Which type of room do you prefer for your business trip? | I prefer single room because I want to sleep alone and work quiet. | O |
| 3 | 어휘 | 4 | separate folio | 숙박비를 나중에 청구하다 | X |

- 1일차 끝 수준: 어휘 0 잠정(프롬프트 3), 문법 0 잠정(프롬프트 2), 말하기 0 잠정(프롬프트 2)
- 2일차 끝 수준: 어휘 2 잠정(프롬프트 3), 문법 0 확실, 말하기 0 잠정(프롬프트 2)
- 3일차 끝 수준: 어휘 3 잠정(프롬프트 4), 문법 0 확실, 말하기 2 잠정(프롬프트 2)

### 상급

| 일 | 영역 | 칸 | 문제 | 답 | 채점 |
|---|---|---|---|---|---|
| 1 | 어휘 | 2 | late | 늦은 | O |
| 1 | 문법 | 2 | Could you tell me the name on the reservation, please? | My name is Kim Jiwoo. | O |
| 1 | 말하기 | 2 | Would you like a paper receipt or an email receipt for your stay? | I'll take an email receipt, please. Just send it to my usual address. | O |
| 1 | 어휘 | 3 | postpone | 연기하다 | O |
| 1 | 문법 | 3 | Have you already filled out the registration form? | Yes, I have already filled it out. | O |
| 2 | 어휘 | 1 | receipt | 영수증 | O |
| 2 | 문법 | 1 | What time can you arrive at the hotel? | I can arrive at ten o'clock. | O |
| 2 | 말하기 | 1 | Could I have your booking reference number and your passport, please? | Sure, here is my passport and the booking reference is on my phone. | O |
| 2 | 어휘 | 2 | reservation | 예약 | O |
| 2 | 문법 | 2 | Why did you arrive so late tonight? | I arrived late because my flight was delayed. | O |
| 3 | 어휘 | 3 | register | 등록하다 | O |
| 3 | 문법 | 3 | Would you mind if I asked for a printed receipt for my company? | Would you mind if I asked for a printed receipt for my company? | O |
| 3 | 말하기 | 1 | What time do you think you will arrive at the hotel tonight? | I should be able to check in around 7 PM, provided there are no major traffic delays on my way from the airport. | O |
| 3 | 어휘 | 4 | guarantee | 예약을 확정하거나 보증하다 | O |
| 3 | 문법 | 4 | Would you like me to send the receipt that you requested to your email? | Yes, please send it to the email which is registered here. | O |

- 1일차 끝 수준: 어휘 0 잠정(프롬프트 3), 문법 0 잠정(프롬프트 3), 말하기 0 잠정(프롬프트 2)
- 2일차 끝 수준: 어휘 2 잠정(프롬프트 3), 문법 2 잠정(프롬프트 3), 말하기 0 잠정(프롬프트 2)
- 3일차 끝 수준: 어휘 3 잠정(프롬프트 4), 문법 3 잠정(프롬프트 4), 말하기 1 잠정(프롬프트 2)
