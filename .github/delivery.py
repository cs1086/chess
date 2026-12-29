"""複製到專案的 .github/delivery.py。所有指令都從來源庫根目錄執行。"""

import base64
import json
import os
import re
import subprocess
import sys
import time
from http.client import HTTPException
from pathlib import Path
from shutil import copytree
from urllib.error import URLError
from urllib.parse import quote
from urllib.request import Request, urlopen


def require(condition, message):
    if not condition:
        raise ValueError(message)


def config(revision=None):
    text = (git('show', f'{revision}:AGENTS.md').replace('\r\n', '\n') if revision is not None
            else Path('AGENTS.md').read_text(encoding='utf-8'))
    require(text.splitlines().count('交付方式：自動交付') == 1, '未宣告自動交付，改走逐次確認')
    blocks = re.findall(r'<!-- delivery -->\s*```json\n(.*?)\n```', text, re.S)
    require(len(blocks) == 1, '交付設定缺漏或重複')
    cfg = json.loads(blocks[0])
    require(isinstance(cfg, dict), '交付設定須為 JSON 物件')
    keys = ('smoke',) if revision is not None else ('check', 'build', 'output', 'repository', 'branch', 'url', 'smoke')
    for key in keys:
        value = cfg.get(key)
        require(isinstance(value, str) and value.strip() and '〈待填〉' not in value, f'請填寫 {key}')
    if revision is not None:
        return {'smoke': cfg['smoke']}
    require(re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9-]*/[\w.-]+', cfg['repository'], re.ASCII)
            and cfg['repository'].split('/')[1] not in ('.', '..'), '發布庫格式錯誤')
    require(re.fullmatch(r'[\w./-]+', cfg['branch']), '發布分支格式錯誤')
    require(re.fullmatch(r'https://[^/?#\s]+/[^?#\s]*', cfg['url']) and cfg['url'].endswith('/'), '請填正式站網址')
    require(isinstance(cfg['special'], list), '需列出特殊路徑')
    for path in [cfg['output'], *cfg['special']]:
        require(path and not path.startswith('/') and '\\' not in path and '<' not in path
                and not {'', '.', '..', '.git'}.intersection(path.rstrip('/').split('/')), '請填相對路徑')
    return cfg


def git(*args, cwd='.'):
    return subprocess.check_output(['git', *args], cwd=cwd).decode('utf-8').rstrip('\r\n')


def project_command(command):
    shell = 'bash'
    if os.name == 'nt':
        # Windows 的 CreateProcess 可能先在系統目錄找到 WSL。
        shell = Path(git('--exec-path').strip()).parents[2] / 'bin' / 'bash.exe'
        require(shell.is_file(), '找不到 Git for Windows 的 Git Bash')
    subprocess.run([shell, '-euo', 'pipefail', '-c', command], check=True)


def api(path):
    return json.loads(subprocess.check_output(['gh', 'api', '--hostname', 'github.com', path]))


def verify_source(repo, branch, sha, *, local=False):
    base = f'repos/{repo}'
    pulls = api(f'{base}/commits/{sha}/pulls?per_page=100')
    require(len(pulls) < 100, '關聯 PR 過多，需另行核對')
    matches = [pr for pr in pulls if pr['merged_at'] and pr['merge_commit_sha'] == sha
               and pr['base']['ref'] == branch and all(
                   (pr[side].get('repo') or {}).get('full_name', '').lower() == repo.lower()
                   for side in ('base', 'head'))]
    require(len(matches) == 1, '找不到唯一已合併的同庫 PR')
    head = matches[0]['head']['sha']
    require(re.fullmatch('[a-f0-9]{40}', head), 'PR head 錯誤')
    ref = f'{base}/commits/{head}'
    combined = api(f'{ref}/status?per_page=100')
    require(combined['sha'] == head and combined['total_count'] == len(combined['statuses']), '狀態不完整')
    statuses = {s['context']: s for s in combined['statuses']}
    require(statuses.get('independent-review', {}).get('state') == 'success', '獨立審查未通過')
    results = api(f'{ref}/check-runs?check_name=ci&filter=latest&per_page=100')
    runs = results['check_runs']
    require(results['total_count'] == len(runs), 'CI 資料不完整')
    if local and not runs:
        status = statuses.get('ci', {})
        require(status.get('state') == 'success' and status.get('description') == '本機檢查', '本機檢查未通過')
        return
    require(runs and 'ci' not in statuses, '缺少 ci 或狀態來源衝突')
    latest = max(run.get('started_at') or '' for run in runs)
    for run in runs:
        require(run['head_sha'] == head and run['name'] == 'ci' and run['app']['slug'] == 'github-actions'
                and run['status'] == 'completed', 'CI 未完成或來源不符')
        job = api(f"{base}/actions/jobs/{int(run['id'])}")
        workflow = api(f"{base}/actions/runs/{int(job['run_id'])}")
        require(workflow['head_sha'] == head and workflow['event'] == 'pull_request'
                and workflow['path'] == '.github/workflows/ci.yml', 'CI 來源不符')
        # Match the merge gate: every run tied for the latest start must pass.
        if (run.get('started_at') or '') == latest:
            require(run['conclusion'] == workflow['conclusion'] == 'success', 'CI 未通過')


