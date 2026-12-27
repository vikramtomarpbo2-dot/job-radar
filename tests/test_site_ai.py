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
const { status, parts, keys, options } = JSON.parse(fs.readFileSync(0, "utf8"));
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
for (let i = 0; i < 2; i++) out.push(await generateJson(parts, 0.4, options).catch((e) => e.constructor.name + ": " + e.message));
console.log(JSON.stringify({ out, asked }));
"""
BOTH = {"GEMINI_API_KEY": "g", "GROQ_API_KEY": "q"}
FULL, LITE = ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-4-flash-preview"], ["gemini-3.5-flash-lite"]


@unittest.skipUnless(shutil.which("node"), "needs node")
class SiteAI(unittest.TestCase):
    def ask(self, status, parts=({"text": "Which jobs today?"},), keys=BOTH, **options):
        with tempfile.TemporaryDirectory() as d:
            d = pathlib.Path(d)
            (d / "node_modules/server-only").mkdir(parents=True)
            (d / "node_modules/server-only/index.js").write_text("")
            (d / "gemini.ts").write_text((ROOT / "web/src/lib/gemini.ts").read_text())
            (d / "run.mjs").write_text(RUN)
            r = subprocess.run(["node", "--experimental-strip-types", "--no-warnings", str(d / "run.mjs")], capture_output=True, text=True,
                               input=json.dumps({"status": status, "parts": list(parts), "keys": keys, "options": options}))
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

    def test_chat_asks_the_fast_ones_first(self):
        out, asked = self.ask({}, quick=True)
        self.assertEqual(asked, ["openai/gpt-oss-20b"] * 2)  # the best one is left for applications
        out, asked = self.ask({"openai/gpt-oss-20b": 429, "openai/gpt-oss-120b": 429, LITE[0]: 503}, quick=True)
        self.assertEqual(asked[:4], ["openai/gpt-oss-20b", "openai/gpt-oss-120b", LITE[0], FULL[0]])
        self.assertEqual(out[0], {"reply": FULL[0]})

    def test_unreadable_answer_and_bad_key(self):
        self.assertEqual(self.ask({"gemini-3.8-flash": "Sorry, no JSON"})[0][0], {"reply": "gemini-3.6-flash"})
        self.assertEqual(self.ask({"gemini-3.8-flash": '```json\n{"reply": "ok"}\n```'})[0][0], {"reply": "ok"})
        out, asked = self.ask({"gemini-3.8-flash": 403}, keys={"GEMINI_API_KEY": "g"})
        self.assertIn("rejected the AI key", out[0])
        self.assertEqual(asked, ["gemini-3.8-flash"] * 2)
        self.assertIn("Add GEMINI_API_KEY", self.ask({}, keys={})[0][0])

    def test_chat_answer_without_ids_and_markdown(self):
        job = "ed6c8234-e01d-48c1-8716-71a6053ed985"
        said = [f"1. **Planner** at Acme (/jobs/{job}) - fits.", f"Apply to Planner at Acme (ID {job}), then rest.", f"* [Planner](/jobs/{job}) at Acme",
                f"Open /jobs/{job} (pay ₹30,000) today", "Quality Engineer (Fresher) at Acme (Pune)"]
        with tempfile.TemporaryDirectory() as d:
            (pathlib.Path(d) / "plain.ts").write_text((ROOT / "web/src/lib/plain.ts").read_text())
            (pathlib.Path(d) / "run.mjs").write_text('import { plain } from "./plain.ts"; import fs from "node:fs";\n'
                                                     'console.log(JSON.stringify(JSON.parse(fs.readFileSync(0, "utf8")).map(plain)));')
            r = subprocess.run(["node", "--experimental-strip-types", "--no-warnings", f"{d}/run.mjs"], capture_output=True, text=True, input=json.dumps(said))
        if r.returncode and "strip-types" in r.stderr:
            self.skipTest("this node can't run TypeScript")
        self.assertEqual(json.loads(r.stdout), ["1. Planner at Acme - fits.", "Apply to Planner at Acme, then rest.", "• Planner at Acme",
                                                "Open (pay ₹30,000) today", "Quality Engineer (Fresher) at Acme (Pune)"])


if __name__ == "__main__":
    unittest.main()
