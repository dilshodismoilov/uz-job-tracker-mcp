import { UserError } from "./errors.js";

/**
 * Exchange rates from the Central Bank of the Republic of Uzbekistan (cbu.uz).
 * The endpoint is public, needs no key, and returns UZS per `Nominal` units of each currency.
 */
export const CBU_URL = "https://cbu.uz/uz/arkhiv-kursov-valyut/json/";

const CACHE_MS = 60 * 60 * 1000; // official rates change once a day; an hour is plenty
const TIMEOUT_MS = 10_000;

interface CbuEntry {
  Ccy: string;
  Rate: string;
  Nominal: string;
  Date: string;
}

export interface Rates {
  /** UZS for 1 unit of each currency code. UZS itself is 1. */
  uzsPerUnit: Record<string, number>;
  /** Date the CBU set the rates, e.g. "05.12.2026". */
  date: string;
}

export interface Conversion {
  amount: number;
  from: string;
  to: string;
  result: number;
  rate: number;
  ratesDate: string;
  source: string;
}

export class RatesClient {
  private cache: { rates: Rates; at: number } | null = null;

  constructor(
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  async getRates(): Promise<Rates> {
    if (this.cache && this.now() - this.cache.at < CACHE_MS) return this.cache.rates;

    let res: Response;
    try {
      res = await this.fetchImpl(CBU_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (err) {
      throw new UserError(`Could not reach cbu.uz for exchange rates (${(err as Error).message}). Try again later.`);
    }
    if (!res.ok) throw new UserError(`cbu.uz answered HTTP ${res.status}. Try again later.`);

    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw new UserError("cbu.uz returned something that is not JSON. Try again later.");
    }
    if (!Array.isArray(body) || body.length === 0) {
      throw new UserError("cbu.uz returned an unexpected format.");
    }

    const uzsPerUnit: Record<string, number> = { UZS: 1 };
    let date = "";
    for (const e of body as CbuEntry[]) {
      const rate = Number.parseFloat(e.Rate);
      const nominal = Number.parseFloat(e.Nominal) || 1;
      if (e.Ccy && Number.isFinite(rate) && rate > 0) {
        uzsPerUnit[e.Ccy.toUpperCase()] = rate / nominal;
        date ||= e.Date;
      }
    }

    const rates = { uzsPerUnit, date };
    this.cache = { rates, at: this.now() };
    return rates;
  }

  async convert(amount: number, from: string, to: string): Promise<Conversion> {
    const rates = await this.getRates();
    const f = from.toUpperCase();
    const t = to.toUpperCase();
    const fromRate = rates.uzsPerUnit[f];
    const toRate = rates.uzsPerUnit[t];
    if (fromRate === undefined) throw new UserError(`Unknown currency "${from}". Use an ISO code like USD, EUR, RUB or UZS.`);
    if (toRate === undefined) throw new UserError(`Unknown currency "${to}". Use an ISO code like USD, EUR, RUB or UZS.`);

    const rate = fromRate / toRate;
    return {
      amount,
      from: f,
      to: t,
      result: Math.round(amount * rate * 100) / 100,
      rate,
      ratesDate: rates.date,
      source: "Central Bank of the Republic of Uzbekistan (cbu.uz)",
    };
  }
}
