#!/usr/bin/env python3
"""Run the random walk of desk/tests/app/kinora-walk.hoon over many seeds,
offline and in parallel. With a cap, a shelf holds only that many titles, so
that what happens near the cap is walked too. The desk itself stays as it is.

    VERE=<vere binary> scripts/shelf-walks.py [seeds] [cap] [jobs]
"""
import importlib.util, os, re, sys
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
spec = importlib.util.spec_from_file_location('mutants', f'{ROOT}/scripts/policy-mutants.py')
mutants = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mutants)
AGENT, WALK, EACH = 'desk/app/kinora.hoon', 'desk/tests/app/kinora-walk.hoon', 50


def put(text, name, new):
    text, n = re.subn(rf'^(\+\+  {name} +)[\d.]+', f'\\g<1>{new:,}'.replace(',', '.'), text, flags=re.M)
    assert n == 1, name
    return text


def main():
    seeds, cap, jobs = (int(x) for x in (sys.argv[1:] + ['1000', '0', '8'][len(sys.argv) - 1:])[:3])
    agent, walk = open(f'{ROOT}/{AGENT}').read(), open(f'{ROOT}/{WALK}').read()
    if cap:
        agent = put(agent, 'max-shelf', cap)

    def part(first):
        n = min(EACH, seeds - first + 1)
        return mutants.run(WALK, {AGENT: agent, WALK: put(put(walk, 'from', first), 'seeds', n)}, 900)

    bad = taken = 0
    with ThreadPoolExecutor(jobs) as pool:
        for first, (rc, out) in zip(range(1, seeds + 1, EACH), pool.map(part, range(1, seeds + 1, EACH))):
            taken += sum(int(n.replace('.', '')) for n in re.findall(r'walked ([\d.]+)', out))
            if rc != 0:  # None is a timeout
                bad += 1
                print(f'seeds from {first}:', *(re.findall(r'"(seed \d.*)"', out) or [out[-1500:]]), sep='\n  ', flush=True)
    steps = seeds * int(re.search(r'^\+\+  steps +(\d+)', walk, re.M)[1])
    print(f'{seeds} seeds, {steps} steps, {taken} of them taken and compared, cap {cap or "as in the desk"}, {bad} parts failed')
    return bad > 0


if __name__ == '__main__':
    sys.exit(main())
