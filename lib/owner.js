// Who the owner is, in one place. Two routes used to answer this differently: the chat accepted his
// address and the vault route accepted a narrower one, so signing in with the other address let him
// talk to the assistant but told him his own saved logins were forbidden.
export const OWNER_MAILS = new Set([
  'ayophussam@gmail.com',
  'ayophussam21@gmail.com',
  ...(process.env.APP_OWNER_MAIL ? [String(process.env.APP_OWNER_MAIL).toLowerCase()] : []),
]);

export const OWNER_UIDS = new Set(['xZZqLBGE7wZs6L1tEl7I284wNmW2']);

export const OWNER_PHONE = '201032240733';

/** A verified session that belongs to him, by address or by account id. */
export function isOwnerPayload(p) {
  if (!p) return false;
  const uid = String(p.sub || '');
  if (uid && (OWNER_UIDS.has(uid) || (process.env.APP_OWNER_UID && uid === process.env.APP_OWNER_UID))) return true;
  const mail = String(p.email || '').toLowerCase();
  if (!mail) return false;
  return OWNER_MAILS.has(mail) && p.email_verified === true;
}
