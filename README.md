# 카드사 가맹점 등록 조회

배포 주소: https://card-lookup-theta.vercel.app

사업자번호 10자리를 넣으면 9개 카드사(비씨·롯데·삼성·현대·국민·우리·하나·신한·농협)의 가맹점 등록 여부와 가맹점번호를 한 번에 보여 줍니다.

## 동작 방식

각 카드사 홈페이지의 공개 "가맹점번호 조회" 기능이 내부적으로 호출하는 API를 서버(Vercel 서버리스 함수, 서울 리전 `icn1`)에서 대신 호출합니다. 별도 DB나 API 키는 없습니다.

| 카드사 | 조회 경로 | 상태 |
|---|---|---|
| 비씨 | `POST merchant.bccard.com/app/merchant/merchant/StoreListInq` (HTML) | 정상 |
| 롯데 | `POST merchant.lottecard.co.kr/app/LMSVCFA_V101.lc` (JSON+HTML) | 정상, 해지 표시 |
| 삼성 | `POST www.samsungcard.com/service/SHPMCO0202S02` (JSON) | 정상, mrcStc 30=정상/60=해지 |
| 현대 | `POST bizhub.hyundaicard.com/me/csa/im/apiCSAIM1103_01pop.do` (JSON) | 정상 (웹은 키보드보안 설치를 요구하지만 API는 단순 POST로 응답) |
| 우리 | `POST pc.wooricard.com/dcpc/yh1/mcd/mcd14/getListMchNo.pwkjson` (`Proworks-Body: Y`) | 정상, 정지/해지 표시 |
| 하나 | `POST www.hanacard.co.kr/OMA25000000M.ajax` (EUC-KR JSON) | 정상 |
| 농협 | `POST nhbizcard.nonghyup.com/imme0001r.act` (HTML, 사업자번호만 필요) | 정상, 대표자·상태 표시 |
| 국민 | `biz.kbcard.com/CXERFCMC0001.cms` (POST, BIZID) | 가맹점번호조회 메뉴(CXERFMGC0009)는 막혀 있지만, 이메일신용판매 내역서신청 화면(CXERFMGC0010)의 [가맹점번호조회] 팝업은 로그인 없이 동작. 가맹점명·번호만 제공(가입일 없음) |
| 신한 | (구) `shinhancard.com/hpe/HPEINFON/mchtNA01List.shc` | **조회 불가**: 2026-08-04 가맹점 홈페이지가 마이샵 파트너로 통합되며 가맹점번호 조회가 로그인 전용으로 바뀜 |

대형가맹점 여부는 여신금융협회 공시포털(`gongsi.crefia.or.kr`) 대형가맹점 명단에서 확인합니다. 이 명단은 법인만 공시합니다.

## 기존 사이트(card-lookup-navy.vercel.app)의 문제

- 국민·신한은 카드사 쪽 조회 페이지가 막히거나 없어졌는데, 응답에서 가맹점번호를 못 찾으면 그대로 "미등록"으로 표시해서 **등록된 매장도 미등록으로 보였습니다.**
- 현대는 "시스템 개편으로 조회 중단"으로 꺼 두었지만, 실제로는 새 가맹점 사이트(bizhub)의 API로 조회됩니다.

이 프로젝트는 국민을 다른 공개 경로로 다시 조회하고, 신한은 "조회 불가(사유)"로 정확히 표시하며, 현대를 다시 조회합니다.

## API

- `GET /api/lookup?bizNo=1234567890&card=bc` : 카드사 1곳 (card: bc, lotte, samsung, hyundai, kb, woori, hana, shinhan, nh)
- `GET /api/lookup?bizNo=1234567890` : 9곳 전체
- `GET /api/large-merchant?bizNo=1234567890` : 여신협 대형가맹점 여부

응답 예: `{ "card": "비씨", "status": "registered", "merchants": [{ "name": "...", "no": "739203370", "date": "2024.09.02", "cancelled": false }] }`
status는 `registered | not_registered | unavailable | error` 입니다.

## 구조

```
index.html            화면 (정적)
api/lookup.js         카드사 조회 API
api/large-merchant.js 대형가맹점 조회 API
api/_lib/cards.js     카드사별 연동 코드
api/_lib/http.js      공용 HTTP 헬퍼
vercel.json           서울 리전(icn1), 타임아웃 30초
```

의존성 패키지가 없어서 GitHub에 올리고 Vercel에서 Import 하면 바로 배포됩니다.

## 주의

카드사 홈페이지 구조가 바뀌면 해당 카드사 연동이 깨질 수 있습니다. 그때는 `api/_lib/cards.js`의 해당 함수만 고치면 됩니다. 신한은 카드사가 공개 조회를 다시 열지 않는 한, VAN 가맹점 관리 화면(KIS UBMS, NICE NIBS)이나 카드사 고객센터로 확인해야 합니다.
