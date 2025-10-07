import os
import secrets
import time
from flask import request, session


def init_security_headers():
    # Equivalent of PHP security headers
    headers = {
        'X-XSS-Protection': '1; mode=block',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'SAMEORIGIN',
        'Referrer-Policy': 'same-origin',
        'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
        'Pragma': 'no-cache',
        'Expires': '0',
    }
    for key, value in headers.items():
        # Flask sets headers on the response object; here we rely on after_request to finalize CSP.
        # Using WSGI environ to pass through would be overkill; set on response in after_request.
        request.environ[f'X-H-{key}'] = value


def generate_csrf_token() -> str:
    token = session.get('csrf_token')
    if not token:
        token = secrets.token_hex(32)
        session['csrf_token'] = token
    return token


def validate_csrf_token(token: str) -> bool:
    expected = session.get('csrf_token')
    return bool(token) and bool(expected) and secrets.compare_digest(str(token), str(expected))


def get_csp_nonce() -> str:
    # One nonce per request render
    return secrets.token_hex(32)


def rate_limiter(key: str, limit: int = 5, period: int = 60) -> bool:
    now = int(time.time())
    limits = session.get('rate_limits', {})
    history = limits.get(key, [])
    history = [t for t in history if t > now - period]
    if len(history) >= limit:
        session['rate_limits'] = limits
        return False
    history.append(now)
    limits[key] = history
    session['rate_limits'] = limits
    return True


