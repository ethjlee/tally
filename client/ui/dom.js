// "1 habit", "2 habits".
export function pluralCount(count, singular, plural = `${singular}s`){
  return `${count} ${count === 1 ? singular : plural}`;
}
export function escapeHtml(s){
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
