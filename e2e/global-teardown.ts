import { deleteTestAccounts } from "./lib/db";

/** Deletes every test account (and its rooms and shapes) the run created. */
export default async function globalTeardown() {
  const n = deleteTestAccounts();
  if (n) console.log(`Deleted ${n} test account(s).`);
}
