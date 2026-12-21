'use strict';
/**
 * .get / .fetch / .api — unified Lux Krypt Md URL fetcher.
 * Full implementation lives in commands/urlfetch.js (SSRF-hardened,
 * magic-byte MIME detection, strict size limits, native media sends).
 */
module.exports = require('./urlfetch').urlFetchCommand;
