const STORAGE_KEY = 'reportedWebPotholesContact';

const normalizeContact = contact => ({
  FirstName: contact?.FirstName || '',
  LastName: contact?.LastName || '',
  email: contact?.email || '',
  Phone: contact?.Phone || '',
});

/** The signed-in user's last pothole contact details, or null. */
export function readStoredContact(userId) {
  if (!userId) {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const stored = JSON.parse(raw);
    if (!stored || stored.userId !== userId) {
      return null;
    }
    return normalizeContact(stored);
  } catch {
    return null;
  }
}

export function writeStoredContact(userId, contact) {
  if (!userId) {
    return;
  }
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ userId, ...normalizeContact(contact) }),
    );
  } catch {
    // A full or blocked localStorage must not break the page.
  }
}
