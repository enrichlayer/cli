import { DASHBOARD_URL, InvalidApiKeyError, KeyFileError, type KeySource, MissingApiKeyError, SIGN_IN_SOURCE } from "./auth/api-key.js";
import { OAuthError, SignInUnavailableError } from "./auth/oauth.js";
import { NotSignedInError } from "./auth/sign-in.js";
import { V3ApiError, V3InterruptedError, V3NetworkError, V3TimeoutError } from "./client.js";

const HOUR_SECONDS = 3_600;
const DAY_SECONDS = 86_400;
// The API refreshes an older company at no extra cost, so a 409 with an older copy means that the live lookup failed.
const COMPANY_PROMISE_SECONDS = 30 * DAY_SECONDS;
const SUPPORT_EMAIL = "support@enrichlayer.com";

export const EXIT_CODES = {
  ok: 0,
  unexpected: 1,
  usage: 2,
  key: 3,
  notFound: 4,
  notNow: 5,
  noAnswer: 6,
  someFailed: 7,
  stopped: 130,
} as const;

const MAY_BE_CHARGED = "The call may still be charged.";
const SAVED_COPY_ADVICE =
  "To get the copy that was saved in the meantime, run the same command without --max-age-seconds; do not repeat a live lookup right away.";

export function cutOffAdvice(hasMaxAgeSeconds: boolean): string {
  return hasMaxAgeSeconds ? `${MAY_BE_CHARGED} ${SAVED_COPY_ADVICE}` : MAY_BE_CHARGED;
}

export interface FailureContext {
  keySource: KeySource;
  hasMaxAgeSeconds: boolean;
}

export interface Failure {
  message: string;
  exitCode: number;
}

function details(error: V3ApiError | V3InterruptedError): string {
  const parts = [`credits charged: ${error.creditCost ?? "unknown"}`];
  if (error.requestId) parts.push(`request id: ${error.requestId}`);
  return ` (${parts.join(", ")})`;
}

function resetIn(seconds: number): string {
  if (seconds < DAY_SECONDS) return `about ${Math.ceil(seconds / HOUR_SECONDS)} h`;
  const days = Math.round(seconds / DAY_SECONDS);
  return `about ${days} ${days === 1 ? "day" : "days"}`;
}

// The free-results headers tell the used-up allowance from the per-account limit; the text of the answer does when the headers are missing.
function isFreeResultsUsedUp(error: V3ApiError): boolean {
  const remaining = error.freeResults?.remaining;
  if (remaining !== undefined && remaining !== null) return remaining === 0;
  return /free search results used up/i.test(error.body.description ?? "");
}

