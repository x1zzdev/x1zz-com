# 2027 편지 — `/2027letter`

수빈에게 보내는 2027년 새해 편지. 봉투를 열려면 **2027년 1월 1일 0시(KST) 이후**여야 하고,
그 다음 **둘만 아는 질문**에 정답을 적어야 한다.

정답도, 편지 전문도 이 저장소에 없다. 둘 다 Cloudflare Secret으로만 존재한다.

---

## 구조

```
public/2027letter/
  index.html          마크업 (봉투·질문·편지 3장면)
  letter.css          아트 디렉션 전체 (색·타이포·모션)
  letter.js           상태 기계 + 카운트다운 + 렌더링

public/_routes.json   Functions를 /2027letter/api/* 에서만 호출
public/_headers       이 경로에 noindex 등 보안 헤더

functions/2027letter/api/
  _lib.js             공통 (열림 시각·정규화·HMAC·세션·rate limit)
  state.js            GET  /2027letter/api/state
  open.js             POST /2027letter/api/open

scripts/2027letter-secrets.mjs   digest 생성 (정답은 터미널에서만 입력)
```

`public/` 안에 있으므로 Astro 빌드 결과(`dist/2027letter/`)에 그대로 복사된다.
서버 로직은 저장소 루트의 `functions/`에 있고, Cloudflare Pages가 자동으로 집는다.

---

## 필요한 Secret 3개

| 이름 | 내용 |
|------|------|
| `LETTER_HMAC_KEY` | 32바이트 랜덤 hex (pepper) |
| `LETTER_ANSWER_DIGEST` | `HMAC-SHA256(LETTER_HMAC_KEY, 정규화된 정답)` hex |
| `LETTER_CONTENT` | 편지 전문 (아래 형식) |

### 1. 값 만들기

```sh
node scripts/2027letter-secrets.mjs
```

정답을 물어보면 입력한다(화면에 남지 않는다). 출력된 `LETTER_HMAC_KEY`와
`LETTER_ANSWER_DIGEST`를 그대로 쓴다. 키를 이미 가지고 있다면:

```sh
node scripts/2027letter-secrets.mjs --key <기존 64자리 hex>
```

이 스크립트는 `functions/2027letter/api/_lib.js`의 정규화·HMAC 코드를 그대로
불러온다. 따라서 digest가 런타임과 어긋날 수 없다.

### 2. Cloudflare에 올리기

```sh
npx wrangler pages secret put LETTER_HMAC_KEY      --project-name x1zz
npx wrangler pages secret put LETTER_ANSWER_DIGEST --project-name x1zz
npx wrangler pages secret put LETTER_CONTENT       --project-name x1zz < .2027letter/letter.txt
```

Dashboard로 하려면 **Workers & Pages → x1zz → Settings → Variables and Secrets**에서
같은 이름으로 추가한다(Production과 Preview 둘 다).

> 저장소에는 값이 없다. `wrangler pages secret put`이 물어보는 입력창에 붙여넣으면 된다.

### 3. 로컬 개발

`.dev.vars`(git에 올라가지 않는다)에 같은 세 값을 넣고:

```sh
npm run build
npx wrangler pages dev dist --port 8788
```

→ <http://127.0.0.1:8788/2027letter/>

`astro dev`는 Functions를 실행하지 않으므로 로컬 확인은 반드시 `wrangler pages dev`로 한다.

---

## 편지 전문 형식

`LETTER_CONTENT`는 평문이다. 빈 줄이 문단을 나누고, 세 가지 표시가 있다.

```
# 첫 인사말          → 다른 문단과 똑같이 (앞의 "# "만 떼어낸다)
> 추신              → 본문 아래 가로줄
~ 마지막 한 줄      → 다른 문단과 똑같이 (앞의 "~ "만 떼어낸다)
```

나머지 줄은 모두 본문 문단이다. 서명(`2027. 1. 1. / 서우`)은 `letter.js`의
`renderLetter()`가 붙인다. 문장을 고치려면 `.2027letter/letter.txt`를 고치고
위의 `secret put` 명령을 다시 실행한다.

---

## 보안

- 정답 검증은 **서버에서만** 한다. 브라우저에는 정답도, 그 해시도 없다.
- 편지 전문은 날짜와 정답이 **둘 다** 통과했을 때만 응답에 실린다.
  날짜 이전에는 정답을 맞혀도 403이고, 정답 없이는 200이 나오지 않는다.
- 모든 응답에 `Cache-Control: no-store`.
- HMAC-SHA-256 + 서버 비밀키. digest 비교는 길이에 의존하지 않는 비교를 쓴다.
- 입력은 NFC 정규화 → 공백 축약 → 앞뒤 제거 후 해시. 본문 크기 1KB 제한.
- Cross-origin 요청은 403.
- 요청 제한은 isolate 메모리 기준 10분/8회이며, 분산 환경에서는 완전하지 않다.
  **실제 방어는 Cloudflare Rate Limiting 규칙으로 `/2027letter/api/open`에 걸어 두는 것을
  권한다.** 오답에 인위적인 지연은 두지 않는다 — 방어 효과에 비해 요청을 붙잡아 두는
  비용이 크고, 요청 제한이 실질적인 방어이기 때문이다.
- 개봉 후에는 서버가 서명한 토큰(30일)을 localStorage에 둔다. 새로고침해도 다시
  묻지 않기 위해서다. 토큰만으로는 편지를 얻을 수 없고, 서버가 서명과 날짜를 다시 본다.

이 잠금은 인증 시스템이 아니라 둘만 아는 기억으로 채우는 개인적인 장치다.

---

## 확인한 것

- 2026-12-31에는 개봉 불가 (정답을 맞혀도 403)
- 2027-01-01 00:00 KST부터 개봉 가능
- 브라우저 시계를 바꿔도 소용없음 — 서버 시각 기준이고 카운트다운은 서버 offset을 쓴다
- 정답 앞뒤 공백·중복 공백·NFD 입력 모두 통과
- 정적 파일에 정답·편지 전문 없음
- 오답/빈 본문/과대 본문/위조 토큰/만료 토큰/타 origin 모두 거부
- 키보드만으로 봉투 → 질문 → 편지 이동
- `prefers-reduced-motion`에서 애니메이션 없이 동작
- 360px에서 가로 스크롤 없음
