"""The website's AI (web/src/lib/gemini.ts): when a free model is used up, the next one answers. Google and Groq are pretended."""
import json
import pathlib
import shutil
import subprocess
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
RUN = r"""
import fs from "node:fs";
const { status, parts, keys } = JSON.parse(fs.readFileSync(0, "utf8"));
Object.assign(process.env, keys);
const asked = [];
const google = ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-4-flash-preview", "gemini-3.8-flash-tts"];
const groq = ["openai/gpt-oss-20b", "openai/gpt-oss-120b", "whisper-large-v3"];
globalThis.fetch = async (url, init) => {
  if (url.includes("/models?")) return Response.json({ models: google.map((n) => ({ name: "models/" + n, supportedGenerationMethods: ["generateContent"] })) });
  if (url.endsWith("/models")) return Response.json({ data: groq.map((id) => ({ id })) });
  const model = url.match(/models\/(.+):/)?.[1] ?? JSON.parse(init.body).model;
  asked.push(model);
  const s = status[model] ?? 200;
  if (s === "hang") throw new DOMException("slow", "TimeoutError");
  if (typeof s === "number" && s !== 200) return new Response(s === 429 ? "quotaId: GenerateRequestsPerDayPerProjectPerModel-FreeTier" : "no", { status: s });
  const text = typeof s === "string" ? s : JSON.stringify({ reply: model });
  return Response.json(url.includes("groq") ? { choices: [{ message: { content: text } }] } : { candidates: [{ content: { parts: [{ text: "hm", thought: true }, { text }] } }] });
};
console.warn = () => {};
const { generateJson } = await import("./gemini.ts");
const out = [];
for (let i = 0; i < 2; i++) out.push(await generateJson(parts).catch((e) => e.constructor.name + ": " + e.message));
console.log(JSON.stringify({ out, asked }));
"""
BOTH = {"GEMINI_API_KEY": "g", "GROQ_API_KEY": "q"}
FULL, LITE = ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-4-flash-preview"], ["gemini-3.5-flash-lite"]


@unittest.skipUnless(shutil.which("node"), "needs node")
class SiteAI(unittest.TestCase):
    def ask(self, status, parts=({"text": "Which jobs today?"},), keys=BOTH):
        with tempfile.TemporaryDirectory() as d:
            d = pathlib.Path(d)
            (d / "node_modules/server-only").mkdir(parents=True)
            (d / "node_modules/server-only/index.js").write_text("")
            (d / "gemini.ts").write_text((ROOT / "web/src/lib/gemini.ts").read_text())
            (d / "run.mjs").write_text(RUN)
            r = subprocess.run(["node", "--experimental-strip-types", "--no-warnings", str(d / "run.mjs")], capture_output=True, text=True,
                               input=json.dumps({"status": status, "parts": list(parts), "keys": keys}))
        if r.returncode and "strip-types" in r.stderr:
            self.skipTest("this node can't run TypeScript")
        self.assertEqual(r.returncode, 0, r.stderr[:600])
        got = json.loads(r.stdout)
        return got["out"], got["asked"]

    def test_next_model_when_one_is_used_up(self):
        out, asked = self.ask({"gemini-3.8-flash": 429, "gemini-3.6-flash": 503, "gemini-4-flash-preview": "hang"})
        self.assertEqual(out, [{"reply": LITE[0]}] * 2)
        self.assertEqual(asked, FULL + LITE + FULL[1:] + LITE)  # the used-up one isn't asked a second time

    def test_groq_after_every_gemini_model(self):
        gone = dict.fromkeys(FULL + LITE, 429)
        out, asked = self.ask(gone)
        self.assertEqual(out[0], {"reply": "openai/gpt-oss-120b"})
        self.assertEqual(asked, FULL + LITE + ["openai/gpt-oss-120b"] * 2)
        out, _ = self.ask({**gone, "openai/gpt-oss-120b": '{"items": [{"i": 1}]}'})
        self.assertEqual(out[0], [{"i": 1}])  # Groq wraps a list in an object
        out, asked = self.ask(gone, parts=[{"inline_data": {"mime_type": "application/pdf", "data": ""}}, {"text": "Read"}])
        self.assertEqual(asked, FULL + LITE)  # Groq can't read a PDF
        self.assertIn("busy or used up", out[0])

    def test_unreadable_answer_and_bad_key(self):
        self.assertEqual(self.ask({"gemini-3.8-flash": "Sorry, no JSON"})[0][0], {"reply": "gemini-3.6-flash"})
        self.assertEqual(self.ask({"gemini-3.8-flash": '```json\n{"reply": "ok"}\n```'})[0][0], {"reply": "ok"})
        out, asked = self.ask({"gemini-3.8-flash": 403}, keys={"GEMINI_API_KEY": "g"})
        self.assertIn("rejected the AI key", out[0])
        self.assertEqual(asked, ["gemini-3.8-flash"] * 2)
        self.assertIn("Add GEMINI_API_KEY", self.ask({}, keys={})[0][0])


if __name__ == "__main__":
    unittest.main()
