/** Core-issued attestation contract. A bare caller boolean (verified,
 * officialAccessVerified, accessVerified, receiptId) is never proof.
 * Only an attestation issued by Damar Core itself, bound to an exact
 * scope, with a receipt id and a live expiry window, counts. Core
 * issues these in cyber_value() after checking the real source. */
const iso = v => typeof v === 'string' && Number.isFinite(Date.parse(v));
export function coreAttested(att, scope, now = new Date().toISOString()) {
  if (!att || typeof att !== 'object') return false;
  if (att.issuer !== 'damar-core') return false;
  if (typeof att.receiptId !== 'string' || !att.receiptId.trim()) return false;
  if (scope != null && att.scope !== scope) return false;
  if (!iso(att.verifiedAt) || !iso(att.expiresAt) || !iso(now)) return false;
  const at = Date.parse(now);
  return Date.parse(att.verifiedAt) <= at && Date.parse(att.expiresAt) > at;
}
export function signedDelta(delta) {
  if (!Number.isFinite(delta)) return 'belum diketahui';
  return (delta > 0 ? '+' : '') + delta;
}