def published_version(cfg):
    ref = quote(cfg['branch'], safe='')
    item = api(f"repos/{cfg['repository']}/contents/version.json?ref={ref}")
    return json.loads(base64.b64decode(item['content'])).get('commit')


def current_head(repo, branch, sha):
    ref = quote(branch, safe='')
    require(api(f'repos/{repo}/commits/heads/{ref}')['sha'] == sha, '預設分支已前進')


def gate(cfg):
    repo, branch = os.environ['GITHUB_REPOSITORY'], os.environ['DEFAULT_BRANCH']
    sha = os.environ['GITHUB_SHA']
    require(git('rev-parse', 'HEAD') == sha, '來源版本不符')
    require((cfg['repository'].lower(), cfg['branch']) != (repo.lower(), branch), '不可推送來源預設分支')
    git('check-ref-format', '--branch', cfg['branch'])
    current_head(repo, branch, sha)
    previous = published_version(cfg)
    require(isinstance(previous, str) and re.fullmatch('[a-f0-9]{40}', previous), '無法取得線上版本')
    chain = git('rev-list', '--first-parent', sha).splitlines()
    require(previous in chain and previous != sha, '線上版本不在第一父鏈或已發布')
    local = os.getenv('GITHUB_ACTIONS') != 'true'
    if local:
        for file in ('ci.yml', 'release.yml'):
            require(api(f'repos/{repo}/actions/workflows/{file}')['state'] == 'disabled_manually',
                    f'本機發布前須確認 {file} 已停用')
    dispatch = os.getenv('GITHUB_EVENT_NAME') == 'workflow_dispatch'
    approved = os.getenv('SPECIAL_SHA', '')
    if dispatch or approved:
        require((dispatch or local) and approved == sha, '特殊處理版本不符')
    protected = [p.rstrip('/') for p in ['AGENTS.md', '.github', *cfg['special']]]
    parent = previous
    for commit in reversed(chain[:chain.index(previous)]):
        verify_source(repo, branch, commit, local=local)
        if not approved:
            paths = git('diff', '--no-renames', '--name-only', '-z', parent, commit).split('\0')
            require(not any(p == root or p.startswith(root + '/') for p in paths for root in protected),
                    '特殊路徑，交負責 bot 處理')
        parent = commit
    if os.getenv('GITHUB_OUTPUT'):
        with open(os.environ['GITHUB_OUTPUT'], 'a', encoding='utf-8') as output:
            print('repository=' + cfg['repository'], 'branch=' + cfg['branch'], sep='\n', file=output)
    return previous


def validate_files(dist):
    require(dist.is_dir() and not dist.is_symlink() and any(dist.iterdir()), '找不到成品')
    for file in dist.rglob('*'):
        require(not file.is_symlink() and (file.is_dir() or file.is_file())
                and file.name.lower() not in {'.git', '.github', '.gitmodules', '.gitattributes'}, '成品含不安全檔案')


def build(cfg, dist, sha):
    output = Path(cfg['output'])
    require(not output.exists(), '建置前成品目錄應為空缺')
    project_command(cfg['build'])
    require(output.resolve() == Path.cwd().resolve() / output, '成品路徑錯誤')
    validate_files(output)
    copytree(output, dist)
    (dist / 'version.json').write_text(json.dumps({'commit': sha}) + '\n', encoding='utf-8')


