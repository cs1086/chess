"""Run from the repository root via delivery.py, with Node.js 24 on PATH."""

import os
import re
import secrets
import subprocess
import sys
from pathlib import Path


FIREBASE = (
    'VITE_FIREBASE_API_KEY', 'VITE_FIREBASE_AUTH_DOMAIN', 'VITE_FIREBASE_DATABASE_URL',
    'VITE_FIREBASE_PROJECT_ID', 'VITE_FIREBASE_STORAGE_BUCKET',
    'VITE_FIREBASE_MESSAGING_SENDER_ID', 'VITE_FIREBASE_APP_ID',
)
TURN = ('VITE_TURN_URLS', 'VITE_TURN_USERNAME', 'VITE_TURN_CREDENTIAL')

SENSITIVE_NAME = re.compile(
    r'\.env(?:\..*)?|\.npmrc|\.netrc|id_(?:rsa|dsa|ecdsa|ed25519)|'
    r'.*\.(?:pem|key|p12|pfx|jks|keystore)|.*firebase-adminsdk.*\.json', re.I)
SECRET = re.compile(
    rb'-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----|'
    rb'(?:\b|(?<=\\[nrt]))(?:(?:AKIA|ASIA)[A-Z0-9]{16}|(?:gh[pousr]_|github_pat_|npm_)[\w-]{20,}|'
    rb'(?:sk-(?:proj-)?|sk_live_|rk_live_|xox[baprs]-|glpat-|ya29\.)[\w-]{16,}|'
    rb'AIza[\w-]{35}|GOCSPX-[\w-]{20,})|'
    rb'(?i:\b(?:[\w-]{1,40}[_-])?(?:api[_-]?key|access[_-]?token|auth[_-]?token|'
    rb'private[_-]?key|(?:client[_-]?)?secret|password|token)["\x27]?\s*[:=]\s*'
    rb'["\x27][\w./+=-]{12,}["\x27])')


# The Firebase Auth SDK maps server error codes to these fixed messages.
# New matches after an SDK upgrade must fail until their source is verified.
FIREBASE_AUTH_ERRORS = {
    f'{code}:"{message}"'.encode() for code, message in (
        ('MISSING_CUSTOM_TOKEN', 'internal-error'),
        ('INVALID_PASSWORD', 'wrong-password'),
        ('MISSING_PASSWORD', 'missing-password'),
        ('INVALID_PENDING_TOKEN', 'invalid-credential'),
        ('INVALID_ID_TOKEN', 'invalid-user-token'),
        ('MISSING_RECAPTCHA_TOKEN', 'missing-recaptcha-token'),
        ('INVALID_RECAPTCHA_TOKEN', 'invalid-recaptcha-token'),
    )
}


def scan(paths, firebase_key=''):
    # Only exempt this build's public Firebase key in the generated SDK config.
    # Other keys in the same bundle, including other Google API keys, still fail.
    public = b'apiKey:"' + firebase_key.encode() + b'",authDomain:'
    count = 0
    for path in paths:
        if path.is_symlink() or SENSITIVE_NAME.fullmatch(path.name):
            sys.exit(f'禁止納入的檔案：{path}')
        if path.is_dir():
            continue
        data = path.read_bytes()
        allowed = ()
        if path.suffix == '.js' and firebase_key:
            # Leave non-Google values visible to the provider-specific patterns.
            replacement = b'' if re.fullmatch(r'AIza[\w-]{35}', firebase_key) else firebase_key.encode()
            data = data.replace(public, b'firebase:"' + replacement + b'",authDomain:', 1)
            allowed = FIREBASE_AUTH_ERRORS
        for match in SECRET.finditer(data):
            if match[0] not in allowed:
                sys.exit(f'疑似敏感資料：{path}')
        count += 1
    print(f'已掃描 {count} 個檔案', flush=True)


def sources():
    files = subprocess.check_output(['git', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'])
    for name in files.split(b'\0'):
        if name:
            path = Path(os.fsdecode(name))
            if path.exists() or path.is_symlink():
                yield path


def main(mode):
    if mode not in ('check', 'build'):
        sys.exit('expected check or build')
    if any(Path(name).exists() for name in ('.env', '.env.local', '.env.production', '.env.production.local')):
        sys.exit('請使用沒有本機環境設定檔的工作副本')
    # Keep Vite configuration out of install scripts, lint and tests.
    env = {key: value for key, value in os.environ.items() if not key.startswith('VITE_')}
    version = subprocess.check_output(['node', '--version'], env=env).decode().strip()
    if not version.startswith('v24.'):
        sys.exit(f'需要 Node.js 24，目前為 {version}')
    print(f'Node.js {version}', flush=True)

    if mode == 'check':
        scan(sources())
        # Exercise the release scanner's Firebase exception without real credentials.
        project = 'demo-chess-' + secrets.token_hex(4)
        config = {
            'VITE_FIREBASE_API_KEY': 'AIza' + secrets.token_urlsafe(26),
            'VITE_FIREBASE_AUTH_DOMAIN': f'{project}.firebaseapp.invalid',
            'VITE_FIREBASE_DATABASE_URL': f'https://{project}.firebaseio.invalid',
            'VITE_FIREBASE_PROJECT_ID': project,
            'VITE_FIREBASE_STORAGE_BUCKET': f'{project}.firebasestorage.invalid',
            'VITE_FIREBASE_MESSAGING_SENDER_ID': '000000000001',
            'VITE_FIREBASE_APP_ID': '1:000000000001:web:' + secrets.token_hex(11),
        }
    else:
        config = {key: os.getenv(key, '') for key in FIREBASE + TURN}
        required = FIREBASE + TURN if any(config[key] for key in TURN) else FIREBASE
        missing = [key for key in required if not config[key].strip()]
        if missing:
            sys.exit('缺少建置設定：' + ', '.join(missing))

    npm = 'npm.cmd' if os.name == 'nt' else 'npm'
    subprocess.run([npm, 'ci'], check=True, env=env)
    if mode == 'check':
        subprocess.run([npm, 'run', 'lint'], check=True, env=env)
        subprocess.run([npm, 'test'], check=True, env=env)
    subprocess.run([npm, 'run', 'build'], check=True, env={**env, **config})
    dist = Path('dist')
    if not (dist / 'index.html').is_file() or not (dist / '.nojekyll').is_file():
        sys.exit('成品缺少 index.html 或 .nojekyll')
    scan(dist.rglob('*'), config['VITE_FIREBASE_API_KEY'])


if __name__ == '__main__':
    main(sys.argv[1])
