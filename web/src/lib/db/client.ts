"use client";
import { createClient as createBackendClient, type BackendClient } from "@aws-amplifygen3/backend-client-js";

let client: BackendClient | undefined;

/** The browser's client for the Amplify backend. The session is kept in a cookie on this site
 *  (`sessionStore: "cookie"`), so server pages and the proxy can see who is signed in. */
export function createClient() {
  client ??= createBackendClient(process.env.AMPLIFY_BACKEND_URL!, process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY!, {
    auth: { sessionStore: "cookie" },
  });
  return client;
}
