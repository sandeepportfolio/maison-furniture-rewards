'use strict';

function studioBookingUtmParams() {
  const inbound = new URLSearchParams(location.search);
  const utm = new URLSearchParams();
  for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']) {
    const values = inbound.getAll(key);
    // Drop ambiguous keys rather than choosing a winner. Accept 1–64 ASCII slug characters.
    if (values.length === 1 && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(values[0])) {
      utm.set(key, values[0]);
    }
  }
  return utm;
}