"""Who may read and change what in the database: every migration runs on an empty Postgres, then each kind of caller is tried.

Needs a throwaway server: TEST_DB="host=/tmp/pg user=postgres" (CI starts one, see .github/workflows/checks.yml). Skipped without it.
The caller roles and auth.email() stand in for the ones Amplify's backend adds."""
import json
import os
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).parents[1]
SERVER = os.getenv("TEST_DB", "")
OWNER, STRANGER = "owner@example.com", "stranger@example.com"
STUBS = """
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema auth;
create function auth.email() returns text language sql stable as $$ select current_setting('request.jwt.claims', true)::json->>'email' $$;
grant usage on schema auth, public to anon, authenticated, service_role;
grant execute on function auth.email() to anon, authenticated, service_role;
-- the most generous start: a backend that hands every new table and function to everyone, so only the rules in the migrations protect them
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
"""
SEED = f"""
insert into public.allowed_users values ('{OWNER}');
insert into public.app_secrets (name, value) values ('telegram_token', 'secret-1'), ('telegram_secret', 'hook'), ('vapid_private', 'secret-2');
insert into public.profile (id, full_name, phone, cv_text) values (1, 'Asha Example', '900', 'cv') on conflict (id) do update set full_name = excluded.full_name, phone = excluded.phone, cv_text = excluded.cv_text;
insert into public.jobs (key, title, company, url, source) values ('k1', 'Engineer', 'Acme', 'https://acme.example/1?x=1', 'test');
insert into public.autofill_tokens (hash, created_at) values
  (encode(sha256('fresh-code'), 'hex'), now() - interval '89 days'), (encode(sha256('old-code'), 'hex'), now() - interval '91 days');
insert into public.short_links (code, url) values ('abc123', 'https://wa.me/1');
"""


def psql(db, sql, ok=True):
    r = subprocess.run(["psql", "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-d", f"{SERVER} dbname={db}"], input=sql, text=True, capture_output=True)
    if ok and r.returncode:
        raise AssertionError(r.stderr[-1500:])
    return r


