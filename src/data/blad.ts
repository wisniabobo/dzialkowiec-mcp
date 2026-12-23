/** Błąd źródła danych. Komunikat jest gotowy do pokazania użytkownikowi. */
export class BladZrodla extends Error {
  constructor(
    readonly zrodlo: string,
    komunikat: string,
    readonly status?: number,
  ) {
    super(`${zrodlo}: ${komunikat}`);
    this.name = 'BladZrodla';
  }
}
