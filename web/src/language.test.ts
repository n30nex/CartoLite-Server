import { expect, it, vi } from 'vitest';
import { mountLanguage, refreshLanguage, t } from './language';

it('keeps user labels and explicit values, even with unavailable storage and French/English collisions', () => {
  const section = document.createElement('section');
  section.className = 'display-settings';
  section.innerHTML = '<button>Routes</button><button>Roads</button><select id="style"><option value="light">Daylight</option></select><div class="scene-bookmarks"><section><button>Roads</button></section></div>';
  document.body.append(section);
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
  try {
    mountLanguage(section);
    const language = section.querySelector<HTMLSelectElement>('[data-language]')!;
    const change = (next: string) => { language.value = next; language.dispatchEvent(new Event('change')); };
    change('fr-CA');
    refreshLanguage();
    expect(t('Layer X')).toBe('Layer X');
    expect(t('constructor')).toBe('constructor');
    const labels = () => [...section.querySelectorAll('button')].map(node => node.textContent);
    expect(labels()).toEqual(['Trajets', 'Routes', 'Roads']);
    expect(section.querySelector<HTMLSelectElement>('#style')!.value).toBe('light');
    change('en');
    expect(labels()).toEqual(['Routes', 'Roads', 'Roads']);
    expect(document.documentElement.lang).toBe('en');
  } finally {
    write.mockRestore();
    section.remove();
  }
});
