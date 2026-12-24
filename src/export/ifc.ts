import { randomBytes } from 'node:crypto';
import type { Analiza } from '../analiza.js';
import { type Punkt3, polacie } from '../engine/dach.js';
import { pietra } from '../engine/pietra.js';
import type { Bryla, Wariant } from '../engine/typy.js';
import { type Pierscien, polePierscienia } from '../geo/geometria.js';
import { zastrzezenie } from '../tools/podpis.js';
import { WERSJA } from '../zasoby.js';

/**
 * IFC4 (plik STEP) z bryłami kondygnacji: ArchiCAD, Revit, BIMcollab, Solibri.
 * Model ma lokalne zero przy działce, a IfcMapConversion wiąże je z PUWG 1992 (EPSG:2180).
 */
const ZNAKI = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
/** Identyfikator GUID w zapisie IFC: 128 bitów w 22 znakach. */
function guid(): string {
  let v = BigInt(`0x${randomBytes(16).toString('hex')}`);
  let s = '';
  for (let i = 0; i < 22; i++) {
    s = ZNAKI[Number(v & 63n)] + s;
    v >>= 6n;
  }
  return s;
}
/** Polskie znaki w STEP zapisuje się jako \X2\0105\X0\. */
const t = (s: string) =>
  `'${s
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "''")
    .replace(
      /[^\x20-\x7e]+/g,
      (x) => `\\X2\\${[...x].map((c) => c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')).join('')}\\X0\\`,
    )}'`;
const r = (v: number) => {
  const s = (Math.round(v * 1000) / 1000).toString();
  return s.includes('.') ? s : `${s}.`;
};

