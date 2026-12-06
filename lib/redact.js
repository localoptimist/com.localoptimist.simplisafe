'use strict';

// Never let tokens reach the log. Use safe() on any text that came from a response
// or an error before logging it.

const JWT = /eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g;
const BEARER = /(Bearer\s+)[^\s"']+/gi;
const KEYED = /("?(?:access_token|refresh_token|id_token|token|code|code_verifier)"?\s*[:=]\s*"?)[^"&\s,}]+/gi;
const LONG_OPAQUE = /\b[A-Za-z0-9_-]{32,}\b/g;

function safe(value) {
  let text = value instanceof Error ? `${value.name}: ${value.message}` : String(value);
  text = text
    .replace(JWT, '[redacted-jwt]')
    .replace(BEARER, '$1[redacted]')
    .replace(KEYED, '$1[redacted]')
    .replace(LONG_OPAQUE, '[redacted]');
  return text.length > 500 ? `${text.slice(0, 500)}…` : text;
}

module.exports = { safe };
