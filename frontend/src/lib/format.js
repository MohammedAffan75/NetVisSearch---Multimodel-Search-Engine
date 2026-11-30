// Shared formatting helpers + the document-type signal system.

export const TYPES = {
  image: { key: 'image', label: 'Image', short: 'IMG', color: '#0d9488', soft: '#ccfbf1', text: 'text-t-image', bg: 'bg-t-image' },
  pdf:   { key: 'pdf',   label: 'PDF',   short: 'PDF', color: '#e11d48', soft: '#ffe4e6', text: 'text-t-pdf',   bg: 'bg-t-pdf' },
  docx:  { key: 'docx',  label: 'Word',  short: 'DOC', color: '#2563eb', soft: '#dbeafe', text: 'text-t-docx',  bg: 'bg-t-docx' },
  csv:   { key: 'csv',   label: 'CSV',   short: 'CSV', color: '#d97706', soft: '#fef3c7', text: 'text-t-csv',   bg: 'bg-t-csv' },
};

export const typeOf = (t) => TYPES[t] || TYPES.image;

export const ACCEPTED_EXT = ['.jpg', '.jpeg', '.png', '.bmp', '.tiff', '.tif', '.webp', '.pdf', '.docx', '.csv'];
export const isAccepted = (name = '') => ACCEPTED_EXT.some(ext => name.toLowerCase().endsWith(ext));
export const isLegacyDoc = (name = '') => name.toLowerCase().endsWith('.doc');

export const formatBytes = (n) => {
  if (n == null) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1024 ** 2).toFixed(1)} MB`;
};

export const formatDate = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
};

export const relativeTime = (iso) => {
  if (!iso) return '';
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} h ago`;
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)} d ago`;
  return formatDate(iso);
};

export const pad2 = (n) => String(n).padStart(2, '0');

// Split text into [{text, hit}] chunks for highlighting query terms.
export const highlightParts = (text = '', query = '') => {
  const terms = [...new Set(query.toLowerCase().split(/\W+/).filter(t => t.length > 2))];
  if (!terms.length || !text) return [{ text, hit: false }];
  const re = new RegExp(`(${terms.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  return text.split(re).filter(Boolean).map(part => ({ text: part, hit: terms.includes(part.toLowerCase()) }));
};

// Human labels for spaCy entity types
export const ENTITY_LABELS = {
  PERSON: 'People', ORG: 'Organisations', GPE: 'Places', LOC: 'Locations',
  DATE: 'Dates', PRODUCT: 'Products', EVENT: 'Events',
};
export const ENTITY_ORDER = ['PERSON', 'ORG', 'GPE', 'LOC', 'DATE', 'EVENT', 'PRODUCT'];
