const WEBHOOK_URL = /https?:\/\/(?:canary\.|ptb\.)?discord(?:app)?\.com\/api(?:\/v\d+)?\/webhooks\/\d+\/[^\s)]+/gi;
const SECRET_QUERY = /([?&](?:access[_-]?token|(?:x-)?api[_-]?key|auth|client[_-]?id|client[_-]?secret|credential|ex|expires|hm|is|key(?:[-_]?pair[-_]?id)?|jwt|oauth[_-]?token|password|policy|secret|signature|sig|token|x-amz-[^=]+)=)[^&#\s]+/gi;
const AUTH_HEADER = /((?:authorization|proxy-authorization)\s*:\s*(?:oauth|bearer|basic)\s+)[^\s,]+/gi;
const URL_CREDENTIALS = /(https?:\/\/)[^/@\s]+:[^/@\s]+@/gi;
const URL_QUERY = /(https?:\/\/[^\s?#]+)\?[^\s#)]+/gi;

function sanitize(value) {
  return String(value ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(WEBHOOK_URL, '[webhook URL redacted]')
    .replace(SECRET_QUERY, '$1[redacted]')
    .replace(AUTH_HEADER, '$1[redacted]')
    .replace(URL_CREDENTIALS, '$1[redacted]@')
    .replace(URL_QUERY, '$1?[redacted]');
}

module.exports = { sanitize };
