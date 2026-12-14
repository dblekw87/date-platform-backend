import { appendFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { kakaoConfigured, sendKakaoMemo } from "./kakao.mjs";
import { sendTelegram, telegramConfigured } from "./telegram.mjs";

/**
 * 알림 한 통을, 열려 있는 길로.
 *
 * 알림마다 어느 길로 보낼지 고르게 두면 하나를 옮길 때 나머지가 뒤에 남습니다.
 * 실제로 그랬습니다 -- 재료 알림만 텔레그램으로 옮겼더니 짝꿍·주도주·미국 급등은
 * 카카오에 남아, 카카오 토큰이 만료되는 날 그 셋만 조용히 멈추는 상태가 됐습니다.
 *
 * **텔레그램이 있으면 텔레그램으로만 갑니다.** 둘 다 보내면 같은 알림이 두 번
 * 오고, 두 번 오는 알림은 읽지 않게 됩니다. 카카오는 텔레그램이 설정되지 않은
 * 기계를 위한 뒷길입니다.
 */

export function notifyConfigured(config) {
  return telegramConfigured(config) || kakaoConfigured(config);
}

export async function notify(config, { text, url }) {
  const ok = telegramConfigured(config)
    // 카카오는 링크를 따로 받지만 텔레그램은 본문에 붙입니다. 미리보기는
    // telegram.mjs가 끕니다.
    ? await sendTelegram(config, { text: url ? `${text}\n${url}` : text })
    : await sendKakaoMemo(config, { text, url });

  await logAlertBody(text, ok);

  return ok;
}

/*
 * 보낸 본문을 logs/alerts-YYYY-MM-DD.log에 한 통 한 줄로 남깁니다(2026-12-14 사용자 승인).
 * 서버 로그엔 "알림: 종가배팅 15:10 · 종목" 요약만 있어, 새로 붙인 줄(15:10 📐 오늘 장)이
 * 실제로 나갔는지 확인할 길이 텔레그램 화면뿐이었습니다. 실패해도 알림은 막지 않습니다.
 */
async function logAlertBody(text, ok) {
  try {
    const now = new Date();
    const kst = new Date(now.getTime() + 9 * 3600_000).toISOString();
    const directory = resolve("logs");

    await mkdir(directory, { recursive: true });
    await appendFile(resolve(directory, `alerts-${kst.slice(0, 10)}.log`),
      `${kst.slice(11, 19)} ${ok ? "sent" : "FAILED"} ${String(text ?? "").replace(/\r?\n/g, " ⏎ ")}\n`, "utf8");
  } catch (error) {
    console.warn("alert body log failed", error instanceof Error ? error.message : error);
  }
}
