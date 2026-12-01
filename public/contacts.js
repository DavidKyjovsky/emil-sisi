export const defaultContacts = Object.freeze([
 {id:'david',name:'První kontakt',callAs:'prvnímu kontaktu'},
 {id:'honza',name:'Druhý kontakt',callAs:'druhému kontaktu'},
 {id:'third',name:'Třetí kontakt',callAs:'třetímu kontaktu'},
]);
export const cleanContactText=value=>String(value||'').normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('cs').replace(/[.,!?]/gu,' ').trim().replace(/\s+/gu,' ');
export function validateContacts(value){
 if(!Array.isArray(value)||value.length!==3)throw Error('Zadejte tři kontakty.');
 const result=value.map((c,i)=>{
  if(c?.id!==defaultContacts[i].id)throw Error('Neplatné pořadí kontaktů.');
  for(const key of ['name','callAs'])if(typeof c[key]!=='string'||!c[key].trim()||c[key].length>60||!/^\p{L}[\p{L}\p{M} ’'-]*$/u.test(c[key]))throw Error('Zkontrolujte jméno a oslovení kontaktu.');
  return {id:c.id,name:c.name.trim(),callAs:c.callAs.trim()};
 });
 if(new Set(result.map(c=>cleanContactText(c.callAs))).size!==3)throw Error('Hlasová označení kontaktů musí být různá.');
 return result;
}
export function matchPhoneRequest(text,contacts=defaultContacts){
 if(typeof text!=='string'||text.length>180)return null;
 const phrase=cleanContactText(text).replace(/^(?:(?:hej )?(?:emile|sisi) )?(?:prosim )?/u,'').replace(/ prosim$/u,'');
 const name=/^(?:zavolej(?:te)? (?:(?:mi|nam) )?|(?:mohl bys|mohla bys|mohl byste|mohla byste|muzes|muzete) zavolat )(?:prosim )?(?:(?:mi|nam) )?(.+)$/u.exec(phrase)?.[1];
 return contacts.find((c,i)=>name===cleanContactText(c.callAs)||name===cleanContactText(defaultContacts[i].callAs)||name==='kontaktu '+(i+1))?.id ?? null;
}
