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
    full: 'Network Rail Property, passenger insight (industry research, UK). Commuters are time-pressed and shop little and often, grabbing food on the go; 40% of passengers at its 19 managed stations buy something in the station at least once a fortnight.',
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
  fctCausewayPoint: {
    short: 'Frasers Centrepoint Trust: Causeway Point',
    full: 'Frasers Centrepoint Trust, Causeway Point mall profile: 27.3 million shopper visits in the 12 months to September 2025; 225 leases (FY2024 annual report profile, 30 September 2024).',
    url: 'https://www.frasersproperty.com/reits/fct/our-portfolio/causeway-point',
  },
  fctHougang: {
    short: 'Frasers Centrepoint Trust: Hougang Mall',
    full: 'Frasers Centrepoint Trust, Hougang Mall profile: 10.9 million shopper visits in the 12 months to September 2025; 92 leases at 30 September 2025 (FY2025 profile; asset enhancement works under way).',
    url: 'https://www.frasersproperty.com/reits/fct/our-portfolio/hougang-mall',
  },
  verdeStores: {
    short: 'Wharton / Verde Group shopper survey',
    full: 'Knowledge at Wharton, "The mall pall": a Verde Group survey of 900 shoppers found the typical shopper visits five stores on a mall trip. GlobeST (2009) reports the same five stores per trip.',
    url: 'https://knowledge.wharton.upenn.edu/article/the-mall-pall-have-americas-biggest-shopping-centers-lost-their-allure/',
  },
  icscStores: {
    short: 'ICSC via Vindicator 2003',
    full: 'International Council of Shopping Centers, reported in The Vindicator (26 May 2003): the average mall shopper spends 77 minutes per visit and goes to 1.3 stores.',
    url: 'https://vindyarchives.com/news/2003/may/26/mall-averages/',
  },
  changi2025: {
    short: 'Changi Airport: about 70 million passengers in 2025',
    full: 'Changi Airport handled 69.98 million passenger movements in 2025, an all-time high (reported January 2026). Changi Airport Group puts its shopping and dining at over 700 retail and F&B outlets since Jewel opened in 2019.',
    url: 'https://www.thestar.com.my/aseanplus/aseanplus-news/2026/01/05/changi-airport-handled-about-70-million-passengers-in-2025-an-all-time-high',
  },
  smrt2017: {
    short: 'SMRT Group Review 2017',
    full: 'SMRT Corporation, Group Review 2017: 860 retail units in its MRT network (North-South, East-West and Circle lines and branches).',
    url: 'https://www.smrt.com.sg/getmedia/98e42c36-feba-4b83-8a34-9dde69032f28/SMRT-Group-Review-2017.pdf?ext=.pdf',
  },
  hdbShops2022: {
    short: 'HDB: Heartland Shops Study 2022',
    full: 'HDB and Enterprise Singapore (19 November 2022): about 15,200 shops serve the heartlands; about 7 in 10 residents surveyed visit heartland shops weekly, and about a third of their monthly spending goes there.',
    url: 'https://www.hdb.gov.sg/cs/infoweb/about-us/news-and-publications/press-releases/19112022-Supporting-Heartland-Shops-to-Enhance-Their-Vibrancy-and-Competitiveness',
  },
  hdbKeyStats: {
    short: 'HDB Key Statistics 2025',
    full: 'HDB Key Statistics FY2024/25: 76.0% of Singapore’s resident population (about 4.18 million, SingStat Population in Brief 2024) lives in HDB flats.',
    url: 'https://www.hdb.gov.sg/-/media/hdb-pulse/reports/annual-reports-and-financial-statements/HDB_Key-Statistics-2025.pdf',
  },
  nusNC: {
    short: 'NUS CDE: how HDB’s neighbourhood retail is evolving',
    full: 'NUS College of Design and Engineering: neighbourhood centres serve homes within a 400 m radius (about 5,000–6,000 households each), a far smaller catchment than a regional mall.',
    url: 'https://cde.nus.edu.sg/nuscities/how-hdbs-neighbourhood-retail-is-evolving/',
  },
  deliverooLunch: {
    short: 'Deliveroo for Work survey 2025',
    full: 'Deliveroo for Work, survey of Singapore white-collar workers (January 2025): only 32% take their full lunch hour and 14% take under 30 minutes.',
    url: 'https://www.theindependent.sg/singapore-workers-say-proper-lunch-boosts-productivity-but-many-skip-breaks',
  },
  williams1985: {
    short: 'Williams, Slama & Rogers 1985',
    full: 'Williams, T., Slama, M. & Rogers, J. (1985). Behavioral characteristics of the recreational shopper and implications for retail management. Journal of the Academy of Marketing Science, 13(3). 58% of shoppers classed as recreational (they enjoy shopping) with the Bellenger & Korgaonkar method.',
    url: 'https://journals.sagepub.com/doi/abs/10.1177/009207038501300321',
  },
  bellenger1980: {
    short: 'Bellenger & Korgaonkar 1980',
    full: 'Bellenger, D. N. & Korgaonkar, P. K. (1980). Profiling the recreational shopper. Journal of Retailing, 56(3), 77–92. 69% recreational shoppers, which the authors say is probably inflated because the sample was drawn in shopping centres.',
  },
  bell2011: {
    short: 'Bell, Corsten & Knox 2011',
    full: 'Bell, D. R., Corsten, D. & Knox, G. (2011). From point of purchase to path to purchase: how preshopping factors drive unplanned buying. Journal of Marketing, 75(1), 31–45 (MSI working paper 10-109). 3,014 supermarket trips by 441 households, June–July 2006: fill-in trips 43%, major trips 26%, meals for the day 15%, immediate consumption 11%, special offers 3%.',
    url: 'https://thearf-org-unified-admin.s3.amazonaws.com/MSI/2020/06/MSI_Report_10-109.pdf',
  },
  arnold2003: {
    short: 'Arnold & Reynolds 2003',
    full: 'Arnold, M. J. & Reynolds, K. E. (2003). Hedonic shopping motivations. Journal of Retailing, 79(2), 77–95. Six motives: adventure, gratification, role (shopping for others), value (bargains), social (shopping with others) and idea (seeing what is new).',
    url: 'https://doi.org/10.1016/S0022-4359(03)00007-1',
  },
  eroglu1990: { short: CITATIONS.eroglu1990.short, full: CITATIONS.eroglu1990.full },
  teller2008: {
    short: 'Teller 2008',
    full: 'Teller, C. (2008). Shopping streets versus shopping malls: determinants of agglomeration format attractiveness from the customers’ point of view. International Review of Retail, Distribution and Consumer Research, 18(4), 381–403. A survey of almost 1,000 shoppers: streets and malls were judged alike; tenant mix and atmosphere mattered most.',
    url: 'https://doi.org/10.1080/09593960802299452',
  },
  shopperTrak: {
    short: 'ShopperTrak via Verdict: Super Saturday',
    full: 'ShopperTrak forecast for "Super Saturday" (the last Saturday before Christmas, among the busiest shopping days of the year): footfall 63% above an average Saturday. Springboard and Sensormatic UK data show pre-Christmas weeks rising only 4–11% week on week.',
    url: 'https://www.verdict.co.uk/shopping-day-super-saturday/',
  },
  scdfOccupancy: {
    short: 'SCDF Fire Code: occupant load',
    full: 'Singapore Civil Defence Force, Fire Code, Table 2.2.2d (occupancy load for commercial spaces): shop floors, showrooms, supermarkets and department stores 5 m² per person.',
    url: 'https://scdf.gov.sg/cpfprts/table-of-content/chapter-2/clause-2.5-cpfprts',
  },
  timeoutCP: {
    short: 'Time Out: Causeway Point',
    full: 'Time Out Singapore, Causeway Point: open daily 10am–10.30pm, typical Singapore mall hours.',
    url: 'https://www.timeout.com/singapore/shopping/causeway-point',
  },
  zanlungo2015: { short: CITATIONS.zanlungo2015.short, full: CITATIONS.zanlungo2015.full },
  james1953: { short: CITATIONS.james1953.short, full: CITATIONS.james1953.full },
  moussaid2010: { short: CITATIONS.moussaid2010.short, full: CITATIONS.moussaid2010.full, url: 'https://doi.org/10.1371/journal.pone.0010047' },
  anic2008: { short: CITATIONS.anic2008.short, full: CITATIONS.anic2008.full },
  sargent2013: { short: CITATIONS.sargent2013.short, full: CITATIONS.sargent2013.full },
} satisfies Record<string, Ref>;

export type RefKey = keyof typeof REFS;
