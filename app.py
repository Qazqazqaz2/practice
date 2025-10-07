import os
import re
import secrets
from datetime import timedelta
from flask import Flask, render_template, send_from_directory, request, session, jsonify, make_response, abort

from security_utils import init_security_headers, generate_csrf_token, validate_csrf_token, get_csp_nonce, rate_limiter
from flask_sqlalchemy import SQLAlchemy
from models import db
from auth import auth_bp


def create_app() -> Flask:
    app = Flask(__name__, static_folder='static', template_folder='templates')

    # Secret key for sessions/CSRF
    app.secret_key = os.environ.get('FLASK_SECRET_KEY', secrets.token_hex(32))
    app.permanent_session_lifetime = timedelta(hours=12)

    # Session cookie settings to match PHP config intent
    app.config.update(
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE='Lax',
        SESSION_COOKIE_SECURE=bool(os.environ.get('FLASK_COOKIE_SECURE', '').lower() in ('1', 'true', 'yes')),
    )

    # Database (SQLite)
    app.config['SQLALCHEMY_DATABASE_URI'] = os.environ.get('DATABASE_URL', 'sqlite:///app.db')
    app.config['SQLALCHEMY_TRACK_MODIFICATIONS'] = False
    db.init_app(app)

    with app.app_context():
        db.create_all()

    @app.before_request
    def _set_security_headers_before():
        init_security_headers()
        # Ensure CSRF and CSP nonce are present each request
        if 'csrf_token' not in session:
            session['csrf_token'] = generate_csrf_token()
        # One nonce per response rendering (store transiently in session for template access within request)
        session['csp_nonce'] = get_csp_nonce()

    @app.after_request
    def _add_csp_header(response):
        # Apply base security headers collected during before_request
        for k, v in list(request.environ.items()):
            if isinstance(k, str) and k.startswith('X-H-'):
                header_name = k.replace('X-H-', '', 1)
                response.headers[header_name] = v
        # Attach CSP with current request nonce
        nonce = session.get('csp_nonce')
        if nonce:
            csp = (
                "script-src 'self' 'nonce-" + nonce + "' https://cdn.jsdelivr.net; "
                "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://fonts.googleapis.com https://cdnjs.cloudflare.com; "
                "font-src 'self' https://fonts.gstatic.com https://cdnjs.cloudflare.com; "
                "img-src 'self' https: data:;"
            )
            response.headers['Content-Security-Policy'] = csp
        response.headers['Content-Type'] = response.headers.get('Content-Type', 'text/html; charset=UTF-8')
        return response

    @app.context_processor
    def _inject_template_vars():
        has_pwd = bool(os.environ.get('ADMIN_PASSWORD'))
        is_authed = bool(session.get('admin_authed'))
        return {
            'csrf_token': session.get('csrf_token', ''),
            'csp_nonce': session.get('csp_nonce', ''),
            'has_admin_password': bool(has_pwd and not is_authed),
        }

    # ----------- Routes -----------
    app.register_blueprint(auth_bp)
    @app.route('/')
    def root_redirect():
        return render_template('index.html')

    @app.route('/home')
    def home():
        # Render existing templates/index.html as homepage
        return render_template('index.html')

    @app.route('/admin')
    def admin_page():
        admin_password = os.environ.get('ADMIN_PASSWORD')
        if admin_password and not session.get('admin_authed'):
            return render_template('admin_login.html')
        return render_template('admin.html')

    @app.post('/admin/login')
    def admin_login_post():
        admin_password = os.environ.get('ADMIN_PASSWORD')
        if not admin_password:
            session['admin_authed'] = True
            return jsonify({'ok': True})
        token = request.form.get('csrf_token') or request.headers.get('X-CSRF-Token')
        if not validate_csrf_token(token):
            return jsonify({'ok': False, 'error': 'Invalid CSRF'}), 400
        pwd = request.form.get('password') or (request.json or {}).get('password')
        if pwd == admin_password:
            session['admin_authed'] = True
            return jsonify({'ok': True})
        return jsonify({'ok': False, 'error': 'Wrong password'}), 403

    @app.post('/admin/logout')
    def admin_logout():
        session.pop('admin_authed', None)
        return jsonify({'ok': True})

    # Static assets pass-through (Flask serves from /static/ automatically). Keep explicit route for assets/ prefix if used in HTML
    @app.route('/assets/<path:filename>')
    def assets(filename: str):
        return send_from_directory(os.path.join(app.static_folder, 'assets'), filename)

    # ------------- API for homepage editing -------------
    HOMEPAGE_PATH = os.path.join(app.template_folder, 'index.html')

    @app.get('/api/homepage')
    def get_homepage():
        # Basic rate limit to avoid abuse
        if not rate_limiter('get_homepage', limit=15, period=60):
            return jsonify({'error': 'Too many requests'}), 429
        # Optional admin protection
        admin_password = os.environ.get('ADMIN_PASSWORD')
        if admin_password and not session.get('admin_authed'):
            provided = request.headers.get('X-Admin-Password') or request.args.get('admin_password')
            if provided != admin_password:
                return jsonify({'error': 'Forbidden'}), 403
        try:
            with open(HOMEPAGE_PATH, 'r', encoding='utf-8') as f:
                content = f.read()
            return jsonify({'content': content, 'csrf_token': session.get('csrf_token', '')})
        except FileNotFoundError:
            return jsonify({'error': 'Homepage not found'}), 404

    @app.post('/api/homepage')
    def save_homepage():
        if not rate_limiter('save_homepage', limit=5, period=60):
            return jsonify({'error': 'Too many requests'}), 429

        # CSRF protection
        token = request.headers.get('X-CSRF-Token') or request.form.get('csrf_token') or (request.json or {}).get('csrf_token')
        if not validate_csrf_token(token):
            abort(400, description='Invalid CSRF token')

        # Optional simple admin protection with env password
        admin_password = os.environ.get('ADMIN_PASSWORD')
        if admin_password and not session.get('admin_authed'):
            provided = request.headers.get('X-Admin-Password') or (request.json or {}).get('admin_password') or request.form.get('admin_password')
            if provided != admin_password:
                abort(403)

        payload = request.get_json(silent=True) or {}
        content = payload.get('content')
        if not isinstance(content, str) or len(content) == 0:
            abort(400, description='No content')

        # Minimal safety checks: forbid server-side template injection markers accidentally saved
        forbidden_patterns = [r"\{\{\s*csp_nonce\s*\}\}", r"\{\{\s*config\.", r"\{%\s*.*%\}"]
        for pat in forbidden_patterns:
            if re.search(pat, content):
                abort(400, description='Forbidden template markers detected')

        # Write atomically
        tmp_path = HOMEPAGE_PATH + '.tmp'
        with open(tmp_path, 'w', encoding='utf-8') as f:
            f.write(content)
        os.replace(tmp_path, HOMEPAGE_PATH)
        return jsonify({'status': 'ok'})

    return app


app = create_app()

if __name__ == '__main__':
    port = int(os.environ.get('PORT', '8000'))
    app.run(host='0.0.0.0', port=port, debug=os.environ.get('FLASK_DEBUG', '0') == '1')


