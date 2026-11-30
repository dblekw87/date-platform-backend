import { query } from "../db/client.mjs";

/**
 * 미국 테마 묶음이 뛴 밤, 왜 뛰었는지 기사로 분류합니다.
 *
 * 2026-11-30 사용자: "미국 테마주가 오르면 왜 올랐는지에 대한 재료도 판단하는 건가".
 * 가설은 정책·업계 전체 사건(EU 양자법 → SEALSQ·아킷)이면 국내로 넘어오고, 한 회사만의 사건
 * (실적·계약·인수)이면 잘 안 넘어온다는 것입니다. **아직 측정으로 확인되지 않은 가설**이라
 * 알림에는 분류만 붙이고 거르는 데 쓰지 않습니다.
 *
 * 분류(위에서부터 먼저 맞는 것):
 *   policy   정책·규제·정부·업계 전체를 말하는 제목이 하나라도 있음
 *   company  회사 하나의 실적·계약·인수·증자 제목만 있고, 묶음에서 +5% 넘게 오른 종목이 하나뿐
 *   pack     기사로는 이유를 못 찾았지만 묶음에서 두 종목 이상이 +5% 넘게 같이 오름
 *   none     기사 없음
 *
 * 우리 미국 뉴스는 2026-08부터 쌓였고 종목 꼬리표가 성깁니다(11/27 EU 양자법 기사는 0건, SEALSQ는
 * "회사 소식 없이 +22%" 한 줄). 그래서 꼬리표와 제목 낱말 둘 다로 찾습니다. '소식 없음'은 이유가
 * 없다는 뜻이 아니라 **우리가 못 찾았다**는 뜻입니다.
 */
const topicTerms = {
  ai: /\b(AI|artificial intelligence|Palantir|SoundHound|BigBear)\b/i,
  airline: /\b(airline|airlines|jet fuel|air travel|Delta|United Airlines|American Airlines)\b/i,
  ar: /\b(augmented reality|smart glasses|AR glasses|Vuzix|Kopin)\b/i,
  autonomous: /\b(robotaxi|self-driving|autonomous|Mobileye|Pony\.ai|WeRide)\b/i,
  biotech: /\b(biotech|XBI|FDA|drug ?maker)\b/i,
  cannabis: /\b(cannabis|marijuana|rescheduling|Tilray|Canopy)\b/i,
  casino: /\b(casino|Macau|Las Vegas Sands|Wynn|MGM)\b/i,
  cooling: /\b(liquid cooling|data ?center|Vertiv|Modine|nVent)\b/i,
  copper: /\b(copper|Freeport|Southern Copper)\b/i,
  cosmetics: /\b(cosmetics|beauty|e\.l\.f\.|Ulta|Estee Lauder)\b/i,
  cyber: /\b(cyber ?security|cyberattack|hack|breach|ransomware|CrowdStrike|Palo Alto Networks|Zscaler|Fortinet|SentinelOne|Okta|Cloudflare)\b/i,
  defense: /\b(defen[cs]e|Pentagon|NATO|military|Lockheed|Northrop|Raytheon|General Dynamics|L3Harris|Kratos)\b/i,
  drone: /\b(drone|drones|UAS|AeroVironment|Red Cat|Unusual Machines|Ondas)\b/i,
  ess: /\b(energy storage|battery storage|Fluence|Eos Energy|Stem Inc)\b/i,
  ev: /\b(electric vehicle|EV|Tesla|Rivian|Lucid|QuantumScape|Solid Power)\b/i,
  fintech: /\b(fintech|PayPal|Block|Affirm|payments)\b/i,
  game: /\b(video game|gaming|Roblox|Take-Two|Electronic Arts|GTA)\b/i,
  gold: /\b(gold|silver|bullion|Newmont|Agnico|Pan American)\b/i,
  hydrogen: /\b(hydrogen|fuel cell|Plug Power|Bloom Energy|FuelCell|Ballard)\b/i,
  lithium: /\b(lithium|Albemarle|SQM|Lithium Americas)\b/i,
  medai: /\b(Tempus|Hims|Teladoc|telehealth)\b/i,
  memory: /\b(memory|DRAM|NAND|HBM|Micron|SanDisk|Western Digital)\b/i,
  nuclear: /\b(nuclear|uranium|reactor|SMR|Cameco|Oklo|NuScale|Centrus|BWX)\b/i,
  obesity: /\b(obesity|GLP-1|weight[- ]loss|Eli Lilly|Novo Nordisk|Viking Therapeutics)\b/i,
  pcb: /\b(PCB|printed circuit|TTM Technologies|Sanmina)\b/i,
  powersemi: /\b(power semiconductor|silicon carbide|SiC|onsemi|Wolfspeed)\b/i,
  printer3d: /\b(3D print|additive manufacturing|3D Systems|Stratasys)\b/i,
  quantum: /\b(quantum|post-quantum|PQC|IonQ|Rigetti|D-Wave|SEALSQ|Arqit)\b/i,
  rareearth: /\b(rare earth|MP Materials|USA Rare Earth)\b/i,
  refiner: /\b(refiner|refining|crack spread|Valero|Marathon Petroleum|Phillips 66)\b/i,
  robot: /\b(robot|robotics|humanoid|Symbotic|Serve Robotics|Richtech|Intuitive Surgical|Teradyne)\b/i,
  semiequip: /\b(chip equipment|semiconductor equipment|wafer fab|Applied Materials|Lam Research|KLA)\b/i,
  shipping: /\b(shipping|container rates|freight rates|ZIM|Danaos|Matson)\b/i,
  solar: /\b(solar|First Solar|Enphase|SolarEdge|Sunrun|Nextracker)\b/i,
  space: /\b(space|satellite|rocket|launch|SpaceX|Rocket Lab|AST SpaceMobile|Intuitive Machines|Planet Labs|Redwire|BlackSky)\b/i,
  stablecoin: /\b(stablecoin|GENIUS Act|crypto|Circle|Coinbase|Robinhood)\b/i,
  steel: /\b(steel|Nucor|Steel Dynamics|Cleveland-Cliffs)\b/i,
  superconductor: /\b(superconduct|American Superconductor)\b/i,
  uam: /\b(eVTOL|air taxi|Joby|Archer Aviation|EHang)\b/i,
  vaccine: /\b(vaccine|mRNA|Moderna|BioNTech|Novavax)\b/i
};

