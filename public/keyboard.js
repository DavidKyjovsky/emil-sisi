export function screenKeyboard(send) {
  const get = id => document.getElementById(id);
  const dialog = get('keyboard-dialog'), input = get('message-input'), keys = get('keyboard-keys');
  const letters = ['ěščřžýáíéúůďťňó','qwertzuiop','asdfghjkl','yxcvbnm'];
  const numbers = ['1234567890',',.?!-/:@','+()=%€'];
  let upper = false, numeric = false;
  const sync = () => { get('keyboard-send').disabled = !input.value.trim(); };
  function insert(text) {
    const available = input.maxLength - input.value.length + input.selectionEnd - input.selectionStart;
    input.setRangeText(text.slice(0,Math.max(0,available)), input.selectionStart, input.selectionEnd, 'end');
    input.focus(); sync();
  }
  function erase() {
    const end = input.selectionEnd;
    const previous = Array.from(input.value.slice(0,input.selectionStart)).at(-1) || '';
    const start = input.selectionStart === end ? Math.max(0,end-previous.length) : input.selectionStart;
    input.setRangeText('',start,end,'end');
    input.focus(); sync();
  }
  function render() {
    keys.replaceChildren();
    const rows = numeric ? numbers : letters;
    for (const [i,row] of rows.entries()) {
      const line = document.createElement('div');
      line.className = 'keyboard-row';
      for (const character of row) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = upper ? character.toLocaleUpperCase('cs') : character;
        button.addEventListener('click',()=>insert(button.textContent));
        line.append(button);
      }
      if (i === rows.length-1) {
        const button = document.createElement('button');
        button.type='button'; button.className='erase-key'; button.textContent='⌫ Smazat';
        button.setAttribute('aria-label','Smazat poslední písmeno');
        button.addEventListener('click',erase);
        line.append(button);
      }
      keys.append(line);
    }
  }
  function close() { dialog.close(); get('keyboard-toggle').setAttribute('aria-expanded','false'); }
  get('keyboard-toggle').addEventListener('click',()=> {
    if (dialog.open) {close();return;}
    render(); dialog.showModal(); sync(); input.focus();
    get('keyboard-toggle').setAttribute('aria-expanded','true');
  });
  get('keyboard-close').addEventListener('click',close);
  dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
  // Keep the insertion point when a finger presses an on-screen key.
  keys.addEventListener('pointerdown',event=>{if(event.target.closest('button'))event.preventDefault();});
  for (const id of ['keyboard-case','keyboard-numbers','keyboard-space']) get(id).addEventListener('pointerdown',event=>event.preventDefault());
  get('keyboard-case').addEventListener('click',()=>{upper=!upper;get('keyboard-case').textContent=upper?'A → a':'a → A';get('keyboard-case').setAttribute('aria-pressed',String(upper));render();input.focus();});
  get('keyboard-numbers').addEventListener('click',()=>{numeric=!numeric;get('keyboard-numbers').textContent=numeric?'Písmena':'123';render();input.focus();});
  get('keyboard-space').addEventListener('click',()=>insert(' '));
  input.addEventListener('input',sync);
  input.addEventListener('keydown',event=>{
    if (event.key==='Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault(); get('text-entry').requestSubmit();
    }
  });
  get('text-entry').addEventListener('submit',event=>{
    event.preventDefault();
    const text=input.value.trim();
    if (!text) return;
    close();input.value='';sync();send(text);
  });
  render();
  return {close};
}
