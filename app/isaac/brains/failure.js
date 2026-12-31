// What went wrong with a service, in plain words and never in the service's own:
// its text can repeat private words or part of a key.
const says = {
  not_connected: () =>
    "No AI is set up for this. Choose one in Settings, under AI.",
  bad_key: (s) => `${s} didn’t accept your key. Enter it again in Settings.`,
  no_right: (s) =>
    `Your key from ${s} doesn’t allow this. Change what it may do in your account there, or enter another one.`,
  no_model: (s) =>
    `${s} doesn’t offer this model to you. Choose another one in Settings.`,
  credit: (s) =>
    `Your credit or spending limit at ${s} is used up. Add credit there or choose another AI.`,
  busy: (s) => `${s} has too much to do right now. Try again in a minute.`,
  offline: (s) => `Isaac can’t reach ${s}. Check your internet connection.`,
  slow: (s) => `${s} took too long to answer. Try again.`,
  blocked: (s) => `${s} refused to answer this request.`,
  unreadable: (s) => `${s} sent an answer that Isaac can’t use. Try again.`,
  failed: (s) => `${s} had a problem with this request. Try again.`,
  plan_limit: () =>
    "Your ChatGPT plan’s limit is reached. See https://chatgpt.com/settings/usage or choose another AI.",
  no_plan: () =>
    "This ChatGPT account doesn’t let Isaac use its plan. Continue with ChatGPT again to allow it, or choose another AI.",
  sign_in: () =>
    "Your ChatGPT sign-in has ended. Continue with ChatGPT again in Settings.",
  over_limit: () =>
    "Your monthly limit is reached. Raise it in Settings to go on.",
  limit: () =>
    "Your monthly limit is reached, so nothing was sent. Raise it in Settings.",
  late: () => "A newer picture or request has replaced this one.",
  stopped: () => "Stopped.",
};

class Failure extends Error {
  // usage: what the failed request used. true: it may cost something, but nobody said how much.
  constructor(code, service = "The AI", usage) {
    super(says[code](service));
    this.code = code;
    this.usage = usage;
  }
}

/** What a refusal means. `text` is only searched, never shown. */
function codeFor(status, text) {
  const has = (pattern) => pattern.test(text);
  if (has(/subscription_sharing_usage_limit_exceeded/)) return "plan_limit";
  if (has(/subscription_sharing_invalid_user/)) return "sign_in";
  if (has(/subscription_sharing_user_not_eligible|chatpass_v2_/))
    return "no_plan";
  if (has(/API_KEY_INVALID|api key (?:not valid|expired)/i)) return "bad_key";
  // The key itself is good, but its owner limited it.
  if (has(/missing_permissions|missing scopes/i)) return "no_right";
  if (
    has(
      /insufficient_quota|billing_error|credit balance|spend(?:ing)?[ _-]?(?:cap|limit)|openrouter_\w*budget|openrouter_key_limit/i,
    )
  )
    return "credit";
  if (
    has(
      /"(?:safety|prohibited_content|blocklist|image_safety|content_blocked|content_filter|content_policy_violation)"|moderation|guardrail/i,
    )
  )
    return "blocked";
  if (
    status === 404 ||
    has(/model[^.]{0,80}(?:not found|does not exist)|not a valid model/i)
  )
    return "no_model";
  if (status === 401 || status === 403) return "bad_key";
  if (status === 402) return "credit";
  if (status === 408 || status === 504) return "slow";
  if ([429, 502, 503, 529].includes(status)) return "busy";
  return "failed";
}

module.exports = { Failure, codeFor };
