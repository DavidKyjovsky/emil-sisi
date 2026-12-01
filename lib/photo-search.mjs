const pragueDay = new Intl.DateTimeFormat('sv-SE', {timeZone:'Europe/Prague', year:'numeric', month:'2-digit', day:'2-digit'});
export const photoPeriods = ['all','today','yesterday','this_week','last_week','last_7_days','this_month','last_month','custom'];
const shiftDay = (day, offset) => new Date(Date.parse(day+'T12:00:00Z') + offset*86400000).toISOString().slice(0,10);
function validDay(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value+'T12:00:00Z')) && shiftDay(value,0) === value;
}
export function photoCriteria({query='',period='all',from='',to=''} = {}, now = new Date()) {
  if (typeof query !== 'string' || query.length > 240 || !photoPeriods.includes(period)) throw Error('Neplatné hledání fotografií.');
  if (typeof from !== 'string' || typeof to !== 'string' || (from && !validDay(from)) || (to && !validDay(to))) throw Error('Datum musí být platné RRRR-MM-DD.');
  if (period !== 'custom' && (from || to)) throw Error('Pro konkrétní data použijte období custom.');
  const today = pragueDay.format(now), monday = shiftDay(today,-((new Date(today+'T12:00:00Z').getUTCDay()+6)%7));
  switch (period) {
    case 'today': from=to=today; break;
    case 'yesterday': from=to=shiftDay(today,-1); break;
    case 'this_week': from=monday; to=today; break;
    case 'last_week': from=shiftDay(monday,-7); to=shiftDay(monday,-1); break;
    case 'last_7_days': from=shiftDay(today,-6); to=today; break;
    case 'this_month': from=today.slice(0,8)+'01'; to=today; break;
    case 'last_month': to=shiftDay(today.slice(0,8)+'01',-1); from=to.slice(0,8)+'01'; break;
    case 'custom': if (!from && !to) throw Error('Zadejte začátek nebo konec období.'); break;
  }
  if (from && to && from > to) throw Error('Začátek období musí být před jeho koncem.');
  return {query:query.trim(),period,from,to,timezone:'Europe/Prague',dateBasis:'added_to_gallery'};
}
const words = value => value.toLocaleLowerCase('cs').normalize('NFD').replace(/\p{M}/gu,'').match(/[a-z0-9]+/g) || [];
const stopWords = new Set('s se z ze na v ve u a i je mi prosim ukaz ukazte fotku fotky fotka fotografii fotografie snimek snimky obrazek obrazky'.split(' '));
// Conservative inflection matching, not visual recognition or semantic guessing.
const endings = new Set(['','a','e','i','y','u','o','ou','em','om','ovi','ove','ova','ovo','ovy','oveho','ovych','ovym','ovou','ami','emi','ach','ech','ich','ych','ym','ymu','ymi','um','ho','mu']);
function sameWord(a,b) {
  if (a === b) return true;
  if (/\d/.test(a+b)) return false;
  let n=0; while(n<Math.min(a.length,b.length) && a[n]===b[n]) n++;
  return n>=3 && endings.has(a.slice(n)) && endings.has(b.slice(n));
}
export function photoMatcher(criteria) {
  const terms=words(criteria.query).filter(w=>!stopWords.has(w));
  if (criteria.query && !terms.length) throw Error('Zadejte téma nebo slovo z popisku.');
  return photo => {
    const date=new Date(photo.at);
    if (!Number.isFinite(date.getTime())) return false;
    const day=pragueDay.format(date);
    if ((criteria.from && day<criteria.from) || (criteria.to && day>criteria.to)) return false;
    const caption=words([photo.title || '',photo.visualDescription || '',...(photo.visualTags || [])].join(' '));
    return terms.every(term=>caption.some(word=>sameWord(term,word)));
  };
}
