import { Limiter } from "./rateLimit.js";

// --- Rate limits (per process, in memory) ---
const MIN = 60_000;
export const limits = {
  /** Sign-in attempts from one IP, right or wrong. */
  signinIp: new Limiter(20, 15 * MIN),
  /** Wrong passwords for one account, from anywhere: then it's locked for the window. */
  signinFailures: new Limiter(5, 15 * MIN),
  /** Accounts created from one IP. */
  signupIp: new Limiter(5, 60 * MIN),
  /** Token refreshes from one IP. */
  refreshIp: new Limiter(60, 15 * MIN),
  /** Share-code join attempts by one user (codes are guessable otherwise). */
  joinUser: new Limiter(20, 15 * MIN),
  /** Boards shared into new rooms by one user. */
  importUser: new Limiter(10, 60 * MIN),
  /** Tries at it, refused ones too (a taken name, say): each may carry 5 MB. */
  importTries: new Limiter(30, 15 * MIN),
  /** Images added by one user (a paste of several counts each). */
  uploadUser: new Limiter(60, 15 * MIN),
  /**
   * Every request from one IP: only stops floods. A busy board makes a few
   * dozen a minute, and a classroom or office shares one IP, so it's high.
   */
  requestsIp: new Limiter(600, MIN),
};
