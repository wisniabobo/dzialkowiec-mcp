/** Zachowanie strony: wybór przykładu, zakładki instalacji, kopiowanie poleceń i dymki na wykresie. */
const wszystkie = <T extends Element>(s: string, w: ParentNode = document) => [...w.querySelectorAll<T>(s)];

/** Zakładki sterowane myszą i strzałkami. */
function zakladki(lista: Element, zmiana: (b: HTMLElement) => void): void {
  const guziki = wszystkie<HTMLElement>('[role=tab]', lista);
  const wybierz = (b: HTMLElement) => {
    for (const x of guziki) {
      x.setAttribute('aria-selected', String(x === b));
      x.tabIndex = x === b ? 0 : -1;
    }
    zmiana(b);
  };
  for (const [i, b] of guziki.entries()) {
    b.tabIndex = i ? -1 : 0;
    b.addEventListener('click', () => wybierz(b));
    b.addEventListener('keydown', (e) => {
      const krok = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!krok) return;
      e.preventDefault();
      const n = guziki[(i + krok + guziki.length) % guziki.length] as HTMLElement;
      n.focus();
      wybierz(n);
    });
  }
}

// Numer idzie za krzyżykiem w adresie, więc nie trafia do dziennika żadnego serwera.
document.getElementById('start')?.addEventListener('submit', (e) => {
  e.preventDefault();
  const q = (document.getElementById('q') as HTMLInputElement).value.trim();
  if (q) location.href = `sprawdz.html#${encodeURIComponent(q)}`;
});

const model = document.getElementById('model') as HTMLIFrameElement;
const opis = document.getElementById('opis-modelu') as HTMLElement;
/** Ramka tak wysoka jak widok w środku, żeby na stronie nie było drugiego paska przewijania. */
const dopasuj = () => {
  const d = model.contentDocument;
  const arkusz = d?.getElementById('arkusz');
  if (!d || !arkusz) return;
  const ustaw = () => {
    model.style.height = `${Math.ceil(arkusz.getBoundingClientRect().height) + 2}px`;
  };
  new ResizeObserver(ustaw).observe(arkusz);
  ustaw();
};
model.addEventListener('load', dopasuj);
if (model.contentDocument?.readyState === 'complete') dopasuj();
zakladki(document.querySelector('.wybor') as Element, (b) => {
  // Podmiana adresu zamiast src: zmiana przykładu nie ma zaśmiecać historii przeglądarki.
  model.contentWindow?.location.replace(new URL(`przyklady/${b.dataset.przyklad}.html#obrot`, location.href).href);
  opis.innerHTML = b.dataset.opis ?? '';
});
zakladki(document.querySelector('.zakladki') as Element, (b) => {
  for (const p of wszystkie<HTMLElement>('#instalacja [role=tabpanel]'))
    p.hidden = p.id !== b.getAttribute('aria-controls');
});

for (const pre of wszystkie<HTMLElement>('pre')) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = 'Kopiuj';
  b.addEventListener('click', async () => {
    await navigator.clipboard.writeText(pre.querySelector('code')?.textContent ?? '');
    b.textContent = 'Skopiowano';
    setTimeout(() => {
      b.textContent = 'Kopiuj';
    }, 1800);
  });
  pre.append(b);
}

const wykres = document.getElementById('wykres') as HTMLElement;
const dymek = document.getElementById('dymek') as HTMLOutputElement;
const schowaj = () => {
  dymek.hidden = true;
};
for (const g of wszystkie<SVGGElement>('g[data-opis]', wykres)) {
  const pokaz = () => {
    const [r, w] = [(g.querySelector('.slupek') ?? g).getBoundingClientRect(), wykres.getBoundingClientRect()];
    dymek.textContent = g.dataset.opis ?? '';
    dymek.hidden = false;
    const szer = dymek.offsetWidth / 2;
    dymek.style.left = `${Math.min(w.width - szer, Math.max(szer, r.left + r.width / 2 - w.left))}px`;
    dymek.style.top = `${r.top - w.top - 26}px`;
  };
  g.addEventListener('pointerenter', pokaz);
  g.addEventListener('focus', pokaz);
  g.addEventListener('pointerleave', schowaj);
  g.addEventListener('blur', schowaj);
}
