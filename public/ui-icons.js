export const faceIcon = '<svg viewBox="0 0 64 64" aria-hidden="true" focusable="false"><circle cx="32" cy="32" r="27" fill="none" stroke="currentColor" stroke-width="3"/><ellipse cx="23" cy="26" rx="4" ry="6" fill="currentColor"/><ellipse cx="41" cy="26" rx="4" ry="6" fill="currentColor"/><path d="M21 40 Q32 50 43 40" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>';
export function homeFace(button,enabled=true,label='') {
 button.classList.toggle('home-face',enabled);
 if(enabled){button.innerHTML=faceIcon;button.setAttribute('aria-label','Zpět na obličej');button.title='Zpět na obličej';}
 else{button.textContent=label;button.removeAttribute('aria-label');button.removeAttribute('title');}
}
