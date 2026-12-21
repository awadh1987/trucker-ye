/**
 * Trucker OS Phase 12 — Curated Global Air / Sea / Land Ports & Checkpoints Starter Pack.
 *
 * Mirrors `global_ports_catalogue` seeded by Alembic `20261231_0012` and
 * `apps/api_python/global_ports_seed.py` for zero-latency client search + API fallback.
 */

export type GlobalPortMode = 'SEA' | 'AIR' | 'LAND_BORDER' | 'INLAND_CHECKPOINT';

export interface GlobalPortEntry {
  code: string;
  unlocode?: string | null;
  iata_code?: string | null;
  icao_code?: string | null;
  name_en: string;
  name_ar: string;
  country_iso2: string;
  city: string;
  mode: GlobalPortMode;
  lat: number;
  lng: number;
  is_active: boolean;
}

export const GLOBAL_PORT_MODE_LABELS: Record<GlobalPortMode, { en: string; ar: string }> = {
  SEA: { en: 'Seaport', ar: 'ميناء بحري' },
  AIR: { en: 'Cargo Airport', ar: 'مطار شحن جوي' },
  LAND_BORDER: { en: 'Land Border', ar: 'منفذ بري حدودي' },
  INLAND_CHECKPOINT: { en: 'Inland Checkpoint', ar: 'نقطة جمركية داخلية' },
};