def read_url(url):
    request = Request(url, headers={'Cache-Control': 'no-cache'})
    with urlopen(request, timeout=10) as response:
        return response.read().decode('utf-8')


def online(cfg, sha, attempts=30, delay=10, expected_home=None):
    version_seen = False
    for attempt in range(attempts):
        try:
            nonce = '?t=' + str(time.time_ns())
            if json.loads(read_url(cfg['url'] + 'version.json' + nonce)).get('commit') == sha:
                version_seen = True
                home = read_url(cfg['url'] + nonce)
                if cfg['smoke'] in home and (expected_home is None or home == expected_home):
                    return
        except (OSError, URLError, HTTPException, ValueError, AttributeError):
            pass
        if attempt + 1 < attempts:
            time.sleep(delay)
    if not version_seen:
        raise TimeoutError('線上版本未更新')
    raise ValueError('正式站開站測試失敗')


def publish(cfg, dist, site, sha, previous):
    def target(*args):
        return git(*args, cwd=site)

    branch = cfg['branch']
    ref = 'refs/heads/' + branch
    require(target('symbolic-ref', 'HEAD') == ref and not target('status', '--porcelain'), '發布副本不符')
    old = target('rev-parse', 'HEAD')
    require(json.loads(target('show', 'HEAD:version.json'))['commit'] == previous, '前版與發布分支不符，停止發布')
    validate_files(dist)
    require(json.loads((dist / 'version.json').read_bytes())['commit'] == sha, '成品版本不符')
    try:
        previous_cfg = dict(cfg, smoke=config(previous)['smoke'])
    except (subprocess.CalledProcessError, ValueError) as error:
        raise ValueError(f'無法讀取前版設定 {previous}:AGENTS.md') from error
    online(previous_cfg, previous)
    # 切換工作目錄前清空索引，避免 fsmonitor 沿用發布副本的「未變動」標記而漏掉新版成品。
    target('read-tree', '--empty')
    target('-c', 'core.autocrlf=false', '--work-tree=' + str(dist.resolve()), 'add', '-f', '-A', '--', '.')

    def push(tree, parent, message):
        commit = target('-c', 'user.name=Release', '-c', 'user.email=release@example.invalid',
                        'commit-tree', tree, '-p', parent, '-m', message)
        require(target('ls-remote', 'origin', ref).split()[0] == parent, '發布分支已移動')
        target('push', 'origin', f'{commit}:{ref}')
        return commit

    current_head(os.environ['GITHUB_REPOSITORY'], os.environ['DEFAULT_BRANCH'], sha)
    new = push(target('write-tree'), old, f'Publish {sha}')
    try:
        home = dist / 'index.html'
        online(cfg, sha, expected_home=home.read_bytes().decode('utf-8') if home.is_file() else None)
    except Exception:
        push(target('rev-parse', old + '^{tree}'), new, f'Restore {previous}')
        try:
            online(previous_cfg, previous)
        except TimeoutError as error:
            raise TimeoutError(f'未確認退回版本 {previous}') from error
        except ValueError as error:
            raise ValueError(f'版本已退回，首頁未通過開站測試 {previous}') from error
        print('已退回上一版', previous)
        raise


def main():
    cfg = config()
    action = sys.argv[1]
    if action == 'check':
        project_command(cfg['check'])
    elif action == 'gate':
        gate(cfg)
    elif action == 'build':
        build(cfg, Path(os.environ['RUNNER_TEMP']) / 'dist', os.environ['GITHUB_SHA'])
    elif action == 'publish':
        previous = gate(cfg)
        site = Path(sys.argv[2])
        remote = git('remote', 'get-url', '--push', 'origin', cwd=site)
        if cfg['repository'].lower() != os.environ['GITHUB_REPOSITORY'].lower():
            require(remote.startswith('git@github.com:'), '跨庫只能使用專用 deploy key')
        require(remote.removesuffix('.git').lower() in {
            prefix + cfg['repository'].lower() for prefix in ('https://github.com/', 'git@github.com:')
        }, '發布 remote 不符')
        publish(cfg, Path(os.environ['RUNNER_TEMP']) / 'dist', site, os.environ['GITHUB_SHA'], previous)
    else:
        raise ValueError('未知指令')


if __name__ == '__main__':
    main()
