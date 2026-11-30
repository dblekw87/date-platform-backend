/**
 * 미국 테마 묶음과 짝지은 국내 테마 (2026-11-30 사용자: "미국도 섹터를 전부 다 묶음으로 봐야
 * 할 것 같은데, 반도체·전력·광통신·코인뿐만 아니라").
 *
 * 그날 11/30 양자보안주가 국내에서 뛰었는데, 장 전 신호는 미국 금요일 양자보안주
 * (SEALSQ +22% "회사 소식 없이", 아킷 퀀텀 +20%대)였습니다. 우리는 반도체·전력·광통신·BTC
 * 묶음만 보고 있어서 그 줄이 아예 없었습니다.
 *
 * 묶음은 ETF가 아니라 **종목을 직접** 묶습니다. 소형 테마주는 ETF보다 훨씬 크게 움직이고,
 * 국내로 넘어오는 것도 그 소형주 쪽 움직임이었습니다(11/30 양자). 평균은 같은 비중입니다.
 *
 * 국내 테마 이름은 kr_theme_membership의 네이버 테마 이름과 정확히 같아야 합니다.
 * 짝은 사람이 정했고, 측정(scripts/measure-us-theme-transfer.mjs)에서 살아남은 것만
 * 알림(us-theme-alert.mjs)에 씁니다. 여기 있다고 쓰는 게 아닙니다.
 */
export const usThemeBaskets = [
  { id: "quantum", kr: ["양자암호/양자컴퓨팅"], label: "양자", symbols: ["IONQ", "RGTI", "QBTS", "QUBT", "LAES", "ARQQ"] },
  { id: "cyber", kr: ["보안주(정보)"], label: "사이버보안", symbols: ["CRWD", "PANW", "ZS", "FTNT", "S", "OKTA", "NET"] },
  { id: "space", kr: ["우주항공산업(누리호/인공위성 등)", "스페이스X(SpaceX)", "우주태양광(페로브스카이트 등)"], label: "우주", symbols: ["RKLB", "ASTS", "LUNR", "PL", "RDW", "BKSY"] },
  { id: "nuclear", kr: ["원자력발전", "원자력발전소 해체", "핵융합에너지"], label: "원전·우라늄", symbols: ["CCJ", "OKLO", "SMR", "NNE", "LEU", "BWXT"] },
  { id: "robot", kr: ["로봇(산업용/협동로봇 등)", "피지컬 AI/휴머노이드 로봇", "지능형로봇/인공지능(AI)"], label: "로봇", symbols: ["SYM", "SERV", "RR", "ISRG", "TER"] },
  { id: "ev", kr: ["전기차", "2차전지", "2차전지(소재/부품)"], label: "전기차·배터리", symbols: ["TSLA", "RIVN", "LCID", "QS", "SLDP"] },
  { id: "lithium", kr: ["리튬", "2차전지(소재/부품)"], label: "리튬", symbols: ["ALB", "SQM", "LAC", "PLL"] },
  { id: "solar", kr: ["태양광에너지"], label: "태양광", symbols: ["FSLR", "ENPH", "SEDG", "RUN", "NXT"] },
  { id: "hydrogen", kr: ["수소에너지(수소차/연료전지 등)", "고체산화물 연료전지(SOFC)"], label: "수소·연료전지", symbols: ["PLUG", "BE", "FCEL", "BLDP"] },
  { id: "ess", kr: ["전력저장장치(ESS)"], label: "ESS", symbols: ["FLNC", "EOSE", "STEM"] },
  { id: "cooling", kr: ["냉각시스템(액침냉각 등)", "데이터센터"], label: "데이터센터 냉각·설비", symbols: ["VRT", "MOD", "NVT"] },
  { id: "defense", kr: ["방위산업/전쟁 및 테러"], label: "방산", symbols: ["LMT", "NOC", "RTX", "GD", "LHX", "KTOS"] },
  { id: "drone", kr: ["드론(Drone)"], label: "드론", symbols: ["AVAV", "KTOS", "RCAT", "UMAC", "ONDS"] },
  { id: "uam", kr: ["UAM(도심항공모빌리티)"], label: "UAM", symbols: ["JOBY", "ACHR", "EH"] },
  { id: "autonomous", kr: ["자율주행차"], label: "자율주행", symbols: ["TSLA", "MBLY", "PONY", "WRD"] },
  { id: "obesity", kr: ["비만치료제"], label: "비만치료제", symbols: ["LLY", "NVO", "VKTX"] },
  { id: "biotech", kr: ["제약업체", "면역항암제", "유전자 치료제/분석"], label: "바이오", symbols: ["XBI"] },
  { id: "vaccine", kr: ["백신/진단시약/방역(신종플루, AI 등)", "mRNA(메신저 리보핵산)"], label: "백신", symbols: ["MRNA", "BNTX", "NVAX"] },
  { id: "medai", kr: ["의료AI", "원격진료/비대면진료(U-Healthcare)"], label: "의료AI·원격의료", symbols: ["TEM", "HIMS", "TDOC"] },
  { id: "aisoft", kr: ["AI 챗봇(챗GPT 등)", "지능형로봇/인공지능(AI)", "음성인식"], label: "AI 소프트웨어", symbols: ["PLTR", "AI", "SOUN", "BBAI"] },
  { id: "memory", kr: ["HBM(고대역폭메모리)", "소캠(SOCAMM)"], label: "메모리", symbols: ["MU", "SNDK", "WDC"] },
  { id: "semiequip", kr: ["반도체 장비"], label: "반도체 장비", symbols: ["AMAT", "LRCX", "KLAC"] },
  { id: "powersemi", kr: ["전력반도체"], label: "전력반도체", symbols: ["ON", "WOLF"] },
  { id: "pcb", kr: ["반도체 기판(FC-BGA/PCB/MLB 등)", "PCB(FPCB 등)"], label: "PCB·기판", symbols: ["TTMI", "SANM"] },
  { id: "steel", kr: ["철강 주요종목", "철강 중소형"], label: "철강", symbols: ["NUE", "STLD", "CLF"] },
  { id: "copper", kr: ["비철금속", "전선"], label: "구리·비철", symbols: ["FCX", "SCCO"] },
  { id: "rareearth", kr: ["희귀금속(희토류 등)"], label: "희토류", symbols: ["MP", "USAR"] },
  { id: "gold", kr: ["귀금속(금/은)"], label: "금·은", symbols: ["NEM", "AEM", "PAAS"] },
  { id: "refiner", kr: ["정유"], label: "정유", symbols: ["VLO", "MPC", "PSX"] },
  { id: "shipping", kr: ["해운"], label: "해운", symbols: ["ZIM", "DAC", "MATX"] },
  { id: "airline", kr: ["항공/저가 항공사(LCC)"], label: "항공", symbols: ["DAL", "UAL", "AAL"] },
  { id: "stablecoin", kr: ["스테이블코인", "블록체인", "가상화폐(비트코인 등)"], label: "스테이블코인·코인 금융", symbols: ["CRCL", "COIN", "HOOD"] },
  { id: "fintech", kr: ["핀테크(FinTech)", "전자결제(전자화폐)"], label: "핀테크", symbols: ["PYPL", "XYZ", "AFRM"] },
  { id: "cosmetics", kr: ["화장품"], label: "화장품", symbols: ["ELF", "ULTA", "EL"] },
  { id: "game", kr: ["게임", "모바일게임(스마트폰)"], label: "게임", symbols: ["RBLX", "TTWO", "EA"] },
  { id: "casino", kr: ["카지노"], label: "카지노", symbols: ["LVS", "WYNN", "MGM"] },
  { id: "cannabis", kr: ["마리화나(대마)"], label: "대마", symbols: ["TLRY", "CGC", "MSOS"] },
  { id: "superconductor", kr: ["초전도체"], label: "초전도체", symbols: ["AMSC"] },
  { id: "ar", kr: ["증강현실(AR)", "가상현실(VR)"], label: "AR·VR", symbols: ["VUZI", "KOPN"] },
  { id: "printer3d", kr: ["3D 프린터"], label: "3D 프린터", symbols: ["DDD", "SSYS"] }
];

