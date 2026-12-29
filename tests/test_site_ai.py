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
const google = ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-4-flash-preview", "gemini-3.8-flash-tts",
  "gemma-4-31b-it", "gemma-4-26b-a4b-it", "gemma-3n-e4b-it"];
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
GEMINI = {"GEMINI_API_KEY": "g"}
BOTH = {**GEMINI, "GROQ_API_KEY": "q"}
GROQ = ["openai/gpt-oss-120b", "openai/gpt-oss-20b"]
GEMMA = ["gemma-4-26b-a4b-it", "gemma-4-31b-it"]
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
        out, asked = self.ask({LITE[0]: 429, FULL[0]: 503, FULL[1]: "hang"}, keys=GEMINI)
        self.assertEqual(out, [{"reply": FULL[2]}] * 2)
        self.assertEqual(asked, LITE + FULL + FULL)  # the used-up one isn't asked a second time

    def test_gemma_when_all_the_others_are_used_up(self):
        out, asked = self.ask(dict.fromkeys(GROQ + LITE + FULL, 429))
        self.assertEqual(out, [{"reply": GEMMA[0]}] * 2)
        self.assertEqual(asked, GROQ + LITE + FULL + [GEMMA[0]] * 2)

    def test_the_fast_ones_first(self):
        self.assertEqual(self.ask({})[1], [GROQ[0]] * 2)
        self.assertEqual(self.ask({}, chat=True)[1], [GROQ[1]] * 2)  # chat leaves the best one to applications
        out, asked = self.ask(dict.fromkeys(GROQ, 429))
        self.assertEqual((out[0], asked), ({"reply": LITE[0]}, GROQ + LITE + LITE))
        self.assertEqual(self.ask({GROQ[0]: '{"items": [{"i": 1}]}'})[0][0], [{"i": 1}])  # Groq wraps a list in an object

    def test_what_groq_cannot_take(self):
        self.assertEqual(self.ask({}, parts=[{"text": "x" * 20_000}])[1], LITE * 2)  # too long for its free plan
        pdf = [{"inline_data": {"mime_type": "application/pdf", "data": ""}}, {"text": "Read"}]
        out, asked = self.ask(dict.fromkeys(FULL + LITE, 429), parts=pdf)
        self.assertEqual(asked, LITE + FULL)
        self.assertIn("busy or used up", out[0])

    def test_unreadable_answer_and_bad_key(self):
        self.assertEqual(self.ask({GROQ[0]: "Sorry, no JSON"})[0][0], {"reply": GROQ[1]})
        self.assertEqual(self.ask({GROQ[0]: '```json\n{"reply": "ok"}\n```'})[0][0], {"reply": "ok"})
        out, asked = self.ask({LITE[0]: 403}, keys=GEMINI)
        self.assertIn("rejected the AI key", out[0])
        self.assertEqual(asked, LITE * 2)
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