export function ifc(a: Analiza, w: Wariant | undefined, podpis = zastrzezenie()): string {
  const linie: string[] = [];
  const e = (tresc: string): string => {
    linie.push(`#${linie.length + 1}=${tresc};`);
    return `#${linie.length}`;
  };
  const d = a.wynik.dzialka;
  const teraz = Math.floor(Date.now() / 1000);
  const osoba = e(`IFCPERSON($,$,${t('Działkowiec')},$,$,$,$,$)`);
  const org = e(`IFCORGANIZATION($,${t('Działkowiec MCP')},${t(podpis)},$,$)`);
  const osobaOrg = e(`IFCPERSONANDORGANIZATION(${osoba},${org},$)`);
  const program = e(`IFCAPPLICATION(${org},${t(WERSJA)},${t('Działkowiec MCP')},'dzialkowiec-mcp')`);
  const hist = e(`IFCOWNERHISTORY(${osobaOrg},${program},$,.ADDED.,$,$,$,${teraz})`);
  const zero = e('IFCCARTESIANPOINT((0.,0.,0.))');
  const osZ = e('IFCDIRECTION((0.,0.,1.))');
  const osX = e('IFCDIRECTION((1.,0.,0.))');
  const uklad = e(`IFCAXIS2PLACEMENT3D(${zero},${osZ},${osX})`);
  const kontekst = e(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,${uklad},$)`);
  const bryly = e(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,${kontekst},$,.MODEL_VIEW.,$)`);
  const crs = e(
    `IFCPROJECTEDCRS('EPSG:2180',${t('ETRF2000-PL / CS92 (PUWG 1992)')},'ETRF2000','PL-EVRF2007-NH',$,$,$)`,
  );
  e(`IFCMAPCONVERSION(${kontekst},${crs},${r(d.poczatek.x)},${r(d.poczatek.y)},0.,1.,0.,1.)`);
  const jedn = [
    e('IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)'),
    e('IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)'),
    e('IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)'),
    e('IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)'),
  ];
  const jednostki = e(`IFCUNITASSIGNMENT((${jedn.join(',')}))`);
  const nazwa = a.teren.nazwa;
  const projekt = e(
    `IFCPROJECT('${guid()}',${hist},${t(`Koncepcja: działka ${nazwa}`)},${t(podpis)},$,$,$,(${kontekst}),${jednostki})`,
  );

  const miejsce = (wzgledem: string, z = 0): string => {
    const p = e(`IFCCARTESIANPOINT((0.,0.,${r(z)}))`);
    return e(`IFCLOCALPLACEMENT(${wzgledem},${e(`IFCAXIS2PLACEMENT3D(${p},${osZ},${osX})`)})`);
  };
  const bryla = (obrys: Pierscien, h: number, z = 0): string => {
    const p = obrys.map((q) => e(`IFCCARTESIANPOINT((${r(q.x)},${r(q.y)}))`));
    const linia = e(`IFCPOLYLINE((${[...p, p[0]].join(',')}))`);
    const profil = e(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${linia})`);
    const poz = z === 0 ? uklad : e(`IFCAXIS2PLACEMENT3D(${e(`IFCCARTESIANPOINT((0.,0.,${r(z)}))`)},${osZ},${osX})`);
    const wyc = e(`IFCEXTRUDEDAREASOLID(${profil},${poz},${osZ},${r(h)})`);
    const rep = e(`IFCSHAPEREPRESENTATION(${bryly},'Body','SweptSolid',(${wyc}))`);
    return e(`IFCPRODUCTDEFINITIONSHAPE($,$,(${rep}))`);
  };
  /** Bryła z trójkątów: dach ma skosy, których nie da się wyciągnąć z rzutu. */
  const zTrojkatow = (sciany: Punkt3[][], z0: number): string => {
    const punkty: string[] = [];
    const nr = (p: Punkt3): number => {
      const s = `(${r(p.x)},${r(p.y)},${r(p.z - z0)})`;
      const i = punkty.indexOf(s);
      return i >= 0 ? i + 1 : punkty.push(s);
    };
    const trojkaty = sciany.flatMap((s) =>
      s.slice(2).map((_, i) => `(${[s[0], s[i + 1], s[i + 2]].map((p) => nr(p as Punkt3)).join(',')})`),
    );
    const lista = e(`IFCCARTESIANPOINTLIST3D((${punkty.join(',')}))`);
    const siatka = e(`IFCTRIANGULATEDFACESET(${lista},$,.T.,(${trojkaty.join(',')}),$)`);
    const rep = e(`IFCSHAPEREPRESENTATION(${bryly},'Body','Tessellation',(${siatka}))`);
    return e(`IFCPRODUCTDEFINITIONSHAPE($,$,(${rep}))`);
  };
  const ilosci = (element: string, nazwaZestawu: string, pola: [string, 'AREA' | 'LENGTH' | 'COUNT', number][]) => {
    const q = pola.map(([n, typ, v]) =>
      typ === 'COUNT'
        ? e(`IFCQUANTITYCOUNT(${t(n)},$,$,${Math.round(v)},$)`)
        : e(`IFCQUANTITY${typ}(${t(n)},$,$,${r(v)},$)`),
    );
    const zestaw = e(`IFCELEMENTQUANTITY('${guid()}',${hist},${t(nazwaZestawu)},$,$,(${q.join(',')}))`);
    e(`IFCRELDEFINESBYPROPERTIES('${guid()}',${hist},$,$,(${element}),${zestaw})`);
  };
  const zloz = (calosc: string, czesci: string[]) => {
    if (czesci.length) e(`IFCRELAGGREGATES('${guid()}',${hist},$,$,${calosc},(${czesci.join(',')}))`);
  };
  const zawiera = (gdzie: string, co: string[]) => {
    if (co.length) e(`IFCRELCONTAINEDINSPATIALSTRUCTURE('${guid()}',${hist},$,$,(${co.join(',')}),${gdzie})`);
  };
  const element = (n: string, m: string, ksztalt: string, typ: string) =>
    e(`IFCBUILDINGELEMENTPROXY('${guid()}',${hist},${t(n)},$,${t(typ)},${m},${ksztalt},$,.NOTDEFINED.)`);

  const stopnie = (v: number) => {
    const s = Math.floor(v);
    const min = Math.floor((v - s) * 60);
    return `(${s},${min},${Math.floor(((v - s) * 60 - min) * 60)})`;
  };
  const mTeren = miejsce('$');
  const teren = e(
    `IFCSITE('${guid()}',${hist},${t(`Działka ${nazwa}`)},$,$,${mTeren},$,$,.ELEMENT.,${stopnie(a.teren.szerokosc)},${stopnie(a.teren.dlugosc)},$,$,$)`,
  );
  zloz(projekt, [teren]);
  const naTerenie = d.obrys
    .filter((o) => polePierscienia(o) > 1)
    .map((o) => element('Teren działki', mTeren, bryla(o, 0.1, -0.1), 'teren'));

  const dachIfc = (b: Bryla, m: string, z: number): string => {
    const { polacie: dwie, szczyty } = polacie(b.rzut, b.dach?.okap ?? 0, b.wysokosc);
    const spod = [...b.rzut].reverse().map((p) => ({ ...p, z: b.dach?.okap ?? 0 }));
    const ksztalt = zTrojkatow([...dwie, ...szczyty, spod], z);
    return e(
      `IFCROOF('${guid()}',${hist},${t(`Dach dwuspadowy ${Math.round(b.dach?.kat ?? 0)}°`)},$,$,${m},${ksztalt},$,.GABLE_ROOF.)`,
    );
  };
  const budynki = (w?.bryly ?? []).map((b, i) => {
    const m = miejsce(mTeren);
    const bud = e(`IFCBUILDING('${guid()}',${hist},${t(`Budynek ${i + 1}`)},$,$,${m},$,$,.ELEMENT.,$,$,$)`);
    const hk = b.wysokoscKondygnacji;
    const kond = pietra(b).map(({ rzut }, k) => {
      const z = b.cokol + k * hk;
      const mk = miejsce(m, z);
      const ostatnia = k === b.kondygnacje - 1;
      const naPoddaszu = ostatnia && !!b.dach?.poddasze;
      const nazwaKondygnacji = naPoddaszu ? 'Poddasze' : k === 0 ? 'Parter' : `Piętro ${k}`;
      const s = e(`IFCBUILDINGSTOREY('${guid()}',${hist},${t(nazwaKondygnacji)},$,$,${mk},$,$,.ELEMENT.,${r(z)})`);
      // Na poddaszu ze ścian zostaje ścianka kolankowa, a resztę bryły zamyka dach.
      const wys = b.dach && ostatnia ? Math.max(0.05, b.dach.okap - z) : hk;
      const el = element(`Kondygnacja ${k + 1}`, mk, bryla(rzut, wys), 'bryła kondygnacji');
      ilosci(el, 'BaseQuantities', [
        ['GrossFloorArea', 'AREA', polePierscienia(rzut)],
        ['Height', 'LENGTH', wys],
      ]);
      zawiera(s, [el, ...(b.dach && ostatnia ? [dachIfc(b, mk, z)] : [])]);
      return s;
    });
    zloz(bud, kond);
    return bud;
  });
  for (const q of w?.bryly ?? [])
    if (q.plac) naTerenie.push(element('Plac manewrowy', mTeren, bryla(q.plac, 0.05), 'jezdnia'));
  const g = w?.teren.garaz;
  if (g)
    for (const o of g.obrys)
      if (polePierscienia(o) > 1)
        naTerenie.push(
          element(
            `Garaż podziemny, ${g.poziomy} poz.`,
            mTeren,
            bryla(o, 3.1 * g.poziomy, -3.1 * g.poziomy - 0.4),
            'garaż podziemny',
          ),
        );
  for (const q of w?.teren.parkingi ?? [])
    naTerenie.push(
      element('Droga manewrowa', mTeren, bryla(q.manewrowa, 0.05), 'jezdnia'),
      ...q.stanowiska.map((s) => element('Miejsce postojowe', mTeren, bryla(s, 0.05), 'miejsce postojowe')),
    );
  if (w?.teren.placZabaw) naTerenie.push(element('Plac zabaw', mTeren, bryla(w.teren.placZabaw, 0.08), 'plac zabaw'));
  zawiera(teren, naTerenie);
  zloz(teren, budynki);
  if (w)
    ilosci(teren, 'Dzialkowiec_Bilans', [
      ['Powierzchnia działki', 'AREA', d.powierzchnia],
      ['PUM', 'AREA', w.powierzchnie.pum],
      ['Powierzchnia całkowita nadziemna', 'AREA', w.powierzchnie.calkowita],
      ['Powierzchnia zabudowy', 'AREA', w.powierzchnie.zabudowy],
      ['Mieszkania', 'COUNT', w.mieszkania],
      ['Miejsca postojowe', 'COUNT', w.stanowiska.wymagane],
    ]);

  return `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');
FILE_NAME(${t(`koncepcja_${a.id}.ifc`)},'${new Date().toISOString().slice(0, 19)}',(${t('Działkowiec')}),(${t('Działkowiec MCP')}),'dzialkowiec-mcp ${WERSJA}','dzialkowiec-mcp ${WERSJA}','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
${linie.join('\n')}
ENDSEC;
END-ISO-10303-21;
`;
}