export const GLOBAL_PORTS_STARTER_PACK: readonly GlobalPortEntry[] = [
  // --- Yemen, Oman, Saudi Arabia, UAE & Djibouti Seaports ---
  { code: 'YEADE', unlocode: 'YEADE', iata_code: null, icao_code: null, name_en: 'Port of Aden Container Terminal', name_ar: 'ميناء عدن للحاويات', country_iso2: 'YE', city: 'Aden', mode: 'SEA', lat: 12.7855, lng: 45.0187, is_active: true },
  { code: 'YEHOD', unlocode: 'YEHOD', iata_code: null, icao_code: null, name_en: 'Port of Al Hodeidah', name_ar: 'ميناء الحديدة البحري', country_iso2: 'YE', city: 'Hodeidah', mode: 'SEA', lat: 14.798, lng: 42.9545, is_active: true },
  { code: 'YEMKX', unlocode: 'YEMKX', iata_code: null, icao_code: null, name_en: 'Port of Al Mukalla', name_ar: 'ميناء المكلا البحري', country_iso2: 'YE', city: 'Mukalla', mode: 'SEA', lat: 14.5425, lng: 49.1242, is_active: true },
  { code: 'YESAL', unlocode: 'YESAL', iata_code: null, icao_code: null, name_en: 'Port of Saleef Bulk Terminal', name_ar: 'ميناء الصليف', country_iso2: 'YE', city: 'Saleef', mode: 'SEA', lat: 15.3089, lng: 42.6744, is_active: true },
  { code: 'YEMOK', unlocode: 'YEMOK', iata_code: null, icao_code: null, name_en: 'Port of Al Mokha', name_ar: 'ميناء المخا', country_iso2: 'YE', city: 'Mokha', mode: 'SEA', lat: 13.3159, lng: 43.2494, is_active: true },
  { code: 'OMSLL', unlocode: 'OMSLL', iata_code: null, icao_code: null, name_en: 'Port of Salalah', name_ar: 'ميناء صلالة البحري', country_iso2: 'OM', city: 'Salalah', mode: 'SEA', lat: 16.9562, lng: 54.0067, is_active: true },
  { code: 'OMSOH', unlocode: 'OMSOH', iata_code: null, icao_code: null, name_en: 'Port of Sohar', name_ar: 'ميناء صحار', country_iso2: 'OM', city: 'Sohar', mode: 'SEA', lat: 24.4964, lng: 56.6194, is_active: true },
  { code: 'OMDQM', unlocode: 'OMDQM', iata_code: null, icao_code: null, name_en: 'Port of Duqm', name_ar: 'ميناء الدقم', country_iso2: 'OM', city: 'Duqm', mode: 'SEA', lat: 19.6714, lng: 57.7056, is_active: true },
  { code: 'SAJED', unlocode: 'SAJED', iata_code: null, icao_code: null, name_en: 'Jeddah Islamic Port', name_ar: 'ميناء جدة الإسلامي', country_iso2: 'SA', city: 'Jeddah', mode: 'SEA', lat: 21.4858, lng: 39.1925, is_active: true },
  { code: 'SADMM', unlocode: 'SADMM', iata_code: null, icao_code: null, name_en: 'King Abdulaziz Port Dammam', name_ar: 'ميناء الملك عبدالعزيز بالدمام', country_iso2: 'SA', city: 'Dammam', mode: 'SEA', lat: 26.4694, lng: 50.1931, is_active: true },
  { code: 'SAGIZ', unlocode: 'SAGIZ', iata_code: null, icao_code: null, name_en: 'Jazan Commercial Port', name_ar: 'ميناء جازان', country_iso2: 'SA', city: 'Jazan', mode: 'SEA', lat: 16.8892, lng: 42.5484, is_active: true },
  { code: 'AEJEA', unlocode: 'AEJEA', iata_code: null, icao_code: null, name_en: 'Jebel Ali Port Dubai', name_ar: 'ميناء جبل علي دبي', country_iso2: 'AE', city: 'Dubai', mode: 'SEA', lat: 25.0085, lng: 55.0609, is_active: true },
  { code: 'AEKHL', unlocode: 'AEKHL', iata_code: null, icao_code: null, name_en: 'Khalifa Port Abu Dhabi', name_ar: 'ميناء خليفة أبوظبي', country_iso2: 'AE', city: 'Abu Dhabi', mode: 'SEA', lat: 24.8056, lng: 54.6514, is_active: true },
  { code: 'DJJIB', unlocode: 'DJJIB', iata_code: null, icao_code: null, name_en: 'Port of Djibouti (Doraleh)', name_ar: 'ميناء جيبوتي دوراليه', country_iso2: 'DJ', city: 'Djibouti', mode: 'SEA', lat: 11.595, lng: 43.133, is_active: true },
  { code: 'SOBBO', unlocode: 'SOBBO', iata_code: null, icao_code: null, name_en: 'Port of Berbera', name_ar: 'ميناء بربرة', country_iso2: 'SO', city: 'Berbera', mode: 'SEA', lat: 10.4396, lng: 45.0143, is_active: true },
  { code: 'JOAQJ', unlocode: 'JOAQJ', iata_code: null, icao_code: null, name_en: 'Port of Aqaba', name_ar: 'ميناء العقبة', country_iso2: 'JO', city: 'Aqaba', mode: 'SEA', lat: 29.517, lng: 35.0, is_active: true },
  { code: 'EGPSD', unlocode: 'EGPSD', iata_code: null, icao_code: null, name_en: 'Port Said East Container Terminal', name_ar: 'ميناء شرق بورسعيد', country_iso2: 'EG', city: 'Port Said', mode: 'SEA', lat: 31.2422, lng: 32.3578, is_active: true },

  // --- Major Global Seaports ---
  { code: 'CNSHA', unlocode: 'CNSHA', iata_code: null, icao_code: null, name_en: 'Port of Shanghai', name_ar: 'ميناء شنغهاي', country_iso2: 'CN', city: 'Shanghai', mode: 'SEA', lat: 31.2304, lng: 121.4737, is_active: true },
  { code: 'SGSIN', unlocode: 'SGSIN', iata_code: null, icao_code: null, name_en: 'Port of Singapore', name_ar: 'ميناء سنغافورة', country_iso2: 'SG', city: 'Singapore', mode: 'SEA', lat: 1.2644, lng: 103.822, is_active: true },
  { code: 'NLRTM', unlocode: 'NLRTM', iata_code: null, icao_code: null, name_en: 'Port of Rotterdam', name_ar: 'ميناء روتردام', country_iso2: 'NL', city: 'Rotterdam', mode: 'SEA', lat: 51.9244, lng: 4.4777, is_active: true },
  { code: 'CNNGB', unlocode: 'CNNGB', iata_code: null, icao_code: null, name_en: 'Port of Ningbo-Zhoushan', name_ar: 'ميناء نينغبو', country_iso2: 'CN', city: 'Ningbo', mode: 'SEA', lat: 29.8683, lng: 121.544, is_active: true },
  { code: 'KRPUS', unlocode: 'KRPUS', iata_code: null, icao_code: null, name_en: 'Port of Busan', name_ar: 'ميناء بوسان', country_iso2: 'KR', city: 'Busan', mode: 'SEA', lat: 35.1028, lng: 129.0403, is_active: true },
  { code: 'DEHAM', unlocode: 'DEHAM', iata_code: null, icao_code: null, name_en: 'Port of Hamburg', name_ar: 'ميناء هامبورغ', country_iso2: 'DE', city: 'Hamburg', mode: 'SEA', lat: 53.5461, lng: 9.9661, is_active: true },
  { code: 'BEANR', unlocode: 'BEANR', iata_code: null, icao_code: null, name_en: 'Port of Antwerp-Bruges', name_ar: 'ميناء أنتويرب', country_iso2: 'BE', city: 'Antwerp', mode: 'SEA', lat: 51.266, lng: 4.35, is_active: true },
  { code: 'USLAX', unlocode: 'USLAX', iata_code: null, icao_code: null, name_en: 'Port of Los Angeles', name_ar: 'ميناء لوس أنجلوس', country_iso2: 'US', city: 'Los Angeles', mode: 'SEA', lat: 33.7405, lng: -118.272, is_active: true },
  { code: 'INNSA', unlocode: 'INNSA', iata_code: null, icao_code: null, name_en: 'Nhava Sheva (JNPT) Mumbai', name_ar: 'ميناء نافا شيفا مومباي', country_iso2: 'IN', city: 'Mumbai', mode: 'SEA', lat: 18.9499, lng: 72.951, is_active: true },
  { code: 'PKKHI', unlocode: 'PKKHI', iata_code: null, icao_code: null, name_en: 'Port of Karachi', name_ar: 'ميناء كراتشي', country_iso2: 'PK', city: 'Karachi', mode: 'SEA', lat: 24.8465, lng: 66.9881, is_active: true },
  { code: 'KEMBA', unlocode: 'KEMBA', iata_code: null, icao_code: null, name_en: 'Port of Mombasa', name_ar: 'ميناء مومباسا', country_iso2: 'KE', city: 'Mombasa', mode: 'SEA', lat: -4.0435, lng: 39.6682, is_active: true },
  { code: 'TRIST', unlocode: 'TRIST', iata_code: null, icao_code: null, name_en: 'Port of Istanbul (Ambarli)', name_ar: 'ميناء إسطنبول أمبارلي', country_iso2: 'TR', city: 'Istanbul', mode: 'SEA', lat: 40.969, lng: 28.685, is_active: true },

  // --- Yemen, Regional & Global IATA Cargo Airports ---
  { code: 'AIR-SAH', unlocode: 'YESAH', iata_code: 'SAH', icao_code: 'OYSN', name_en: "Sana'a International Airport", name_ar: 'مطار صنعاء الدولي', country_iso2: 'YE', city: "Sana'a", mode: 'AIR', lat: 15.4763, lng: 44.2197, is_active: true },
  { code: 'AIR-ADE', unlocode: 'YEADE', iata_code: 'ADE', icao_code: 'OYAA', name_en: 'Aden International Airport', name_ar: 'مطار عدن الدولي', country_iso2: 'YE', city: 'Aden', mode: 'AIR', lat: 12.8295, lng: 45.0288, is_active: true },
  { code: 'AIR-GXF', unlocode: 'YEGXF', iata_code: 'GXF', icao_code: 'OYSY', name_en: 'Seiyun Hadramout Airport', name_ar: 'مطار سيئون الدولي', country_iso2: 'YE', city: 'Seiyun', mode: 'AIR', lat: 15.9661, lng: 48.7883, is_active: true },
  { code: 'AIR-SLL', unlocode: 'OMSLL', iata_code: 'SLL', icao_code: 'OOSA', name_en: 'Salalah International Airport', name_ar: 'مطار صلالة الدولي', country_iso2: 'OM', city: 'Salalah', mode: 'AIR', lat: 17.0387, lng: 54.0913, is_active: true },
  { code: 'AIR-MCT', unlocode: 'OMMCT', iata_code: 'MCT', icao_code: 'OOMS', name_en: 'Muscat International Airport', name_ar: 'مطار مسقط الدولي', country_iso2: 'OM', city: 'Muscat', mode: 'AIR', lat: 23.5933, lng: 58.2844, is_active: true },
  { code: 'AIR-DXB', unlocode: 'AEDXB', iata_code: 'DXB', icao_code: 'OMDB', name_en: 'Dubai International Cargo Airport', name_ar: 'مطار دبي الدولي للشحن', country_iso2: 'AE', city: 'Dubai', mode: 'AIR', lat: 25.2532, lng: 55.3657, is_active: true },
  { code: 'AIR-DWC', unlocode: 'AEDWC', iata_code: 'DWC', icao_code: 'OMDW', name_en: 'Al Maktoum World Central Cargo Hub', name_ar: 'مطار آل مكتوم الدولي للشحن', country_iso2: 'AE', city: 'Dubai', mode: 'AIR', lat: 24.8964, lng: 55.1614, is_active: true },
  { code: 'AIR-DOH', unlocode: 'QADOH', iata_code: 'DOH', icao_code: 'OTHH', name_en: 'Hamad International Cargo Hub Doha', name_ar: 'مطار حمد الدولي للشحن الدوحة', country_iso2: 'QA', city: 'Doha', mode: 'AIR', lat: 25.2731, lng: 51.6081, is_active: true },
  { code: 'AIR-RUH', unlocode: 'SARUH', iata_code: 'RUH', icao_code: 'OERK', name_en: 'King Khalid International Airport Riyadh', name_ar: 'مطار الملك خالد الدولي الرياض', country_iso2: 'SA', city: 'Riyadh', mode: 'AIR', lat: 24.9576, lng: 46.6988, is_active: true },
  { code: 'AIR-JED', unlocode: 'SAJED', iata_code: 'JED', icao_code: 'OEJN', name_en: 'King Abdulaziz International Airport Jeddah', name_ar: 'مطار الملك عبدالعزيز الدولي جدة', country_iso2: 'SA', city: 'Jeddah', mode: 'AIR', lat: 21.6796, lng: 39.1565, is_active: true },
  { code: 'AIR-AMM', unlocode: 'JOAMM', iata_code: 'AMM', icao_code: 'OJAI', name_en: 'Queen Alia International Airport Amman', name_ar: 'مطار الملكة علياء الدولي عمّان', country_iso2: 'JO', city: 'Amman', mode: 'AIR', lat: 31.7226, lng: 35.9932, is_active: true },
  { code: 'AIR-JIB', unlocode: 'DJJIB', iata_code: 'JIB', icao_code: 'HDAM', name_en: 'Djibouti-Ambouli International Airport', name_ar: 'مطار جيبوتي الدولي', country_iso2: 'DJ', city: 'Djibouti', mode: 'AIR', lat: 11.5473, lng: 43.1595, is_active: true },
  { code: 'AIR-CAI', unlocode: 'EGCAI', iata_code: 'CAI', icao_code: 'HECA', name_en: 'Cairo International Cargo Airport', name_ar: 'مطار القاهرة الدولي للشحن', country_iso2: 'EG', city: 'Cairo', mode: 'AIR', lat: 30.1219, lng: 31.4056, is_active: true },
  { code: 'AIR-HKG', unlocode: 'HKHKG', iata_code: 'HKG', icao_code: 'VHHH', name_en: 'Hong Kong International Cargo Hub', name_ar: 'مطار هونغ كونغ الدولي للشحن', country_iso2: 'HK', city: 'Hong Kong', mode: 'AIR', lat: 22.308, lng: 113.9185, is_active: true },
  { code: 'AIR-FRA', unlocode: 'DEFRA', iata_code: 'FRA', icao_code: 'EDDF', name_en: 'Frankfurt Cargo Airport', name_ar: 'مطار فرانكفورت للشحن', country_iso2: 'DE', city: 'Frankfurt', mode: 'AIR', lat: 50.0379, lng: 8.5622, is_active: true },
  { code: 'AIR-AMS', unlocode: 'NLAMS', iata_code: 'AMS', icao_code: 'EHAM', name_en: 'Amsterdam Schiphol Cargo Airport', name_ar: 'مطار أمستردام سخيبول للشحن', country_iso2: 'NL', city: 'Amsterdam', mode: 'AIR', lat: 52.3105, lng: 4.7683, is_active: true },
  { code: 'AIR-IST', unlocode: 'TRIST', iata_code: 'IST', icao_code: 'LTFM', name_en: 'Istanbul International Cargo Airport', name_ar: 'مطار إسطنبول الدولي للشحن', country_iso2: 'TR', city: 'Istanbul', mode: 'AIR', lat: 41.2753, lng: 28.7519, is_active: true },
  { code: 'AIR-LHR', unlocode: 'GBLHR', iata_code: 'LHR', icao_code: 'EGLL', name_en: 'London Heathrow Cargo Terminal', name_ar: 'مطار لندن هيثرو للشحن', country_iso2: 'GB', city: 'London', mode: 'AIR', lat: 51.47, lng: -0.4543, is_active: true },
  { code: 'AIR-MEM', unlocode: 'USMEM', iata_code: 'MEM', icao_code: 'KMEM', name_en: 'Memphis Global Cargo SuperHub', name_ar: 'مطار ممفيس العالمي للشحن', country_iso2: 'US', city: 'Memphis', mode: 'AIR', lat: 35.0424, lng: -89.9767, is_active: true },
  { code: 'AIR-ADD', unlocode: 'ETADD', iata_code: 'ADD', icao_code: 'HAAB', name_en: 'Addis Ababa Bole Cargo Hub', name_ar: 'مطار أديس أبابا للشحن', country_iso2: 'ET', city: 'Addis Ababa', mode: 'AIR', lat: 8.9779, lng: 38.7993, is_active: true },

  // --- Yemen & GCC Land Border Crossings ---
  { code: 'YE-SHN', unlocode: 'YESHN', iata_code: null, icao_code: null, name_en: 'Shahen Land Border Crossing (Yemen-Oman)', name_ar: 'منفذ شحن البري (اليمن - عُمان)', country_iso2: 'YE', city: 'Shahen', mode: 'LAND_BORDER', lat: 17.7751, lng: 52.4956, is_active: true },
  { code: 'YE-WAD', unlocode: 'YEWAD', iata_code: null, icao_code: null, name_en: 'Al Wadeeah Land Border Crossing (Yemen-Saudi)', name_ar: 'منفذ الوديعة البري (اليمن - السعودية)', country_iso2: 'YE', city: 'Al Wadeeah', mode: 'LAND_BORDER', lat: 16.9522, lng: 47.0689, is_active: true },
  { code: 'OM-SRF', unlocode: 'OMSRF', iata_code: null, icao_code: null, name_en: 'Sarfait Land Border (Oman-Yemen)', name_ar: 'منفذ صرفيت البري (عُمان - اليمن)', country_iso2: 'OM', city: 'Sarfait', mode: 'LAND_BORDER', lat: 16.6975, lng: 53.1112, is_active: true },
  { code: 'YE-HRD', unlocode: 'YEHRD', iata_code: null, icao_code: null, name_en: 'Haradh Land Border Crossing', name_ar: 'منفذ حرض البري', country_iso2: 'YE', city: 'Haradh', mode: 'LAND_BORDER', lat: 16.4044, lng: 43.0772, is_active: true },
  { code: 'SA-BTH', unlocode: 'SABTH', iata_code: null, icao_code: null, name_en: 'Al Batha Land Border (Saudi-UAE)', name_ar: 'منفذ البطحاء البري (السعودية - الإمارات)', country_iso2: 'SA', city: 'Al Batha', mode: 'LAND_BORDER', lat: 24.132, lng: 51.584, is_active: true },

  // --- Yemen Inland Customs Checkpoints & Hubs ---
  { code: 'YE-AFAR', unlocode: 'YEAFR', iata_code: null, icao_code: null, name_en: 'Afar / Dhamar Inland Customs Checkpoint', name_ar: 'نقطة عفار / ذمار الجمركية الداخلية', country_iso2: 'YE', city: 'Afar / Dhamar', mode: 'INLAND_CHECKPOINT', lat: 14.5426, lng: 44.4051, is_active: true },
  { code: 'YE-SAH-HUB', unlocode: 'YESAH', iata_code: null, icao_code: null, name_en: "Sana'a Central Logistics & Customs Hub", name_ar: 'مركز صنعاء اللوجستي والجمركي', country_iso2: 'YE', city: "Sana'a", mode: 'INLAND_CHECKPOINT', lat: 15.3694, lng: 44.191, is_active: true },
  { code: 'YE-TAI-CHK', unlocode: 'YETAI', iata_code: null, icao_code: null, name_en: 'Taiz Inland Freight Checkpoint', name_ar: 'نقطة تعز الجمركية', country_iso2: 'YE', city: 'Taiz', mode: 'INLAND_CHECKPOINT', lat: 13.5779, lng: 44.0178, is_active: true },
  { code: 'YE-MAR-CHK', unlocode: 'YEMAR', iata_code: null, icao_code: null, name_en: 'Marib Transit & Freight Checkpoint', name_ar: 'نقطة مأرب للعبور والشحن', country_iso2: 'YE', city: 'Marib', mode: 'INLAND_CHECKPOINT', lat: 15.4542, lng: 45.3269, is_active: true },
  { code: 'YE-IBB-CHK', unlocode: 'YEIBB', iata_code: null, icao_code: null, name_en: 'Ibb Inland Customs Checkpoint', name_ar: 'نقطة إب الجمركية', country_iso2: 'YE', city: 'Ibb', mode: 'INLAND_CHECKPOINT', lat: 13.9667, lng: 44.1667, is_active: true },
  { code: 'SA-RUH-DRY', unlocode: 'SARUH', iata_code: null, icao_code: null, name_en: 'Riyadh Dry Port', name_ar: 'الميناء الجاف بالرياض', country_iso2: 'SA', city: 'Riyadh', mode: 'INLAND_CHECKPOINT', lat: 24.6408, lng: 46.7728, is_active: true },
];

