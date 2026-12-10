// Creates a signed-in test owner for the end-to-end scripts.
//
// Real owners sign in with a code emailed to them, and the backend refuses
// password sign-ups. Test owners are made with the admin API instead (signed
// with your AWS credentials; locally any credentials work), given the run's
// E2E_PASSWORD, then signed in with it. Set AWS_REGION to the backend's
// region when running against a deployed environment.

import { createClientFromEnv } from "@aws-amplifygen3/backend-client-js";
import { createServerAdmin } from "@aws-amplifygen3/auth-js/server";

let admin;

/** Returns a client signed in as a new owner with this email. */
export async function createTestOwner(email, password, name) {
  admin ??= createServerAdmin({ baseUrl: `${process.env.AMPLIFY_BACKEND_URL.replace(/\/$/, "")}/auth` });
  const created = await admin.createUser({ email, password, name });
  if (created.error) throw new Error(`create ${email}: ${created.error.code} ${created.error.message}`);
  const client = createClientFromEnv(); // in Node each client is its own session
  const signIn = await client.auth.signIn.email({ email, password });
  if (signIn.error) throw new Error(`sign-in ${email}: ${signIn.error.code} ${signIn.error.message}`);
  return client;
}
