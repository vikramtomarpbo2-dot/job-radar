import unittest
from unittest import mock

from radar import ai, usage


class FailOver(unittest.TestCase):
    def setUp(self):
        ai.DOWN.clear(), ai.EXHAUSTED.clear(), ai.WORKING.clear()
        self.asked = []
        env = {"AWS_AI": "on", "GROQ_API_KEY": "x", "GEMINI_API_KEY": "x"}
        for p in (mock.patch.dict("os.environ", env), mock.patch.object(usage, "hit")):
            p.start()
            self.addCleanup(p.stop)

    def services(self, **answers):
        def make(name):
            def ask(prompt, deadline, kind, schema=None):
                self.asked.append(name)
                a = answers[name]
                if isinstance(a, Exception):
                    raise a
                return a
            return ask
        for name in ("bedrock", "groq", "gemini"):
            p = mock.patch.object(ai, "_" + name, make(name))
            p.start()
            self.addCleanup(p.stop)

    def test_aws_first(self):
        self.services(bedrock='{"a":1}', groq="", gemini="")
        self.assertEqual(ai._generate("x", kind="write"), '{"a":1}')
        self.assertEqual(self.asked, ["bedrock"])

    def test_backups_in_order(self):
        self.services(bedrock=ai.TryNext("no"), groq=ai.TryNext("limit"), gemini="ok")
        self.assertEqual(ai._generate("x", kind="write"), "ok")
        self.assertEqual(self.asked, ["bedrock", "groq", "gemini"])
        self.asked.clear()
        self.assertEqual(ai._generate("x", kind="score"), "ok")
        self.assertEqual(self.asked, ["bedrock", "gemini"])

    def test_empty_answer_asks_the_next(self):
        self.services(bedrock="  ", groq="ok", gemini="no")
        self.assertEqual(ai._generate("x", kind="write"), "ok")

    def test_nobody_answers(self):
        self.services(bedrock=ai.TryNext("a"), groq=ai.TryNext("b"), gemini=ai.TryNext("c"))
        with self.assertRaises(RuntimeError):
            ai._generate("x")

    def test_a_refusal_skips_aws_for_the_run(self):
        from botocore.exceptions import ClientError
        client = mock.Mock()
        client.converse.side_effect = ClientError({"Error": {"Code": "ValidationException", "Message": "Operation not allowed"}}, "Converse")
        with mock.patch.object(ai, "_bedrock_client", client), mock.patch.object(ai, "_groq", return_value="ok"):
            self.assertEqual(ai._generate("x", kind="write"), "ok")
            self.assertEqual(ai._generate("x", kind="write"), "ok")
        self.assertEqual(client.converse.call_count, 1)

    def test_a_runaway_answer_is_asked_again_without_a_schema(self):
        def reply(text, finish):
            r = mock.Mock(status_code=200, text="")
            r.json.return_value = {"candidates": [{"finishReason": finish, "content": {"parts": [{"text": text}]}}]}
            return r
        sent = []

        def post(url, json=None, **kw):
            sent.append("responseSchema" in json["generationConfig"])
            return reply('[ { "i": 0, "score": 65, "reason": "Data' + " " * 50, "MAX_TOKENS") if sent[-1] else reply('[{"i":0,"score":65}]', "STOP")
        with mock.patch.object(ai, "_pool", lambda kind="score": ["flash-lite"]), mock.patch.object(ai.requests, "post", post), \
                mock.patch.object(ai, "_no_schema", set()), mock.patch.object(ai, "_think_choice", {"flash-lite": None}):
            self.assertEqual(ai._gemini("x", 60, "score", ai.SCHEMA), '[{"i":0,"score":65}]')
        self.assertEqual(sent, [True, False])

    def test_cut_off_answers_keep_the_whole_objects(self):
        self.assertEqual(ai.parse_json_array('[{"i":0,"score":70},{"i":1,"score":40},{"i":2,"sc'), [{"i": 0, "score": 70}, {"i": 1, "score": 40}])
        self.assertEqual(ai.parse_json_array('{"items":[{"i":0}]}'), [{"i": 0}])
        # a stray quote or a line break in one text doesn't cost the other jobs' scores, nor a second question
        broken = '[{"i":0,"score":75,"reason":"Matches "lean" work","summary":"x","min_experience":2,"eligible":true},{"i":1,"score":40,"reason":"a\nb"},{"i":2,"score":4'
        self.assertEqual(ai.parse_json_array(broken), [{"i": 0, "score": 75, "reason": 'Matches "lean" work', "summary": "x", "min_experience": 2, "eligible": True},
                                                       {"i": 1, "score": 40, "reason": "a\nb"}])


if __name__ == "__main__":
    unittest.main()
