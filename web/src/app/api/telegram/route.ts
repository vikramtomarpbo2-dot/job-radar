import { NextResponse } from "next/server";

/** Telegram webhook for the ✅ Applied / ⭐ Save / ✖ Skip buttons on digest messages.
 *  The scanner registers the bot + a random secret in the database and points the webhook here. */
const ACTIONS: Record<string, { status: string; done: string }> = {
  a: { status: "applied", done: "✅ Marked as applied" },
  s: { status: "saved", done: "⭐ Saved to your tracker" },
  x: { status: "hidden", done: "✖ Skipped" },
  n: { status: "new", done: "↩ Undone" },
};
const OUTBOX: Record<string, { action: "approve" | "skip" | "draft"; done: string }> = {
  o: { action: "approve", done: "✅ Queued, sends within the hour" },
  k: { action: "skip", done: "✖ Not sending" },
  u: { action: "draft", done: "↩ Undone" },
};
const UUID = /^[0-9a-f-]{36}$/i;

type Button = { text: string; callback_data?: string; url?: string };
type Callback = {
  id: string; data?: string;
  message?: { message_id: number; chat: { id: number }; reply_markup?: { inline_keyboard: Button[][] } };
};

async function tg(token: string, method: string, payload: object) {
  await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), cache: "no-store",
  }).catch(() => null);
}

export async function POST(req: Request) {
  const secret = req.headers.get("x-telegram-bot-api-secret-token") ?? "";
  const update = await req.json().catch(() => null);
  const cb: Callback | undefined = update?.callback_query;
  const [code, jobId] = (cb?.data ?? "").split(":");
  const act = ACTIONS[code];
  const out = OUTBOX[code];
  if (!secret || !cb?.message || !(act || out) || !UUID.test(jobId ?? "")) return NextResponse.json({ ok: true });

  const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/${out ? "telegram_outbox" : "telegram_action"}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY! },
    body: JSON.stringify({ p_secret: secret, p_chat: String(cb.message.chat.id), p_job: jobId, p_action: out ? out.action : act.status }),
    cache: "no-store",
  });
  if (!res.ok) return NextResponse.json({ ok: true }); // wrong secret or chat: ignore silently
  const { bot_token: token, title, state } = (await res.json()) as { bot_token: string; title: string | null; state?: string | null };
  if (!token) return NextResponse.json({ ok: true });

  const links = (cb.message.reply_markup?.inline_keyboard ?? []).filter((row) => row.some((b) => b.url));
  let first: Button[];
  let done = (act ?? out).done;
  if (out) {
    if (!state) done = "This application was already sent or removed";
    first = !state ? [] : code === "u"
      ? [{ text: "✅ Send", callback_data: `o:${jobId}` }, { text: "✖ Don't send", callback_data: `k:${jobId}` }]
      : [{ text: `${out.done} · Undo`, callback_data: `u:${jobId}` }];
  } else {
    first = code === "n"
      ? [{ text: "✅ Applied", callback_data: `a:${jobId}` }, { text: "⭐ Save", callback_data: `s:${jobId}` }, { text: "✖ Skip", callback_data: `x:${jobId}` }]
      : [{ text: `${act.done} · Undo`, callback_data: `n:${jobId}` }];
  }

  await Promise.all([
    tg(token, "answerCallbackQuery", { callback_query_id: cb.id, text: title ? `${done}: ${title}`.slice(0, 190) : done }),
    tg(token, "editMessageReplyMarkup", {
      chat_id: cb.message.chat.id, message_id: cb.message.message_id,
      reply_markup: { inline_keyboard: first.length ? [first, ...links] : links },
    }),
  ]);
  return NextResponse.json({ ok: true });
}
