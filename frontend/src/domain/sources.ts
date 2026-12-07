/**
 * Public sources behind the Scenario page's reasoned tilts (store setting, day). They back the DIRECTION of each tilt
 * (e.g. time-pressed shoppers browse less); the multipliers themselves are assumptions. Where nothing published
 * supports a tilt, it cites nothing and the page says so.
 */
import { CITATIONS } from './model';

export interface Ref {
  short: string;
  /** Full reference and what it is used for. */
  full?: string;
  url?: string;
}

export const REFS = {
  bloch1994: {
    short: 'Bloch, Ridgway & Dawson 1994',
    full: 'Bloch, P. H., Ridgway, N. M. & Dawson, S. A. (1994). The shopping mall as consumer habitat. Journal of Retailing, 70(1), 23–42. Mall visits include browsing and experiencing the place, not only buying.',
    url: 'https://business.missouri.edu/departments-faculty/research-directory/shopping-mall-consumer-habitat',
  },
  babin1994: { short: CITATIONS.babin1994.short, full: CITATIONS.babin1994.full },
  iyer1989: {
    short: 'Iyer 1989',
    full: 'Iyer, E. S. (1989). Unplanned purchasing: knowledge of shopping environment and time pressure. Journal of Retailing, 65(1), 40–57. Shoppers under time pressure make fewer unplanned purchases.',
    url: 'https://www.proquest.com/docview/228657670',
  },
  networkRail: {
    short: 'Network Rail Property: passenger insight',
    full: 'Network Rail Property, passenger insight (industry research, UK). Commuters are time-pressed and shop little and often, grabbing food on the go.',
    url: 'https://property.networkrail.co.uk/news-help-and-insights/passenger-insight',
  },
  hdbNC: {
    short: 'HDB: neighbourhood centres',
    full: 'Housing & Development Board. Neighbourhood centres give residents easy access to food, healthcare, shopping and daily needs.',
    url: 'https://www.hdb.gov.sg/cs/infoweb/residential/living-in-an-hdb-flat/my-neighbourhood/neighbourhood-centres',
  },
  crawford2003: {
    short: 'Crawford & Melewar 2003',
    full: 'Crawford, G. & Melewar, T. C. (2003). The importance of impulse purchasing behaviour in the international airport environment. Journal of Consumer Behaviour, 3(1), 85–98. A considerable impulse-purchasing effect in airport retail.',
    url: 'https://doi.org/10.1002/cb.124',
  },
  omar2001: {
    short: 'Omar & Kent 2001',
    full: 'Omar, O. & Kent, A. (2001). International airport influences on impulsive shopping: trait and normative approach. International Journal of Retail & Distribution Management, 29(5). Airport shoppers act on impulse when they feel it is appropriate there.',
    url: 'https://doi.org/10.1108/09590550110390887',
  },
  moussaid2010: { short: CITATIONS.moussaid2010.short, full: CITATIONS.moussaid2010.full, url: 'https://doi.org/10.1371/journal.pone.0010047' },
  anic2008: { short: CITATIONS.anic2008.short, full: CITATIONS.anic2008.full },
  sargent2013: { short: CITATIONS.sargent2013.short, full: CITATIONS.sargent2013.full },
} satisfies Record<string, Ref>;

export type RefKey = keyof typeof REFS;
