#!/usr/bin/env python3
"""Break lib/kinora-policy.hoon, lib/kinora-room.hoon and lib/kinora-web.hoon
one place at a time and run the suite of each on each break, offline and in
parallel. Prints every break no test noticed.

    VERE=<vere binary> scripts/policy-mutants.py [jobs]
"""
import importlib.util, os, shutil, signal, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KIT = f'{ROOT}/scripts/hoon-test-kit'
PAIRS = [('desk/lib/kinora-policy.hoon', 'desk/tests/lib/kinora-policy.hoon'),
         ('desk/lib/kinora-room.hoon', 'desk/tests/lib/kinora-room.hoon'),
         ('desk/lib/kinora-web.hoon', 'desk/tests/lib/kinora-web.hoon')]
# breaks that cannot change an answer, with the reason
SAME = {
    ('verdict', '|( drop =(~ block.lim)'): 'an empty block list has nothing in common with any label, the check only saves time',
    ('drift', 'gth->gte'): 'at the same moment the place is the same',
    ('rebase', 'gth->gte'): 'at the same moment no time has gone',
    ('from-4', 'gth->gte'): 'a hold that ends at that moment has nothing left either way',
    ('title-of', 'gte->gth'): 'at the end of the name the slice is empty and never reads as a year',
    ('tick', '&( drop =(~ devs.r)'): 'idle only counts while a room is empty, and it is set when the last seat goes',
    ('beat', '&( drop =(~ devs.r)'): 'idle only counts while a room is empty, and it is set when the last seat goes',
}

os.environ['HOON_TEST_CONF'] = f'{ROOT}/hoon-test.conf'
spec = importlib.util.spec_from_file_location('kit', f'{KIT}/hoon-mutate.py')
kit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(kit)


def run(suite, texts, limit):
    """The suite on a copy of the desk with these files changed: its exit code
    and output, or None and '' when it takes longer than limit."""
    with tempfile.TemporaryDirectory() as d:
        shutil.copytree(f'{ROOT}/desk', f'{d}/desk')
        shutil.copy(f'{ROOT}/hoon-test.conf', d)
        for path, text in texts.items():
            open(f'{d}/{path}', 'w').write(text)
        env = {**os.environ, 'HOON_TEST_CONF': f'{d}/hoon-test.conf'}
        # own session, so a timeout kills the vere eval child too
        p = subprocess.Popen([sys.executable, f'{KIT}/offline-test.py', suite], cwd=d, env=env,
                             stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                             start_new_session=True)
        try:
            out, _ = p.communicate(timeout=limit)
        except subprocess.TimeoutExpired:
            os.killpg(p.pid, signal.SIGKILL)
            p.communicate()
            return None, ''
        return p.returncode, out


def judge(lib, suite, text):
    rc, out = run(suite, {lib: text} if text else {}, 120)
    if rc is None:
        return 'killed'  # it loops
    if ' passed, ' not in (out.strip().splitlines() or [''])[-1]:
        return 'no-build'
    return 'SURVIVED' if rc == 0 else 'killed'


def main():
    for lib, suite in PAIRS:
        if judge(lib, suite, None) != 'SURVIVED':
            sys.exit(f'the suite fails on the clean {lib}')
    todo = []
    for lib, suite in PAIRS:
        lines = open(f'{ROOT}/{lib}').readlines()
        for op in ('boundary', 'conjunct', 'branch', 'equal', 'flag'):
            for n, what, edit in kit.MENU[op](lines):
                out = [edit.get(i, l) for i, l in enumerate(lines)]
                todo.append((os.path.basename(lib)[7:-5], n + 1, kit.arm_at(lines, n), what,
                             lib, suite, ''.join(l for l in out if l is not None)))
    with ThreadPoolExecutor(int(sys.argv[1]) if len(sys.argv) > 1 else 12) as pool:
        got = list(pool.map(lambda m: judge(m[4], m[5], m[6]), todo))
    bad = 0
    for (name, n, arm, what, *_), g in zip(todo, got):
        why = SAME.get((arm, what))
        if g == 'SURVIVED' and not why:
            bad += 1
        if g != 'killed':
            print(f'{g:8} {name}:{n}: +{arm}  {what}' + (f'  (same answer: {why})' if why else ''))
    print(f'{len(todo)} mutants, ' + ', '.join(f'{got.count(k)} {k}' for k in sorted(set(got))) + f', {bad} unexplained')
    return bad > 0


if __name__ == '__main__':
    sys.exit(main())
