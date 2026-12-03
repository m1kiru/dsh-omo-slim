// Minimal npm-semver `satisfies` for the ranges this repository asserts.
//
// The network is unavailable here, so the upstream `semver` dependency is not
// installed. The host-version test compares the preset's explicit allow-list
// against npm's implicit prerelease rule, so this helper reproduces npm's
// semantics for the comparator sets the test uses: space-separated `>=`, `<=`,
// `>`, `<`, `=` and bare versions. A prerelease version only satisfies a set
// when at least one comparator carries the same [major, minor, patch] tuple and
// a prerelease of its own (npm's rule).

const VERSION = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const COMPARATOR = /^(>=|<=|>|<|=)?v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

function parse(text) {
  const match = VERSION.exec(text);
  if (match === null) return undefined;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] === undefined ? [] : match[4].split('.'),
  };
}

function compareIdentifiers(a, b) {
  const aNumeric = /^\d+$/.test(a);
  const bNumeric = /^\d+$/.test(b);
  if (aNumeric && bNumeric) return a === b ? 0 : (Number(a) < Number(b) ? -1 : 1);
  // Numeric identifiers always have lower precedence than alphanumeric ones.
  if (aNumeric) return -1;
  if (bNumeric) return 1;
  return a === b ? 0 : (a < b ? -1 : 1);
}

export function compare(a, b) {
  for (const key of ['major', 'minor', 'patch']) {
    if (a[key] !== b[key]) return a[key] < b[key] ? -1 : 1;
  }
  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0;
  if (a.prerelease.length === 0) return 1;
  if (b.prerelease.length === 0) return -1;
  const length = Math.max(a.prerelease.length, b.prerelease.length);
  for (let index = 0; index < length; index += 1) {
    if (a.prerelease[index] === undefined) return -1;
    if (b.prerelease[index] === undefined) return 1;
    const order = compareIdentifiers(a.prerelease[index], b.prerelease[index]);
    if (order !== 0) return order;
  }
  return 0;
}

function satisfiesComparator(version, operator, target) {
  const order = compare(version, target);
  switch (operator) {
    case '>': return order > 0;
    case '>=': return order >= 0;
    case '<': return order < 0;
    case '<=': return order <= 0;
    default: return order === 0;
  }
}

export function satisfies(versionText, range) {
  const version = parse(versionText);
  if (version === undefined) return false;
  const comparators = String(range).trim().split(/\s+/).filter(Boolean).map((token) => {
    const match = COMPARATOR.exec(token);
    if (match === null) throw new TypeError('unsupported semver range token: ' + token);
    return {
      operator: match[1] ?? '=',
      target: {
        major: Number(match[2]),
        minor: Number(match[3]),
        patch: Number(match[4]),
        prerelease: match[5] === undefined ? [] : match[5].split('.'),
      },
    };
  });
  if (!comparators.every(({ operator, target }) => satisfiesComparator(version, operator, target))) {
    return false;
  }
  if (version.prerelease.length === 0) return true;
  return comparators.some(({ target }) => (
    target.prerelease.length > 0
    && target.major === version.major
    && target.minor === version.minor
    && target.patch === version.patch
  ));
}

export default { compare, satisfies };