@unittest.skipUnless(SERVER, "TEST_DB is not set")
class Database(unittest.TestCase):
    DB = "seekers_rest_test"

    @classmethod
    def setUpClass(cls):
        psql("postgres", f"drop database if exists {cls.DB}")
        psql("postgres", f"create database {cls.DB}")
        psql(cls.DB, STUBS)
        for f in sorted((ROOT / "web/migrations").glob("*.sql")):
            psql(cls.DB, "begin;\n" + f.read_text(encoding="utf-8") + "\ncommit;")
        psql(cls.DB, SEED)
        q = "select tablename from pg_tables where schemaname = 'public' order by 1"
        cls.tables = psql(cls.DB, q).stdout.split()

    def run_as(self, role, sql, email=None):
        claims = json.dumps({"email": email} if email else {})
        return psql(self.DB, f"begin; set local role {role}; set local request.jwt.claims = '{claims}'; {sql}; rollback;", ok=False)

    def test_row_security_is_on_everywhere(self):
        off = psql(self.DB, "select relname from pg_class c join pg_namespace n on n.oid = relnamespace where n.nspname = 'public' and relkind in ('r', 'p') and not relrowsecurity").stdout.split()
        self.assertEqual(off, [])
        views = psql(self.DB, "select viewname from pg_views where schemaname = 'public'").stdout.split()
        self.assertEqual(views, [], "a view runs with its owner's rights: check it by hand and list it here")
        self.assertGreater(len(self.tables), 20)

    def test_nobody_else_reads_a_row(self):
        for role, email in (("anon", None), ("anon", OWNER), ("authenticated", STRANGER), ("authenticated", None), ("authenticated", OWNER + ".evil.com")):
            for t in self.tables:
                r = self.run_as(role, f"select count(*) from public.{t}", email)
                self.assertTrue(r.returncode or r.stdout.strip() == "0", f"{role} {email} reads {t}: {r.stdout}")

    def test_nobody_else_changes_a_row(self):
        for role, email in (("anon", None), ("authenticated", STRANGER)):
            for t in self.tables:
                col = psql(self.DB, f"select attname from pg_attribute where attrelid = 'public.{t}'::regclass and attnum = 1").stdout.strip()
                for sql in (f"with x as (delete from public.{t} returning 1) select count(*) from x",
                            f"with x as (update public.{t} set {col} = {col} returning 1) select count(*) from x"):
                    r = self.run_as(role, sql, email)
                    self.assertTrue(r.returncode or r.stdout.strip() == "0", f"{role} changes {t}")
        for role, email in (("anon", None), ("authenticated", STRANGER)):
            r = self.run_as(role, f"insert into public.allowed_users values ('{STRANGER}')", email)
            self.assertNotEqual(r.returncode, 0)
            r = self.run_as(role, "insert into public.settings (id) values (1) on conflict do nothing; insert into public.autofill_tokens (hash) values ('x')", email)
            self.assertNotEqual(r.returncode, 0)

    def test_the_owner_still_works(self):
        for t in ("jobs", "profile", "settings", "autofill_tokens", "runs", "replies", "short_links"):
            self.assertEqual(self.run_as("authenticated", f"select count(*) >= 0 from public.{t}", OWNER.upper()).stdout.strip(), "t", t)
        self.assertEqual(self.run_as("authenticated", "select title from public.jobs", OWNER).stdout.strip(), "Engineer")
        self.assertEqual(self.run_as("authenticated", "update public.jobs set status = 'saved' returning status", OWNER).stdout.strip(), "saved")
        for f in ("dashboard_stats", "analytics_stats"):
            self.assertEqual(self.run_as("authenticated", f"select public.{f}() is not null", OWNER).stdout.strip(), "t")

    def test_even_the_owners_browser_gets_no_server_secret(self):
        for t in ("app_secrets", "allowed_users", "email_blocklist"):
            self.assertNotEqual(self.run_as("authenticated", f"select count(*) from public.{t}", OWNER).returncode, 0, t)
        self.assertNotEqual(self.run_as("authenticated", f"insert into public.allowed_users values ('{STRANGER}')", OWNER).returncode, 0)

    def test_server_functions_are_for_the_server(self):
        calls = ["bump_usage('[]')", "cleanup_jobs(1, 1)", "push_private_key()", "push_keys_init('a', 'b')", "register_telegram('a', 'b')",
                 "telegram_action('hook', '1', gen_random_uuid(), 'applied')", "telegram_outbox('hook', '1', gen_random_uuid(), 'approve')",
                 "short_url('abc123')", "autofill_data('fresh-code')", "sync_identities()", "autofill_mark_applied('fresh-code', 'https://a.example', 'a', 'b')"]
        for role, email in (("anon", None), ("authenticated", STRANGER), ("authenticated", OWNER)):
            for c in calls:
                r = self.run_as(role, f"select public.{c}", email)
                self.assertIn("permission denied", r.stderr, f"{role} {email} runs {c}")

    def test_connection_codes_expire(self):
        def data(code):
            return self.run_as("service_role", f"select public.autofill_data('{code}')->>'full_name'")
        self.assertEqual(data("fresh-code").stdout.strip(), "Asha Example")
        for code in ("old-code", "made-up", ""):
            self.assertIn("invalid autofill key", data(code).stderr, code)
            r = self.run_as("service_role", f"select public.autofill_mark_applied('{code}', 'https://acme.example/1', 't', 'c')")
            self.assertIn("invalid autofill key", r.stderr, code)
        r = self.run_as("service_role", "select public.autofill_mark_applied('fresh-code', 'https://acme.example/1', 't', 'c'); select status from public.jobs")
        self.assertEqual(r.stdout.split(), ["updated", "applied"])

    def test_text_in_a_call_stays_text(self):
        evil = "x'' or 1=1; drop table public.jobs; --"
        for c in (f"short_url('{evil}')", f"telegram_action('{evil}', '{evil}', gen_random_uuid(), '{evil}')"):
            r = self.run_as("service_role", f"select public.{c}")
            self.assertEqual(r.stdout.strip(), "", r.stdout)
        r = self.run_as("service_role", f"select public.autofill_mark_applied('fresh-code', '{evil}', '{evil}', '{evil}'); select count(*) from public.jobs")
        self.assertEqual(r.stdout.split(), ["added", "2"])


if __name__ == "__main__":
    unittest.main()