function apiFailure(error: V3ApiError, keySource: KeySource): Failure {
  const reason = (error.body.description ?? error.body.name ?? `HTTP ${error.status}`).replace(/[.\s]+$/, "");
  const age = error.body.cachedProfileAgeSeconds;

  if (error.status === 400)
    return { message: `The request was rejected as invalid: ${reason}. Fix the flags and run again.`, exitCode: EXIT_CODES.usage };
  if (error.status === 401 && keySource === SIGN_IN_SOURCE)
    return { message: `The stored sign-in was rejected: ${reason}. Run enrichlayer-v3 auth login to sign in again.`, exitCode: EXIT_CODES.key };
  if (error.status === 401)
    return {
      message: `The API key from ${keySource} was rejected: ${reason}. Use a valid key from ${DASHBOARD_URL}.`,
      exitCode: EXIT_CODES.key,
    };
  if (error.status === 403) {
    if (/insufficient credits|top.?up/i.test(reason))
      return {
        message: `Not enough credits: ${reason}. Top up the account at ${DASHBOARD_URL}, then run again.`,
        exitCode: EXIT_CODES.key,
      };
    if (keySource === SIGN_IN_SOURCE)
      return {
        message: `Access denied for ${error.path}: ${reason}. The signed-in account cannot use this endpoint; contact ${SUPPORT_EMAIL}.`,
        exitCode: EXIT_CODES.key,
      };
    return {
      message: `Access denied for ${error.path}: ${reason}. This key or its account cannot use this endpoint; use a key that can, or contact ${SUPPORT_EMAIL}.`,
      exitCode: EXIT_CODES.key,
    };
  }
  if (error.status === 404 && error.path === "/v3/job")
    return { message: `Not found: ${reason}. Check the job posting URL or the jobId.`, exitCode: EXIT_CODES.notFound };
  if (error.status === 404)
    return {
      message: `Not found: ${reason}. Check the identifier (URL, username, email or domain), or look it up by another identifier.`,
      exitCode: EXIT_CODES.notFound,
    };
  if (error.status === 409 && error.path === "/v3/company" && typeof age === "number" && age > COMPANY_PROMISE_SECONDS)
    return {
      message: `The newest stored copy is ${Math.floor(age / DAY_SECONDS)} days old (${age} s), and a live lookup did not succeed. Run again later, or pass --max-age-seconds ${age + DAY_SECONDS} to accept the stored copy.`,
      exitCode: EXIT_CODES.notNow,
    };
  if (error.status === 409) {
    // The API sends one text for every 409, also when no live lookup was tried, so it is not repeated here.
    // The copy gets older until the next call, so its exact age would be refused again: accept a day more.
    const accept =
      typeof age === "number"
        ? `The newest is ${Math.floor(age / DAY_SECONDS)} days old (${age} s). To accept it, pass --max-age-seconds ${age + DAY_SECONDS}.`
        : "To accept an older copy, raise --max-age-seconds.";
    return {
      message: `No stored copy is as fresh as you asked. ${accept} If you want fresher data and accept that it costs more, pass --allow-paid-refresh. If you already passed it, the live lookup did not succeed: run again later.`,
      exitCode: EXIT_CODES.notNow,
    };
  }
  if (error.status === 410)
    return { message: `The search ended: ${reason}. Run again without --next-token.`, exitCode: EXIT_CODES.usage };
  if (error.status === 429 && isFreeResultsUsedUp(error)) {
    const seconds = error.retryAfterSeconds ?? error.freeResults?.resetSeconds ?? null;
    const reset = seconds === null ? "Run the search again later." : `They reset in ${seconds} s (${resetIn(seconds)}); run the search again after that.`;
    return { message: `Free search results used up: ${reason}. ${reset}`, exitCode: EXIT_CODES.notNow };
  }
  if (error.status === 429) {
    const wait =
      error.retryAfterSeconds === null
        ? "Nothing was repeated. Wait before the next call and do not run this one again straight away."
        : `Wait ${error.retryAfterSeconds} s before the next call; a call made sooner is refused too.`;
    return { message: `Rate limit reached: ${reason}. The limit is counted per account and can be low. ${wait}`, exitCode: EXIT_CODES.notNow };
  }
  if (error.status >= 500)
    return {
      message: `Enrich Layer is unavailable right now (${error.status}): ${reason}. Try again in a few minutes.`,
      exitCode: EXIT_CODES.notNow,
    };
  return {
    message: `Enrich Layer API error ${error.status}: ${reason}. Try again later; if it keeps failing, contact ${SUPPORT_EMAIL} with the request id.`,
    exitCode: EXIT_CODES.unexpected,
  };
}

export function describeFailure(error: unknown, { keySource, hasMaxAgeSeconds }: FailureContext): Failure {
  if (error instanceof V3ApiError) {
    const failure = apiFailure(error, keySource);
    return { ...failure, message: failure.message + details(error) };
  }
  if (error instanceof V3InterruptedError)
    return { message: `${error.message}. ${cutOffAdvice(hasMaxAgeSeconds)}${details(error)}`, exitCode: EXIT_CODES.noAnswer };
  if (error instanceof V3TimeoutError)
    return { message: `${error.message}. ${cutOffAdvice(hasMaxAgeSeconds)}`, exitCode: EXIT_CODES.noAnswer };
  if (error instanceof V3NetworkError)
    return {
      message: `${error.message}. Check the network connection and ENRICHLAYER_API_BASE_URL, then run again.`,
      exitCode: EXIT_CODES.notNow,
    };
  if (error instanceof SignInUnavailableError) return { message: error.message, exitCode: EXIT_CODES.notNow };
  if (error instanceof MissingApiKeyError || error instanceof InvalidApiKeyError || error instanceof KeyFileError || error instanceof NotSignedInError || error instanceof OAuthError)
    return { message: error.message, exitCode: EXIT_CODES.key };
  return { message: error instanceof Error ? error.message : String(error), exitCode: EXIT_CODES.unexpected };
}
