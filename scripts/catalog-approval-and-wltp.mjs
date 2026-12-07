// These are the nonzero pairs verified in the pinned Ministry catalog mirror.
// Keep the source label and code together; do not guess new values.
const approvalLabels = new Map([
  [1, 'אירופאית'],
  [2, 'אמריקאית'],
]);

export function isKnownTypeApprovalLabel(value) {
  return [...approvalLabels.values()].includes(value);
}

export function readTypeApproval(code, label) {
  if (!label || /^(?:לא ידוע|unknown)(?:\s|$)/iu.test(label)) {
    return undefined;
  }
  const expected = approvalLabels.get(code);
  // Null denotes explicit contradictory evidence, not missing metadata.
  if ((expected && expected !== label) || code === 0) return null;
  return expected;
}

// Evidence envelope, not a regulatory or physical limit. An official
// correction can extend either end after review of the source field and units.
const wltpEvidence = Object.freeze({
  revision: 'de6278c75be92bc764dc94383c2e1ec3f8baedf0',
  min: 1,
  max: 534,
});

export function classifyWltpCo2(value) {
  if (value == null || value === 0) return { status: 'missing' };
  if (!Number.isFinite(value) || value < 0) return { status: 'malformed' };
  if (value < wltpEvidence.min || value > wltpEvidence.max)
    return { status: 'outside-reference', reference: wltpEvidence.revision };
  return { status: 'reported', value };
}

export function addModelSpecEvidence(previous, value) {
  if (value === undefined) return previous;
  if (previous === undefined || previous === value) return value;
  // Preserve conflict regardless of row ordering and later duplicates.
  return null;
}