export function searchGlobalPortsLocal(
  query: string,
  options?: {
    mode?: GlobalPortMode | 'ALL';
    country?: string | 'ALL';
    limit?: number;
  }
): GlobalPortEntry[] {
  const q = query.trim().toLowerCase();
  const modeFilter = options?.mode && options.mode !== 'ALL' ? options.mode : null;
  const countryFilter =
    options?.country && options.country !== 'ALL' ? options.country.trim().toUpperCase() : null;
  const limit = options?.limit ?? 50;

  const matched = GLOBAL_PORTS_STARTER_PACK.filter((p) => {
    if (!p.is_active) return false;
    if (modeFilter && p.mode !== modeFilter) return false;
    if (countryFilter && p.country_iso2.toUpperCase() !== countryFilter) return false;
    if (!q) return true;
    const hay = [
      p.code,
      p.unlocode || '',
      p.iata_code || '',
      p.icao_code || '',
      p.name_en,
      p.name_ar,
      p.city,
      p.country_iso2,
    ]
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });

  return matched.slice(0, limit);
}

export function findGlobalPortByCode(codeOrName: string): GlobalPortEntry | undefined {
  const clean = (codeOrName || '').trim().toLowerCase();
  if (!clean) return undefined;
  return GLOBAL_PORTS_STARTER_PACK.find(
    (p) =>
      p.code.toLowerCase() === clean ||
      (p.unlocode && p.unlocode.toLowerCase() === clean) ||
      (p.iata_code && p.iata_code.toLowerCase() === clean) ||
      p.name_en.toLowerCase() === clean ||
      p.name_ar === codeOrName.trim()
  );
}
