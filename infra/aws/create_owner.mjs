// Creates the owner's sign-in account on an Amplify backend branch (run by .github/workflows/aws-data.yml).
// No password is set here: the owner sets one with "Forgot password?" on the login page.
// Env: BACKEND_URL (the branch's backend URL), OWNER_EMAIL, AWS_REGION; signs as the workflow's AWS role.
import { createServerAdmin } from "@aws-amplifygen3/auth-js/server";

const admin = createServerAdmin({ baseUrl: `${process.env.BACKEND_URL}/auth` });
const email = String(process.env.OWNER_EMAIL || "").trim().toLowerCase();
if (!email) { console.error("No owner email"); process.exit(1); }

const found = await admin.listUsers({ search: { field: "email", value: email } });
if (found.error) { console.error("listUsers failed:", found.error.code ?? found.error.message); process.exit(1); }
if ((found.data?.users ?? []).some((u) => (u.email ?? "").toLowerCase() === email)) {
  console.log("Owner account already exists");
} else {
  const made = await admin.createUser({ email, name: "Owner", data: { emailVerified: true } });
  if (made.error) { console.error("createUser failed:", made.error.code ?? made.error.message); process.exit(1); }
  console.log("Owner account created (password: set it with Forgot password? on the login page)");
}