const policyTerms = /\b(government|White House|Trump|Congress|Senate|House passes|bill|Pentagon|Department of|DoD|DOE|EU|European Commission|regulat\w*|executive order|tariff\w*|ban\w*|subsid\w*|grant\w*|polic(y|ies)|law|act\b|mandate\w*|approv\w*|FDA|FCC|NRC|sector|industry|stocks (rally|surge|soar|jump|rise)|shares (rally|surge|soar|jump))\b/i;
const companyTerms = /\b(earnings|results|revenue|guidance|quarter|Q[1-4]\b|contract|deal|partnership|acquir\w*|merger|buyout|offering|upgrade\w*|downgrade\w*|price target)\b/i;

export const reasonLabels = {
  company: "회사 개별",
  none: "소식 못 찾음",
  pack: "묶음 동반(이유 미상)",
  policy: "정책·업계"
};

/**
 * @param {{ id: string, symbols: string[] }} basket
 * @param {{ from: Date, to: Date, movers: string[] }} window movers = 그날 +5% 넘게 오른 묶음 종목
 */
export async function classifyUsThemeReason(config, basket, { from, movers, to }) {
  const terms = topicTerms[basket.id];
  // Filtered here, not in SQL: PostgreSQL reads `\b` as backspace, so the JS word
  // boundaries above would silently match nothing there. A night is ~1,500 US rows.
  const { rows } = await query(config, `
    SELECT headline, related_symbols FROM market_news_items
     WHERE region = 'US' AND published_at >= $1 AND published_at < $2
     ORDER BY published_at DESC LIMIT 5000`,
  [from, to]);
  const tagged = new Set(basket.symbols);
  const headlines = [...new Set(rows
    .filter((row) => (row.related_symbols ?? []).some((symbol) => tagged.has(symbol)) || terms?.test(row.headline))
    .map((row) => row.headline))];
  const policy = headlines.filter((headline) => policyTerms.test(headline));
  const company = headlines.filter((headline) => companyTerms.test(headline));

  if (policy.length) return { evidence: policy.slice(0, 2), kind: "policy" };
  if (company.length && movers.length <= 1) return { evidence: company.slice(0, 2), kind: "company" };
  if (movers.length >= 2) return { evidence: headlines.slice(0, 2), kind: "pack" };
  if (company.length) return { evidence: company.slice(0, 2), kind: "company" };

  return { evidence: headlines.slice(0, 1), kind: "none" };
}
