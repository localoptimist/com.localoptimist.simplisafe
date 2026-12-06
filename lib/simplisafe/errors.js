'use strict';

// Mirrors simplipy/errors.py.

class SimpliSafeError extends Error {
  constructor(message, { status, code } = {}) {
    super(message);
    this.name = this.constructor.name;
    this.status = status;
    this.code = code;
  }
}

/** The login (refresh token or authorization code) was rejected. Needs the user. */
class InvalidCredentialsError extends SimpliSafeError {}

/** The pasted authorization code is malformed. Shown to the user as-is. */
class InvalidAuthCodeError extends SimpliSafeError {}

/** Any other HTTP / network failure. Usually transient. */
class RequestError extends SimpliSafeError {}

/** The endpoint is not available on the user's plan (NoRemoteManagement). */
class EndpointUnavailableError extends SimpliSafeError {}

class WebsocketError extends SimpliSafeError {}

module.exports = {
  SimpliSafeError,
  InvalidCredentialsError,
  InvalidAuthCodeError,
  RequestError,
  EndpointUnavailableError,
  WebsocketError,
};
