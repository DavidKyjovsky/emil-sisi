const longPause = 48 * 60 * 60 * 1000;
export const greetings = [
  { id: 'ahoj', text: 'Ahoj, poslouchám. Co máš na srdci?' },
  { id: 'slysim', text: 'Slyším tě.' },
  { id: 'pomoc', text: 'Co pro tebe můžu udělat?' },
  { id: 'rad', text: 'Rád tě slyším, jak se dnes máš?' },
  { id: 'posloucham', text: 'Jsem tady, poslouchám.' },
  { id: 'tady', text: 'Ahoj, jsem tady.' },
  { id: 'sluzby', text: 'Jsem ti k službám.' },
  { id: 'navrat', text: 'Už se mi stýskalo, co pro tebe udělám?' },
];

export const sisiGreetings = [
  { id: 'posloucham', text: 'Jsem tady, poslouchám.' },
  { id: 'novinky', text: 'Copak je nového?' },
  { id: 'povidani', text: 'O čem si dnes popovídáme?' },
  { id: 'slysim', text: 'Ano, slyším.' },
  { id: 'tady', text: 'Ahoj, jsem tady.' },
  { id: 'ucho', text: 'Jsem jedno ucho.' },
  { id: 'ahoj', text: 'Ahoj. Co dnes podnikneme?' },
  { id: 'navrat', text: 'Zase je tu chvilka na povídání. Co je nového?' },
];

export const formalRecordings = {
  Emil: {
    ahoj: {clip:'den', text:'Dobrý den.'},
    slysim: {clip:'slysimvas', text:'Slyším vás.'},
    pomoc: {clip:'pomocvam', text:'Co pro vás můžu udělat?'},
    rad: {clip:'radvas', text:'Rád vás slyším.'},
    tady: {clip:'pripraven', text:'Jsem tady.'},
    sluzby: {clip:'sluzbam', text:'Jsem vám k službám.'},
    navrat: {clip:'zase', text:'Rád vás zase slyším. Co je nového?'},
  },
  Sisi: {
    ahoj: {clip:'den', text:'Dobrý den.'},
    tady: {clip:'radavas', text:'Ráda vás slyším.'},
  },
};
export const birthdayWishes = {
  Emil: {id:'narozeniny', text:'Všechno nejlepší k narozeninám! Hodně zdraví a radosti.'},
  Sisi: {id:'narozeniny', text:'Všechno nejlepší k narozeninám! Ať je dnešek plný milých chvil.'},
};

export function chooseGreeting(speaker, previous, lastContact, now, {random = Math.random, addressForm = 'formal', vocative = ''} = {}) {
  const phrases = speaker === 'Sisi' ? sisiGreetings : greetings;
  const afterPause = lastContact != null && now - lastContact >= longPause;
  const choices = phrases.filter(greeting => greeting.id !== 'navrat' && greeting.id !== previous);
  let pick;
  if (afterPause && previous !== 'navrat') pick = phrases.find(greeting => greeting.id === 'navrat');
  else if (!previous && vocative) pick = phrases.find(greeting => greeting.id === 'ahoj');
  else pick = choices[Math.floor(random() * choices.length)];
  if (pick.id === 'ahoj' && vocative) {
    return {id:pick.id, text:(addressForm === 'informal' ? 'Ahoj, ' : 'Dobrý den, ') + vocative + '.', personalized:true};
  }
  const formal = addressForm === 'formal' && formalRecordings[speaker]?.[pick.id];
  return formal ? {...pick, ...formal} : pick;
}

const pragueDate = new Intl.DateTimeFormat('sv-SE', {timeZone:'Europe/Prague', year:'numeric', month:'2-digit', day:'2-digit'});
export function birthdayToday(birthDate, now = Date.now()) {
  const today = pragueDate.format(now);
  return birthDate && today >= birthDate && birthDate.slice(5) === today.slice(5) ? today : null;
}
