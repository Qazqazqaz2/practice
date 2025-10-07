import functools
from datetime import datetime, timedelta
from flask import Blueprint, render_template, request, redirect, url_for, flash, session, jsonify
from werkzeug.security import generate_password_hash, check_password_hash
from models import db, User
from security_utils import validate_csrf_token, rate_limiter


auth_bp = Blueprint('auth', __name__)


def login_required(view):
    @functools.wraps(view)
    def wrapped_view(**kwargs):
        if not session.get('user_id'):
            return redirect(url_for('auth.login'))
        return view(**kwargs)
    return wrapped_view


@auth_bp.route('/register', methods=['GET', 'POST'])
def register():
    if request.method == 'POST':
        if not rate_limiter('register', limit=5, period=300):
            flash('Слишком много попыток, попробуйте позже', 'error')
            return render_template('register.html')
        token = request.form.get('csrf_token')
        if not validate_csrf_token(token):
            flash('Неверный CSRF токен', 'error')
            return render_template('register.html')
        email = (request.form.get('email') or '').strip().lower()
        password = request.form.get('password') or ''
        if not email or not password:
            flash('Заполните все поля', 'error')
            return render_template('register.html')
        if User.query.filter_by(email=email).first():
            flash('Пользователь уже существует', 'error')
            return render_template('register.html')
        user = User(email=email, password_hash=generate_password_hash(password))
        db.session.add(user)
        db.session.commit()
        flash('Регистрация успешна, войдите', 'success')
        return redirect(url_for('auth.login'))
    return render_template('register.html')


@auth_bp.route('/login', methods=['GET', 'POST'])
def login():
    if request.method == 'POST':
        if not rate_limiter('login', limit=10, period=300):
            flash('Слишком много попыток, попробуйте позже', 'error')
            return render_template('login.html')
        token = request.form.get('csrf_token')
        if not validate_csrf_token(token):
            flash('Неверный CSRF токен', 'error')
            return render_template('login.html')
        email = (request.form.get('email') or '').strip().lower()
        password = request.form.get('password') or ''
        user = User.query.filter_by(email=email).first()
        if not user or not check_password_hash(user.password_hash, password):
            flash('Неверная почта или пароль', 'error')
            return render_template('login.html')
        session['user_id'] = user.id
        session['last_seen'] = datetime.utcnow().isoformat()
        return redirect(url_for('home'))
    return render_template('login.html')


@auth_bp.route('/logout', methods=['POST'])
def logout():
    token = request.form.get('csrf_token') or request.headers.get('X-CSRF-Token')
    if not validate_csrf_token(token):
        return jsonify({'ok': False}), 400
    session.pop('user_id', None)
    session.pop('last_seen', None)
    return jsonify({'ok': True})


