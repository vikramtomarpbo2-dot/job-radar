import functools
import json
import unittest
from unittest import mock

from radar import ai, usage
from tests.sample import job


KEYS = {"AWS_AI": "on", "GROQ_API_KEY": "x", "GEMINI_API_KEY": "x"}
NONE = dict.fromkeys(("CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "OPENROUTER_API_KEY", "GROQ_MODEL", "GEMINI_MODEL", "AI_OFF"), "")


def reply(status=200, body=None, text="", headers=None):
    r = mock.Mock(status_code=status, text=text, headers=headers or {})
    r.json.return_value = body or {}
    return r


def google(text, finish="STOP"):
    return reply(body={"candidates": [{"finishReason": finish, "content": {"parts": [{"text": text}]}}]})


def chat(text):
    return reply(body={"choices": [{"message": {"content": text}, "finish_reason": "stop"}]})


class Base(unittest.TestCase):
    def setUp(self):
        for x in (ai.DOWN, ai.EXHAUSTED, ai.WORKING, ai._think_choice, ai._free_at, ai._hung, ai._no_json):
            x.clear()
        self.asked = []
        for p in (mock.patch.dict("os.environ", {**NONE, **KEYS}), mock.patch.object(usage, "hit"), mock.patch.object(ai.time, "sleep")):
            p.start()
            self.addCleanup(p.stop)


class FailOver(Base):
    def services(self, **answers):
        """The services named here answer (or refuse) like this; every other one has no answer."""
        def ask(name, prompt, deadline, kind):
            self.asked.append(name)
            a = answers.get(name, ai.TryNext("off"))
            a = a.pop(0) if isinstance(a, list) else a
            if isinstance(a, Exception):
                raise a
            return a
        for name in ("bedrock", "groq", "gemini", "gemma"):
            p = mock.patch.object(ai, "_" + name, functools.partial(ask, name))
            p.start()
            self.addCleanup(p.stop)
        p = mock.patch.object(ai, "_host", ask)
        p.start()
        self.addCleanup(p.stop)

    def test_aws_first(self):
        self.services(bedrock='{"a":1}')
        self.assertEqual(ai._generate("x", kind="write"), '{"a":1}')
        self.assertEqual(ai._generate("x", first="gemma"), '{"a":1}')
        self.assertEqual(self.asked, ["bedrock", "bedrock"])

    def test_backups_in_order(self):
        self.services(gemma="ok")
        self.assertEqual(ai._generate("x", kind="write"), "ok")
        self.assertEqual(self.asked, ["bedrock", "groq", "gemini", "gemma"])
        self.asked.clear()
        self.assertEqual(ai._generate("x", kind="score"), "ok")
        self.assertEqual(self.asked, ["bedrock", "gemini", "gemma"])
        self.asked.clear()
        self.assertEqual(ai._generate("x", kind="score", first="gemma"), "ok")
        self.assertEqual(self.asked, ["bedrock", "gemma"])

    def test_a_service_without_its_key_is_not_asked(self):
        self.services()
        with self.assertRaises(RuntimeError):
            ai._generate("x")
        self.assertEqual(self.asked, ["bedrock", "gemini", "gemma", "groq"])
        self.asked.clear()
        with mock.patch.dict("os.environ", {"CLOUDFLARE_API_TOKEN": "x", "CLOUDFLARE_ACCOUNT_ID": "x", "OPENROUTER_API_KEY": "x", "AI_OFF": "gemma, x"}), \
                self.assertRaises(RuntimeError):
            ai._generate("x")
        self.assertEqual(self.asked, ["bedrock", "gemini", "cloudflare", "openrouter", "groq"])
        with mock.patch.dict("os.environ", dict.fromkeys(KEYS, "")):
            self.assertFalse(ai.enabled())

    def test_scores_wait_a_minute_rather_than_take_the_answers_meant_for_writing(self):
        self.services(gemini=ai.TryNext("quota"), gemma=[ai.Busy("minute"), "ok"], groq="no")
        self.assertEqual(ai._generate("x", kind="score"), "ok")
        self.assertNotIn("groq", self.asked)
        self.assertEqual(ai.time.sleep.call_count, 1)

    def test_empty_answer_asks_the_next(self):
        self.services(bedrock="  ", groq="ok")
        self.assertEqual(ai._generate("x", kind="write"), "ok")

    def test_a_refusal_skips_aws_for_the_run(self):
        from botocore.exceptions import ClientError
        client = mock.Mock()
        client.converse.side_effect = ClientError({"Error": {"Code": "ValidationException", "Message": "Operation not allowed"}}, "Converse")
        with mock.patch.object(ai, "_bedrock_client", client), mock.patch.object(ai, "_groq", return_value="ok"):
            self.assertEqual(ai._generate("x", kind="write"), "ok")
            self.assertEqual(ai._generate("x", kind="write"), "ok")
        self.assertEqual(client.converse.call_count, 1)


class Google(Base):
    MODELS = ["gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemma-4-26b-a4b-it", "gemma-4-31b-it", "gemma-3n-e4b-it"]

    def setUp(self):
        super().setUp()
        p = mock.patch.object(ai, "_ALL", self.MODELS)
        p.start()
        self.addCleanup(p.stop)

    def post(self, answers):
        def post(url, json=None, **kw):
            self.asked.append(url.split("/")[-1].split(":")[0])
            return answers[self.asked[-1]]
        return mock.patch.object(ai.requests, "post", post)

    def test_each_kind_has_its_own_models(self):
        self.assertEqual(ai._pool("score"), self.MODELS[1:3])
        self.assertEqual(ai._pool("write"), self.MODELS[:1])
        self.assertEqual(ai._gemma_pool(), self.MODELS[3:4])  # the quick one
        with mock.patch.object(ai, "_ALL", self.MODELS[:3]):  # a key without Gemma: everything Gemini has
            self.assertEqual(ai._pool("score"), self.MODELS[1:3] + self.MODELS[:1])

    def test_a_runaway_answer_goes_to_the_next_model(self):
        with self.post({self.MODELS[1]: google('[ { "i": 0, "score": 65, "reason": "Data' + " " * 50, "MAX_TOKENS"), self.MODELS[2]: google('[{"i":0,"score":65}]')}):
            self.assertEqual(ai._gemini("x", 60, "score"), '[{"i":0,"score":65}]')
        self.assertEqual(self.asked, self.MODELS[1:3])

    def test_gemma_when_a_minute_or_a_day_is_used_up(self):
        def full(quota):
            return reply(429, {"error": {"details": [{"violations": [{"quotaId": quota}]}, {"retryDelay": "31s"}]}})
        minute, day = full("GenerateContentInputTokensPerModelPerMinute-FreeTier"), full("GenerateRequestsPerDayPerProjectPerModel-FreeTier")
        with self.post({self.MODELS[3]: minute}):
            for _ in range(2):  # the second time nobody is asked: it has 31 seconds to wait
                with self.assertRaises(ai.Busy):
                    ai._gemma("x", 60, "score")
        self.assertEqual(self.asked, self.MODELS[3:4])
        ai._free_at.clear()
        with self.post({self.MODELS[3]: day, self.MODELS[4]: google("ok")}):
            with self.assertRaises(ai.TryNext):
                ai._gemma("x", 60, "score")
            self.assertEqual(ai._gemma("x", 60, "score"), "ok")

    def test_gemma_gets_no_more_tokens_than_its_minute_takes(self):
        question = "x" * 22_000  # 5,000 tokens: three a minute
        with mock.patch.object(ai.time, "monotonic", return_value=1000.0):
            waits = [ai._turn("gemma", question) for _ in range(3)]
        self.assertEqual([None if w is None else round(w) for w in waits], [0, 23, None])

    def test_a_model_that_hangs_twice_rests(self):
        with mock.patch.object(ai.requests, "post", side_effect=ai.requests.ReadTimeout):
            for _ in range(2):
                with self.assertRaises(ai.TryNext):
                    ai._gemini("x", 60, "score")
        with self.post({}), self.assertRaises(ai.Busy):
            ai._gemini("x", 60, "score")
        self.assertEqual(self.asked, [])

    def test_high_demand_is_worth_another_question(self):
        with self.post({self.MODELS[1]: reply(503), self.MODELS[2]: google("ok")}):
            self.assertEqual(ai._gemini("x", 60, "score"), "ok")
        self.assertEqual(self.asked, [self.MODELS[1]] * 3 + [self.MODELS[2]])
        self.asked.clear()
        with self.post({self.MODELS[3]: reply(503)}), self.assertRaises(ai.Busy):
            ai._gemma("x", 60, "score")
        self.assertEqual(self.asked, self.MODELS[3:4] * 6)


class Hosts(Base):
    def test_cloudflare_and_its_day(self):
        with mock.patch.dict("os.environ", {"CLOUDFLARE_API_TOKEN": "key", "CLOUDFLARE_ACCOUNT_ID": "ab12/../x"}):
            with mock.patch.object(ai.requests, "post", return_value=chat("ok")) as post:
                self.assertEqual(ai._host("cloudflare", "x", 60, "score"), "ok")
            self.assertIn("/accounts/ab12x/ai/v1/chat/completions", post.call_args.args[0])
            self.assertEqual(post.call_args.kwargs["headers"], {"Authorization": "Bearer key"})
            self.assertEqual(post.call_args.kwargs["json"]["chat_template_kwargs"], {"enable_thinking": False})
            full = reply(429, text="you have used up your daily free allocation of 10,000 neurons")
            with mock.patch.object(ai.requests, "post", return_value=full), self.assertRaises(ai.TryNext):
                ai._host("cloudflare", "x", 60, "score")
            self.assertFalse(ai._on("cloudflare"))

    def test_openrouter_only_with_hosts_that_keep_nothing(self):
        gone = reply(404, text="No endpoints found matching your data policy")
        with mock.patch.dict("os.environ", {"OPENROUTER_API_KEY": "key"}), mock.patch.object(ai.requests, "post", side_effect=[gone, chat("ok")]) as post:
            self.assertEqual(ai._host("openrouter", "x", 60, "score"), "ok")
        for c in post.call_args_list:
            self.assertEqual(c.kwargs["json"]["provider"], {"data_collection": "deny"})
            self.assertTrue(c.kwargs["json"]["model"].endswith(":free"))

    def test_a_model_without_json_mode_and_a_bad_key(self):
        with mock.patch.object(ai.requests, "post", side_effect=[reply(400, text="response_format is not supported"), chat("ok")]) as post:
            self.assertEqual(ai._host("cloudflare", "x", 60, "score"), "ok")
        self.assertNotIn("response_format", post.call_args.kwargs["json"])
        with mock.patch.object(ai, "_groq_models", lambda kind: ["a", "b"]), mock.patch.object(ai.requests, "post", return_value=reply(401, text="bad key")) as post, \
                self.assertRaises(ai.TryNext):
            ai._groq("x", 60, "write")
        self.assertEqual((post.call_count, ai._on("groq")), (1, False))

    def test_groq_one_model_after_the_other(self):
        day = reply(429, text="Rate limit reached for model `a` on requests per day (RPD): Limit 100, Used 100")
        with mock.patch.object(ai, "_groq_models", lambda kind: ["a", "b"]), mock.patch.object(ai.requests, "post", side_effect=[day, chat("ok"), chat("ok")]) as post:
            self.assertEqual([ai._groq("x", 60, "write") for _ in range(2)], ["ok", "ok"])
        self.assertEqual([c.kwargs["json"]["model"] for c in post.call_args_list], ["a", "b", "b"])


    def test_groqs_smallest_model_writes_nothing(self):
        names = ["openai/gpt-oss-20b", "openai/gpt-oss-120b", "qwen/qwen3.8-27b", "whisper-large-v3", "allam-2-7b"]
        with mock.patch.object(ai, "_groq_model", {}), mock.patch.object(ai.requests, "get", return_value=reply(body={"data": [{"id": n} for n in names]})):
            self.assertEqual(ai._groq_models("score"), ["openai/gpt-oss-120b", "qwen/qwen3.8-27b", "openai/gpt-oss-20b"])
            self.assertEqual(ai._groq_models("write"), ["openai/gpt-oss-120b", "qwen/qwen3.8-27b"])


class Answers(unittest.TestCase):
    def test_what_an_ai_reads_of_you(self):
        cv = "Asha Example | +968 9000 0000 | asha@example.org | linkedin.com/in/asha-example\nJun 2024 - Present, cut reporting time by 40%"
        text = ai._profile_text({"cv_text": cv})
        for private in ("9000", "asha@", "linkedin"):
            self.assertNotIn(private, text)
        self.assertIn("Jun 2024 - Present, cut reporting time by 40%", text)

    def test_scores_under_another_name(self):
        said = [{"i": 0, "candidate_score": 45}, {"i": 1, "candidate_fit": {"i": 1, "score": 35, "reason": "x"}}, {"i": 2, "sc": 30}, {"i": 3, "score": 5}, {"i": 4}]
        with mock.patch.object(ai, "_generate", return_value=json.dumps(said)):
            got = ai._score_batch([job(f"J{i}") for i in range(5)], "p")
        self.assertEqual([(x["i"], x["score"]) for x in got], [(0, 45), (1, 35), (2, 30), (3, 5)])

    def test_cut_off_answers_keep_the_whole_objects(self):
        self.assertEqual(ai.parse_json_array('[{"i":0,"score":70},{"i":1,"score":40},{"i":2,"sc'), [{"i": 0, "score": 70}, {"i": 1, "score": 40}])
        self.assertEqual(ai.parse_json_array('{"items":[{"i":0}]}'), [{"i": 0}])
        # a stray quote or a line break in one text doesn't cost the other jobs' scores, nor a second question
        broken = '[{"i":0,"score":75,"reason":"Matches "lean" work","summary":"x","min_experience":2,"eligible":true},{"i":1,"score":40,"reason":"a\nb"},{"i":2,"score":4'
        self.assertEqual(ai.parse_json_array(broken), [{"i": 0, "score": 75, "reason": 'Matches "lean" work', "summary": "x", "min_experience": 2, "eligible": True},
                                                       {"i": 1, "score": 40, "reason": "a\nb"}])


if __name__ == "__main__":
    unittest.main()
