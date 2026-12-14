import { terminalPreviewMarkup, updateTerminalPreview } from './terminalPreview';
import { confirmControl } from './controlSignals';
import { controlHelp } from './controlHelp';
import { colourHSL, hslColour, normalizeTerminal, terminalNeedsRecovery, TERMINAL_COLOURS, TERMINAL_FONTS, TERMINAL_PRESETS, terminalPreset, type TerminalColour, type TerminalPreset, type TerminalProfile } from './terminalProfile';

/** One editor inside Display: no extra floating panel or live-feed owner. */
export function terminalControls(initial: TerminalProfile, change: (value: TerminalProfile) => void) {
  const settings = document.createElement('fieldset'); settings.className = 'terminal-settings';
  const fonts = Object.entries(TERMINAL_FONTS).map(([id,font])=>`<option value="${id}">${font.label}</option>`).join('');
  const slider = (key:string,label:string,min:number,max:number,step:number) => `<label class="terminal-slider">${label}<output data-value="${key}"></output><input type="range" data-terminal="${key}" aria-label="Terminal ${label.toLowerCase()}" min="${min}" max="${max}" step="${step}"></label>`;
  settings.innerHTML = `<legend>Terminal options</legend>
    ${terminalPreviewMarkup()}
    <label>Preset<span class="terminal-custom" hidden>Custom</span><select data-terminal="palette" aria-label="Terminal palette">${Object.entries(TERMINAL_PRESETS).map(([id,p])=>`<option value="${id}">${p.label}</option>`).join('')}</select></label>
    <p class="terminal-storage-note" role="status" hidden>Changes are temporary on this tab.</p>
    <p class="terminal-contrast-note" role="status" hidden>Some interface colours have low contrast. Display and close controls stay readable so you can recover.</p>
    <button type="button" data-reset-terminal>Reset Terminal display</button>
    <label>Map drawing<select data-terminal="glyphs" aria-label="Terminal characters"><option value="braille">Braille dots</option><option value="ascii">ASCII</option><option value="blocks">Pixel blocks</option><option value="cell">Cel-shaded</option></select></label>
    <label>Live traffic<select data-terminal="traffic" aria-label="Terminal live traffic"><option value="characters">Glowing characters</option><option value="smooth">Smooth packets</option></select></label>
    <label>Map grid<select data-terminal="size" aria-label="Terminal cell size"><option value="10">Fine</option><option value="12">Standard</option><option value="16">Large</option></select></label>
    <details><summary>Map & traffic visibility</summary>
      ${slider('mapBrightness','Map brightness',.15,1.3,.05)}
      ${slider('labelBrightness','Place label brightness',.4,1.3,.05)}
      ${slider('liveGlow','Live glow',0,2,.1)}
    </details>
    <details><summary>Typography</summary>
      <div class="terminal-type-sample" aria-hidden="true"><span>R 03</span><span>CartoLite</span></div>
      <label>Map font<select data-terminal="font" aria-label="Terminal map font">${fonts}</select></label>
      ${slider('fontSize','Map font size',10,24,1)}${slider('weight','Font weight',400,700,100)}
      <label>Interface font<select data-terminal="uiFont" aria-label="Terminal interface font">${fonts}</select></label>
      ${slider('uiScale','Interface scale',.9,1.35,.05)}
    </details>
    <details class="terminal-colours"><summary>Element colours</summary>
      <label>Element<select aria-label="Terminal colour element">${[...new Set(Object.values(TERMINAL_COLOURS).map(v=>v[0]))].map(group=>`<optgroup label="${group}">${Object.entries(TERMINAL_COLOURS).filter(([,v])=>v[0]===group).map(([id,v])=>`<option value="${id}">${v[1]}</option>`).join('')}</optgroup>`).join('')}</select></label>
      <div class="terminal-colour-inputs"><input type="color" aria-label="Terminal element colour"><input type="text" aria-label="Terminal colour hex" aria-describedby="terminal-hex-help" maxlength="7" spellcheck="false" autocapitalize="off" autocomplete="off" pattern="#[0-9a-fA-F]{6}"></div>
      <p id="terminal-hex-help" role="status" hidden>Use six hexadecimal digits after #, for example #55ffff.</p>
      ${slider('hue','Hue',0,360,1)}${slider('saturation','Saturation',0,100,1)}${slider('lightness','Lightness',0,100,1)}
      <button type="button" data-reset-colour>Reset this colour</button>
    </details>`;
  const help = controlHelp('terminal');
  help.insertAdjacentHTML('beforeend', `
    <p>R repeater · C companion · H room · S sensor · @ selected.</p>
    <p>Route style sets line patterns, width and trails. Effects, Motion and Graphics limit glow.</p>
    <p>Routes, packets and their legend share colours. This editor stays readable so you can undo a change.</p>
    <p>Fonts change labels, ASCII and controls. Braille and pixels keep their grid. Missing characters use the system font. <a href="/fonts/terminal/README.txt" target="_blank" rel="noopener">Font credits</a></p>
    <p>Changes sync across Terminal tabs on this device.</p>`);
  settings.append(help);
  let current = initial;
  const element = settings.querySelector<HTMLSelectElement>('[aria-label="Terminal colour element"]')!;
  const colour = settings.querySelector<HTMLInputElement>('[type=color]')!;
  const hex = settings.querySelector<HTMLInputElement>('[aria-label="Terminal colour hex"]')!;
  const hexHelp = settings.querySelector<HTMLElement>('#terminal-hex-help')!;
  function validateHex(valid: boolean) {
    hex.setAttribute('aria-invalid', String(!valid));
    hexHelp.hidden = valid;
    hex.setCustomValidity(valid ? '' : hexHelp.textContent ?? '');
  }
  const channels = ['hue','saturation','lightness'] as const;
  let hsl: number[] = [0,0,0];
  function syncChannel(key: typeof channels[number], i: number) {
    const input = settings.querySelector<HTMLInputElement>(`[data-terminal="${key}"]`)!;
    const reading = String(hsl[i]) + (i === 0 ? '°' : '%');
    input.value = String(hsl[i]);
    input.setAttribute('aria-valuetext', reading);
    settings.querySelector<HTMLOutputElement>(`[data-value="${key}"]`)!.value = reading;
  }
  function syncColour() {
    const key=element.value as TerminalColour;
    colour.value=hex.value=current.colours[key]; validateHex(true);
    settings.style.setProperty('--chosen-ink', colour.value);
    hsl=colourHSL(colour.value);
    channels.forEach(syncChannel);
  }
  function sync(profile: TerminalProfile) {
    current=profile;
    settings.querySelector<HTMLElement>('.terminal-contrast-note')!.hidden=!terminalNeedsRecovery(profile);
    for(const input of settings.querySelectorAll<HTMLInputElement|HTMLSelectElement>('[data-terminal]')) {
      const key=input.dataset.terminal as keyof TerminalProfile;
      if(key in current) input.value=String(current[key]);
    }
    for(const output of settings.querySelectorAll<HTMLOutputElement>('[data-value]')) {
      const key=output.dataset.value as keyof TerminalProfile;
      if(!(key in current))continue;
      const value=Number(current[key]);
      output.value = ['mapBrightness','labelBrightness','liveGlow','uiScale'].includes(key)?`${Math.round(value*100)}%`:key==='fontSize'?`${value}px`:String(value);
      settings.querySelector<HTMLInputElement>(`[data-terminal="${key}"]`)!.setAttribute('aria-valuetext', output.value);
    }
    updateTerminalPreview(settings, current);
    const sample = settings.querySelector<HTMLElement>('.terminal-type-sample')!;
    sample.style.font = `${current.weight} ${current.fontSize}px ${TERMINAL_FONTS[current.font].family}`;
    sample.style.setProperty('--ui-sample', `${12 * current.uiScale}px ${TERMINAL_FONTS[current.uiFont].family}`);
    syncColour();
  }
  function update(value: TerminalProfile, keepHsl=false) {
    const held=[...hsl]; sync(normalizeTerminal(value)); change(current);
    // Keep hue/saturation adjustable through grey and black: RGB cannot retain them.
    if (keepHsl) { hsl = held; channels.forEach(syncChannel); }
  }
  for (const button of settings.querySelectorAll<HTMLButtonElement>('[data-phosphor]')) {
    button.addEventListener('click', () => update(terminalPreset(button.dataset.phosphor as TerminalPreset)));
  }
  settings.addEventListener('input',event=>{
    const input=event.target;
    if(!(input instanceof HTMLInputElement))return;
    const key=input.dataset.terminal;
    if(channels.includes(key as typeof channels[number])) {
      hsl[channels.indexOf(key as typeof channels[number])]=Number(input.value);
      update({...current,colours:{...current.colours,[element.value]:hslColour(hsl[0]!,hsl[1]!,hsl[2]!)}},true);
    } else if(key) update({...current,[key]:Number(input.value)});
    else if(input===colour || input===hex) {
      if(/^#[0-9a-f]{6}$/i.test(input.value))update({...current,colours:{...current.colours,[element.value]:input.value}});
      else validateHex(false);
    }
  });
  settings.addEventListener('change',event=>{
    const input=event.target;
    if(!(input instanceof HTMLSelectElement))return;
    if(input===element){syncColour();return;}
    const key=input.dataset.terminal!;
    update(key==='palette'?terminalPreset(input.value as TerminalPreset):{...current,[key]:key==='size'?Number(input.value):input.value});
  });
  settings.querySelector('[data-reset-colour]')!.addEventListener('click',()=>update({...current,colours:{...current.colours,[element.value]:terminalPreset(current.palette).colours[element.value as TerminalColour]}}));
  settings.querySelector('[data-reset-terminal]')!.addEventListener('click',() => { update(terminalPreset('ansi')); confirmControl('Terminal display reset'); });
  sync(initial);
  return {settings,sync};
}