/* The broad market each basket is measured against, so a rally that lifts everything is not a theme. */
export const usMarketSymbol = "SPY";

/*
 * 측정에서 살아남은 짝 (2026-11-30, `node scripts/measure-us-theme-transfer.mjs --sigma 2`,
 * 2025-01~2026-11, 66짝 중 11개).
 *
 * cut은 묶음마다 평소 변동(SPY 대비 일간 표준편차)의 2배입니다(%p). 숫자는 방아쇠 없는 날 대비
 * 다음 국내장 테마 중앙 − 시장의 차이이고, 괄호는 시장을 이긴 밤의 비율입니다. 미국 밤을 5·9·13·17
 * 거래일 뒤 국내장에 잘못 짝지은 가짜 측정에서는 네 번 모두 0개가 통과했습니다.
 *
 * 메모리는 **시가만**입니다(종가는 기준보다 약함 — 장중에 갭을 반납). 기존 SOX 방아쇠와 겹칩니다.
 * 12월에 다시 재서 cut과 숫자를 고칩니다.
 */
export const usThemeSurvivors = [
  { basket: "semiequip", cut: 5.9, gap: "+1.68%p(77%)", nights: 13, ret: "+2.27%p(77%)", theme: "반도체 장비" },
  { basket: "gold", cut: 5.4, gap: "+2.00%p(82%)", nights: 11, ret: "+1.90%p(73%)", theme: "귀금속(금/은)" },
  { basket: "biotech", cut: 3.1, gap: null, nights: 12, ret: "+1.62%p(92%)", theme: "면역항암제" },
  { basket: "quantum", cut: 12.1, gap: "+1.80%p(100%)", nights: 18, ret: "+1.42%p(83%)", theme: "양자암호/양자컴퓨팅" },
  { basket: "nuclear", cut: 8.2, gap: null, nights: 14, ret: "+1.31%p(86%)", theme: "원자력발전소 해체" },
  { basket: "nuclear", cut: 8.2, gap: null, nights: 14, ret: "+1.27%p(79%)", theme: "핵융합에너지" },
  { basket: "stablecoin", cut: 8.1, gap: null, nights: 18, ret: "+1.05%p(67%)", theme: "스테이블코인" },
  { basket: "space", cut: 9.9, gap: null, nights: 17, ret: "+1.04%p(71%)", theme: "우주항공산업(누리호/인공위성 등)" },
  { basket: "airline", cut: 4.9, gap: null, nights: 13, ret: "+1.01%p(69%)", theme: "항공/저가 항공사(LCC)" },
  { basket: "memory", cut: 8.6, gap: "+1.73%p(69%)", nights: 16, ret: null, theme: "HBM(고대역폭메모리)" },
  { basket: "memory", cut: 8.6, gap: "+2.12%p(88%)", nights: 16, ret: null, theme: "소캠(SOCAMM)" }
];
