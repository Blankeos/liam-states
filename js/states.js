// states.js — the 50 US states and their real flags (public domain; rasterized 540×360 WebP in /flags/us).
//   STATES: [{ abbr: 'TX', name: 'Texas', color: '#bf0d3e' }]   (alphabetical by name)
//   stateByAbbr('TX'), flagUrl('TX') -> 'flags/us/tx.webp'
//   preloadFlags() -> Promise   decode every flag image once (call at boot; resolves even on failures)
//   flagImg('TX') -> HTMLImageElement|null   decoded image (for canvas drawing), after preloadFlags
const RAW = [
  ['AL', 'Alabama', '#b10021'], ['AK', 'Alaska', '#0f204b'], ['AZ', 'Arizona', '#bf0a30'],
  ['AR', 'Arkansas', '#bf0a30'], ['CA', 'California', '#b8862f'], ['CO', 'Colorado', '#002868'],
  ['CT', 'Connecticut', '#0c2d83'], ['DE', 'Delaware', '#669ca4'], ['FL', 'Florida', '#c60013'],
  ['GA', 'Georgia', '#b50027'], ['HI', 'Hawaii', '#c9112e'], ['ID', 'Idaho', '#003776'],
  ['IL', 'Illinois', '#8a9ba8'], ['IN', 'Indiana', '#000f5d'], ['IA', 'Iowa', '#0a1f62'],
  ['KS', 'Kansas', '#002569'], ['KY', 'Kentucky', '#000066'], ['LA', 'Louisiana', '#01447b'],
  ['ME', 'Maine', '#002664'], ['MD', 'Maryland', '#dfa208'], ['MA', 'Massachusetts', '#1e2a55'],
  ['MI', 'Michigan', '#00287e'], ['MN', 'Minnesota', '#52c9e8'], ['MS', 'Mississippi', '#ba0c2f'],
  ['MO', 'Missouri', '#002768'], ['MT', 'Montana', '#002a86'], ['NE', 'Nebraska', '#002a86'],
  ['NV', 'Nevada', '#0033ab'], ['NH', 'New Hampshire', '#002a86'], ['NJ', 'New Jersey', '#ffca66'],
  ['NM', 'New Mexico', '#ffc400'], ['NY', 'New York', '#002d72'], ['NC', 'North Carolina', '#bf0a30'],
  ['ND', 'North Dakota', '#003a70'], ['OH', 'Ohio', '#c3133e'], ['OK', 'Oklahoma', '#0073cf'],
  ['OR', 'Oregon', '#01017f'], ['PA', 'Pennsylvania', '#0a3161'], ['RI', 'Rhode Island', '#dec150'],
  ['SC', 'South Carolina', '#041e42'], ['SD', 'South Dakota', '#0074a8'], ['TN', 'Tennessee', '#cc0000'],
  ['TX', 'Texas', '#bf0d3e'], ['UT', 'Utah', '#89060e'], ['VT', 'Vermont', '#003366'],
  ['VA', 'Virginia', '#00297b'], ['WA', 'Washington', '#008457'], ['WV', 'West Virginia', '#1a2d59'],
  ['WI', 'Wisconsin', '#002986'], ['WY', 'Wyoming', '#002868'],
];
export const STATES = RAW.map(([abbr, name, color]) => ({ abbr, name, color }));
const BY = new Map(STATES.map((s) => [s.abbr, s]));
export function stateByAbbr(a) { return BY.get(String(a || '').toUpperCase()) || null; }
export function flagUrl(a) { return `flags/us/${String(a).toLowerCase()}.webp`; }

const IMGS = new Map();
let loading = null;
export function preloadFlags() {
  if (loading) return loading;
  loading = Promise.all(STATES.map((s) => new Promise((res) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => { IMGS.set(s.abbr, img); (img.decode ? img.decode().catch(() => {}) : Promise.resolve()).then(res); };
    img.onerror = () => res();
    img.src = flagUrl(s.abbr);
  })));
  return loading;
}
export function flagImg(a) { return IMGS.get(String(a).toUpperCase()) || null; }
