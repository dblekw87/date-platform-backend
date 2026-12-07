/**
 * 키움 REST API 접속(토큰·호출). 2026-12-07 사용자가 키를 등록했습니다(.env KIWOOM_API_KEY·KIWOOM_API_SECRET,
 * 실전 키 -- mockapi 는 "실전/모의 다름"으로 거부). 허용 IP 등록이 필요한 API 입니다.
 *
 * 토큰은 하루짜리(expires_dt 'YYYYMMDDHHmmss', KST)라 만료 10분 전까지 다시 씁니다.
 * 키·토큰 값은 로그에 찍지 않습니다.
 */

const timeoutMs = 8000;

let cached = { expiresAt: 0, token: null };
let pending = null;

export function kiwoomConfigured(config) {
  return Boolean(config.kiwoom?.appKey && config.kiwoom?.appSecret);
}

function expiry(text) {
  const match = String(text ?? "").match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/);

  if (!match) return Date.now() + 6 * 3_600_000;

  const [, y, mo, d, h, mi, s] = match;

  return new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}+09:00`).getTime();
}

async function issueToken(config) {
  const response = await fetch(`${config.kiwoom.baseUrl}/oauth2/token`, {
    body: JSON.stringify({ appkey: config.kiwoom.appKey, grant_type: "client_credentials", secretkey: config.kiwoom.appSecret }),
    headers: { "Content-Type": "application/json;charset=UTF-8" },
    method: "POST",
    signal: AbortSignal.timeout(timeoutMs)
  });
  const body = await response.json().catch(() => ({}));

  if (!body.token) throw new Error(`kiwoom token: HTTP ${response.status} ${body.return_code ?? ""} ${body.return_msg ?? ""}`.trim());

  cached = { expiresAt: expiry(body.expires_dt), token: body.token };

  return cached.token;
}

export async function kiwoomToken(config) {
  if (cached.token && Date.now() < cached.expiresAt - 10 * 60_000) return cached.token;

  pending ??= issueToken(config).finally(() => { pending = null; });

  return pending;
}

/** POST {path} with api-id header. 토큰이 막혔다고 하면 한 번만 새로 받아 다시 부릅니다. */
export async function kiwoomCall(config, path, apiId, body) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const token = await kiwoomToken(config);
    const response = await fetch(`${config.kiwoom.baseUrl}${path}`, {
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json;charset=UTF-8", "api-id": apiId, authorization: `Bearer ${token}` },
      method: "POST",
      signal: AbortSignal.timeout(timeoutMs)
    });
    const data = await response.json().catch(() => ({}));

    if ((response.status === 401 || /토큰|token/i.test(String(data.return_msg ?? ""))) && attempt === 0 && Number(data.return_code) !== 0) {
      cached = { expiresAt: 0, token: null };
      continue;
    }

    if (Number(data.return_code) !== 0) throw new Error(`kiwoom ${apiId}: HTTP ${response.status} ${data.return_code ?? ""} ${data.return_msg ?? ""}`.trim());

    return data;
  }

  throw new Error(`kiwoom ${apiId}: token refused twice`);
}
