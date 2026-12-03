/**
 * Viewer preferences.
 * MedGemma button defaults ON. SAM button defaults OFF. Auto-transfer defaults OFF.
 * Logged-in users: persisted in Supabase Auth user_metadata.
 * Anonymous: localStorage (same machine only).
 */

export const PREF_EVENT = 'atvb-prefs-changed';

const LS_SHOW_MEDGEMMA = 'atvb_pref_show_medgemma';
const LS_SHOW_SAM = 'atvb_pref_show_sam';

export function getShowMedGemmaButton(userData) {
  if (!userData || userData.is_anonymous) {
    const stored = localStorage.getItem(LS_SHOW_MEDGEMMA);
    if (stored === null) return true;
    return stored === 'true';
  }
  if (userData.user_metadata?.show_medgemma_button === undefined) return true;
  return userData.user_metadata?.show_medgemma_button === true;
}

/** Signed-in only — share sessions are not tied to anonymous guests. */
export function getAutoTransferSession(userData) {
  if (!userData || userData.is_anonymous) return false;
  return userData.user_metadata?.auto_transfer_session === true;
}

export function getShowSamButton(userData) {
  if (!userData || userData.is_anonymous) {
    const stored = localStorage.getItem(LS_SHOW_SAM);
    if (stored === null) return false;
    return stored === 'true';
  }
  if (userData.user_metadata?.show_sam_button === undefined) return false;
  return userData.user_metadata?.show_sam_button === true;
}

export function setShowMedGemmaLocal(value) {
  localStorage.setItem(LS_SHOW_MEDGEMMA, value ? 'true' : 'false');
  window.dispatchEvent(new CustomEvent(PREF_EVENT));
}

export function setShowSamLocal(value) {
  localStorage.setItem(LS_SHOW_SAM, value ? 'true' : 'false');
  window.dispatchEvent(new CustomEvent(PREF_EVENT));
}
